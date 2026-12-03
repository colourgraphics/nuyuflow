// Live Facebook & Instagram (Meta) ad spend and leads for NUYU StatsFlow, from the Meta Marketing API (read only).
// Copied from PrintFlow's meta.js; sign-in, paging and currency code unchanged, costs() reworked for leads.
// GET /api/meta-costs?from=YYYY-MM-DD&to=YYYY-MM-DD  -> spend, leads and bookings per campaign and per day, plus every action Meta reported
// GET /api/meta-costs?check=1                        -> which ad accounts the token can see (for setup)
//
// Secrets (wrangler secret put …):
//   META_ACCESS_TOKEN     a System User token from Meta Business Settings with ads_read (doesn't expire); the Meta leads tab
//                         also needs leads_retrieval and the Page permissions (see metaleads.js)
//   META_AD_ACCOUNT_IDS   ad account ID(s), comma separated, with or without "act_", e.g. "123456789012345"
// Var (optional): META_API_VERSION, default "v26.0".
// Results are cached for 10 minutes. Spend is ex VAT and always returned in GBP (converted if the ad account bills in another currency).

const CACHE_SECONDS = 600;
const acct = (id) => 'act_' + String(id).replace(/^act_/, '').replace(/\D/g, '');
export const ids = (env) => String(env.META_AD_ACCOUNT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean).map(acct);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const money = (n) => Math.round(Number(n || 0) * 100) / 100;

// Ad accounts billed in another currency (e.g. USD) are converted to GBP at the day's rate (European Central Bank, via frankfurter.app),
// so spend and revenue compare like for like. META_FX_RATES can force rates instead, e.g. "USD=0.79".
const fxCache = new Map();
async function toGBP(env, currency) {
  const cur = String(currency || 'GBP').toUpperCase();
  if (cur === 'GBP') return { rate: 1, source: null };
  const forced = String(env.META_FX_RATES || '').split(',').map((x) => x.trim().split('=')).find(([c]) => c && c.toUpperCase() === cur);
  if (forced && Number(forced[1])) return { rate: Number(forced[1]), source: 'fixed rate' };
  const hit = fxCache.get(cur);
  if (hit && hit.at > Date.now() - 6 * 3600e3) return hit.v;
  const res = await fetch(`https://api.frankfurter.app/latest?from=${cur}&to=GBP`);
  const j = await res.json().catch(() => ({}));
  const rate = Number(j?.rates?.GBP);
  if (!rate) throw new Error(`Couldn't get a ${cur}→GBP exchange rate. Set META_FX_RATES (e.g. "${cur}=0.79") in wrangler.toml.`);
  const v = { rate, source: `ECB rate ${j.date}` };
  fxCache.set(cur, { at: Date.now(), v });
  return v;
}

export const metaConfigured = (env) => !!(env.META_ACCESS_TOKEN && env.META_AD_ACCOUNT_IDS);

export async function graph(env, path, params = {}) {
  const ver = env.META_API_VERSION || 'v26.0';
  let url = `https://graph.facebook.com/${ver}/${path}?` + new URLSearchParams(params);
  const out = [];
  for (let page = 0; page < 20 && url; page++) {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + env.META_ACCESS_TOKEN } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) {
      const e = j.error || {};
      const hint = e.code === 190 ? ' The access token is invalid or expired: make a new System User token and update META_ACCESS_TOKEN.'
        : e.code === 200 || e.code === 10 ? ' The token is missing ads_read, or the System User has not been given this ad account.' : '';
      throw new Error(`Meta (${path.split('/')[0]}): ${e.message || res.status}${e.code ? ` [${e.code}]` : ''}.${hint}`);
    }
    if (!Array.isArray(j.data)) return j; // single object
    out.push(...j.data);
    url = j.paging?.next || null;
  }
  return out;
}

// Meta reports the same result under several action names; take the broadest one present so nothing is counted twice.
//   leads     Instant Form leads and website Lead events ("lead" already includes both)
//   bookings  completed bookings: Schedule or Purchase events (Fresha's Meta Pixel add-on)
//   clicks    custom pixel events (BookConsultClick, CallClick). Meta lumps all custom events into one count
const LEAD = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_web_lead'];
const BOOKING = ['schedule_total', 'schedule_website', 'offsite_conversion.fb_pixel_schedule', 'omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'];
const CUSTOM = ['offsite_conversion.fb_pixel_custom'];
const first = (list, types) => { for (const t of types) { const a = (list || []).find((x) => x.action_type === t); if (a) return Number(a.value || 0); } return 0; };
const r1 = (n) => Math.round(Number(n || 0) * 10) / 10;

