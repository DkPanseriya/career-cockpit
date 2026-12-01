// The sends log (data/cockpit/sends.tsv) and the streak.
//
// Only what left the user's hands counts: an application, a first message to a person, a
// follow-up. Evaluating, tidying and status changes after the application earn nothing.
//
// Applications are found two ways, because career-ops has two ways of reaching Applied:
//   - set-status.mjs writes a line to data/status-log.tsv (dated, and undone by an undo line)
//   - import-tracker.mjs adds a row already Applied, with no ledger line at all
// So the log is reconciled against the ledger AND against a snapshot of the tracker the
// cockpit keeps (tracker-snapshot.json). One application per tracker row, ever: the key is
// job:<row>. An undo that puts a row back before Applied takes its application back.
import { addDays, weekStart } from './dates.mjs';
import { findState, standingChanges } from './careerops-read.mjs';
import { readRows, readSnapshot, updateRows, writeSnapshot } from './store.mjs';

export const DAILY_TARGET = 10;
export const DAY_COUNTS_AT = 5;
export const REST_DAYS_PER_WEEK = 1;
export const SEND_TYPES = ['application', 'message', 'followup'];

const clean = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ').trim();
const nextId = (rows) => String(rows.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1);

/** Add one send unless the same key and type is already logged. Returns the row, or null when it was there. */
export function logSend(dataRoot, { date, type, kind, key, label = '', source = 'cockpit' }) {
  if (!SEND_TYPES.includes(type)) throw new Error(`type must be one of ${SEND_TYPES.join(', ')}`);
  if (!key) throw new Error('a send needs a key');
  return updateRows(dataRoot, 'sends', (rows) => {
    if (rows.some((r) => r.key === key && r.type === type)) return null;
    const row = { id: nextId(rows), date, type, kind, key, label: clean(label), source };
    rows.push(row);
    return row;
  });
}

/** Take a send back (by key and type, optionally only one dated `onlyOn`). Returns how many went. */
export function removeSend(dataRoot, { key, type, onlyOn }) {
  return updateRows(dataRoot, 'sends', (rows) => {
    const before = rows.length;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].key === key && rows[i].type === type && (!onlyOn || rows[i].date === onlyOn)) rows.splice(i, 1);
    }
    return before - rows.length;
  });
}

export const readSends = (dataRoot) => readRows(dataRoot, 'sends');

/**
 * Pure part of the reconcile. `rows` = tracker rows, `ledger` = readStatusLog(), `states`,
 * `sends` = current log, `snapshot` = { rows: { num: status } } or null on the first run.
 * Returns { sends, snapshot, added, removed }.
 */
export function reconcileApplications({ rows, ledger, states, sends, snapshot, today }) {
  const out = sends.map((s) => ({ ...s }));
  const added = [];
  const removed = [];
  const order = (label) => { const s = findState(states, label); return s ? states.indexOf(s) : -1; };
  const applied = findState(states, 'applied');
  const appliedAt = applied ? states.indexOf(applied) : 1;
  const id = { n: out.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) };
  // The date each row reached Applied according to the ledger, after undo lines.
  const ledgerDay = new Map();
  for (const e of standingChanges(ledger)) if (findState(states, e.to) === applied) ledgerDay.set(e.row, e.date);
  const has = (num) => out.findIndex((s) => s.key === `job:${num}` && s.type === 'application');
  const seen = {};
  for (const r of rows) {
    seen[r.num] = r.status;
    const st = findState(states, r.status);
    const at = order(r.status);
    // Counted: the ledger says it reached Applied, or it sits at Applied or a later open stage.
    // An offer or a hire implies an application even though those states are terminal.
    const counted = ledgerDay.has(r.num) || (st && !st.terminal && at >= appliedAt) || ['offer', 'hired'].includes(st?.id);
    const i = has(r.num);
    if (counted && i < 0) {
      const prev = snapshot?.rows?.[r.num];
      // A row new to us (first run, or imported since) is dated by the tracker; a move seen now is today.
      const date = ledgerDay.get(r.num) || (prev === undefined ? r.date || today : today);
      const source = ledgerDay.has(r.num) ? 'ledger' : prev === undefined ? 'tracker' : 'snapshot';
      const s = { id: String(++id.n), date, type: 'application', kind: 'job', key: `job:${r.num}`, label: clean(`${r.company}: ${r.role}`), source };
      out.push(s);
      added.push(s);
    } else if (!counted && i >= 0 && st && !st.terminal && at >= 0 && at < appliedAt) {
      // Back before Applied (an undo, a misclick put right): the application is taken back.
      removed.push(out[i]);
      out.splice(i, 1);
    }
  }
  return { sends: out, snapshot: { rows: seen, at: today }, added, removed };
}

