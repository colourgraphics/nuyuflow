// NUYU StatsFlow: Cloudflare Worker (API). Served at stats.nuyuclinics.co.uk/api/* behind Cloudflare Access.
//
//   /api/me                 who is signed in and what they can see
//   /api/users              who can use NUYU StatsFlow (admins)
//   /api/stats/settings     targets: gross margin, ROAS bands, target cost per lead and per booking
//   /api/ads-costs          Google Ads spend and lead conversions (live, cached 10 min)
//   /api/meta-costs         Facebook & Instagram spend and leads (live, cached 10 min)
//   /api/ga4                website traffic and key events (live, cached 30 min)
//   /api/meta-leads         Meta Instant Form leads, live, with follow-up status (see metaleads.js)
//   /api/fresha/*           Fresha sales uploaded as CSV (see fresha.js)
//
// The ad and GA4 modules are PrintFlow's, adapted for leads. Nothing here writes to Google, Meta or Fresha.

import { authenticate, allowed, usersApi } from './auth.js';
import { adsCosts } from './googleads.js';
import { metaCosts } from './meta.js';
import { ga4 } from './ga4.js';
import { metaLeads, setLeadStatus } from './metaleads.js';
import { importSales, listImports, deleteImport, summary, loadSettings, saveSettings } from './fresha.js';

const STATS_DEFAULTS = { gpm: 60, okay: 3, good: 5, great: 8, cpl: 25, cpb: 60 };

function cors(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}
const json = (env, data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(env) },
});
const body = (request) => request.json().catch(() => ({}));
const live = async (env, fn) => { try { return json(env, await fn()); } catch (e) { return json(env, { configured: true, error: String(e.message || e) }); } };

async function statsSettings(request, env, me) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT, updated_by TEXT)').run();
  if (request.method === 'POST') {
    if (!me.canChange) return json(env, { error: 'forbidden', message: "Your account can't change settings." }, 403);
    const b = await body(request);
    const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10) / 10 : d; };
    const D = STATS_DEFAULTS;
    const v = { gpm: num(b.gpm, 1, 100, D.gpm), okay: num(b.okay, 0.1, 100, D.okay), good: num(b.good, 0.1, 100, D.good),
      great: num(b.great, 0.1, 100, D.great), cpl: num(b.cpl, 1, 10000, D.cpl), cpb: num(b.cpb, 1, 10000, D.cpb) };
    await env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at, updated_by) VALUES ('stats', ?, ?, ?)")
      .bind(JSON.stringify(v), new Date().toISOString(), me.email).run();
    return json(env, { ok: true, ...v });
  }
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'stats'").first();
  return json(env, { ...STATS_DEFAULTS, ...(row ? JSON.parse(row.value) : {}) });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors(env) });
    if (!path.startsWith('/api/')) return json(env, { ok: true, service: 'nuyuflow-api' });

    const auth = await authenticate(request, env);
    if (!auth.user) return json(env, { error: auth.error, email: auth.email || null }, auth.status);
    const me = auth.user;
    if (!allowed(me, path)) return json(env, { error: 'forbidden', message: "Your account doesn't include this." }, 403);

    try {
      if (path === '/api/me') return json(env, me);
      if (path.startsWith('/api/users')) { const r = await usersApi(request, env, me); return json(env, r, r.error ? 400 : 200); }
      if (path === '/api/stats/settings') return statsSettings(request, env, me);
      if (path === '/api/ads-costs') return live(env, () => adsCosts(env, url.searchParams));
      if (path === '/api/meta-costs') return live(env, () => metaCosts(env, url.searchParams));
      if (path === '/api/ga4') return live(env, () => ga4(env, url.searchParams));
      if (path === '/api/meta-leads') return live(env, () => metaLeads(env, url.searchParams));
      if (path === '/api/meta-leads/status') {
        if (request.method !== 'POST') return json(env, { error: 'POST required' }, 405);
        const r = await setLeadStatus(env, me, await body(request));
        return json(env, r, r.error ? 400 : 200);
      }

      if (path === '/api/fresha/summary') return json(env, await summary(env, url.searchParams));
      if (path === '/api/fresha/imports') return json(env, await listImports(env));
      if (path === '/api/fresha/settings') {
        if (request.method !== 'POST') return json(env, await loadSettings(env));
        if (!me.canChange) return json(env, { error: 'forbidden', message: "Your account can't change settings." }, 403);
        return json(env, await saveSettings(env, me, await body(request)));
      }
      if (path === '/api/fresha/import' || path === '/api/fresha/delete') {
        if (request.method !== 'POST') return json(env, { error: 'POST required' }, 405);
        const r = path.endsWith('import') ? await importSales(env, me, await body(request)) : await deleteImport(env, await body(request));
        return json(env, r, r.error ? 400 : 200);
      }
      return json(env, { error: 'not found' }, 404);
    } catch (e) {
      return json(env, { error: String((e && e.message) || e) }, 500);
    }
  },
};
