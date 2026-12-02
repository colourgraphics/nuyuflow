import React from 'react';

export const gbp = (n) => '£' + Number(n || 0).toLocaleString('en-GB', { maximumFractionDigits: 0 });
export const gbp2 = (n) => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (n) => Number(n || 0).toLocaleString('en-GB', { maximumFractionDigits: 1 });
export const roas = (rev, cost) => (cost > 0 ? (rev / cost).toFixed(1) + '×' : '—');
export const per = (cost, n) => (n > 0 ? gbp2(cost / n) : '—');
export const iso = (d) => d.toISOString().slice(0, 10);
export const shortDate = (v) => new Date(v + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const longDate = (v) => (v ? new Date(v + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function Kpi({ title, value, sub, tone }) {
  return (
    <div className="pf-card">
      <div className="pf-label">{title}</div>
      <div style={{ fontSize: 26, fontWeight: 700, marginTop: 6, letterSpacing: '-.01em' }}>{value}</div>
      {sub && <div style={{ marginTop: 6 }}><span className={'pf-pill t-' + (tone || 'grey')}>{sub}</span></div>}
    </div>
  );
}

export function Section({ title, note, children, style }) {
  return (
    <div className="pf-card" style={{ marginBottom: 16, ...style }}>
      <div style={{ fontWeight: 600, marginBottom: note ? 4 : 12 }}>{title}</div>
      {note && <div style={{ color: 'var(--pf-mute)', fontSize: 13, marginBottom: 10 }}>{note}</div>}
      {children}
    </div>
  );
}

export const Note = ({ tone = 'blue', children, style }) => (
  <div className="pf-note" style={{ background: `var(--pf-${tone}-soft)`, color: `var(--pf-${tone})`, marginBottom: 16, ...style }}>{children}</div>
);

export const Grid = ({ min = 220, children, style }) => (
  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill,minmax(min(100%, ${min}px),1fr))`, gap: 12, marginBottom: 16, ...style }}>{children}</div>
);

export const tooltipStyle = (c) => ({ contentStyle: { background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}`, borderRadius: 10, color: c.ink }, labelStyle: { color: c.ink }, itemStyle: { color: c.ink } });
