import React, { useEffect, useState } from 'react';
import { get, post, del } from './api.js';
import { useSession } from './session.js';

const PAGE_NAMES = [['stats', 'NU-Stats: ads & website'], ['sales', 'NU-Stats: Fresha sales'], ['leads', 'NU-Leads (names & contact details)']];
const card = { background: 'var(--pf-card)', border: '1px solid var(--pf-line)', borderRadius: 14, padding: 16, boxShadow: 'var(--pf-shadow)' };
const label = { color: 'var(--pf-mute)', fontSize: 12, fontWeight: 500 };
const field = { font: 'inherit', fontSize: 14, color: 'var(--pf-ink)', background: 'var(--pf-card)', border: '1px solid var(--pf-field)', borderRadius: 10, padding: '7px 10px' };
const btn = { padding: '6px 12px', borderRadius: 10, border: '1px solid var(--pf-field)', background: 'var(--pf-card)', color: 'var(--pf-ink)', cursor: 'pointer', font: '600 13px Inter, system-ui, sans-serif' };
const primary = { ...btn, background: 'var(--pf-blue)', color: '#fff', borderColor: 'var(--pf-blue)' };
const danger = { ...btn, background: 'var(--pf-red)', color: '#fff', borderColor: 'var(--pf-red)' };
const td = { padding: '10px 12px', borderTop: '1px solid var(--pf-line)', fontSize: 14, verticalAlign: 'middle' };
const blank = { email: '', name: '', pages: ['stats'], canChange: false, isAdmin: false };

function UserForm({ initial, onSave, onCancel, saving, isNew }) {
  const [u, setU] = useState(initial);
  const togglePage = (p) => setU((x) => ({ ...x, pages: x.pages.includes(p) ? x.pages.filter((y) => y !== p) : [...x.pages, p] }));
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-end' }}>
      <label><div style={label}>Email</div>
        <input value={u.email} disabled={!isNew} onChange={(e) => setU({ ...u, email: e.target.value })} placeholder="name@nuyuclinics.co.uk" style={{ ...field, marginTop: 4, width: 240, display: 'block' }} /></label>
      <label><div style={label}>Name</div>
        <input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} placeholder="e.g. Sophie" style={{ ...field, marginTop: 4, width: 160, display: 'block' }} /></label>
      <div><div style={label}>Can see</div>
        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          {PAGE_NAMES.map(([k, n]) => <label key={k} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input type="checkbox" disabled={u.isAdmin} checked={u.isAdmin || u.pages.includes(k)} onChange={() => togglePage(k)} /> {n}</label>)}
        </div></div>
      <label style={{ display: 'flex', gap: 4, alignItems: 'center', paddingBottom: 6 }}>
        <input type="checkbox" disabled={u.isAdmin} checked={u.isAdmin || u.canChange} onChange={(e) => setU({ ...u, canChange: e.target.checked })} /> Can upload sales and change settings</label>
      <label style={{ display: 'flex', gap: 4, alignItems: 'center', paddingBottom: 6 }}>
        <input type="checkbox" checked={u.isAdmin} onChange={(e) => setU({ ...u, isAdmin: e.target.checked })} /> Admin (everything + Users)</label>
      <button style={primary} disabled={saving || !u.email} onClick={() => onSave(u)}>{saving ? 'Saving…' : isNew ? 'Add user' : 'Save'}</button>
      {onCancel && <button style={btn} onClick={onCancel}>Cancel</button>}
    </div>
  );
}

export default function Users() {
  const me = useSession();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // email being edited
  const [removing, setRemoving] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const load = () => get('/api/users').then((d) => setUsers(d.users)).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const save = async (u) => {
    setSaving(true); setError(null);
    try {
      const r = await post('/api/users', u);
      if (r.error) throw new Error(r.error);
      setEditing(null); setFormKey((k) => k + 1); await load();
    } catch (e) { setError(e.message); }
    setSaving(false);
  };
  const remove = async (email) => {
    setError(null);
    try { const r = await del('/api/users', { email }); if (r.error) throw new Error(r.error); setRemoving(null); await load(); }
    catch (e) { setError(e.message); }
  };

  if (!me?.isAdmin) return <div style={{ padding: 24 }}>Only admins can manage users.</div>;

  return (
    <div className="pf-page">
      <div className="pf-wrap">
        <h1 className="pf-h1">Users</h1>
        <div className="pf-sub">
          Who can use the NUYU Dashboard and what they can see. People sign in with their email address (a code is emailed to them).
        </div>

        <div style={{ ...card, marginBottom: 16 }}>
          <div style={{ ...label, marginBottom: 10 }}>Add a user</div>
          <UserForm key={formKey} initial={blank} onSave={save} saving={saving} isNew />
        </div>

        {error && <div className="pf-note" style={{ background: 'var(--pf-red-soft)', color: 'var(--pf-red)', marginBottom: 16 }}>Error: {error}</div>}

        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--pf-mute)', fontSize: 12.5, background: 'var(--pf-head)' }}>
              <th style={td}>Email</th><th style={td}>Name</th><th style={td}>Can see</th><th style={td}>Can change</th><th style={td}>Admin</th><th style={td}></th></tr></thead>
            <tbody>
              {!users && <tr><td style={td} colSpan="6">Loading…</td></tr>}
              {(users || []).map((u) => editing === u.email ? (
                <tr key={u.email}><td style={td} colSpan="6">
                  <UserForm initial={{ email: u.email, name: u.name, pages: u.pages, canChange: u.canChange, isAdmin: u.isAdmin }}
                    onSave={save} onCancel={() => setEditing(null)} saving={saving} />
                </td></tr>
              ) : (
                <tr key={u.email}>
                  <td style={td}>{u.email}{u.email === me.email && <span style={{ color: 'var(--pf-mute)' }}> (you)</span>}</td>
                  <td style={td}>{u.name}</td>
                  <td style={td}>{u.isAdmin ? 'Everything' : PAGE_NAMES.filter(([k]) => u.pages.includes(k)).map(([, n]) => n).join(', ') || <span style={{ color: 'var(--pf-red)' }}>Nothing</span>}</td>
                  <td style={td}>{u.canChange ? '✓' : '—'}</td>
                  <td style={td}>{u.isAdmin ? (u.adminByConfig ? '✓ (set in Worker)' : '✓') : '—'}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {!u.adminByConfig && <button style={btn} onClick={() => setEditing(u.email)}>Edit</button>}{' '}
                    {!u.adminByConfig && u.email !== me.email && (removing === u.email
                      ? <><button style={danger} onClick={() => remove(u.email)}>Confirm remove</button> <button style={btn} onClick={() => setRemoving(null)}>Cancel</button></>
                      : <button style={btn} onClick={() => setRemoving(u.email)}>Remove</button>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
