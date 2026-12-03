import React, { useEffect, useMemo, useState } from 'react';
import { get, post } from './api.js';
import { gbp, num, longDate, Kpi, Section, Note, Grid } from './ui.jsx';

// StatsFlow › Meta leads: every Instant Form lead from Facebook & Instagram, live from Meta, with a follow-up status
// the team sets here and a check against Fresha sales. Contact details are shown, never stored.
const STATUS = {
  new: ['New', 'red'], contacted: ['Contacted', 'amber'], booked: ['Booked', 'green'],
  no_answer: ['No answer', 'orange'], not_interested: ['Not interested', 'grey'],
};
const when = (iso) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function ago(iso) {
  const h = (Date.now() - new Date(iso)) / 3600e3;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
}
const hours = (h) => (h == null ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`);

function Setup({ error }) {
  return (
    <Note tone="amber">
      <b>Meta leads can't be read yet.</b>
      <div style={{ marginTop: 6 }}>{error}</div>
      <ol style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
        <li>In the NUYU Stats app (developers.facebook.com), add the <b>Capture &amp; manage ad leads with Marketing API</b> use case.</li>
        <li>In Business Settings › System users › your system user › <b>Assign assets › Pages</b>: NUYU's Facebook Page, with ads and leads access.</li>
        <li>Under <b>Integrations › Leads access</b> for that Page, make sure the system user and the NUYU Stats app are allowed.</li>
        <li>Generate a new token with <b>ads_read, leads_retrieval, pages_show_list, pages_read_engagement, pages_manage_ads</b>, never expiring, and save it with <code>npx wrangler secret put META_ACCESS_TOKEN</code>.</li>
      </ol>
    </Note>
  );
}

export default function Leads({ from, to }) {
  const [d, setD] = useState(null);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(null);
  useEffect(() => {
    setD(null);
    get('/api/meta-leads', { from, to }).then(setD).catch((e) => setD({ configured: true, error: String(e.message || e) }));
  }, [from, to]);

  const list = useMemo(() => {
    if (!d?.leads) return [];
    const s = q.trim().toLowerCase();
    return d.leads.filter((l) => (filter === 'all' || l.status === filter)
      && (!s || [l.name, l.email, l.phone, l.campaign, l.ad].some((x) => String(x || '').toLowerCase().includes(s))));
  }, [d, filter, q]);

  if (!d) return <div className="pf-card" style={{ color: 'var(--pf-mute)' }}>Loading leads from Meta…</div>;
  if (!d.configured) return <Note>Facebook &amp; Instagram isn't connected yet. Add the Meta token and ad account ID to the Worker (see the README).</Note>;
  if (d.error) return <Setup error={d.error} />;

  const setStatus = async (lead, status) => {
    const before = { ...lead };
    setSaving(lead.id);
    setD((x) => ({ ...x, leads: x.leads.map((l) => (l.id === lead.id ? { ...l, status, actionedAt: l.actionedAt || (status !== 'new' ? new Date().toISOString() : null) } : l)) }));
    try { await post('/api/meta-leads/status', { id: lead.id, status }); }
    catch (e) {
      alert('Not saved: ' + e.message);
      setD((x) => ({ ...x, leads: x.leads.map((l) => (l.id === lead.id ? before : l)) }));
    }
    setSaving(null);
  };
  const counts = d.leads.reduce((m, l) => ({ ...m, [l.status]: (m[l.status] || 0) + 1 }), {});
  const waiting = d.leads.filter((l) => l.status === 'new');
  const oldestWait = waiting.length ? waiting[waiting.length - 1] : null;

  return (
    <div>
      {d.warning && <Note tone="amber">Some leads may be missing: {d.warning}</Note>}
      {from < d.oldest && <Note>Meta only keeps leads for 90 days, so this list starts on {longDate(d.oldest)}.</Note>}
      <Grid>
        <Kpi title="Leads" value={num(d.total)} sub={`${longDate(d.from)} – ${longDate(d.to)}`} />
        <Kpi title="Not followed up yet" value={num(counts.new || 0)} sub={oldestWait ? `oldest ${ago(oldestWait.created)}` : 'all followed up'} tone={counts.new ? 'red' : 'green'} />
        <Kpi title="Time to first follow-up" value={hours(d.medianHoursToAction)} sub="median, form to first status" tone={d.medianHoursToAction != null && d.medianHoursToAction <= 1 ? 'green' : 'amber'} />
        <Kpi title="Marked booked" value={num(counts.booked || 0)} sub={d.total ? `${Math.round((counts.booked || 0) / d.total * 100)}% of leads` : null} tone="green" />
        <Kpi title="New Fresha clients" value={num(d.inFresha)} sub={`${gbp(d.freshaValue)} since · ${num(d.existingClients)} existing`} tone="blue" />
      </Grid>

      <Section title="Leads"
        note="Newest first. Set the status as you follow each one up; it saves straight away and is shared with everyone who can see this tab. Fresha shows a match when the lead's email matches a Fresha client (only if your Fresha upload used the client email column).">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <div className="pf-tabs">
            <button className={'pf-seg' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>All {d.total}</button>
            {Object.entries(STATUS).map(([k, [label]]) => (
              <button key={k} className={'pf-seg' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>{label} {counts[k] || 0}</button>
            ))}
          </div>
          <input className="pf-input" placeholder="Search name, phone, email, campaign" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
        </div>
        <div className="pf-table-wrap" style={{ maxHeight: 680 }}>
          <table className="pf-table">
            <thead><tr><th>Received</th><th>Name</th><th>Phone</th><th>Email</th><th>Campaign / ad</th><th>Answers</th><th>Fresha</th><th>Status</th></tr></thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan="8" style={{ color: 'var(--pf-soft)' }}>{d.total ? 'No leads match' : 'No leads in this period'}</td></tr>}
              {list.map((l) => (
                <tr key={l.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{when(l.created)}<div style={{ fontSize: 12, color: 'var(--pf-mute)' }}>{ago(l.created)}
                    {l.platform && <span className={'pf-pill t-' + (l.platform === 'ig' ? 'violet' : 'blue')} style={{ marginLeft: 6 }}>{l.platform === 'ig' ? 'Instagram' : 'Facebook'}</span>}</div></td>
                  <td style={{ fontWeight: 600 }}>{l.name || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{l.phone ? <a href={'tel:' + l.phone.replace(/\s/g, '')}>{l.phone}</a> : '—'}</td>
                  <td>{l.email ? <a href={'mailto:' + l.email}>{l.email}</a> : '—'}</td>
                  <td style={{ fontSize: 12.5 }}>{l.campaign || '—'}<div style={{ color: 'var(--pf-mute)' }}>{l.ad}</div></td>
                  <td style={{ fontSize: 12.5, maxWidth: 280 }}>{l.answers.length ? l.answers.map((a, i) => <div key={i}><span style={{ color: 'var(--pf-mute)' }}>{a.q}:</span> {a.a}</div>) : '—'}</td>
                  <td style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{!l.fresha ? <span style={{ color: 'var(--pf-soft)' }}>No match</span>
                    : l.fresha.existing ? <span className="pf-pill t-grey" title={`Client since ${longDate(l.fresha.first)}`}>Existing client</span>
                      : <span className="pf-pill t-green" title={`${l.fresha.visits} visits, last ${longDate(l.fresha.last)}`}>Client since {longDate(l.fresha.first)} · {gbp(l.fresha.total)}</span>}</td>
                  <td>
                    <select className="pf-input" value={l.status} disabled={saving === l.id} onChange={(e) => setStatus(l, e.target.value)}
                      style={{ color: `var(--pf-${STATUS[l.status][1]})`, fontWeight: 600 }}>
                      {Object.entries(STATUS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                    {l.updatedBy && l.status !== 'new' && <div style={{ fontSize: 11.5, color: 'var(--pf-soft)', marginTop: 2 }}>{l.updatedBy.split('@')[0]}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