/** Bring sends.tsv up to date with the tracker and ledger, under the sends lock. Returns { added, removed }. */
export function syncApplications(dataRoot, { rows, ledger, states, today }) {
  return updateRows(dataRoot, 'sends', (sends) => {
    const held = readSnapshot(dataRoot);
    const res = reconcileApplications({ rows, ledger, states, sends, snapshot: held, today });
    sends.splice(0, sends.length, ...res.sends);
    // A read that changed nothing writes nothing (the page re-reads every 30 seconds).
    if (JSON.stringify(held) !== JSON.stringify(res.snapshot)) writeSnapshot(dataRoot, res.snapshot);
    return { added: res.added, removed: res.removed };
  });
}

/**
 * Numbers for the streak strip. A day counts at DAY_COUNTS_AT sends; going back from
 * yesterday, one day below that per week (Monday to Sunday) is a rest day and does not break
 * the streak; a second one does. Today never breaks it, the day is not over.
 */
export function sendsSummary(sends, today, { target = DAILY_TARGET, counts = DAY_COUNTS_AT, restPerWeek = REST_DAYS_PER_WEEK } = {}) {
  const perDay = new Map();
  for (const s of sends) if (SEND_TYPES.includes(s.type)) perDay.set(s.date, (perDay.get(s.date) || 0) + 1);
  const on = (d) => perDay.get(d) || 0;
  let streak = on(today) >= counts ? 1 : 0;
  const rested = new Map();
  const oldest = sends.reduce((m, s) => (s.date && s.date < m ? s.date : m), today);
  for (let d = addDays(today, -1); d >= oldest; d = addDays(d, -1)) {
    if (on(d) >= counts) { streak++; continue; }
    const wk = weekStart(d);
    if ((rested.get(wk) || 0) >= restPerWeek) break;
    rested.set(wk, (rested.get(wk) || 0) + 1);
  }
  const sum = (from, n) => Array.from({ length: n }, (_, i) => on(addDays(from, i))).reduce((a, b) => a + b, 0);
  const count = (t) => sends.filter((s) => s.type === t).length;
  const wk = weekStart(today);
  const thisWeek = (t) => sends.filter((s) => s.type === t && s.date >= wk && s.date <= addDays(wk, 6)).length;
  return {
    today: on(today), target, counts, streak,
    restLeft: Math.max(0, restPerWeek - (rested.get(weekStart(today)) || 0)),
    week: sum(weekStart(today), 7),
    lastWeek: sum(addDays(weekStart(today), -7), 7),
    // Last week up to the same weekday: the fair comparison while this week is still running.
    lastWeekToDate: sum(addDays(wk, -7), Array.from({ length: 7 }, (_, i) => addDays(wk, i)).indexOf(today) + 1),
    days: Array.from({ length: 28 }, (_, i) => { const date = addDays(today, i - 27); return { date, n: on(date) }; }),
    totals: { applications: count('application'), messages: count('message'), followups: count('followup') },
    weekByType: { applications: thisWeek('application'), messages: thisWeek('message'), followups: thisWeek('followup') },
  };
}

/** The day each tracker row was applied to, from the log: Map(row -> date). */
export function appliedDays(sends) {
  return new Map(sends.filter((s) => s.type === 'application' && /^job:\d+$/.test(s.key)).map((s) => [Number(s.key.slice(4)), s.date]));
}
