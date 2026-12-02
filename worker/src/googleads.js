// Live Google Ads spend and lead conversions for NUYU StatsFlow, straight from the Google Ads API (read only).
// Copied from PrintFlow's googleads.js; the sign-in and query code is unchanged, costs() is reworked for leads.
// GET /api/ads-costs?from=YYYY-MM-DD&to=YYYY-MM-DD   -> spend, clicks and conversions per campaign, per day and per conversion action
// GET /api/ads-costs?check=1                          -> which accounts the connection can see (for setup)
//
// Secrets (wrangler secret put …):
//   GOOGLE_ADS_DEVELOPER_TOKEN   from the manager account's API Center
//   GOOGLE_ADS_CLIENT_ID         OAuth client (Google Cloud project with the Google Ads API enabled)
//   GOOGLE_ADS_CLIENT_SECRET
//   GOOGLE_ADS_REFRESH_TOKEN     made once by signing in as a user who can see the ad account(s)
// Vars (wrangler.toml):
//   GOOGLE_ADS_CUSTOMER_IDS      ad account ID(s), comma separated, e.g. "123-456-7890,234-567-8901"
//   GOOGLE_ADS_LOGIN_CUSTOMER_ID manager (MCC) account ID, if access is through a manager account
//   GOOGLE_ADS_API_VERSION       default "v26" (Google keeps each major version for about a year)
//
// Results are cached for 10 minutes, so StatsFlow stays quick and well inside Google's limits.
// Costs are as Google reports them: ex VAT, in the ad account's currency.

const CACHE_SECONDS = 600;
const digits = (s) => String(s || '').replace(/\D/g, '');
let token = null; // { value, expires }

export const adsConfigured = (env) => !!(env.GOOGLE_ADS_DEVELOPER_TOKEN && env.GOOGLE_ADS_CLIENT_ID && env.GOOGLE_ADS_CLIENT_SECRET
  && env.GOOGLE_ADS_REFRESH_TOKEN && env.GOOGLE_ADS_CUSTOMER_IDS);

async function accessToken(env) {
  if (token && token.expires > Date.now() + 60e3) return token.value;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_ADS_CLIENT_ID, client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN, grant_type: 'refresh_token',
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    throw new Error(`Google sign-in failed (${j.error || res.status}${j.error_description ? ': ' + j.error_description : ''}). `
      + (j.error === 'invalid_grant' ? 'The refresh token has expired or been revoked: make a new one and update GOOGLE_ADS_REFRESH_TOKEN.' : ''));
  }
  token = { value: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000 };
  return token.value;
}

