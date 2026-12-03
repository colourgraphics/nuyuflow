import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Users from './Users.jsx';
import { get } from './api.js';
import { SessionContext, can } from './session.js';
import { ThemeProvider, ThemeSwitch } from './theme.jsx';
import Logo from './Logo.jsx';

// NUYU StatsFlow: #stats (and #stats-google, -meta, -leads, -ga4, -fresha) and #users (admins). Shell copied from PrintFlow.
const LOGOUT = '/cdn-cgi/access/logout';
const Brand = ({ size = 18 }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
    <Logo height={Math.round(size * 1.6)} />
    <span style={{ fontWeight: 500, fontSize: size, color: 'var(--pf-mute)', borderLeft: '1px solid var(--pf-line, #ddd)', paddingLeft: 10 }}>StatsFlow</span>
  </span>
);

function Nav({ route, me }) {
  const items = [['#stats', 'StatsFlow']];
  if (me.isAdmin) items.push(['#users', 'Users']);
  return (
    <nav className="pf-nav">
      <a href="#stats" className="pf-brand" style={{ textDecoration: 'none' }}><Brand /></a>
      <div className="pf-navlinks" style={{ display: 'flex' }}>
        {items.map(([h, name]) => <a key={h} href={h} className={'pf-navlink' + (route === h ? ' on' : '')}>{name}</a>)}
      </div>
      <span className="pf-navright" style={{ display: 'flex' }}>
        <ThemeSwitch />
        <span className="pf-navuser">{me.name || me.email}</span>
        <a href={LOGOUT}>Sign out</a>
      </span>
    </nav>
  );
}

function Message({ title, children }) {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="pf-card" style={{ maxWidth: 460, padding: 28, textAlign: 'center' }}>
        <div style={{ marginBottom: 18 }}><Brand size={24} /></div>
        <h2 style={{ margin: '0 0 8px' }}>{title}</h2>
        <div style={{ color: 'var(--pf-mute)', lineHeight: 1.5 }}>{children}</div>
      </div>
    </div>
  );
}

function Root() {
  const [hash, setHash] = useState(window.location.hash);
  const [me, setMe] = useState(null);
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    get('/api/me').then(setMe).catch((e) => setProblem({ status: e.status, email: e.body?.email, message: e.message }));
  }, []);

  if (problem) {
    if (problem.status === 403) return (
      <Message title="No access yet">
        You're signed in as <b>{problem.email || 'this account'}</b>, but it hasn't been given access to NUYU StatsFlow. Ask James to add you.
        <div style={{ marginTop: 14 }}><a href={LOGOUT}>Sign in as someone else</a></div>
      </Message>
    );
    return <Message title="Can't load StatsFlow">{problem.message} <div style={{ marginTop: 14 }}><a href="" onClick={() => window.location.reload()}>Reload</a></div></Message>;
  }
  if (!me) return <Message title="Signing in…">One moment.</Message>;
  if (!me.isAdmin && !['stats', 'sales', 'leads'].some((p) => can(me, p))) return (
    <Message title="Nothing switched on">Your account exists but can't see anything yet. Ask James to choose what you can see.
      <div style={{ marginTop: 14 }}><a href={LOGOUT}>Sign out</a></div></Message>
  );
  const route = hash === '#users' && me.isAdmin ? '#users' : '#stats';
  return (
    <SessionContext.Provider value={me}>
      <Nav route={route} me={me} />
      {route === '#users' ? <Users /> : <App />}
    </SessionContext.Provider>
  );
}

createRoot(document.getElementById('root')).render(<ThemeProvider><Root /></ThemeProvider>);
