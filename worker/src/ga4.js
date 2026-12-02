// GA4 website traffic and enquiry behaviour for NUYU StatsFlow (Google Analytics Data API, read only). Copied from PrintFlow's ga4.js.
// GET /api/ga4?from=YYYY-MM-DD&to=YYYY-MM-DD  -> channels, sources, landing pages, devices, funnel, daily trend, AI referrals
// GET /api/ga4?check=1                         -> confirms the service account can read the property
//
// Secrets: GA4_SERVICE_ACCOUNT_JSON (the downloaded key file), GA4_PROPERTY_ID (e.g. 261944864).
// The service account's email must be a Viewer on the GA4 property. Results are cached for 30 minutes.
// NUYU's key events: generate_lead (enquiry form), book_click, call_click, purchase (Fresha booking stream). Fresha stays the source of truth for revenue.

const CACHE_SECONDS = 1800;
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
let token = null;

export const ga4Configured = (env) => !!(env.GA4_SERVICE_ACCOUNT_JSON && env.GA4_PROPERTY_ID);

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlText = (s) => b64url(new TextEncoder().encode(s));

async function accessToken(env) {
  if (token && token.expires > Date.now() + 60e3) return token.value;
  let key;
  try { key = JSON.parse(env.GA4_SERVICE_ACCOUNT_JSON); } catch { throw new Error('GA4_SERVICE_ACCOUNT_JSON is not valid JSON: load it from the key file with "< file.json".'); }
  const pem = String(key.private_key || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const pk = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.'
    + b64urlText(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pk, new TextEncoder().encode(unsigned));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(sig) }),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.access_token) throw new Error(`GA4 sign-in failed: ${j.error_description || j.error || res.status}`);
  token = { value: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000 };
  return token.value;
}

async function batch(env, requests) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${String(env.GA4_PROPERTY_ID).replace(/\D/g, '')}:batchRunReports`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + await accessToken(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = j.error?.message || res.status;
    throw new Error(`GA4: ${m}${/permission/i.test(String(m)) ? ' Add the service account email as a Viewer in GA4 (Admin › Property access management).' : ''}`);
  }
  return j.reports || [];
}

// Turn a GA4 report into plain rows: { dimensionName: value, metricName: number }
function rows(report) {
  const dims = (report.dimensionHeaders || []).map((h) => h.name);
  const mets = (report.metricHeaders || []).map((h) => h.name);
  return (report.rows || []).map((r) => {
    const o = {};
    dims.forEach((d, i) => { o[d] = r.dimensionValues[i].value; });
    mets.forEach((m, i) => { o[m] = Number(r.metricValues[i].value || 0); });
    return o;
  });
}

const M = (...names) => names.map((name) => ({ name }));
const D = (...names) => names.map((name) => ({ name }));
const BASE = ['sessions', 'totalUsers', 'engagementRate', 'keyEvents', 'ecommercePurchases'];
const AI = 'chatgpt|openai|gemini|bard|perplexity|copilot|claude|anthropic|deepseek|you\\.com|phind|poe\\.com|meta\\.ai';
const FUNNEL = ['session_start', 'book_click', 'call_click', 'email_click', 'generate_lead', 'purchase'];

async function report(env, from, to) {
  const dateRanges = [{ startDate: from, endDate: to }];
  const r = (body) => ({ dateRanges, ...body });
  const [first, second] = await Promise.all([
    batch(env, [
      r({ metrics: M(...BASE, 'newUsers', 'averageSessionDuration') }),
      r({ dimensions: D('sessionDefaultChannelGroup'), metrics: M(...BASE), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }),
      r({ dimensions: D('sessionSourceMedium'), metrics: M(...BASE), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 25 }),
      r({ dimensions: D('landingPage'), metrics: M(...BASE), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 25 }),
      r({ dimensions: D('deviceCategory'), metrics: M(...BASE), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }),
    ]),
    batch(env, [
      r({ dimensions: D('eventName'), metrics: M('totalUsers', 'eventCount'),
        dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: FUNNEL } } } }),
      r({ dimensions: D('date'), metrics: M('sessions', 'totalUsers', 'keyEvents', 'ecommercePurchases'), orderBys: [{ dimension: { dimensionName: 'date' } }], limit: 400 }),
      r({ dimensions: D('sessionSource'), metrics: M(...BASE), orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: AI, caseSensitive: false } } } }),
    ]),
  ]);
  const [totals, channels, sources, pages, devices] = first.map(rows);
  const [events, days, ai] = second.map(rows);
  const byEvent = new Map(events.map((e) => [e.eventName, e]));
  return {
    configured: true, from, to, property: String(env.GA4_PROPERTY_ID),
    totals: totals[0] || {}, channels, sources, pages, devices, ai,
    funnel: FUNNEL.map((name) => ({ step: name, users: byEvent.get(name)?.totalUsers || 0, events: byEvent.get(name)?.eventCount || 0 })),
    days: days.map((d) => ({ date: `${d.date.slice(0, 4)}-${d.date.slice(4, 6)}-${d.date.slice(6)}`, sessions: d.sessions, users: d.totalUsers, keyEvents: d.keyEvents, purchases: d.ecommercePurchases })),
    fetchedAt: new Date().toISOString(),
  };
}

export async function ga4(env, params) {
  if (!ga4Configured(env)) return { configured: false };
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  if (params.get('check')) {
    const r = await batch(env, [{ dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }], metrics: M('sessions') }]);
    return { configured: true, ok: true, property: String(env.GA4_PROPERTY_ID), sessionsLast7Days: Number(r[0]?.rows?.[0]?.metricValues?.[0]?.value || 0) };
  }
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(params.get('from')) ? params.get('from') : today;
  let to = isDate(params.get('to')) ? params.get('to') : today;
  if (to > today) to = today;
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`https://nuyuflow-cache.internal/ga4?from=${from}&to=${to}&p=${env.GA4_PROPERTY_ID}`);
  if (cache && !params.get('fresh')) { const hit = await cache.match(key); if (hit) return { ...(await hit.json()), cached: true }; }
  const data = await report(env, from, to);
  if (cache) await cache.put(key, new Response(JSON.stringify(data), { headers: { 'Cache-Control': `max-age=${CACHE_SECONDS}` } }));
  return data;
}
