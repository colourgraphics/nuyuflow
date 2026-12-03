// Meta Instant Form leads for NUYU StatsFlow (read only, live from the Graph API).
//
// GET  /api/meta-leads?from=YYYY-MM-DD&to=YYYY-MM-DD  -> each lead: when, who, which campaign/ad, their answers,
//                                                        follow-up status, and whether they've since bought in Fresha
// POST /api/meta-leads/status  { id, status }          -> set a lead's follow-up status
//
// Personal data: lead names, emails, phone numbers and answers are fetched from Meta on each request and passed
// straight to the page. They are never cached or written to the database. The database only keeps each lead's ID
// and follow-up status. To match a lead to Fresha, the lead's email is turned into the same one-way code the
// Fresha upload uses, so the match only works when the Fresha client column you uploaded is the client email.
//
// Token: the same System User token as meta.js (META_ACCESS_TOKEN), which then also needs leads_retrieval,
// pages_show_list, pages_read_engagement and pages_manage_ads, and the System User must be given the Facebook Page.
// Meta only returns leads from the last 90 days.

import { graph, ids, metaConfigured } from './meta.js';
import { ensure as ensureSales, loadSettings } from './fresha.js';

export const STATUSES = ['new', 'contacted', 'booked', 'no_answer', 'not_interested'];
const LEAD_OBJECTIVES = /LEAD/; // OUTCOME_LEADS, LEAD_GENERATION
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const unix = (d, end) => Math.floor(new Date(d + (end ? 'T23:59:59Z' : 'T00:00:00Z')).getTime() / 1000);