async function search(env, customerId, query, viaManager = true) {
  const ver = env.GOOGLE_ADS_API_VERSION || 'v26';
  const headers = {
    Authorization: 'Bearer ' + await accessToken(env),
    'developer-token': env.GOOGLE_ADS_DEVELOPER_TOKEN,
    'Content-Type': 'application/json',
  };
  const manager = digits(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID);
  if (viaManager && manager && manager !== digits(customerId)) headers['login-customer-id'] = manager;
  const res = await fetch(`https://googleads.googleapis.com/${ver}/customers/${digits(customerId)}/googleAds:searchStream`, {
    method: 'POST', headers, body: JSON.stringify({ query }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    const detail = err?.details?.[0]?.errors?.[0];
    const code = detail?.errorCode ? Object.values(detail.errorCode)[0] : err?.status;
    // Not under that manager? Try again with the signed-in user's own access to the account.
    if (headers['login-customer-id'] && /USER_PERMISSION_DENIED|CUSTOMER_NOT_ENABLED/.test(String(code))) return search(env, customerId, query, false);
    throw new Error(`Google Ads (${digits(customerId)}): ${detail?.message || err?.message || res.status}${code ? ` [${code}]` : ''}`);
  }
  return (Array.isArray(body) ? body : [body]).flatMap((b) => b?.results || []);
}

const money = (micros) => Math.round(Number(micros || 0) / 1e4) / 100;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

// NUYU is lead generation, so conversions are split by what they are. Each conversion action's name decides its bucket:
//   leads      website enquiry / lead form           bookClicks  "Book appointment" (click through to Fresha)
//   bookings   completed Fresha booking              calls       calls from ads
//   observe    GA4 imports and anything else (shown for reference, never added up, so nothing is counted twice)
// all_conversions is used so secondary actions (e.g. the Fresha booking while it beds in) still count.
export function bucket(name, category) {
  const n = String(name || '').toLowerCase(), c = String(category || '').toUpperCase();
  if (/ga4|analytics/.test(n)) return 'observe';
  if (/fresha booking|booking \(completed\)|completed booking/.test(n)) return 'bookings';
  if (/book appointment|book click|book_click|book consult/.test(n)) return 'bookClicks';
  if (/call/.test(n) || c === 'PHONE_CALL_LEAD') return 'calls';
  if (/enquir|lead|form|contact/.test(n) || c === 'SUBMIT_LEAD_FORM') return 'leads';
  if (c === 'BOOK_APPOINTMENT') return 'bookClicks';
  if (c === 'PURCHASE') return 'bookings';
  return 'observe';
}
export const BUCKETS = ['leads', 'calls', 'bookClicks', 'bookings'];
const blank = () => ({ leads: 0, calls: 0, bookClicks: 0, bookings: 0 });
const r1 = (n) => Math.round(Number(n || 0) * 10) / 10;

async function costs(env, from, to) {
  const ids = String(env.GOOGLE_ADS_CUSTOMER_IDS).split(',').map(digits).filter(Boolean);
  const where = `segments.date BETWEEN '${from}' AND '${to}'`;
  const campaigns = [];
  const days = new Map();
  const actions = new Map();
  const accounts = [];
  const errors = [];
  for (const id of ids) {
    let rows, convRows, dayRows, acct;
    try {
      [rows, convRows, dayRows, acct] = await Promise.all([
        search(env, id, `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, metrics.cost_micros, metrics.clicks,
          metrics.impressions, metrics.phone_calls, metrics.conversions, metrics.conversions_value FROM campaign WHERE ${where} AND metrics.impressions > 0`),
        search(env, id, `SELECT campaign.id, segments.conversion_action_name, segments.conversion_action_category, metrics.all_conversions,
          metrics.conversions FROM campaign WHERE ${where} AND metrics.all_conversions > 0`),
        search(env, id, `SELECT segments.date, metrics.cost_micros, metrics.clicks FROM customer WHERE ${where}`),
        search(env, id, `SELECT customer.descriptive_name, customer.currency_code FROM customer LIMIT 1`),
      ]);
    } catch (e) { errors.push(String(e.message || e)); continue; } // one bad account doesn't hide the others
    const a = acct[0]?.customer || {};
    accounts.push({ id, name: a.descriptiveName || id, currency: a.currencyCode || 'GBP' });
    const byCampaign = new Map();
    for (const r of convRows) {
      const name = r.segments.conversionActionName, b = bucket(name, r.segments.conversionActionCategory);
      const all = Number(r.metrics.allConversions || 0);
      const k = String(r.campaign.id);
      if (!byCampaign.has(k)) byCampaign.set(k, blank());
      if (b !== 'observe') byCampaign.get(k)[b] += all;
      const x = actions.get(name) || { name, bucket: b, category: r.segments.conversionActionCategory, all: 0, primary: 0 };
      x.all += all; x.primary += Number(r.metrics.conversions || 0);
      actions.set(name, x);
    }
    for (const r of rows) {
      const conv = byCampaign.get(String(r.campaign.id)) || blank();
      campaigns.push({
        id: String(r.campaign.id), name: r.campaign.name, status: r.campaign.status, type: r.campaign.advertisingChannelType, account: a.descriptiveName || id,
        cost: money(r.metrics.costMicros), clicks: Number(r.metrics.clicks || 0), impressions: Number(r.metrics.impressions || 0),
        phoneCalls: Number(r.metrics.phoneCalls || 0),
        leads: r1(conv.leads), calls: r1(conv.calls), bookClicks: r1(conv.bookClicks), bookings: r1(conv.bookings),
        conversions: r1(r.metrics.conversions), conversionsValue: Math.round(Number(r.metrics.conversionsValue || 0) * 100) / 100,
      });
    }
    for (const r of dayRows) {
      const d = String(r.segments.date);
      const x = days.get(d) || { date: d, cost: 0, clicks: 0 };
      x.cost = Math.round((x.cost + money(r.metrics.costMicros)) * 100) / 100; x.clicks += Number(r.metrics.clicks || 0);
      days.set(d, x);
    }
  }
  if (errors.length && !accounts.length) throw new Error(errors.join(' · '));
  campaigns.sort((x, y) => y.cost - x.cost);
  const sum = (k) => r1(campaigns.reduce((n, c) => n + (c[k] || 0), 0));
  return {
    configured: true, from, to, accounts, currency: accounts[0]?.currency || 'GBP',
    total: Math.round(campaigns.reduce((n, c) => n + c.cost, 0) * 100) / 100,
    clicks: sum('clicks'), impressions: sum('impressions'), phoneCalls: sum('phoneCalls'),
    leads: sum('leads'), calls: sum('calls'), bookClicks: sum('bookClicks'), bookings: sum('bookings'),
    conversionsValue: Math.round(campaigns.reduce((n, c) => n + c.conversionsValue, 0) * 100) / 100,
    days: [...days.values()].sort((x, y) => x.date.localeCompare(y.date)),
    actions: [...actions.values()].map((x) => ({ ...x, all: r1(x.all), primary: r1(x.primary) })).sort((x, y) => y.all - x.all),
    campaigns, fetchedAt: new Date().toISOString(), warning: errors.length ? errors.join(' · ') : null,
  };
}

export async function adsCosts(env, params) {
  if (!adsConfigured(env)) return { configured: false };
  if (params.get('check')) {
    const out = [];
    for (const id of String(env.GOOGLE_ADS_CUSTOMER_IDS).split(',').map(digits).filter(Boolean)) {
      try {
        const r = await search(env, id, `SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.manager FROM customer LIMIT 1`);
        out.push({ id, ok: true, name: r[0]?.customer?.descriptiveName, currency: r[0]?.customer?.currencyCode });
      } catch (e) { out.push({ id, ok: false, error: String(e.message || e) }); }
    }
    return { configured: true, version: env.GOOGLE_ADS_API_VERSION || 'v26', viaManager: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || null, accounts: out };
  }
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(params.get('from')) ? params.get('from') : today;
  let to = isDate(params.get('to')) ? params.get('to') : today;
  if (to > today) to = today;
  if (from > to) return { configured: true, from, to, total: 0, clicks: 0, leads: 0, calls: 0, bookClicks: 0, bookings: 0, days: [], actions: [], campaigns: [], accounts: [] };

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`https://nuyuflow-cache.internal/ads-costs?from=${from}&to=${to}&ids=${digits(env.GOOGLE_ADS_CUSTOMER_IDS)}`);
  if (cache && !params.get('fresh')) {
    const hit = await cache.match(key);
    if (hit) return { ...(await hit.json()), cached: true };
  }
  const data = await costs(env, from, to);
  if (cache) await cache.put(key, new Response(JSON.stringify(data), { headers: { 'Cache-Control': `max-age=${CACHE_SECONDS}` } }));
  return data;
}
