// Undo for the cockpit's own writes. Before an action, the rows it may touch are copied; after
// it, the sends it added are noted. Undo puts the rows back as they were and takes those sends
// out. A status change in career-ops' tracker is undone by career-ops' own script instead (the
// server records which rows it moved). Pure over the files; the server keeps the entries.
import { readRows, updateRows } from './store.mjs';
import { appNoteMatches } from './appnotes.mjs';
import { removeSend, readSends } from './sends.mjs';

// How a row is found again: people and events by id, an application's notes by number, company and role.
const MATCH = {
  people: (r, id) => String(r.id) === String(id),
  events: (r, id) => String(r.id) === String(id),
  appnotes: (r, id) => appNoteMatches(r, id),
  leads: (r, id) => String(r.item) === String(id),
};

/** Copy of the row `id` in `table` (people, events, appnotes), or null when it does not exist. */
export function snapshot(dataRoot, table, id) {
  const m = MATCH[table];
  if (!m) throw new Error(`no undo for ${table}`);
  const r = readRows(dataRoot, table).find((x) => m(x, id));
  return r ? { ...r } : null;
}

/** Put a row back as it was: `before` null removes a row the action created. */
export function restoreRow(dataRoot, table, id, before) {
  const m = MATCH[table];
  return updateRows(dataRoot, table, (rows) => {
    const i = rows.findIndex((x) => m(x, id));
    if (before === null) { if (i >= 0) rows.splice(i, 1); return null; }
    if (i >= 0) rows[i] = { ...before }; else rows.push({ ...before });
    return before;
  });
}

/**
 * Run `fn` and return { result, entry } where entry records what to put back: the rows named
 * in `touch` ([table, id] pairs) and the sends added meanwhile.
 */
export function recordUndo(dataRoot, touch, fn) {
  const rows = touch.map(([table, id]) => ({ table, id, before: snapshot(dataRoot, table, id) }));
  const seen = new Set(readSends(dataRoot).map((s) => s.id));
  const result = fn();
  const sends = readSends(dataRoot).filter((s) => !seen.has(s.id)).map((s) => ({ key: s.key, type: s.type, date: s.date }));
  return { result, entry: { rows, sends } };
}

/** Put back what one or more entries changed, newest first. Returns how many rows and sends went back. */
export function applyUndo(dataRoot, entries) {
  let rows = 0;
  let sends = 0;
  for (const e of [...entries].reverse()) {
    for (const s of e.sends || []) sends += removeSend(dataRoot, { key: s.key, type: s.type, onlyOn: s.date });
    for (const r of [...(e.rows || [])].reverse()) { restoreRow(dataRoot, r.table, r.id, r.before); rows++; }
    // A ticked plan step: the whole steps table as it was (one tick can add or change a mark).
    if (Array.isArray(e.steps)) updateRows(dataRoot, 'steps', (all) => { all.splice(0, all.length, ...e.steps.map((x) => ({ ...x }))); });
  }
  return { rows, sends };
}
