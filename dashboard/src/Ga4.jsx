import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { get } from './api.js';
import { useTheme, chartColours } from './theme.jsx';

// StatsFlow › Website (GA4): traffic and enquiry behaviour from Google Analytics 4 (copied from PrintFlow, adapted for NUYU).
// Key events = generate_lead, book_click, call_click and the Fresha purchase. Fresha (other tab) is the source of truth for revenue.
const num = (n) => Number(n || 0).toLocaleString('en-GB');
const pct = (n, d = 1) => (Number.isFinite(n) ? (n * 100).toFixed(d) + '%' : '—');
const conv = (r) => (r.sessions ? r.keyEvents / r.sessions : NaN);
const STEP = { session_start: 'Visited', book_click: 'Clicked to book', call_click: 'Clicked to call', email_click: 'Clicked to email', generate_lead: 'Sent an enquiry', purchase: 'Booked on Fresha' };

function Kpi({ title, value, sub, tone }) {
  return (
    <div className="pf-card">
      <div className="pf-label">{title}</div>
      <div style={{ fontSize: 26, fontWeight: 700, marginTop: 6, letterSpacing: '-.01em' }}>{value}</div>
      {sub && <div style={{ marginTop: 6 }}><span className={'pf-pill t-' + (tone || 'grey')}>{sub}</span></div>}
    </div>
  );
}
const Card = ({ title, note, children, style }) => (
  <div className="pf-card" style={{ marginBottom: 16, ...style }}>
    <div style={{ fontWeight: 600, marginBottom: note ? 4 : 12 }}>{title}</div>
    {note && <div style={{ color: 'var(--pf-mute)', fontSize: 13, marginBottom: 10 }}>{note}</div>}
    {children}
  </div>
);

