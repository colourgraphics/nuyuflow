import React, { useEffect, useState, useCallback } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { get, post } from './api.js';
import { useSession, can } from './session.js';
import { useTheme, chartColours } from './theme.jsx';
import { parseCsv, findHeader, guessMapping, toSales, FIELDS } from './csv.js';
import { gbp, gbp2, num, longDate, Kpi, Section, Note, Grid, tooltipStyle } from './ui.jsx';

// StatsFlow › Fresha sales: upload exports, choose how sales are matched to ads, and see revenue by treatment group.
const CHUNK = 2000;
const CH_LABEL = { google: 'Google Ads', meta: 'Facebook & Instagram', ads: 'Ads (not split)', none: 'No ad tag' };

function Upload({ onDone }) {
  const [file, setFile] = useState(null);     // { name, rows, header, map }
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);

  const read = async (f) => {
    setMsg(null); setPreview(null);
    const rows = parseCsv(await f.text());
    if (rows.length < 2) { setMsg({ tone: 'red', text: "That file doesn't look like a CSV export with rows in it." }); return; }
    const header = findHeader(rows);
    setFile({ name: f.name, rows, header, map: guessMapping(rows[header]) });
  };
  useEffect(() => {
    if (!file) return;
    let live = true;
    toSales(file.rows, file.header, file.map).then((r) => {
      if (!live) return;
      const dates = r.sales.map((s) => s.date).sort();
      setPreview({ ...r, first: dates[0], last: dates[dates.length - 1], total: r.sales.reduce((n, s) => n + s.amount, 0),
        clients: new Set(r.sales.map((s) => s.clientKey).filter(Boolean)).size, tagged: r.sales.filter((s) => s.source).length });
    });
    return () => { live = false; };
  }, [file]);

  const send = async () => {
    setBusy(0); setMsg(null);
    const importId = crypto.randomUUID();
    let imported = 0, skipped = preview.skipped;
    try {
      for (let i = 0; i < preview.sales.length; i += CHUNK) {
        setBusy(Math.round(i / preview.sales.length * 100));
        const r = await post('/api/fresha/import', { filename: file.name, importId, rows: preview.sales.slice(i, i + CHUNK) });
        imported += r.imported; skipped += r.skipped;
      }
      setMsg({ tone: 'green', text: `Imported ${num(imported)} sales lines from ${file.name}${skipped ? ` (${skipped} rows skipped: totals, blanks or no date)` : ''}. Sales already uploaded were updated, not doubled.` });
      setFile(null); setPreview(null); onDone();
    } catch (e) { setMsg({ tone: 'red', text: 'Upload failed: ' + e.message }); }
    setBusy(null);
  };

  const headers = file ? file.rows[file.header] : [];
  const missing = file ? FIELDS.filter(([k, , req]) => req && !(file.map[k] >= 0)).map(([, l]) => l) : [];
  return (
    <Section title="Upload a Fresha export"
      note="In Fresha, open Reports and export a sales report that lists each item sold, with its date, client, item and total, as CSV. Upload 12–24 months the first time, so new and returning clients are told apart correctly; after that, a weekly export is enough. Overlapping exports are fine.">
      <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files[0] && read(e.target.files[0])} />
      {msg && <Note tone={msg.tone} style={{ marginTop: 12, marginBottom: 0 }}>{msg.text}</Note>}
      {file && (
        <div style={{ marginTop: 14 }}>
          <div className="pf-label" style={{ marginBottom: 8 }}>Columns in {file.name}. Check each one; change any that are wrong.</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {FIELDS.map(([k, label, req]) => (
              <label key={k} style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--pf-mute)' }}>{label}{req ? ' *' : ''}
                <select className="pf-input" value={file.map[k] ?? -1} onChange={(e) => setFile({ ...file, map: { ...file.map, [k]: Number(e.target.value) } })}>
                  <option value={-1}>(none)</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--pf-mute)', marginTop: 8 }}>
            Clients are turned into a one-way code on this computer before anything is sent, so names, emails and phone numbers never leave your browser.
            Pick the client email or ID column if the export has one: it matches the same person more reliably than a name.</div>
          {missing.length > 0 && <Note tone="amber" style={{ marginTop: 12, marginBottom: 0 }}>Choose a column for: {missing.join(', ')}.</Note>}
          {preview && missing.length === 0 && (
            <>
              <Grid min={170} style={{ marginTop: 14 }}>
                <Kpi title="Sales lines" value={num(preview.sales.length)} sub={preview.skipped ? `${preview.skipped} rows skipped` : 'none skipped'} />
                <Kpi title="Dates" value={preview.first ? longDate(preview.first) : '—'} sub={preview.last ? `to ${longDate(preview.last)}` : null} />
                <Kpi title="Total" value={gbp(preview.total)} sub={`${num(preview.clients)} clients`} tone="blue" />
              </Grid>
              <div className="pf-table-wrap" style={{ maxHeight: 260 }}>
                <table className="pf-table">
                  <thead><tr><th>Date</th><th>Item</th><th className="num">Amount</th><th>Source</th><th>Client</th></tr></thead>
                  <tbody>{preview.sales.slice(0, 8).map((s, i) => (
                    <tr key={i}><td>{longDate(s.date)}</td><td>{s.item}</td><td className="num">{gbp2(s.amount)}</td><td>{s.source || '—'}</td>
                      <td style={{ color: 'var(--pf-mute)' }}>{s.clientKey ? 'coded' : 'none / walk-in'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
                <button className="pf-btn primary" disabled={busy != null || !preview.sales.length} onClick={send}>
                  {busy != null ? `Uploading… ${busy}%` : `Import ${num(preview.sales.length)} sales lines`}</button>
                <button className="pf-btn" disabled={busy != null} onClick={() => { setFile(null); setPreview(null); }}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </Section>
  );
}

function Matching({ onSaved }) {
  const me = useSession();
  const [s, setS] = useState(null);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { get('/api/fresha/settings').then(setS).catch(() => {}); }, []);
  if (!s) return null;
  const save = async () => {
    try { const r = await post('/api/fresha/settings', edit); setS(r); setEdit(null); setMsg(`Saved. ${r.retagged} sales lines re-tagged.`); onSaved(); }
    catch (e) { setMsg('Not saved: ' + e.message); }
  };
  const field = (k, label, hint) => (
    <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--pf-mute)' }}>{label}
      <input className="pf-input" style={{ width: 240 }} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} placeholder={hint} /></label>
  );
  return (
    <Section title="How sales are matched to ads"
      note="A sale counts as coming from an ad when its item name or booking source contains one of these words (comma separated, not case sensitive). The ads-only Fresha service is the reliable way to do this: put a word from below in its name, e.g. 'Underarms laser (Facebook offer)'.">
      {!edit ? (
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center', fontSize: 14 }}>
          <span><b>Google:</b> {s.googleMatch || '—'}</span><span><b>Facebook & Instagram:</b> {s.metaMatch || '—'}</span>
          <span><b>Any ad:</b> {s.adMatch || '—'}</span><span><b>Revenue:</b> {s.exVat ? 'ex VAT (÷ 1.2)' : 'as exported'}</span>
          {me?.canChange && <button className="pf-btn" onClick={() => setEdit({ ...s })}>Change</button>}
          {msg && <span style={{ color: 'var(--pf-mute)' }}>{msg}</span>}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {field('googleMatch', 'Google Ads', 'google')}{field('metaMatch', 'Facebook & Instagram', 'facebook, instagram, meta')}
          {field('adMatch', 'Any ad (platform unknown)', 'e.g. online offer')}
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, paddingBottom: 8 }}>
            <input type="checkbox" checked={!!edit.exVat} onChange={(e) => setEdit({ ...edit, exVat: e.target.checked })} /> Show revenue ex VAT (Fresha totals include 20% VAT)</label>
          <button className="pf-btn" onClick={() => setEdit(null)}>Cancel</button>
          <button className="pf-btn primary" onClick={save}>Save and re-tag</button>
        </div>
      )}
    </Section>
  );
}

export default function Fresha({ from, to, summary, reload }) {
  const me = useSession();
  const { theme } = useTheme();
  const c = chartColours(theme);
  const [imports, setImports] = useState(null);
  const loadImports = useCallback(() => { get('/api/fresha/imports').then(setImports).catch(() => setImports(null)); }, []);
  useEffect(() => { loadImports(); }, [loadImports]);
  const changed = () => { loadImports(); reload(); };
  const remove = async (i) => {
    if (!window.confirm(`Remove the ${num(i.live_rows)} sales lines that came from ${i.filename}?`)) return;
    await post('/api/fresha/delete', { id: i.id }).catch((e) => alert(e.message));
    changed();
  };
  const f = summary;
  const uploader = me?.canChange && can(me, 'sales');
  const tip = tooltipStyle(c);

  return (
    <div>
      {f && (
        <>
          <Grid>
            <Kpi title={`Revenue${f.exVat ? ' (ex VAT)' : ''}`} value={gbp(f.revenue)} sub={`${num(f.lines)} items sold`} tone="blue" />
            <Kpi title="Clients" value={num(f.clients)} sub={`${num(f.newClients)} new · ${num(f.returningClients)} returning`} tone="violet" />
            <Kpi title="Average spend per visit" value={f.visits ? gbp2(f.revenue / f.visits) : '—'} sub={`${num(f.visits)} visits`} />
            <Kpi title="Revenue tagged to ads" value={gbp(f.channels.reduce((n, x) => n + x.revenue, 0))}
              sub={f.revenue ? `${Math.round(f.channels.reduce((n, x) => n + x.revenue, 0) / f.revenue * 100)}% of revenue` : null} tone="teal" />
          </Grid>
          <Section title="Revenue by treatment group" note="Grouped from the item names. Consultations, patch tests and vouchers have their own groups.">
            {f.categories.length === 0 ? <div style={{ color: 'var(--pf-mute)' }}>No Fresha sales in this period.</div> : (
              <ResponsiveContainer width="100%" height={Math.max(180, f.categories.length * 34)}>
                <BarChart data={f.categories} layout="vertical" margin={{ top: 4, right: 20, bottom: 0, left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={c.grid} horizontal={false} />
                  <XAxis type="number" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} tickFormatter={(v) => gbp(v)} />
                  <YAxis type="category" dataKey="category" width={200} fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} />
                  <Tooltip formatter={(v) => [gbp(v), 'Revenue']} cursor={{ fill: c.grid }} {...tip} />
                  <Bar dataKey="revenue" fill={c.bar} radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </Section>
        </>
      )}

      {uploader && <Upload onDone={changed} />}
      <Matching onSaved={changed} />

      <Section title="Uploads" note={imports?.coverage?.n ? `Fresha sales held: ${num(imports.coverage.n)} lines, ${longDate(imports.coverage.first)} to ${longDate(imports.coverage.last)}.` : 'No Fresha sales uploaded yet.'}>
        <div className="pf-table-wrap">
          <table className="pf-table">
            <thead><tr><th>Uploaded</th><th>File</th><th>By</th><th>Dates</th><th className="num">Lines still from this file</th><th></th></tr></thead>
            <tbody>
              {!imports?.imports?.length && <tr><td colSpan="6" style={{ color: 'var(--pf-soft)' }}>Nothing yet</td></tr>}
              {imports?.imports?.map((i) => (
                <tr key={i.id}><td>{new Date(i.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{i.filename}</td><td style={{ color: 'var(--pf-mute)' }}>{i.by}</td><td>{longDate(i.first_date)} – {longDate(i.last_date)}</td>
                  <td className="num">{num(i.live_rows)}</td>
                  <td>{uploader && i.live_rows > 0 && <button className="pf-btn" style={{ fontSize: 12, padding: '3px 9px' }} onClick={() => remove(i)}>Remove</button>}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--pf-mute)', marginTop: 8 }}>When a later upload includes the same sales, they move to that upload, so an older file can show 0 lines.</div>
      </Section>
    </div>
  );
}