async function costs(env, from, to) {
  const range = JSON.stringify({ since: from, until: to });
  const accounts = [];
  const campaigns = [];
  const days = new Map();
  const actions = new Map();
  const errors = [];
  for (const id of ids(env)) {
    try {
      const [info, rows, daily, list] = await Promise.all([
        graph(env, id, { fields: 'name,currency' }),
        graph(env, `${id}/insights`, { level: 'campaign', time_range: range, limit: '500',
          fields: 'campaign_id,campaign_name,objective,spend,clicks,inline_link_clicks,impressions,reach,actions,action_values' }),
        graph(env, `${id}/insights`, { level: 'account', time_range: range, time_increment: '1', fields: 'spend,clicks,actions', limit: '500' }),
        graph(env, `${id}/campaigns`, { fields: 'id,effective_status', limit: '500' }).catch(() => []),
      ]);
      const status = new Map((list || []).map((c) => [String(c.id), c.effective_status]));
      const fx = await toGBP(env, info.currency);
      const gbp = (n) => money(Number(n || 0) * fx.rate);
      accounts.push({ id, name: info.name || id, currency: info.currency || 'GBP', fxRate: fx.rate, fxSource: fx.source });
      for (const r of rows) {
        for (const a of r.actions || []) actions.set(a.action_type, (actions.get(a.action_type) || 0) + Number(a.value || 0));
        campaigns.push({
          id: String(r.campaign_id), name: r.campaign_name, objective: r.objective, status: status.get(String(r.campaign_id)) || null, account: info.name || id,
          cost: gbp(r.spend), clicks: Number(r.clicks || 0), linkClicks: Number(r.inline_link_clicks || 0), impressions: Number(r.impressions || 0), reach: Number(r.reach || 0),
          leads: first(r.actions, LEAD), bookings: first(r.actions, BOOKING), bookClicks: first(r.actions, CUSTOM),
          purchaseValue: gbp(first(r.action_values, BOOKING)),
        });
      }
      for (const d of daily) {
        const x = days.get(d.date_start) || { date: d.date_start, cost: 0, clicks: 0, leads: 0 };
        x.cost = money(x.cost + Number(d.spend || 0) * fx.rate); x.clicks += Number(d.clicks || 0); x.leads += first(d.actions, LEAD);
        days.set(d.date_start, x);
      }
    } catch (e) { errors.push(String(e.message || e)); }
  }
  if (errors.length && !accounts.length) throw new Error(errors.join(' · '));
  campaigns.sort((a, b) => b.cost - a.cost);
  const sum = (k) => r1(campaigns.reduce((n, c) => n + (c[k] || 0), 0));
  return {
    configured: true, from, to, accounts, currency: 'GBP',
    converted: accounts.filter((a) => a.fxRate !== 1).map((a) => `${a.name}: ${a.currency} → GBP at ${a.fxRate.toFixed(4)} (${a.fxSource})`),
    total: money(campaigns.reduce((n, c) => n + c.cost, 0)), clicks: sum('clicks'), linkClicks: sum('linkClicks'),
    impressions: sum('impressions'), reach: sum('reach'), leads: sum('leads'), bookings: sum('bookings'), bookClicks: sum('bookClicks'), calls: 0,
    purchaseValue: money(campaigns.reduce((n, c) => n + c.purchaseValue, 0)),
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    actions: [...actions].map(([type, count]) => ({ type, count: r1(count) })).sort((a, b) => b.count - a.count),
    campaigns, warning: errors.length ? errors.join(' · ') : null, fetchedAt: new Date().toISOString(),
  };
}

export async function metaCosts(env, params) {
  if (!metaConfigured(env)) return { configured: false };
  if (params.get('check')) {
    const out = [];
    for (const id of ids(env)) {
      try { const r = await graph(env, id, { fields: 'name,currency,account_status' }); out.push({ id, ok: true, name: r.name, currency: r.currency, status: r.account_status }); }
      catch (e) { out.push({ id, ok: false, error: String(e.message || e) }); }
    }
    return { configured: true, version: env.META_API_VERSION || 'v26.0', accounts: out };
  }
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(params.get('from')) ? params.get('from') : today;
  let to = isDate(params.get('to')) ? params.get('to') : today;
  if (to > today) to = today;
  if (from > to) return { configured: true, from, to, total: 0, clicks: 0, leads: 0, bookings: 0, bookClicks: 0, calls: 0, purchaseValue: 0, days: [], actions: [], campaigns: [], accounts: [] };
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`https://nuyuflow-cache.internal/meta-costs?from=${from}&to=${to}&ids=${ids(env).join(',')}`);
  if (cache && !params.get('fresh')) { const hit = await cache.match(key); if (hit) return { ...(await hit.json()), cached: true }; }
  const data = await costs(env, from, to);
  if (cache) await cache.put(key, new Response(JSON.stringify(data), { headers: { 'Cache-Control': `max-age=${CACHE_SECONDS}` } }));
  return data;
}
