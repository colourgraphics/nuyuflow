// Reading Fresha CSV exports in the browser. Nothing here talks to the server.

// RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF, a byte-order mark,
// and comma, semicolon or tab separators (whichever the first line uses most).
export function parseCsv(text) {
  text = String(text || '').replace(/^﻿/, '');
  const firstLine = text.slice(0, text.search(/\r?\n/) >>> 0 || text.length);
  const sep = [',', ';', '\t'].map((s) => [s, firstLine.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

// Column guesses for the export's headings. The page lets you change any of them before importing.
export const FIELDS = [
  ['date', 'Sale date', true, ['sale date', 'date', 'paid date', 'payment date', 'created date', 'scheduled date', 'appointment date', 'date & time', 'time']],
  ['client', 'Client (name, email, phone or ID)', false, ['client email', 'client id', 'client mobile', 'client phone', 'client', 'client name', 'customer', 'customer name']],
  ['item', 'Item / service', true, ['item', 'item name', 'service', 'service name', 'product', 'description', 'name']],
  ['amount', 'Amount', true, ['total sales', 'gross total', 'total', 'gross sales', 'net total', 'amount', 'price', 'sales', 'paid', 'value']],
  ['source', 'Booking source / channel', false, ['booking source', 'source', 'channel', 'sales channel', 'booked via', 'referral source', 'how did you hear', 'referral']],
  ['ref', 'Sale / invoice reference', false, ['sale no', 'sale #', 'sale number', 'sale ref', 'invoice no', 'invoice #', 'invoice', 'ref', 'reference', 'ref #', 'appointment ref']],
];
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9#&]+/g, ' ').trim();

// Some exports start with a title or date-range line. The header is the first row (of the first 15) that names
// at least a date and an amount column.
export function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i].map(norm);
    const has = (names) => cells.some((c) => names.some((n) => c === n || c.startsWith(n + ' ') || c.endsWith(' ' + n)));
    if (has(FIELDS[0][3]) && has(FIELDS[3][3])) return i;
  }
  return 0;
}

export function guessMapping(headers) {
  const cells = headers.map(norm);
  const map = {};
  const used = new Set();
  for (const [key, , , names] of FIELDS) {
    let idx = -1;
    for (const n of names) {           // exact heading first, then a heading that starts or ends with the word
      idx = cells.findIndex((c, i) => !used.has(i) && c === n);
      if (idx < 0) idx = cells.findIndex((c, i) => !used.has(i) && (c.startsWith(n + ' ') || c.endsWith(' ' + n)));
      if (idx >= 0) break;
    }
    if (idx >= 0) { map[key] = idx; used.add(idx); }
  }
  return map;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const ok = (y, m, d) => (y > 1999 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
const yr = (y) => (Number(y) < 100 ? 2000 + Number(y) : Number(y));

// UK-style dates: 2026-12-02, 02/12/2026, 2/12/26, 02-12-2026, "2 Dec 2026", "Tue, 2 Dec 2026 14:30", "Dec 2, 2026".
export function parseDate(s) {
  s = String(s || '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return ok(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})\b/))) return ok(yr(m[3]), +m[2], +m[1]); // day first (UK)
  if ((m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{2,4})/))) return ok(yr(m[3]), MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)], +m[1]);
  if ((m = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2,4})/))) return ok(yr(m[3]), MONTHS[m[1].toLowerCase().slice(0, 3)], +m[2]);
  return null;
}

// "£1,234.50", "1234.5", "-£12", "(12.00)" → number. Blank → NaN.
export function parseAmount(s) {
  let t = String(s ?? '').trim();
  if (!t) return NaN;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t);
  t = t.replace(/[^0-9.,]/g, '');
  if (/,\d{2}$/.test(t) && !t.includes('.')) t = t.replace(',', '.'); // 12,50
  t = t.replace(/,/g, '');
  const n = parseFloat(t);
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
}

const SKIP_CLIENT = /^(walk[\s-]?in|walkin|unknown|guest|n\/a|-|none)$/i;
async function hashClient(v) {
  const t = String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t || SKIP_CLIENT.test(t)) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nuyu:' + t));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// Turn the file's rows into sales lines ready to send. Totals and summary rows (no date or no item) are dropped.
export async function toSales(rows, headerIdx, map) {
  const out = [];
  const dups = new Map();
  let skipped = 0;
  const cell = (r, k) => (map[k] != null && map[k] >= 0 ? r[map[k]] : '');
  for (const r of rows.slice(headerIdx + 1)) {
    const date = parseDate(cell(r, 'date'));
    const amount = parseAmount(cell(r, 'amount'));
    const item = String(cell(r, 'item') || '').trim();
    if (!date || !Number.isFinite(amount) || !item || /^(total|subtotal|grand total)/i.test(item)) { skipped++; continue; }
    const clientKey = await hashClient(cell(r, 'client'));
    const ref = String(cell(r, 'ref') || '').trim();
    const source = String(cell(r, 'source') || '').trim();
    const base = ref ? `ref:${ref}:${item}:${amount}` : `${date}|${clientKey}|${item}|${amount}`;
    const dup = (dups.get(base) || 0) + 1;
    dups.set(base, dup);
    out.push({ date, clientKey, item, amount, source, ref, dup });
  }
  return { sales: out, skipped };
}
