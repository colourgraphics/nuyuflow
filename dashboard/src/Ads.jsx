import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { get } from './api.js';
import { useTheme, chartColours } from './theme.jsx';
import { T, costTone, roasTone } from './targets.js';
import { gbp, gbp2, num, per, roas, shortDate, Kpi, Section, Note, Grid, tooltipStyle } from './ui.jsx';

// StatsFlow › Google Ads and › Facebook & Instagram. Same layout for both: live spend from the platform, its own
// lead and booking counts, and (where Fresha sales are tagged to that platform) the real revenue those ads brought in.
const CONFIG = {
  google: {
    title: 'Google Ads', endpoint: '/api/ads-costs', channel: 'google',
    setup: 'Google Ads isn\'t connected yet. Add the Google Ads secrets to the Worker (see the README), then reload.',
    resultsNote: 'Counts come from the Google Ads conversion actions, sorted by name: website enquiries are leads, "Book appointment" is a book click, '
      + 'the completed Fresha booking is a booking, and calls are calls. GA4 imports are listed but never added, so nothing counts twice. '
      + 'Secondary conversions are included.',
  },
  meta: {
    title: 'Facebook & Instagram', endpoint: '/api/meta-costs', channel: 'meta',
    setup: 'Facebook & Instagram isn\'t connected yet. Add the Meta System User token and ad account ID to the Worker (see the README), then reload.',
    resultsNote: 'Leads are Instant Form leads plus website Lead events (Meta\'s "lead" total). Book/call clicks are the custom pixel events '
      + '(BookConsultClick, CallClick), which Meta reports as one figure. Bookings are Schedule or Purchase events from Fresha\'s pixel, if it sends them.',
  },
};
const META_ACTIONS = {
  lead: 'Leads (all)', 'onsite_conversion.lead_grouped': 'Instant Form leads', 'offsite_conversion.fb_pixel_lead': 'Website Lead events', onsite_web_lead: 'Website leads',
  'offsite_conversion.fb_pixel_custom': 'Custom pixel events (book / call clicks)', link_click: 'Link clicks', landing_page_view: 'Landing page views',
  post_engagement: 'Post engagement', page_engagement: 'Page engagement', video_view: 'Video views', omni_purchase: 'Purchases', purchase: 'Purchases',
  'offsite_conversion.fb_pixel_purchase': 'Website purchases', schedule_total: 'Schedules (bookings)', schedule_website: 'Schedules on website',
  'offsite_conversion.fb_pixel_schedule': 'Website schedules',
};
// Same order as the Worker (meta.js): the first type present in each list is the one that's counted.
const META_COUNTED = [
  ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_web_lead'],
  ['schedule_total', 'schedule_website', 'offsite_conversion.fb_pixel_schedule', 'omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'],
  ['offsite_conversion.fb_pixel_custom'],
];
const BUCKET = { leads: ['Lead', 'violet'], calls: ['Call', 'teal'], bookClicks: ['Book click', 'blue'], bookings: ['Booking', 'green'], observe: ['Not counted', 'grey'] };
const AWARENESS = /engagement|awareness|traffic|reach|video|brand awareness/i;