// One table shape for channels, sources, pages, devices and AI referrals.
function TrafficTable({ rows, dim, label, total, empty }) {
  if (!rows?.length) return <div style={{ color: 'var(--pf-mute)', padding: 8 }}>{empty || 'No data for this period.'}</div>;
  return (
    <div className="pf-table-wrap" style={{ maxHeight: 460 }}>
      <table className="pf-table">
        <thead><tr><th>{label}</th><th className="num">Sessions</th><th className="num">Share</th><th className="num">Users</th>
          <th className="num">Engaged</th><th className="num">Key events</th><th className="num">Key event rate</th><th className="num">Fresha bookings</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[dim]}>
              <td style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r[dim]}>{r[dim] || '(not set)'}</td>
              <td className="num">{num(r.sessions)}</td><td className="num">{total ? pct(r.sessions / total) : '—'}</td>
              <td className="num">{num(r.totalUsers)}</td><td className="num">{pct(r.engagementRate, 0)}</td>
              <td className="num">{num(r.keyEvents)}</td>
              <td className="num"><span className={'pf-pill t-' + (conv(r) >= 0.05 ? 'green' : conv(r) >= 0.02 ? 'amber' : r.sessions >= 50 ? 'red' : 'grey')}>{pct(conv(r), 1)}</span></td>
              <td className="num" style={{ color: 'var(--pf-mute)' }}>{num(r.ecommercePurchases)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Ga4({ from, to }) {
  const { theme } = useTheme();
  const c = chartColours(theme);
  const [d, setD] = useState(null);
  useEffect(() => {
    setD(null);
    get('/api/ga4', { from, to }).then(setD).catch((e) => setD({ configured: true, error: String(e.message || e) }));
  }, [from, to]);

  if (!d) return <div className="pf-card" style={{ color: 'var(--pf-mute)' }}>Loading Google Analytics…</div>;
  if (!d.configured) return <div className="pf-note" style={{ background: 'var(--pf-blue-soft)', color: 'var(--pf-blue)' }}>Google Analytics (GA4) isn't connected yet.</div>;
  if (d.error) return <div className="pf-note" style={{ background: 'var(--pf-amber-soft)', color: 'var(--pf-amber)' }}>Google Analytics unavailable: {d.error}</div>;

  const t = d.totals || {};
  const total = t.sessions || 0;
  const aiSessions = (d.ai || []).reduce((n, r) => n + r.sessions, 0);
  const aiBuys = (d.ai || []).reduce((n, r) => n + r.keyEvents, 0);
  const funnel = d.funnel;
  const top = funnel[0]?.users || 0;
  const tip = { contentStyle: { background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}`, borderRadius: 10, color: c.ink }, labelStyle: { color: c.ink }, itemStyle: { color: c.ink } };

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%, 260px),1fr))', gap: 12, marginBottom: 16 }}>
        <Kpi title="Website visits (sessions)" value={num(total)} sub={`${num(t.totalUsers)} people · ${num(t.newUsers)} new`} tone="blue" />
        <Kpi title="Key event rate" value={pct(conv(t), 1)} sub={`${num(t.keyEvents)} key events · ${num(t.ecommercePurchases)} Fresha bookings`} tone={conv(t) >= 0.05 ? 'green' : 'amber'} />
        <Kpi title="Engagement rate" value={pct(t.engagementRate, 0)} sub={`avg visit ${Math.round((t.averageSessionDuration || 0) / 60)}m ${Math.round((t.averageSessionDuration || 0) % 60)}s`} tone="teal" />
        <Kpi title="AI chatbot visits" value={num(aiSessions)} sub={`${num(aiBuys)} key events · ${pct(total ? aiSessions / total : NaN)} of visits`} tone="violet" />
      </div>

      <Card title="Visits per day">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={d.days} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={c.grid} vertical={false} />
            <XAxis dataKey="date" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} minTickGap={40}
              tickFormatter={(v) => new Date(v + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} />
            <YAxis fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} />
            <Tooltip formatter={(v, name) => [num(v), name]} labelFormatter={(v) => new Date(v + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} {...tip} />
            <Line type="monotone" dataKey="sessions" name="Sessions" stroke={c.line} strokeWidth={2.5} dot={false} />
            <Line type="monotone" dataKey="keyEvents" name="Key events" stroke="var(--pf-green)" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Where visitors come from (channels)"
        note="GA4's channel grouping. Key event rate = key events (enquiries, book and call clicks, Fresha bookings) ÷ visits: green 5%+, amber 2%+, red below that (for channels with 50+ visits). GA4 only sees visitors who accept cookies, so its counts run low.">
        <TrafficTable rows={d.channels} dim="sessionDefaultChannelGroup" label="Channel" total={total} />
      </Card>

      <Card title="What visitors did" note="People who did each thing, against everyone who visited. Bookings on Fresha come from the Fresha stream in the same GA4 property.">
        <div style={{ display: 'grid', gap: 8 }}>
          {funnel.map((f, i) => {
            const prev = i ? top : null;
            return (
              <div key={f.step} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 170px', gap: 12, alignItems: 'center' }}>
                <div style={{ fontSize: 14 }}>{STEP[f.step] || f.step}</div>
                <div style={{ background: 'var(--pf-grey-soft)', borderRadius: 8, height: 26, overflow: 'hidden' }}>
                  <div style={{ width: (top ? Math.max(1, f.users / top * 100) : 0) + '%', height: '100%', background: f.step === 'purchase' ? 'var(--pf-green)' : 'var(--pf-blue)', borderRadius: 8 }} />
                </div>
                <div style={{ fontSize: 13, textAlign: 'right' }}>
                  <b>{num(f.users)}</b>{prev ? <span style={{ color: 'var(--pf-mute)' }}> · {pct(f.users / prev, 0)} of visitors</span> : ''}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Landing pages" note="The first page of each visit, top 25 by visits. Useful for choosing where ads point and which pages need work.">
        <TrafficTable rows={d.pages} dim="landingPage" label="Landing page" total={total} />
      </Card>

      <div>
        <Card title="Devices"><TrafficTable rows={d.devices} dim="deviceCategory" label="Device" total={total} /></Card>
        <Card title="AI chatbot referrals" note="Visits from ChatGPT, Gemini, Perplexity, Copilot, Claude and similar.">
          <TrafficTable rows={d.ai} dim="sessionSource" label="Source" total={total} empty="No visits from AI chatbots in this period." />
        </Card>
      </div>

      <Card title="Top sources (source / medium)" note="Top 25. Paid ads should show as google / cpc and facebook or instagram / paid; anything else with a paid medium is worth checking.">
        <TrafficTable rows={d.sources} dim="sessionSourceMedium" label="Source / medium" total={total} />
      </Card>
    </div>
  );
}
