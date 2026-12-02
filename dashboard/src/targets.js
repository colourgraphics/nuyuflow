// NUYU StatsFlow targets, shared by every tab. Loaded from /api/stats/settings (editable on the page).
// Break-even ROAS = 1 ÷ gross profit margin: at 60% GPM you need £1.67 of revenue per £1 of ad spend to break even.
// cpl = target cost per lead (enquiry, form lead or call); cpb = target cost per booking.
export const T = { gpm: 60, okay: 3, good: 5, great: 8, cpl: 25, cpb: 60 };
export const breakEven = () => 100 / (T.gpm || 60);
// red = losing money · orange = profitable but below "Okay" · amber = Okay · green = Good · blue = Great
export const roasTone = (rev, cost) => {
  if (!cost) return 'grey';
  const r = rev / cost;
  return r < breakEven() ? 'red' : r < T.okay ? 'orange' : r < T.good ? 'amber' : r < T.great ? 'green' : 'blue';
};
// Cost per result against a target: green at or under target, amber up to 1.5× target, red above (or spend with no results).
export const costTone = (cost, results, target) => {
  if (!results) return cost >= 50 ? 'red' : 'grey';
  const c = cost / results;
  return c <= target ? 'green' : c <= target * 1.5 ? 'amber' : 'red';
};