export default function Ads({ kind, from, to, fresha }) {
  const cfg = CONFIG[kind];
  const { theme } = useTheme();
  const c = chartColours(theme);
  const [d, setD] = useState(null);
  useEffect(() => {
    setD(null);
    get(cfg.endpoint, { from, to }).then(setD).catch((e) => setD({ configured: true, error: String(e.message || e) }));
  }, [kind, from, to]);

  if (!d) return <div className="pf-card" style={{ color: 'var(--pf-mute)' }}>Loading {cfg.title}…</div>;
  if (!d.configured) return <Note>{cfg.setup}</Note>;
  if (d.error) return <Note tone="amber">{cfg.title} unavailable: {d.error}</Note>;

  const leads = (d.leads || 0) + (d.calls || 0);
  const ch = fresha?.channels?.find((x) => x.channel === cfg.channel);
  const rev = ch?.revenue || 0;
  const newClients = fresha?.newByChannel?.find((x) => x.key === cfg.channel)?.clients || 0;
  const platformValue = kind === 'google' ? d.conversionsValue : d.purchaseValue;
  const tip = tooltipStyle(c);
  const days = d.days || [];

  return (
    <div>
      {d.warning && <Note tone="amber">Some {cfg.title} data is missing: {d.warning}</Note>}
      <Grid>
        <Kpi title="Spend (ex VAT)" value={gbp(d.total)} sub={`${num(d.clicks)} clicks · ${per(d.total, d.clicks)} per click`} tone="grey" />
        <Kpi title={kind === 'google' ? 'Leads (enquiries + calls)' : 'Leads'} value={num(leads)}
          sub={leads ? `${per(d.total, leads)} per lead · target ${gbp(T.cpl)}` : 'no leads yet'} tone={costTone(d.total, leads, T.cpl)} />
        <Kpi title="Book clicks" value={num(d.bookClicks)} sub={d.bookClicks ? `${per(d.total, d.bookClicks)} each` : 'none tracked'} tone="blue" />
        <Kpi title="Bookings (platform-tracked)" value={num(d.bookings)}
          sub={d.bookings ? `${per(d.total, d.bookings)} per booking · target ${gbp(T.cpb)}` : 'none tracked yet'} tone={costTone(d.total, d.bookings, T.cpb)} />
        <Kpi title="Fresha revenue from these ads" value={fresha ? gbp(rev) : '—'}
          sub={fresha ? `real ROAS ${roas(rev, d.total)} · ${newClients} new clients` : 'upload Fresha sales'} tone={roasTone(rev, d.total)} />
        {kind === 'meta' && <Kpi title="Reach" value={num(d.reach)} sub={`${num(d.impressions)} impressions · CTR ${d.impressions ? (d.linkClicks / d.impressions * 100).toFixed(2) : 0}%`} tone="violet" />}
        {kind === 'google' && <Kpi title="Impressions" value={num(d.impressions)} sub={`CTR ${d.impressions ? (d.clicks / d.impressions * 100).toFixed(2) : 0}%`} tone="violet" />}
      </Grid>

      <Section title="Spend per day" note={kind === 'meta' ? 'Bars: spend. Line: leads.' : 'Bars: spend. Line: clicks.'}>
        {days.length === 0 ? <div style={{ color: 'var(--pf-mute)' }}>No spend in this period.</div> : (
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={c.grid} vertical={false} />
              <XAxis dataKey="date" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} minTickGap={30} tickFormatter={shortDate} />
              <YAxis yAxisId="l" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} tickFormatter={(v) => '£' + v} />
              <YAxis yAxisId="r" orientation="right" fontSize={12} stroke={c.axis} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip labelFormatter={shortDate} formatter={(v, n) => [n === 'Spend' ? gbp2(v) : num(v), n]} cursor={{ fill: c.grid }} {...tip} />
              <Legend formatter={(v) => <span style={{ color: c.ink, fontSize: 12 }}>{v}</span>} />
              <Bar yAxisId="l" dataKey="cost" name="Spend" fill={kind === 'meta' ? 'var(--pf-violet)' : 'var(--pf-blue)'} radius={[4, 4, 0, 0]} />
              <Line yAxisId="r" type="monotone" dataKey={kind === 'meta' ? 'leads' : 'clicks'} name={kind === 'meta' ? 'Leads' : 'Clicks'} stroke="var(--pf-orange)" strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </Section>

      <Section title="By campaign" note={`Spend is live from ${cfg.title} (ex VAT, refreshed every 10 minutes). Cost per lead is coloured against your ${gbp(T.cpl)} target. ${cfg.resultsNote}`}>
        <div className="pf-table-wrap">
          <table className="pf-table">
            <thead><tr><th>Campaign</th><th className="num">Spend</th><th className="num">Clicks</th><th className="num">CPC</th>
              <th className="num">Leads</th>{kind === 'google' && <th className="num">Calls</th>}<th className="num">Cost / lead</th>
              <th className="num">Book clicks</th><th className="num">Bookings</th><th className="num">Cost / booking</th></tr></thead>
            <tbody>
              {d.campaigns.length === 0 && <tr><td colSpan="10" style={{ color: 'var(--pf-soft)' }}>No campaigns with spend in this period</td></tr>}
              {d.campaigns.map((r) => {
                const l = (r.leads || 0) + (r.calls || 0);
                const st = String(r.status || '');
                return (
                  <tr key={r.id}>
                    <td>{r.name}{st && !/^(ENABLED|ACTIVE)$/.test(st) && <span className="pf-pill t-grey" style={{ marginLeft: 6 }}>{st.toLowerCase().replace(/_/g, ' ')}</span>}
                      {AWARENESS.test(r.name) && <span className="pf-pill t-teal" style={{ marginLeft: 6 }}>awareness</span>}</td>
                    <td className="num">{gbp2(r.cost)}</td><td className="num">{num(r.clicks)}</td><td className="num">{per(r.cost, r.clicks)}</td>
                    <td className="num">{num(r.leads)}</td>{kind === 'google' && <td className="num">{num(r.calls)}</td>}
                    <td className="num"><span className={'pf-pill t-' + costTone(r.cost, l, T.cpl)}>{l ? per(r.cost, l) : 'none'}</span></td>
                    <td className="num">{num(r.bookClicks)}</td><td className="num">{num(r.bookings)}</td>
                    <td className="num">{r.bookings ? <span className={'pf-pill t-' + costTone(r.cost, r.bookings, T.cpb)}>{per(r.cost, r.bookings)}</span> : '—'}</td>
                  </tr>
                );
              })}
              {d.campaigns.length > 1 && (
                <tr style={{ fontWeight: 600 }}><td>Total</td><td className="num">{gbp2(d.total)}</td><td className="num">{num(d.clicks)}</td><td className="num">{per(d.total, d.clicks)}</td>
                  <td className="num">{num(d.leads)}</td>{kind === 'google' && <td className="num">{num(d.calls)}</td>}<td className="num">{per(d.total, leads)}</td>
                  <td className="num">{num(d.bookClicks)}</td><td className="num">{num(d.bookings)}</td><td className="num">{per(d.total, d.bookings)}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={kind === 'google' ? 'Conversion actions' : 'Everything Meta reported'}
        note={kind === 'google'
          ? `Every conversion action that recorded something, and how StatsFlow counts it. "All" includes secondary conversions; "Primary" is what Google bids on. Platform value (the notional £30 / £10 values): ${gbp(platformValue)}.`
          : `Every action type Meta reported for these campaigns. Ticked ones feed the figures above; the rest overlap with them or are engagement. Meta's own booking value: ${gbp(platformValue)}.`}>
        <div className="pf-table-wrap" style={{ maxHeight: 380 }}>
          <table className="pf-table">
            <thead>{kind === 'google'
              ? <tr><th>Conversion action</th><th>Counted as</th><th className="num">All</th><th className="num">Primary</th></tr>
              : <tr><th>Action</th><th>Type</th><th className="num">Count</th><th>Counted</th></tr>}</thead>
            <tbody>
              {(d.actions || []).length === 0 && <tr><td colSpan="4" style={{ color: 'var(--pf-soft)' }}>No conversions recorded in this period</td></tr>}
              {kind === 'google' && d.actions.map((a) => (
                <tr key={a.name}><td>{a.name}</td><td><span className={'pf-pill t-' + BUCKET[a.bucket][1]}>{BUCKET[a.bucket][0]}</span></td>
                  <td className="num">{num(a.all)}</td><td className="num">{num(a.primary)}</td></tr>
              ))}
              {kind === 'meta' && d.actions.map((a) => {
                const label = META_ACTIONS[a.type] || a.type;
                const counted = META_COUNTED.some((list) => list.find((t) => d.actions.some((x) => x.type === t)) === a.type);
                return <tr key={a.type}><td>{label}</td><td style={{ color: 'var(--pf-mute)', fontSize: 12.5 }}>{a.type}</td><td className="num">{num(a.count)}</td><td>{counted ? '✓' : ''}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
