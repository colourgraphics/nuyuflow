import React, { useState } from 'react';
import { useSession, can } from './session.js';
import { PRESETS, presetRange } from './App.jsx';
import Leads from './Leads.jsx';

// NU-Leads: every lead source in one place. Meta Instant Form leads for now; more sources can be added as tabs.
const TABS = [['meta', 'Meta leads']];

export default function LeadsApp() {
  const me = useSession();
  const [range, setRange] = useState(presetRange('30d'));
  const [tab, setTab] = useState(() => (TABS.find(([k]) => '#leads-' + k === location.hash) || TABS[0])[0]);
  const pick = (k) => { setTab(k); history.replaceState(null, '', '#leads-' + k); };
  if (!can(me, 'leads')) return null;
  return (
    <div className="pf-page">
      <div className="pf-wrap">
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <h1 className="pf-h1">NU-Leads</h1>
            <div className="pf-sub">NUYU Laser &amp; Aesthetics · every enquiry, who's followed it up, and who became a client</div>
            <div className="pf-tabs" style={{ marginBottom: 18 }}>
              {TABS.map(([k, label]) => <button key={k} className={'pf-seg' + (tab === k ? ' on' : '')} onClick={() => pick(k)}>{label}</button>)}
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
        {tab === 'meta' && <Leads from={range.from} to={range.to} />}
      </div>
    </div>
  );
}
