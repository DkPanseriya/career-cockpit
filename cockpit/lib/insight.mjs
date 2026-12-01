// Small read-only derivations for the page: how long a row has sat in its stage, and how far
// the search has got. Pure functions over what was already read; nothing here writes.
import { findState, standingChanges } from './careerops-read.mjs';

/**
 * The day each tracker row entered the status it has now: the last standing ledger change
 * into that state (undo lines taken out), else the tracker date. Map(row -> date or '').
 */
export function stageSince(rows, ledger, states) {
  const last = new Map();
  for (const e of standingChanges(ledger)) {
    const to = findState(states, e.to);
    if (to) last.set(e.row, { date: e.date, id: to.id });
  }
  const out = new Map();
  for (const r of rows) {
    const now = findState(states, r.status);
    const l = last.get(r.num);
    out.set(r.num, l && now && l.id === now.id ? l.date : r.date || '');
  }
  return out;
}

// The open path an application walks. Offer is terminal in career-ops but still a stage reached.
export const FUNNEL = [
  { id: 'applied', label: 'Applied' },
  { id: 'answered', label: 'Answered', states: ['responded', 'assessment', 'interview', 'offer', 'hired'] },
  { id: 'interview', label: 'Interview', states: ['interview', 'offer', 'hired'] },
  { id: 'offer', label: 'Offer', states: ['offer', 'hired'] },
];

/**
 * How many rows reached each stage of FUNNEL, from the status each row has now and every
 * standing ledger change. A row counts at Applied when it reached Applied or any later stage
 * (a rejection after an interview reached the interview). Returns
 * { stages: [{ id, label, n }], furthest: label or '' , total: rows }.
 */
export function reachedFunnel(rows, ledger, states) {
  const seen = new Map(rows.map((r) => [r.num, new Set()]));
  const note = (num, label) => { const s = findState(states, label); if (s && seen.has(num)) seen.get(num).add(s.id); };
  for (const r of rows) note(r.num, r.status);
  for (const e of standingChanges(ledger)) note(e.row, e.to);
  const order = states.map((s) => s.id);
  const appliedAt = order.indexOf('applied');
  const reachedApplied = (ids) => [...ids].some((id) => {
    if (['offer', 'hired'].includes(id)) return true;
    const st = states.find((s) => s.id === id);
    return st && !st.terminal && order.indexOf(id) >= appliedAt && appliedAt >= 0;
  });
  const stages = FUNNEL.map((f) => ({
    id: f.id, label: f.label,
    n: [...seen.values()].filter((ids) => (f.states ? f.states.some((x) => ids.has(x)) : reachedApplied(ids))).length,
  }));
  const furthest = [...stages].reverse().find((s) => s.n > 0)?.label || '';
  return { stages, furthest, total: rows.length };
}
