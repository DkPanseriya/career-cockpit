// Events worth attending or applying to (data/cockpit/events.tsv, shared with capture).
// Capture's first ten columns keep their meaning: `date` is the start date, `entry` the entry
// restriction, `deadline` the registration deadline, `verified` "verified" or "unverified: <where
// the facts came from>". The cockpit adds type, end date, venue, what it gives, one judged
// score from 1 to 10 with a one-line why, and a status.
import { addRecord, ENTRY_VALUES } from '../../capture/lib/records.mjs';
import { daysBetween, isDay } from './dates.mjs';
import { addDatedNote, cockpitDir, readRows, updateRows } from './store.mjs';

export const EVENT_TYPES = ['hackathon', 'meetup', 'conference', 'job fair', 'expo', 'programme', 'competition', 'other'];
export const EVENT_STATUSES = ['Watching', 'Registered', 'Going', 'Attended', 'Skipped', 'Archived'];
export { ENTRY_VALUES };
export const EVENT_DEADLINE_DAYS = 14;
export const EVENT_WORTH = 6;

const statusOf = (r) => (EVENT_STATUSES.includes(r.status) ? r.status : 'Watching');

/** The score as a number 1..10, or null when unscored. */
export const eventScore = (r) => { const n = Number.parseFloat(r.score); return Number.isFinite(n) ? n : null; };

/** True when the facts were checked at the organiser's own page. */
export const isVerified = (r) => !!r.verified && !/^unverified\b/i.test(r.verified);

export function readEvents({ dataRoot }) {
  return readRows(dataRoot, 'events').map((r) => ({ ...r, status: statusOf(r), scoreNum: eventScore(r) }));
}

function check(fields) {
  if (fields.type && !EVENT_TYPES.includes(fields.type)) throw new Error(`type must be one of ${EVENT_TYPES.join(', ')}`);
  if (fields.entry && !ENTRY_VALUES.includes(String(fields.entry).toLowerCase())) throw new Error(`entry must be one of ${ENTRY_VALUES.join(', ')}`);
  if (fields.status && !EVENT_STATUSES.includes(fields.status)) throw new Error(`status must be one of ${EVENT_STATUSES.join(', ')}`);
  for (const k of ['date', 'end_date', 'deadline']) if (fields[k] && !isDay(fields[k])) throw new Error(`${k} must be YYYY-MM-DD`);
  if (fields.score !== undefined && fields.score !== '') {
    const n = Number(fields.score);
    if (!Number.isFinite(n) || n < 1 || n > 10) throw new Error('score is a number from 1 to 10');
  }
}

/** Add an event (or fill the empty fields of the same one, matched by link or name and date). */
export function addEvent({ dataRoot }, fields) {
  check(fields);
  return addRecord(cockpitDir(dataRoot), 'events', { status: 'Watching', ...fields });
}

/** Change fields of an event; a status change is dated in its notes. */
export function updateEvent({ dataRoot }, id, fields, today) {
  check(fields);
  if (fields.entry) fields = { ...fields, entry: String(fields.entry).toLowerCase() };
  return updateRows(dataRoot, 'events', (rows) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw Object.assign(new Error(`No event ${id}`), { code: 'not-found' });
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'id' || k === 'notes') continue;
      if (k === 'status' && v !== statusOf(row)) row.notes = addDatedNote(row.notes, today, `status ${v}`);
      row[k] = String(v ?? '');
    }
    row.updated = today;
    return { ...row };
  });
}

/** The day an event asks for action: its registration deadline if still to come, else its start. */
export function eventDay(r, today) {
  if (r.deadline && r.deadline >= today) return r.deadline;
  return r.date || '';
}

/**
 * Today's verdict on one event: 'register' (Watching, registration closes within
 * EVENT_DEADLINE_DAYS and score EVENT_WORTH or more, or unscored), 'upcoming' (registered or
 * going, not over yet), 'past', or 'watch'.
 */
export function eventStanding(r, today) {
  const status = statusOf(r);
  const end = r.end_date || r.date;
  if (['Attended', 'Skipped', 'Archived'].includes(status) || (end && end < today)) return 'past';
  if (status === 'Registered' || status === 'Going') return 'upcoming';
  const closes = r.deadline || r.date;
  const score = eventScore(r);
  if (closes && closes >= today && daysBetween(today, closes) <= EVENT_DEADLINE_DAYS && (score === null || score >= EVENT_WORTH)) return 'register';
  return 'watch';
}

/** Add a dated note to an event ("2026-11-15: date moved to 4 Dec, per the organiser"). */
export function addEventNote({ dataRoot }, id, text, today) {
  if (!String(text || '').trim()) throw new Error('The note is empty');
  return updateRows(dataRoot, 'events', (rows) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw Object.assign(new Error(`No event ${id}`), { code: 'not-found' });
    row.notes = addDatedNote(row.notes, today, text);
    row.updated = today;
    return { ...row };
  });
}