async function ensureStatus(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS lead_status (lead_id TEXT PRIMARY KEY, status TEXT, first_action_at TEXT,
    updated_at TEXT, updated_by TEXT)`).run();
}

// Must match hashClient() in dashboard/src/csv.js exactly.
async function clientKey(v) {
  const t = String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nuyu:' + t));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

const pretty = (k) => String(k || '').replace(/[_?]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
function parseFields(fd) {
  const f = Object.fromEntries((fd || []).map((x) => [String(x.name || '').toLowerCase(), (x.values || []).join(', ')]));
  const name = f.full_name || [f.first_name, f.last_name].filter(Boolean).join(' ') || null;
  const email = f.email || f.work_email || null;
  const phone = f.phone_number || f.phone || null;
  const skip = new Set(['full_name', 'first_name', 'last_name', 'email', 'work_email', 'phone_number', 'phone']);
  const answers = (fd || []).filter((x) => !skip.has(String(x.name || '').toLowerCase()))
    .map((x) => ({ q: pretty(x.name), a: (x.values || []).join(', ').replace(/_/g, ' ') }));
  return { name, email, phone, answers };
}

// Run fn over items, a few at a time, so a long list of ads doesn't hit Meta all at once.
async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

function leadsHint(e) {
  const m = String(e.message || e);
  if (/\[(10|200|100|190)\]/.test(m) || /permission|leads_retrieval|access/i.test(m)) {
    return m + ' To read leads, the System User token also needs leads_retrieval, pages_show_list, pages_read_engagement and '
      + 'pages_manage_ads, and the System User must be assigned NUYU\'s Facebook Page (see README › Meta leads).';
  }
  return m;
}

export async function metaLeads(env, params) {
  if (!metaConfigured(env)) return { configured: false };
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(params.get('from')) ? params.get('from') : today;
  const to = isDate(params.get('to')) ? params.get('to') : today;
  const oldest = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const filtering = JSON.stringify([
    { field: 'time_created', operator: 'GREATER_THAN', value: unix(from) - 1 },
    { field: 'time_created', operator: 'LESS_THAN', value: unix(to, true) + 1 },
  ]);

  const leads = [];
  const errors = [];
  for (const acct of ids(env)) {
    let ads;
    try {
      ads = await graph(env, `${acct}/ads`, { fields: 'id,name,campaign{name,objective},adset{name}', limit: '500' });
    } catch (e) { errors.push(String(e.message || e)); continue; }
    const leadAds = ads.filter((a) => LEAD_OBJECTIVES.test(a.campaign?.objective || ''));
    const results = await pool(leadAds, 4, async (ad) => {
      try {
        return { ad, rows: await graph(env, `${ad.id}/leads`, { fields: 'id,created_time,form_id,field_data,platform,is_organic', filtering, limit: '500' }) };
      } catch (e) { return { ad, error: leadsHint(e) }; }
    });
    for (const r of results) {
      if (r.error) { if (!errors.includes(r.error)) errors.push(r.error); continue; }
      for (const l of r.rows) {
        leads.push({
          id: String(l.id), created: l.created_time, platform: l.platform || null, organic: !!l.is_organic, formId: l.form_id || null,
          campaign: r.ad.campaign?.name || null, adset: r.ad.adset?.name || null, ad: r.ad.name, ...parseFields(l.field_data),
        });
      }
    }
  }
  if (errors.length && !leads.length) return { configured: true, from, to, error: errors.join(' · ') };

  // Follow-up status
  await ensureStatus(env);
  const st = new Map();
  for (let i = 0; i < leads.length; i += 90) {
    const chunk = leads.slice(i, i + 90);
    const rows = (await env.DB.prepare(`SELECT * FROM lead_status WHERE lead_id IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk.map((l) => l.id)).all()).results;
    for (const r of rows) st.set(r.lead_id, r);
  }

  // Fresha match by email code
  await ensureSales(env);
  const s = await loadSettings(env);
  const k = s.exVat ? 1 / 1.2 : 1;
  const keys = await Promise.all(leads.map((l) => clientKey(l.email)));
  const uniq = [...new Set(keys.filter(Boolean))];
  const fresha = new Map();
  for (let i = 0; i < uniq.length; i += 90) {
    const chunk = uniq.slice(i, i + 90);
    const rows = (await env.DB.prepare(`SELECT client_key, MIN(sold_at) AS first, MAX(sold_at) AS last, SUM(amount) AS total,
      COUNT(DISTINCT sold_at) AS visits FROM sales WHERE client_key IN (${chunk.map(() => '?').join(',')}) GROUP BY client_key`)
      .bind(...chunk).all()).results;
    for (const r of rows) fresha.set(r.client_key, r);
  }

  leads.forEach((l, i) => {
    const x = st.get(l.id);
    l.status = x?.status || 'new';
    l.actionedAt = x?.first_action_at || null;
    l.updatedBy = x?.updated_by || null;
    const f = keys[i] && fresha.get(keys[i]);
    const day = l.created.slice(0, 10);
    l.fresha = f ? { first: f.first, last: f.last, visits: f.visits, total: Math.round(f.total * k * 100) / 100, existing: f.first < day } : null;
  });
  leads.sort((a, b) => b.created.localeCompare(a.created));

  const count = (fn) => leads.filter(fn).length;
  const waits = leads.filter((l) => l.actionedAt).map((l) => (new Date(l.actionedAt) - new Date(l.created)) / 3600e3).filter((h) => h >= 0).sort((a, b) => a - b);
  return {
    configured: true, from, to, oldest, warning: errors.length ? errors.join(' · ') : null,
    total: leads.length,
    byStatus: Object.fromEntries(STATUSES.map((x) => [x, count((l) => l.status === x)])),
    inFresha: count((l) => l.fresha && !l.fresha.existing), existingClients: count((l) => l.fresha?.existing),
    freshaValue: Math.round(leads.reduce((n, l) => n + (l.fresha && !l.fresha.existing ? l.fresha.total : 0), 0) * 100) / 100,
    medianHoursToAction: waits.length ? Math.round(waits[Math.floor(waits.length / 2)] * 10) / 10 : null,
    leads, fetchedAt: new Date().toISOString(),
  };
}

export async function setLeadStatus(env, me, body) {
  const id = String(body.id || '');
  const status = String(body.status || '');
  if (!/^\d{5,25}$/.test(id)) return { error: 'Which lead?' };
  if (!STATUSES.includes(status)) return { error: 'Unknown status' };
  await ensureStatus(env);
  const now = new Date().toISOString();
  // first_action_at is set the first time a lead moves off "new" and never changes after, so speed to contact stays true.
  await env.DB.prepare(`INSERT INTO lead_status (lead_id, status, first_action_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(lead_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, updated_by = excluded.updated_by,
    first_action_at = COALESCE(lead_status.first_action_at, excluded.first_action_at)`)
    .bind(id, status, status === 'new' ? null : now, now, me.email).run();
  return { ok: true, id, status };
}
