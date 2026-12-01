// Our own notes and follow-up dates on applications (data/cockpit/app-notes.tsv).
//
// career-ops logs status changes through set-status.mjs, but it has no script for "I followed
// up" (its web app writes its own follow-ups file directly), and the cockpit never writes a
// career-ops file. So a follow-up, a close-out note or a "keep waiting" lives here, keyed by
// tracker row number with company and role beside it. A row whose company or role no longer
// matches the tracker row of that number (the tracker was renumbered) is not applied: it is
// returned as `mismatch` so the page can say so, instead of putting one job's dates on another.
import { addDays, laterOf } from './dates.mjs';
import { logSend } from './sends.mjs';
import { addDatedNote, readRows, updateRows } from './store.mjs';

export const APP_FOLLOW_UP_DAYS = 7;
export const KEEP_WAITING_DAYS = 30;

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Our notes for the tracker rows given: Map(row -> { next_date, notes, mismatch }). A stored
 * row for a number the tracker no longer has, or whose company or role differs, is mismatch.
 */
export function readAppNotes(dataRoot, rows) {
  const byNum = new Map(rows.map((r) => [r.num, r]));
  const out = new Map();
  for (const n of readRows(dataRoot, 'appnotes')) {
    const num = Number(n.job);
    if (!Number.isInteger(num)) continue;
    const r = byNum.get(num);
    const mismatch = !r || norm(r.company) !== norm(n.company) || norm(r.role) !== norm(n.role);
    // A matching row wins over one written for another job under the same number.
    if (out.has(num) && !out.get(num).mismatch) continue;
    out.set(num, { next_date: mismatch ? '' : n.next_date, notes: n.notes, mismatch, company: n.company, role: n.role });
  }
  return out;
}

/** The key undo uses for one application's notes row: number, company and role. */
export const appNoteKey = (row) => `${row.num}|${norm(row.company)}|${norm(row.role)}`;
export const appNoteMatches = (n, key) => `${Number(n.job)}|${norm(n.company)}|${norm(n.role)}` === key;

/** The follow-up day Today uses for an application: the later of career-ops' pin and ours. */
export const followUpDay = (pin, ours) => laterOf(pin || '', ours || '');

function change(dataRoot, row, fn) {
  return updateRows(dataRoot, 'appnotes', (rows) => {
    // A row written for another job under this number (the tracker was renumbered, or the
    // role was retyped) is left in the file untouched: its notes are never lost by a write.
    let r = rows.find((x) => appNoteMatches(x, appNoteKey(row)));
    if (!r) { r = { job: String(row.num), company: row.company, role: row.role, next_date: '', notes: '', updated: '' }; rows.push(r); }
    fn(r);
    return { ...r };
  });
}

/** A dated note on an application, nothing else. */
export function addAppNote({ dataRoot }, row, text, today) {
  return change(dataRoot, row, (r) => { r.notes = addDatedNote(r.notes, today, text); r.updated = today; });
}

/** "I followed up": a dated note, our next follow-up a week out, one follow-up send (one a day per row). */
export function appFollowedUp({ dataRoot }, row, today) {
  const after = change(dataRoot, row, (r) => {
    r.notes = addDatedNote(r.notes, today, 'followed up');
    r.next_date = addDays(today, APP_FOLLOW_UP_DAYS);
    r.updated = today;
  });
  logSend(dataRoot, { date: today, type: 'followup', kind: 'job', key: `job:${row.num}:${today}`, label: `${row.company}: ${row.role}` });
  return after;
}

/** "Keep waiting" on an application with no answer: ask again in a month. */
export function appKeepWaiting({ dataRoot }, row, today) {
  return change(dataRoot, row, (r) => {
    r.notes = addDatedNote(r.notes, today, 'still waiting');
    r.next_date = addDays(today, KEEP_WAITING_DAYS);
    r.updated = today;
  });
}
