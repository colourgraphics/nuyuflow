// NUYU StatsFlow sign-in and permissions (copied from PrintFlow).
//
// Cloudflare Access sits in front of stats.nuyuclinics.co.uk (app and /api). Every request that reaches the Worker
// through Access carries a signed token (Cf-Access-Jwt-Assertion). We check that token's signature against
// Cloudflare's published keys, so the email in it can be trusted. That email is then looked up in the users table.
//
// Vars/secrets: ACCESS_TEAM_DOMAIN (e.g. https://thebigprintco.cloudflareaccess.com), ACCESS_AUD (Application
// Audience tag), ADMIN_EMAILS (comma list, always admin). There is no shared API key: every request needs an Access login.

export const PAGES = ['stats', 'sales', 'leads']; // stats = ads, website and summary figures · sales = Fresha sales and revenue (and uploading them) · leads = Meta leads with contact details

// ---------- Access token check ----------
const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlToJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

let certCache = { at: 0, keys: [] };
async function accessKeys(env) {
  if (Date.now() - certCache.at < 60 * 60 * 1000 && certCache.keys.length) return certCache.keys;
  const res = await fetch(`${env.ACCESS_TEAM_DOMAIN.replace(/\/$/, '')}/cdn-cgi/access/certs`);
  const j = await res.json();
  certCache = { at: Date.now(), keys: j.keys || [] };
  return certCache.keys;
}

function readToken(request) {
  const h = request.headers.get('cf-access-jwt-assertion');
  if (h) return h;
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

export async function verifyAccess(request, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const token = readToken(request);
  if (!token) return null;
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return null;
  const header = b64urlToJson(h);
  const payload = b64urlToJson(p);
  const now = Math.floor(Date.now() / 1000);
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(env.ACCESS_AUD)) return null;
  if (payload.exp && payload.exp < now) return null;
  if (payload.iss && payload.iss.replace(/\/$/, '') !== env.ACCESS_TEAM_DOMAIN.replace(/\/$/, '')) return null;
  const jwk = (await accessKeys(env)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok || !payload.email) return null;
  return String(payload.email).toLowerCase();
}

// ---------- Users table ----------
let tableReady = false;
async function ensureTable(env) {
  if (tableReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (
    email TEXT PRIMARY KEY, name TEXT, pages TEXT, can_change INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0,
    created_at TEXT, updated_at TEXT)`).run();
  tableReady = true;
}

const admins = (env) => String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

function shapeUser(row, env) {
  const isAdmin = !!row.is_admin || admins(env).includes(row.email);
  const pages = isAdmin ? [...PAGES] : String(row.pages || '').split(',').filter((p) => PAGES.includes(p));
  return { email: row.email, name: row.name || '', pages, canChange: isAdmin || !!row.can_change, isAdmin };
}

// Returns { user } or { status, error }.
export async function authenticate(request, env) {
  const email = await verifyAccess(request, env).catch(() => null);
  if (email) {
    await ensureTable(env);
    const row = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    if (row) return { user: shapeUser(row, env) };
    if (admins(env).includes(email)) return { user: shapeUser({ email, is_admin: 1 }, env) };
    return { status: 403, error: 'not-set-up', email };
  }
  return { status: 401, error: 'unauthorized' };
}

// ---------- What each API path needs ----------
const RULES = [
  [/^\/api\/me$/, { any: true }],
  [/^\/api\/users/, { admin: true }],
  [/^\/api\/admin\//, { admin: true }],
  [/^\/api\/fresha\/(import|delete)$/, { pages: ['sales'], change: true }],
  [/^\/api\/fresha\//, { pages: ['sales', 'stats'] }],
  [/^\/api\/meta-leads\/status$/, { pages: ['leads'] }], // anyone who sees leads can mark follow-up
  [/^\/api\/meta-leads$/, { pages: ['leads'] }],
  [/^\/api\/stats\/settings$/, { pages: ['stats', 'sales'] }],
  [/^\/api\//, { pages: ['stats'] }], // ads-costs, meta-costs, ga4
]

export function allowed(user, path) {
  const rule = (RULES.find(([re]) => re.test(path)) || [null, { admin: true }])[1];
  if (rule.any) return true;
  if (user.isAdmin) return true;
  if (rule.admin) return false;
  if (rule.change && !user.canChange) return false;
  return rule.pages.some((p) => user.pages.includes(p));
}

// ---------- /api/users (admin only) ----------
const cleanEmail = (e) => String(e || '').trim().toLowerCase();

export async function usersApi(request, env, me) {
  await ensureTable(env);
  const now = new Date().toISOString();
  if (request.method === 'GET') {
    const rows = (await env.DB.prepare('SELECT * FROM users ORDER BY email').all()).results;
    const list = rows.map((r) => ({ ...shapeUser(r, env), adminByConfig: admins(env).includes(r.email), createdAt: r.created_at }));
    for (const a of admins(env)) if (!list.some((u) => u.email === a)) list.unshift({ ...shapeUser({ email: a, is_admin: 1 }, env), adminByConfig: true });
    return { users: list };
  }
  const body = await request.json().catch(() => ({}));
  const email = cleanEmail(body.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'A valid email is required' };
  if (request.method === 'POST') {
    const pages = (Array.isArray(body.pages) ? body.pages : []).filter((p) => PAGES.includes(p)).join(',');
    await env.DB.prepare(`INSERT INTO users (email, name, pages, can_change, is_admin, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(email) DO UPDATE SET name=excluded.name, pages=excluded.pages, can_change=excluded.can_change,
          is_admin=excluded.is_admin, updated_at=excluded.updated_at`)
      .bind(email, String(body.name || '').slice(0, 80), pages, body.canChange ? 1 : 0, body.isAdmin ? 1 : 0, now, now).run();
    return { ok: true };
  }
  if (request.method === 'DELETE') {
    if (email === me.email) return { error: "You can't remove yourself" };
    if (admins(env).includes(email)) return { error: 'This admin is set in the Worker settings (ADMIN_EMAILS) and cannot be removed here' };
    await env.DB.prepare('DELETE FROM users WHERE email = ?').bind(email).run();
    return { ok: true };
  }
  return { error: 'Method not allowed' };
}
