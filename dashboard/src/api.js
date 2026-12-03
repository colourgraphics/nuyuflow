// On stats.nuyuclinics.co.uk the API lives on the same address (/api), behind the same Cloudflare Access login,
// so no key is needed in the app. For local development (npm run dev) set VITE_API_BASE in .env.
const SAME_ORIGIN = /(^|\.)nuyuclinics\.co\.uk$/.test(window.location.hostname);
export const API_BASE = SAME_ORIGIN ? '' : (import.meta.env.VITE_API_BASE || '');

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || body?.error || ('API ' + status));
    this.status = status; this.body = body;
  }
}

async function call(path, init = {}, params) {
  const url = new URL(API_BASE + path, window.location.origin);
  Object.entries(params || {}).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
  const headers = { ...(init.headers || {}) };
  let res;
  try {
    res = await fetch(url, { ...init, headers, credentials: SAME_ORIGIN ? 'same-origin' : 'omit', redirect: 'manual' });
  } catch (e) {
    throw new ApiError(0, { error: 'network', message: 'Could not reach the NUYU Dashboard. Check your connection, or reload to sign in again.' });
  }
  // Access redirects to its login page when the session has expired.
  if (res.type === 'opaqueredirect' || res.status === 0) throw new ApiError(401, { error: 'signed-out', message: 'Your sign-in has expired. Reload the page to sign in again.' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body;
}

export const get = (path, params) => call(path, {}, params);
export const post = (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
export const del = (path, body) => call(path, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
