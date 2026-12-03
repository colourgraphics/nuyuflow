import React, { useState, useEffect, useCallback } from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { get, post } from './api.js';
import { useSession, can } from './session.js';
import { T, breakEven, roasTone, costTone } from './targets.js';
import { useTheme, chartColours } from './theme.jsx';
import { gbp, gbp2, num, per, roas, iso, shortDate, longDate, Kpi, Section, Note, Grid, tooltipStyle } from './ui.jsx';
import Ads from './Ads.jsx';
import Ga4 from './Ga4.jsx';
import Fresha from './Fresha.jsx';
import Leads from './Leads.jsx';

// NUYU StatsFlow. Spend and results come live from Google Ads and Meta; revenue comes from uploaded Fresha sales.
// "Platform" figures are what Google and Meta count. "Real" figures are Fresha sales tagged to an ad (see the Fresha tab).
const BURN_MIN = 50; // £ spent in the last 7 days with no leads, clicks to book or bookings before a campaign is flagged
const AWARENESS = /engagement|awareness|traffic|reach|video/i;
const PRESETS = [['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['12m', 'Last 12 months'], ['ytd', 'This year']];
const TABS = [['overview', 'Overview', 'stats'], ['google', 'Google Ads', 'stats'], ['meta', 'Facebook & Instagram', 'stats'], ['leads', 'Meta leads', 'leads'], ['ga4', 'Website (GA4)', 'stats'], ['fresha', 'Fresha sales', 'sales']];
const SRC = { google: ['Google Ads', 'blue'], meta: ['Facebook & Instagram', 'violet'], ads: ['Ads (not split)', 'teal'], none: ['No ad (organic, referral, walk-in…)', 'grey'] };

function presetRange(key) {
  const to = new Date();
  const from = new Date();
  if (key === '7d') from.setDate(to.getDate() - 7);
  else if (key === '30d') from.setDate(to.getDate() - 30);
  else if (key === '90d') from.setDate(to.getDate() - 90);
  else if (key === '12m') from.setFullYear(to.getFullYear() - 1);
  else if (key === 'ytd') { from.setMonth(0); from.setDate(1); }
  return { from: iso(from), to: iso(to), key };
}
const ok = (d) => d && d.configured && !d.error;

// Targets: gross margin (sets ROAS break-even), ROAS bands, and target cost per lead / per booking.
function Targets({ onChange }) {
  const me = useSession();
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState(null);
  const save = async () => {
    setErr(null);
    try { const r = await post('/api/stats/settings', edit); Object.assign(T, r); setEdit(null); onChange(); }
    catch (e) { setErr(e.message); }
  };
  const field = (k, label, unit) => (
    <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--pf-mute)' }}>{label}
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{unit === '£' && '£'}
        <input className="pf-input" type="number" step="0.1" style={{ width: 80 }} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />{unit !== '£' && unit}</span></label>
  );
  return (
    <Grid min={240}>
      <div className="pf-card">
        <div className="pf-label" style={{ display: 'flex', justifyContent: 'space-between' }}>Targets
          {me?.canChange && !edit && <button onClick={() => setEdit({ ...T })} style={{ font: 'inherit', fontSize: 12, border: 0, background: 'none', color: 'var(--pf-blue)', cursor: 'pointer', padding: 0 }}>Edit</button>}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <span className="pf-pill t-violet">Cost per lead {gbp(T.cpl)}</span><span className="pf-pill t-green">Cost per booking {gbp(T.cpb)}</span>
        </div>
      </div>
      <div className="pf-card">
        <div className="pf-label">ROAS break-even (at {T.gpm}% gross margin)</div>
        <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{breakEven().toFixed(1)}×</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          <span className="pf-pill t-amber">Okay {T.okay}×</span><span className="pf-pill t-green">Good {T.good}×</span><span className="pf-pill t-blue">Great {T.great}×+</span>
        </div>
      </div>
      {edit && (
        <div className="pf-card" style={{ gridColumn: '1 / -1', display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          {field('cpl', 'Cost per lead', '£')}{field('cpb', 'Cost per booking', '£')}{field('gpm', 'Gross margin', '%')}
          {field('okay', 'Okay ROAS', '×')}{field('good', 'Good ROAS', '×')}{field('great', 'Great ROAS', '×')}
          <span style={{ flex: 1 }} />
          {err && <span style={{ color: 'var(--pf-red)', fontSize: 13 }}>{err}</span>}
          <button className="pf-seg" onClick={() => setEdit(null)}>Cancel</button>
          <button className="pf-seg on" onClick={save}>Save targets</button>
        </div>
      )}
    </Grid>
  );
}

function Overview({ g, m, f, range, burners }) {
  const { theme } = useTheme();
  const c = chartColours(theme);
  const tip = tooltipStyle(c);
  const gs = ok(g) ? g : null, ms = ok(m) ? m : null;
  const spend = (gs?.total || 0) + (ms?.total || 0);
  const leads = (gs ? gs.leads + gs.calls : 0) + (ms?.leads || 0);
  const bookClicks = (gs?.bookClicks || 0) + (ms?.bookClicks || 0);
  const bookings = (gs?.bookings || 0) + (ms?.bookings || 0);
  const chRev = (k) => f?.channels?.find((x) => x.channel === k)?.revenue || 0;
  const newBy = (k) => f?.newByChannel?.find((x) => x.key === k);
  const adRev = chRev('google') + chRev('meta') + chRev('ads');
  const adNew = ['google', 'meta', 'ads'].reduce((n, k) => n + (newBy(k)?.clients || 0), 0);
  const stale = f?.coverage?.last && f.coverage.last < iso(new Date(Math.min(Date.now(), new Date(range.to + 'T12:00:00')) - 8 * 864e5));

  const rows = [
    ['google', 'Google Ads', gs, gs ? gs.leads + gs.calls : 0],
    ['meta', 'Facebook & Instagram', ms, ms?.leads || 0],
  ];
  const days = (() => {
    const map = new Map();
    const add = (date, k, v) => { const x = map.get(date) || { date, google: 0, meta: 0, revenue: 0 }; x[k] += v; map.set(date, x); };
    for (const d of gs?.days || []) add(d.date, 'google', d.cost);
    for (const d of ms?.days || []) add(d.date, 'meta', d.cost);
    for (const d of f?.days || []) add(d.date, 'revenue', d.revenue);
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  })();

  return (
    <div>
      {burners.filter((b) => !b.awareness).length > 0 && (
        <Note tone="red">
          <b>Money burners: {gbp(BURN_MIN)}+ spent in the last 7 days with no leads, book clicks or bookings</b>
          <div style={{ display: 'grid', gap: 2, marginTop: 6 }}>
            {burners.filter((b) => !b.awareness).map((b) => <div key={b.platform + b.name}>• <b>{b.platform}</b> · {b.name}: {gbp(b.cost)} spent, {num(b.clicks)} clicks, no results</div>)}
          </div>
          {burners.some((b) => b.awareness) && <div style={{ color: 'var(--pf-mute)', fontSize: 13, marginTop: 4 }}>
            Not flagged, as they're awareness campaigns: {burners.filter((b) => b.awareness).map((b) => `${b.name} (${gbp(b.cost)})`).join(', ')}.</div>}
        </Note>
      )}
      {g && !g.configured && m && !m.configured && <Note>Google Ads and Meta aren't connected yet, so spend and leads can't be shown. See the README for the secrets to add.</Note>}
      {g?.error && <Note tone="amber">Google Ads unavailable: {g.error}</Note>}
      {m?.error && <Note tone="amber">Facebook & Instagram unavailable: {m.error}</Note>}
      {f && !f.coverage?.n && <Note>No Fresha sales uploaded yet, so revenue and real ROAS can't be shown. Upload an export on the Fresha sales tab.</Note>}
      {stale && <Note tone="amber">Fresha sales only go up to {longDate(f.coverage.last)}. Upload the latest export so revenue and ROAS are complete.</Note>}

      <Grid>
        <Kpi title="Ad spend (ex VAT)" value={gbp(spend)} sub={`Google ${gbp(gs?.total)} · Meta ${gbp(ms?.total)}`} />
        <Kpi title="Leads (enquiries, forms, calls)" value={num(leads)} sub={leads ? `${per(spend, leads)} per lead · target ${gbp(T.cpl)}` : 'no leads yet'} tone={costTone(spend, leads, T.cpl)} />
        <Kpi title="Bookings (platform-tracked)" value={num(bookings)} sub={bookings ? `${per(spend, bookings)} each · ${num(bookClicks)} book clicks` : `${num(bookClicks)} book clicks`} tone={costTone(spend, bookings, T.cpb)} />
        <Kpi title={`Fresha revenue${f?.exVat ? ' (ex VAT)' : ''}`} value={f ? gbp(f.revenue) : '—'} sub={f ? `${num(f.newClients)} new clients · ${num(f.clients)} in total` : null} tone="blue" />
        <Kpi title="Real ROAS" value={roas(adRev, spend)} sub={f ? `${gbp(adRev)} Fresha revenue from ads` : 'needs Fresha sales'} tone={roasTone(adRev, spend)} />
        <Kpi title="Cost per new client from ads" value={adNew ? gbp2(spend / adNew) : '—'} sub={`${num(adNew)} new clients tagged to ads`} tone="violet" />
      </Grid>

      <Section title="By channel"
        note="Spend, leads and bookings are what Google and Meta count. Fresha revenue and new clients are real sales tagged to each platform (set on the Fresha sales tab). Real ROAS = Fresha revenue ÷ spend.">
        <div className="pf-table-wrap">
          <table className="pf-table">
            <thead><tr><th>Channel</th><th className="num">Spend</th><th className="num">Clicks</th><th className="num">Leads</th><th className="num">Cost / lead</th>
              <th className="num">Book clicks</th><th className="num">Bookings</th><th className="num">Cost / booking</th>
              <th className="num">Fresha revenue</th><th className="num">New clients</th><th className="num">Real ROAS</th></tr></thead>
            <tbody>
              {rows.map(([k, label, d, l]) => (
                <tr key={k}><td><span className={'pf-pill t-' + SRC[k][1]}>{label}</span>{!d && <span style={{ color: 'var(--pf-soft)', fontSize: 12, marginLeft: 6 }}>not connected</span>}</td>
                  <td className="num">{d ? gbp(d.total) : '—'}</td><td className="num">{d ? num(d.clicks) : '—'}</td><td className="num">{d ? num(l) : '—'}</td>
                  <td className="num">{d ? <span className={'pf-pill t-' + costTone(d.total, l, T.cpl)}>{per(d.total, l)}</span> : '—'}</td>
                  <td className="num">{d ? num(d.bookClicks) : '—'}</td><td className="num">{d ? num(d.bookings) : '—'}</td>
                  <td className="num">{d?.bookings ? <span className={'pf-pill t-' + costTone(d.total, d.bookings, T.cpb)}>{per(d.total, d.bookings)}</span> : '—'}</td>
                  <td className="num">{f ? gbp(chRev(k)) : '—'}</td><td className="num">{f ? num(newBy(k)?.clients) : '—'}</td>
                  <td className="num">{d && f ? <span className={'pf-pill t-' + roasTone(chRev(k), d.total)}>{roas(chRev(k), d.total)}</span> : '—'}</td></tr>
              ))}
              {chRev('ads') > 0 && <tr><td><span className="pf-pill t-teal">Ads (not split)</span></td><td colSpan="7" style={{ color: 'var(--pf-mute)', fontSize: 13 }}>Fresha sales tagged as ads without a platform</td>
                <td className="num">{gbp(chRev('ads'))}</td><td className="num">{num(newBy('ads')?.clients)}</td><td></td></tr>}
              <tr style={{ fontWeight: 600 }}><td>Total</td><td className="num">{gbp(spend)}</td><td className="num">{num((gs?.clicks || 0) + (ms?.clicks || 0))}</td>
                <td className="num">{num(leads)}</td><td className="num">{per(spend, leads)}</td><td className="num">{num(bookClicks)}</td><td className="num">{num(bookings)}</td>
                <td className="num">{per(spend, bookings)}</td><td className="num">{f ? gbp(adRev) : '—'}</td><td className="num">{f ? num(adNew) : '—'}</td>
                <td className="num"><span className={'pf-pill t-' + roasTone(adRev, spend)}>{roas(adRev, spend)}</span></td></tr>
            </tbody>
          </table>
        </div>
        {f && spend > 0 && <div style={{ fontSize: 13, color: 'var(--pf-mute)', marginTop: 10 }}>
          All Fresha revenue per £1 of ad spend: <b style={{ color: 'var(--pf-ink)' }}>{gbp2(f.revenue / spend)}</b> (ad spend is {(spend / (f.revenue || 1) * 100).toFixed(1)}% of revenue). This doesn't depend on tagging.</div>}
      </Section>

      <Section title="Spend and Fresha revenue per day" note="Bars: ad spend by platform. Line: all Fresha revenue (right axis).">
        {days.length === 0 ? <div style={{ color: 'var(--pf-mute)' }}>Nothing in this period yet.</div> : (
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={c.grid} vertical={false} />
              <XAxis dataKey="date" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} minTickGap={30} tickFormatter={shortDate} />
              <YAxis yAxisId="l" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} tickFormatter={(v) => '£' + v} />
              <YAxis yAxisId="r" orientation="right" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} tickFormatter={(v) => '£' + (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v)} />
              <Tooltip labelFormatter={shortDate} formatter={(v, n) => [gbp2(v), n]} cursor={{ fill: c.grid }} {...tip} />
              <Legend formatter={(v) => <span style={{ color: c.ink, fontSize: 12 }}>{v}</span>} />
              <Bar yAxisId="l" dataKey="google" name="Google spend" stackId="s" fill="var(--pf-blue)" />
              <Bar yAxisId="l" dataKey="meta" name="Meta spend" stackId="s" fill="var(--pf-violet)" radius={[4, 4, 0, 0]} />
              <Line yAxisId="r" type="monotone" dataKey="revenue" name="Fresha revenue" stroke="var(--pf-green)" strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </Section>

      {f?.newByChannel?.length > 0 && (
        <Section title="New clients by source: cost and value"
          note="Clients whose first-ever Fresha sale was in this period, by what brought them in. Value to date is everything they've spent since. 90-day value only counts clients who've been with you 90+ days. Payback = value to date ÷ cost per new client.">
          <div className="pf-table-wrap">
            <table className="pf-table">
              <thead><tr><th>Source</th><th className="num">New clients</th><th className="num">Spend</th><th className="num">Cost per new client</th>
                <th className="num">First visit</th><th className="num">Value to date</th><th className="num">90-day value</th><th className="num">Came back</th><th className="num">Payback</th></tr></thead>
              <tbody>
                {f.newByChannel.map((r) => {
                  const cost = r.key === 'google' ? gs?.total : r.key === 'meta' ? ms?.total : null;
                  const cac = cost != null && r.clients ? cost / r.clients : null;
                  const v = r.clients ? r.value / r.clients : 0;
                  return (
                    <tr key={r.key}><td><span className={'pf-pill t-' + (SRC[r.key] || SRC.none)[1]}>{(SRC[r.key] || SRC.none)[0]}</span></td>
                      <td className="num">{num(r.clients)}</td><td className="num">{cost != null ? gbp(cost) : '—'}</td><td className="num">{cac != null ? gbp2(cac) : '—'}</td>
                      <td className="num">{gbp2(r.first / r.clients)}</td><td className="num">{gbp2(v)}</td>
                      <td className="num" title={`${r.matured90} of ${r.clients} clients are 90+ days in`}>{r.matured90 ? gbp2(r.v90 / r.matured90) : '—'}</td>
                      <td className="num">{Math.round(r.repeaters / r.clients * 100)}%</td>
                      <td className="num">{cac ? <span className={'pf-pill t-' + (v / cac >= 3 ? 'green' : v / cac >= 1 ? 'amber' : 'red')}>{(v / cac).toFixed(1)}×</span> : '—'}</td></tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {f?.newByEntry?.length > 0 && (
        <Section title="New clients by entry treatment"
          note="What new clients came in for first (the biggest item on their first visit), and what they've spent since. Shows which treatments bring in clients who come back.">
          <div className="pf-table-wrap">
            <table className="pf-table">
              <thead><tr><th>Entry treatment</th><th className="num">New clients</th><th className="num">First visit</th><th className="num">Value to date</th>
                <th className="num">90-day value</th><th className="num">Came back</th></tr></thead>
              <tbody>
                {f.newByEntry.map((r) => (
                  <tr key={r.key}><td>{r.key}</td><td className="num">{num(r.clients)}</td><td className="num">{gbp2(r.first / r.clients)}</td>
                    <td className="num">{gbp2(r.value / r.clients)}</td><td className="num">{r.matured90 ? gbp2(r.v90 / r.matured90) : '—'}</td>
                    <td className="num">{Math.round(r.repeaters / r.clients * 100)}%</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </div>
  );
}

export default function App() {
  const me = useSession();
  const tabs = TABS.filter(([, , p]) => can(me, p) || (p === 'sales' && can(me, 'stats')));
  const [range, setRange] = useState(presetRange('30d'));
  const [tab, setTab] = useState(() => (tabs.find(([k]) => '#stats-' + k === location.hash) || tabs[0])[0]);
  const [g, setG] = useState(null);
  const [m, setM] = useState(null);
  const [f, setF] = useState(null);
  const [burners, setBurners] = useState([]);
  const [, setTargetsV] = useState(0);
  const stats = can(me, 'stats');

  useEffect(() => { get('/api/stats/settings').then((r) => { if (r && r.cpl) { Object.assign(T, r); setTargetsV((v) => v + 1); } }).catch(() => {}); }, []);
  const loadFresha = useCallback(() => { get('/api/fresha/summary', { from: range.from, to: range.to }).then(setF).catch(() => setF(null)); }, [range.from, range.to]);
  useEffect(() => {
    const p = { from: range.from, to: range.to };
    setG(null); setM(null);
    if (stats) {
      get('/api/ads-costs', p).then(setG).catch((e) => setG({ configured: true, error: String(e.message || e) }));
      get('/api/meta-costs', p).then(setM).catch((e) => setM({ configured: true, error: String(e.message || e) }));
    }
    loadFresha();
  }, [range.from, range.to, stats, loadFresha]);
  // Money burners: last 7 full days, any campaign that spent £50+ with no leads, calls, book clicks or bookings.
  useEffect(() => {
    if (!stats) return;
    const day = (n) => iso(new Date(Date.now() - n * 864e5));
    const w = { from: day(7), to: day(1) };
    Promise.all([get('/api/ads-costs', w).catch(() => null), get('/api/meta-costs', w).catch(() => null)]).then(([gw, mw]) => {
      const list = [];
      for (const [label, d] of [['Google', gw], ['Facebook', mw]]) {
        for (const cp of (ok(d) && d.campaigns) || []) {
          if (cp.cost < BURN_MIN || (cp.leads || 0) + (cp.calls || 0) + (cp.bookClicks || 0) + (cp.bookings || 0) > 0) continue;
          list.push({ platform: label, name: cp.name, cost: cp.cost, clicks: cp.clicks, awareness: AWARENESS.test(cp.name) });
        }
      }
      setBurners(list.sort((a, b) => a.awareness - b.awareness || b.cost - a.cost));
    });
  }, [stats]);

  const pick = (k) => { setTab(k); history.replaceState(null, '', k === 'overview' ? '#stats' : '#stats-' + k); };
  return (
    <div className="pf-page">
      <div className="pf-wrap">
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <h1 className="pf-h1">StatsFlow</h1>
            <div className="pf-sub">NUYU Laser &amp; Aesthetics · ads from Google and Meta, sales from Fresha</div>
            <div className="pf-tabs" style={{ marginBottom: 18 }}>
              {tabs.map(([k, label]) => <button key={k} className={'pf-seg' + (tab === k ? ' on' : '')} onClick={() => pick(k)}>{label}</button>)}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 18 }}>
            <div className="pf-tabs">
              {PRESETS.map(([k, lbl]) => <button key={k} className={'pf-seg' + (range.key === k ? ' on' : '')} onClick={() => setRange(presetRange(k))}>{lbl}</button>)}
            </div>
            <input className="pf-input" type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value, key: null }))} />
            <span style={{ color: 'var(--pf-soft)' }}>→</span>
            <input className="pf-input" type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value, key: null }))} />
          </div>
        </div>

        {['overview', 'google', 'meta'].includes(tab) && <Targets onChange={() => setTargetsV((v) => v + 1)} />}
        {tab === 'overview' && <Overview g={g} m={m} f={f} range={range} burners={burners} />}
        {(tab === 'google' || tab === 'meta') && <Ads kind={tab} from={range.from} to={range.to} fresha={f} />}
        {tab === 'leads' && <Leads from={range.from} to={range.to} />}
        {tab === 'ga4' && <Ga4 from={range.from} to={range.to} />}
        {tab === 'fresha' && <Fresha from={range.from} to={range.to} summary={f} reload={loadFresha} />}
      </div>
    </div>
  );
}
