// Fresha sales for NUYU StatsFlow. Fresha has no public API, so sales come in as CSV exports uploaded on the
// "Fresha sales" tab. The browser reads the file, maps its columns and turns each client into a one-way code
// (SHA-256), so client names, emails and phone numbers never reach this Worker or the database.
//
// POST /api/fresha/import    { filename, rows: [{ date, clientKey, item, amount, source, ref }] }  -> adds/updates sales
// POST /api/fresha/delete    { id }                                                               -> removes one upload
// GET  /api/fresha/imports                                                                        -> upload history
// GET  /api/fresha/summary?from=&to=                                                              -> revenue, clients, entry treatments, ad-tagged sales
// GET|POST /api/fresha/settings                                                                   -> how sales are matched to ads, VAT
//
// Re-uploading a file, or exports that overlap, never double counts: each sale's id comes from its Fresha
// reference, or (if there is none) from its date, client, item and amount.

const DEFAULTS = { googleMatch: 'google', metaMatch: 'facebook, instagram, meta', adMatch: '', exVat: false };
const MAX_ROWS = 5000; // per request; the page sends bigger files in parts
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const money = (n) => Math.round(Number(n || 0) * 100) / 100;

let ready = false;
export async function ensure(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS sales (id TEXT PRIMARY KEY, sold_at TEXT, client_key TEXT, item TEXT, category TEXT,
      amount REAL, source TEXT, channel TEXT, import_id TEXT)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sold_at)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sales_client ON sales(client_key, sold_at)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sales_import ON sales(import_id)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS imports (id TEXT PRIMARY KEY, at TEXT, by TEXT, filename TEXT, rows INTEGER,
      first_date TEXT, last_date TEXT)`),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT, updated_by TEXT)'),
  ]);
  ready = true;
}

// ---------- Treatment groups ----------
// Order matters: the first match wins (e.g. "fat dissolving" is Body, not Injectables).
const GROUPS = [
  ['Consultations & patch tests', /consult|patch test/],
  ['Vouchers', /voucher|gift card|gift cert/],
  ['Body & wellness', /coolsculpt|emsculpt|fat dissolv|lemon bottle|aqualyx|\biv\b|iv drip|drip|vitamin|b12/],
  ['Injectables & aesthetics', /filler|bioremodel|lip|anti.?wrinkle|botox|toxin|bocouture|azzalure|booster|profhilo|polynucleotide|sculptra|plla|thread|pdo|meso|microsclero|bio.?filler/],
  ['Semi-permanent make-up', /semi.?permanent|microblad|brow|pmu|liner|blush/],
  ['Laser', /laser|hair removal|tattoo|pigment|vein|co2|fractional|ipl|carbon|resurfac/],
  ['Skin', /hydra|facial|microneedl|peel|microderm|prp|prf|milia|cryo|dermaplan|skin|acne/],
];
export const category = (item) => {
  const s = String(item || '').toLowerCase();
  for (const [name, re] of GROUPS) if (re.test(s)) return name;
  return 'Other & products';
};

// ---------- Settings ----------
const words = (s) => String(s || '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean);
function channelOf(item, source, st) {
  const t = `${item || ''} ${source || ''}`.toLowerCase();
  if (words(st.googleMatch).some((w) => t.includes(w))) return 'google';
  if (words(st.metaMatch).some((w) => t.includes(w))) return 'meta';
  if (words(st.adMatch).some((w) => t.includes(w))) return 'ads';
  return null;
}

export async function loadSettings(env) {
  await ensure(env);
  const row = await env.DB.prepare("SELECT value, updated_at, updated_by FROM app_settings WHERE key = 'fresha'").first();
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}), updatedAt: row?.updated_at || null, updatedBy: row?.updated_by || null };
}

// Saving re-tags every stored sale with the new matching rules.
export async function saveSettings(env, me, body) {
  await ensure(env);
  const clean = (v) => String(v || '').slice(0, 300);
  const st = { googleMatch: clean(body.googleMatch), metaMatch: clean(body.metaMatch), adMatch: clean(body.adMatch), exVat: !!body.exVat };
  await env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at, updated_by) VALUES ('fresha', ?, ?, ?)")
    .bind(JSON.stringify(st), new Date().toISOString(), me.email).run();
  const all = (await env.DB.prepare('SELECT id, item, source, channel FROM sales').all()).results;
  const changes = all.map((r) => ({ id: r.id, ch: channelOf(r.item, r.source, st), was: r.channel })).filter((r) => r.ch !== r.was);
  for (let i = 0; i < changes.length; i += 50) {
    await env.DB.batch(changes.slice(i, i + 50).map((r) => env.DB.prepare('UPDATE sales SET channel = ? WHERE id = ?').bind(r.ch, r.id)));
  }
  return { ok: true, ...st, retagged: changes.length };
}

// ---------- Import ----------
async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function importSales(env, me, body) {
  await ensure(env);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) return { error: 'No rows to import' };
  if (rows.length > MAX_ROWS) return { error: `Send at most ${MAX_ROWS} rows at a time` };
  const st = await loadSettings(env);
  const importId = /^[a-z0-9-]{8,40}$/.test(body.importId || '') ? body.importId : crypto.randomUUID();
  const seen = new Map();
  const clean = [];
  let skipped = 0;
  for (const r of rows) {
    const amount = Number(r.amount);
    if (!isDate(r.date) || !Number.isFinite(amount) || !String(r.item || '').trim()) { skipped++; continue; }
    const clientKey = /^[a-f0-9]{16,64}$/.test(r.clientKey || '') ? r.clientKey : null;
    const item = String(r.item).trim().slice(0, 200);
    const source = String(r.source || '').trim().slice(0, 120);
    const base = r.ref ? `ref:${String(r.ref).trim()}:${item}:${amount}` : `${r.date}|${clientKey}|${item}|${amount}`;
    // Two identical lines in one export (same client, item and price, same day) stay two sales. The page numbers repeats
    // across the whole file (dup), so a file sent in parts gets the same ids as one sent whole.
    const n = Number.isInteger(r.dup) && r.dup > 0 ? r.dup : (seen.get(base) || 0) + 1;
    seen.set(base, n);
    clean.push({ id: await sha(base + '#' + n), date: r.date, clientKey, item, amount: money(amount), source, channel: channelOf(item, source, st), category: category(item) });
  }
  for (let i = 0; i < clean.length; i += 50) {
    await env.DB.batch(clean.slice(i, i + 50).map((r) => env.DB.prepare(
      'INSERT OR REPLACE INTO sales (id, sold_at, client_key, item, category, amount, source, channel, import_id) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(r.id, r.date, r.clientKey, r.item, r.category, r.amount, r.source, r.channel, importId)));
  }
  const dates = clean.map((r) => r.date).sort();
  const prev = await env.DB.prepare('SELECT rows, first_date, last_date FROM imports WHERE id = ?').bind(importId).first();
  const first = [prev?.first_date, dates[0]].filter(Boolean).sort()[0] || null;
  const last = [prev?.last_date, dates[dates.length - 1]].filter(Boolean).sort().pop() || null;
  await env.DB.prepare('INSERT OR REPLACE INTO imports (id, at, by, filename, rows, first_date, last_date) VALUES (?,?,?,?,?,?,?)')
    .bind(importId, new Date().toISOString(), me.email, String(body.filename || 'upload.csv').slice(0, 120), (prev?.rows || 0) + clean.length, first, last).run();
  return { ok: true, importId, imported: clean.length, skipped };
}

export async function listImports(env) {
  await ensure(env);
  const rows = (await env.DB.prepare(`SELECT i.*, (SELECT COUNT(*) FROM sales s WHERE s.import_id = i.id) AS live_rows
    FROM imports i ORDER BY at DESC LIMIT 50`).all()).results;
  const cov = await env.DB.prepare('SELECT MIN(sold_at) AS first, MAX(sold_at) AS last, COUNT(*) AS n FROM sales').first();
  return { imports: rows, coverage: cov };
}

export async function deleteImport(env, body) {
  await ensure(env);
  if (!body.id) return { error: 'Which upload?' };
  const r = await env.DB.prepare('DELETE FROM sales WHERE import_id = ?').bind(body.id).run();
  await env.DB.prepare('DELETE FROM imports WHERE id = ?').bind(body.id).run();
  return { ok: true, removed: r.meta?.changes ?? null };
}

// ---------- Summary ----------
export async function summary(env, params) {
  await ensure(env);
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(params.get('from')) ? params.get('from') : today;
  const to = isDate(params.get('to')) ? params.get('to') : today;
  const st = await loadSettings(env);
  const k = st.exVat ? 1 / 1.2 : 1;
  const m = (n) => money(Number(n || 0) * k);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const FIRSTS = 'WITH firsts AS (SELECT client_key, MIN(sold_at) AS first_at FROM sales WHERE client_key IS NOT NULL GROUP BY client_key)';

  const [tot, byCat, byCh, days, firstDay, values, cov] = await env.DB.batch([
    q(`SELECT SUM(amount) AS revenue, COUNT(*) AS lines, COUNT(DISTINCT client_key) AS clients,
        COUNT(DISTINCT client_key || sold_at) AS visits FROM sales WHERE sold_at BETWEEN ? AND ?`, from, to),
    q(`SELECT category, SUM(amount) AS revenue, COUNT(*) AS lines, COUNT(DISTINCT client_key) AS clients
        FROM sales WHERE sold_at BETWEEN ? AND ? GROUP BY category ORDER BY revenue DESC`, from, to),
    q(`SELECT channel, SUM(amount) AS revenue, COUNT(*) AS lines, COUNT(DISTINCT client_key) AS clients
        FROM sales WHERE sold_at BETWEEN ? AND ? AND channel IS NOT NULL GROUP BY channel`, from, to),
    q(`SELECT sold_at AS date, SUM(amount) AS revenue FROM sales WHERE sold_at BETWEEN ? AND ? GROUP BY sold_at ORDER BY sold_at`, from, to),
    q(`${FIRSTS} SELECT s.client_key, s.category, s.channel, s.amount FROM sales s JOIN firsts f
        ON s.client_key = f.client_key AND s.sold_at = f.first_at WHERE f.first_at BETWEEN ? AND ?`, from, to),
    q(`${FIRSTS} SELECT s.client_key, SUM(s.amount) AS value, COUNT(DISTINCT s.sold_at) AS visits,
        SUM(CASE WHEN s.sold_at <= date(f.first_at, '+90 days') THEN s.amount ELSE 0 END) AS v90,
        MAX(CASE WHEN date(f.first_at, '+90 days') <= date('now') THEN 1 ELSE 0 END) AS matured90
        FROM sales s JOIN firsts f ON s.client_key = f.client_key WHERE f.first_at BETWEEN ? AND ? GROUP BY s.client_key`, from, to),
    q('SELECT MIN(sold_at) AS first, MAX(sold_at) AS last, COUNT(*) AS n FROM sales'),
  ]);

  // Each new client's first visit: entry treatment = the biggest item that day; ad channel = any ad-tagged line that day.
  const entry = new Map();
  for (const r of firstDay.results) {
    const e = entry.get(r.client_key) || { category: r.category, top: -Infinity, channel: null, first: 0 };
    if (r.amount > e.top) { e.top = r.amount; e.category = r.category; }
    if (r.channel && !e.channel) e.channel = r.channel;
    e.first += r.amount;
    entry.set(r.client_key, e);
  }
  const vals = new Map(values.results.map((r) => [r.client_key, r]));
  const group = (keyOf) => {
    const g = new Map();
    for (const [ck, e] of entry) {
      const v = vals.get(ck) || {};
      const key = keyOf(e);
      const x = g.get(key) || { key, clients: 0, first: 0, value: 0, repeaters: 0, v90: 0, matured90: 0 };
      x.clients++; x.first += e.first; x.value += v.value || 0;
      if ((v.visits || 0) > 1) x.repeaters++;
      if (v.matured90) { x.matured90++; x.v90 += v.v90 || 0; }
      g.set(key, x);
    }
    return [...g.values()].map((x) => ({ ...x, first: m(x.first), value: m(x.value), v90: m(x.v90) })).sort((a, b) => b.clients - a.clients);
  };
  const t = tot.results[0] || {};
  const newClients = entry.size;
  return {
    from, to, exVat: st.exVat,
    revenue: m(t.revenue), lines: t.lines || 0, clients: t.clients || 0, visits: t.visits || 0,
    newClients, returningClients: Math.max(0, (t.clients || 0) - newClients),
    categories: byCat.results.map((r) => ({ ...r, revenue: m(r.revenue) })),
    channels: byCh.results.map((r) => ({ ...r, revenue: m(r.revenue) })),
    newByEntry: group((e) => e.category),
    newByChannel: group((e) => e.channel || 'none'),
    days: days.results.map((r) => ({ date: r.date, revenue: m(r.revenue) })),
    coverage: cov.results[0] || {},
  };
}
