// People worth a message (data/cockpit/people.tsv, shared with capture), their Action plans
// (data/cockpit/plans/*.md) and the marks on plan steps (data/cockpit/steps.tsv).
//
// Status model:
//   Identified -> Drafted -> In process -> Replied -> Conversation -> Meeting
//   ending in Dormant (no reply, may wake), Closed or Skipped.
// A person is In process from the first thing that left the user's hands: "mark sent", or
// the first ticked step of their plan. Each move is a dated note ("2026-11-15: sent").
// Nothing is ever closed by the clock: a month of silence only asks the user.
import { addRecord } from '../../capture/lib/records.mjs';
import { addDays, daysBetween, isDay } from './dates.mjs';
import { applyStepMark, dayOffset, IN_PROCESS, leadDay, moveOf, parseActionPlan, planProgress, stepIsMine, TALKING } from './plan.mjs';
import { addDatedNote, checkBriefPath, checkPlanPath, cockpitDir, draftFile, datedNotes, planPathFor, readPlanText, readRows, updateRows, writePlanText } from './store.mjs';
import { logSend, readSends, removeSend } from './sends.mjs';

export const PEOPLE_STATUSES = ['Identified', 'Drafted', IN_PROCESS, 'Replied', 'Conversation', 'Meeting', 'Dormant', 'Closed', 'Skipped'];
export const NOT_STARTED = ['Identified', 'Drafted'];
export const LIVE = [IN_PROCESS, ...TALKING];
export const ENDED = ['Dormant', 'Closed', 'Skipped'];
export const FOLLOW_UP_LIMIT = 2;
export const QUIET_DAYS = 30;
export const FIRST_FOLLOW_UP_DAYS = 3;
export const NEXT_FOLLOW_UP_DAYS = 7;

const statusOf = (r) => (PEOPLE_STATUSES.includes(r.status) ? r.status : 'Identified');

/** All people, status defaulted to Identified. */
export function readPeople({ dataRoot }) {
  return readRows(dataRoot, 'people').map((r) => ({ ...r, status: statusOf(r) }));
}

/** step marks: Map(plan path -> Map(step key -> mark)). */
export function readStepMarks({ dataRoot }) {
  const out = new Map();
  for (const r of readRows(dataRoot, 'steps')) {
    if (!out.has(r.plan)) out.set(r.plan, new Map());
    out.get(r.plan).set(r.step, { done_at: r.done_at, state: r.state, due: r.due });
  }
  return out;
}

export function readPlan({ dataRoot }, rel) {
  return rel ? parseActionPlan(readPlanText(dataRoot, rel)) : [];
}

/**
 * The story of one person and whether they slipped. `sends` = sends log, `steps` = their
 * plan's steps, `marks` = Map of that plan's marks. Returns { timeline, followups, lastTouch,
 * plan, due, move, quiet, flag } where flag is null, { kind: 'leftout', text } (two follow-ups,
 * no reply) or { kind: 'nodate', text } (live, nothing planned).
 */
/** The day the person answered, read from the dated notes ("status Replied", "replied: ..."), or ''. */
export function replyDay(notes) {
  const hit = datedNotes(notes).filter((n) => /^(replied\b|status (Replied|Conversation|Meeting)\b)/i.test(n.text)).pop();
  return hit ? hit.date : '';
}

export function personTrack(person, { sends = [], steps = [], marks = new Map(), today }) {
  const status = statusOf(person);
  const replied = TALKING.includes(status);
  const plan = planProgress(steps, marks, today, { replied });
  const notes = datedNotes(person.notes);
  // A follow-up date older than the reply was for the silence: once they answered it calls nothing due.
  const rd = replied ? replyDay(person.notes) : '';
  const nextDate = rd && person.next_date && person.next_date < rd ? '' : person.next_date;
  const followups = notes.filter((n) => /^followed up/i.test(n.text)).length;
  const label = { message: 'Sent', followup: 'Followed up' };
  const mine = sends.filter((s) => s.key === `person:${person.id}` || s.key.startsWith(`person:${person.id}:`));
  const seen = new Set();
  const timeline = [
    ...(person.added ? [{ date: person.added, label: 'Found' }] : []),
    ...mine.map((s) => ({ date: s.date, label: label[s.type] || s.type })),
    ...notes.map((n) => ({ date: n.date, label: n.text.replace(/^sent\b.*/i, 'Sent').replace(/^followed up\b.*/i, 'Followed up') })),
    ...(plan?.log || []),
  ].filter((e) => { const k = `${e.date}|${e.label.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.date.localeCompare(b.date));
  const lastTouch = timeline.filter((e) => e.label !== 'Found').pop()?.date || '';
  const live = LIVE.includes(status);
  const due = live ? leadDay(plan, nextDate, today) : person.next_date || '';
  const planned = !!due && due > today;
  const touch = lastTouch || person.added;
  const stepMine = !!plan?.next?.mine;
  // Contacted a month ago and nothing planned: ask the user, never close.
  const quiet = status === IN_PROCESS && !planned && !stepMine && !!touch && daysBetween(touch, today) >= QUIET_DAYS;
  let flag = null;
  if (live && !quiet) {
    const passed = !due || due <= today;
    if (status === IN_PROCESS && followups >= FOLLOW_UP_LIMIT && passed) flag = { kind: 'leftout', text: `${followups} follow-ups, no reply` };
    else if (!due && !stepMine) flag = { kind: 'nodate', text: lastTouch ? `Nothing planned since ${lastTouch}` : 'Nothing planned' };
    else if (status === 'Meeting' && passed) flag = { kind: 'nodate', text: `Meeting date ${due} has passed, nothing planned` };
  }
  return { timeline, followups, lastTouch, plan, due, move: moveOf(status, plan, nextDate, today), quiet, flag };
}

/** Every person with `track` and `steps` attached (what Today and the people view need). */
export function peopleWithTracks({ dataRoot }, { sends, today }) {
  const marks = readStepMarks({ dataRoot });
  const plans = new Map();
  return readPeople({ dataRoot }).map((p) => {
    let steps = [];
    if (p.plan) {
      if (!plans.has(p.plan)) { try { plans.set(p.plan, readPlan({ dataRoot }, p.plan)); } catch { plans.set(p.plan, []); } }
      steps = plans.get(p.plan);
    }
    return { ...p, steps, track: personTrack(p, { sends, steps, marks: marks.get(p.plan) || new Map(), today }) };
  });
}

// ------------------------------------------------------------------ writes

/** Add a person (or fill the empty fields of the same person). Returns { what, row }. */
export function addPerson({ dataRoot }, fields) {
  if (fields.status && !PEOPLE_STATUSES.includes(fields.status)) throw new Error(`status must be one of ${PEOPLE_STATUSES.join(', ')}`);
  if (fields.next_date && !isDay(fields.next_date)) throw new Error('next_date must be YYYY-MM-DD');
  if (fields.draft) draftFile(dataRoot, fields.draft);
  if (fields.brief) fields.brief = checkBriefPath(fields.brief);
  return addRecord(cockpitDir(dataRoot), 'people', { status: 'Identified', ...fields });
}

function change(dataRoot, id, fn) {
  return updateRows(dataRoot, 'people', (rows) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw Object.assign(new Error(`No person ${id}`), { code: 'not-found' });
    row.status = statusOf(row);
    const out = fn(row, rows);
    return { ...row, ...(out || {}) };
  });
}

/** Set fields of a person. A new status is checked and dated in the notes. */
export function updatePerson({ dataRoot }, id, fields, today) {
  if (fields.status !== undefined && !PEOPLE_STATUSES.includes(fields.status)) throw new Error(`status must be one of ${PEOPLE_STATUSES.join(', ')}`);
  if (fields.next_date && !isDay(fields.next_date)) throw new Error('next_date must be YYYY-MM-DD');
  if (fields.plan) fields.plan = checkPlanPath(fields.plan);
  if (fields.draft) draftFile(dataRoot, fields.draft);
  if (fields.brief) fields.brief = checkBriefPath(fields.brief);
  return change(dataRoot, id, (row) => {
    // They answered: a follow-up date set before the reply was for the silence, so it goes (unless the same update sets one).
    if (TALKING.includes(fields.status) && !TALKING.includes(row.status) && fields.next_date === undefined && row.next_date) row.next_date = '';
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'id' || k === 'notes') continue;
      if (k === 'status' && v !== row.status) row.notes = addDatedNote(row.notes, today, `status ${v}`);
      row[k] = String(v ?? '');
    }
    row.updated = today;
  });
}

export function addPersonNote({ dataRoot }, id, text, today) {
  return change(dataRoot, id, (row) => { row.notes = addDatedNote(row.notes, today, text); row.updated = today; });
}

const label = (row) => [row.name, row.company].filter(Boolean).join(', ');

/**
 * "I sent it". A person not started yet moves to In process with a dated note and a
 * follow-up date FIRST_FOLLOW_UP_DAYS out (a later date already set is kept), and a first
 * message is logged. On a live person it is a follow-up (see followedUp).
 */
export function markSent({ dataRoot }, id, today) {
  const row = readPeople({ dataRoot }).find((r) => r.id === id);
  if (!row) throw Object.assign(new Error(`No person ${id}`), { code: 'not-found' });
  if (!NOT_STARTED.includes(row.status)) return followedUp({ dataRoot }, id, today);
  // A plan whose second step says "day 7, if no reply" sets the first follow-up at that day.
  const afterSent = firstFollowUpDays(dataRoot, row);
  const after = change(dataRoot, id, (r) => {
    r.status = IN_PROCESS;
    // Recomputed at the first send: a date set before anything went out (when the row was made) is not kept.
    r.next_date = addDays(today, afterSent ?? FIRST_FOLLOW_UP_DAYS);
    r.notes = addDatedNote(r.notes, today, 'sent');
    r.updated = today;
  });
  logSend(dataRoot, { date: today, type: 'message', kind: 'person', key: `person:${id}`, label: label(after) });
  return after;
}

// True when a follow-up is already noted on that day (by the button or a ticked step).
const followedUpOn = (notes, day) => String(notes || '').split(' | ').some((x) => x.startsWith(`${day}: followed up`));
// True when the first message to this person was logged on that day.
const messagedOn = (dataRoot, id, day) => readSends(dataRoot).some((s) => s.key === `person:${id}` && s.type === 'message' && s.date === day);

/**
 * A follow-up went out: dated note, next date NEXT_FOLLOW_UP_DAYS out, a follow-up send.
 * One per person per day: a ticked follow-up step and the button on the same day are one.
 */
export function followedUp({ dataRoot }, id, today) {
  const after = change(dataRoot, id, (r) => {
    // A follow-up a ticked step noted today becomes the button's, so unticking the step keeps it.
    const parts = String(r.notes || '').split(' | ').filter(Boolean).filter((x) => !x.startsWith(`${today}: followed up (`));
    r.notes = addDatedNote(parts.join(' | '), today, 'followed up');
    r.next_date = addDays(today, NEXT_FOLLOW_UP_DAYS);
    r.updated = today;
  });
  logSend(dataRoot, { date: today, type: 'followup', kind: 'person', key: `person:${id}:${today}`, label: label(after) });
  return after;
}

/** Days to the first follow-up that the step after the first open one names ("day N"), or null. */
function firstFollowUpDays(dataRoot, person) {
  if (!person.plan) return null;
  let steps = [];
  try { steps = readPlan({ dataRoot }, person.plan); } catch { return null; }
  const marks = readStepMarks({ dataRoot }).get(person.plan) || new Map();
  const open = steps.filter((s) => !(marks.get(s.key)?.done_at || marks.get(s.key)?.state === 'skipped'));
  return dayOffset(open[1]?.when) || null;
}

/** Write a person's plan file (plans/<id>.md unless they have one) and point the row at it. */
export function savePlan({ dataRoot }, id, markdown, today) {
  const row = readPeople({ dataRoot }).find((r) => r.id === id);
  if (!row) throw Object.assign(new Error(`No person ${id}`), { code: 'not-found' });
  const rel = row.plan || planPathFor(id);
  writePlanText(dataRoot, rel, markdown);
  if (!row.plan) updatePerson({ dataRoot }, id, { plan: rel }, today);
  return { plan: rel, steps: parseActionPlan(markdown) };
}

/**
 * Mark one step of a plan: change = { done?, state?, due? } (see plan.mjs applyStepMark).
 * Then, for every person on that plan:
 *   - the first tick moves a person not started yet to In process, with a dated note, a
 *     follow-up date and a first-message send;
 *   - unticking the only tick on the day it was made puts them back to Drafted and takes the
 *     send back;
 *   - ticking the user's own step (marked mine, or a When line that is theirs to do) on a
 *     person already contacted is a follow-up: the dated note, next date and send the
 *     Followed up button gives, once per person per day; unticking it that day takes it back;
 *     a step marked "on them", or skipped, counts nothing;
 *   - a day on the plan's next step becomes their follow-up date.
 * Returns { mark, people: [{ id, status, next_date, moved }] }.
 */
export function markStep({ dataRoot }, { plan, step, ...chg }, today) {
  const rel = checkPlanPath(plan);
  const steps = readPlan({ dataRoot }, rel);
  const target = steps.find((s) => s.key === step);
  if (!target) throw Object.assign(new Error(`No step "${step}" in ${rel}`), { code: 'not-found' });
  // Whose move the step was, read before the tick: ticking clears a "mine" or "on them" mark.
  const prev = readStepMarks({ dataRoot }).get(rel)?.get(step) || null;
  const wasDone = !!prev?.done_at && prev.state !== 'skipped';
  const wasMine = prev?.state === 'mine' ? true : prev?.state === 'theirs' ? false : stepIsMine(target.when, target.title);
  const newlyDone = chg.done === true && !wasDone;
  const unDone = chg.done === false && wasDone;
  const mark = updateRows(dataRoot, 'steps', (rows) => {
    const i = rows.findIndex((r) => r.plan === rel && r.step === step);
    const m = applyStepMark(i >= 0 ? rows[i] : null, chg, today);
    if (i >= 0) rows.splice(i, 1);
    if (m) rows.push({ plan: rel, step, ...m });
    return m;
  });
  const marks = readStepMarks({ dataRoot }).get(rel) || new Map();
  const ticks = [...marks.values()].filter((m) => m.done_at && m.state !== 'skipped').length;
  const nextDue = planProgress(steps, marks, today)?.next?.due || '';
  const moved = [];
  for (const p of readPeople({ dataRoot }).filter((r) => r.plan === rel)) {
    let after = null;
    if (chg.done === true && NOT_STARTED.includes(p.status)) {
      after = change(dataRoot, p.id, (r) => {
        r.status = IN_PROCESS;
        r.next_date = nextDue || addDays(today, dayOffset(planProgress(steps, marks, today)?.next?.when) || FIRST_FOLLOW_UP_DAYS);
        r.notes = addDatedNote(r.notes, today, `started (${target.title})`);
        r.updated = today;
      });
      logSend(dataRoot, { date: today, type: 'message', kind: 'person', key: `person:${p.id}`, label: label(p) });
    } else if (chg.done === false && !ticks && p.status === IN_PROCESS) {
      const started = `${today}: started (`;
      const parts = String(p.notes || '').split(' | ');
      if (parts.some((x) => x.startsWith(started))) {
        after = change(dataRoot, p.id, (r) => { r.status = 'Drafted'; r.notes = parts.filter((x) => !x.startsWith(started)).join(' | '); });
        removeSend(dataRoot, { key: `person:${p.id}`, type: 'message', onlyOn: today });
      }
    } else if (newlyDone && wasMine && LIVE.includes(p.status) && !messagedOn(dataRoot, p.id, today)) {
      // The user's own step on someone already contacted: a follow-up, as the button records it.
      after = change(dataRoot, p.id, (r) => {
        if (!followedUpOn(r.notes, today)) r.notes = addDatedNote(r.notes, today, `followed up (${target.title})`);
        r.next_date = nextDue || addDays(today, NEXT_FOLLOW_UP_DAYS);
        r.updated = today;
      });
      logSend(dataRoot, { date: today, type: 'followup', kind: 'person', key: `person:${p.id}:${today}`, label: label(p) });
    } else if (unDone && LIVE.includes(p.status) && String(p.notes || '').split(' | ').includes(`${today}: followed up (${target.title})`)) {
      // Unticked the same day: the follow-up it recorded goes, unless another one stands that day.
      // The step is open again and was being done today, so it is due today again.
      after = change(dataRoot, p.id, (r) => {
        r.notes = String(r.notes || '').split(' | ').filter((x) => x !== `${today}: followed up (${target.title})`).join(' | ');
        r.next_date = today;
      });
      if (!followedUpOn(after.notes, today)) removeSend(dataRoot, { key: `person:${p.id}:${today}`, type: 'followup' });
    } else if (nextDue && LIVE.includes(p.status) && p.next_date !== nextDue) {
      after = change(dataRoot, p.id, (r) => { r.next_date = nextDue; });
    }
    const r = after || p;
    moved.push({ id: r.id, status: r.status, next_date: r.next_date, moved: !!after && after.status !== p.status });
  }
  return { mark, people: moved };
}

/** Why a person ended: No reply parks them as Dormant (a late answer can wake them), the rest close. */
export const CLOSE_REASONS = [
  { label: 'No reply', status: 'Dormant' },
  { label: 'Not a fit', status: 'Closed' },
  { label: 'Role filled', status: 'Closed' },
  { label: 'Deadline passed', status: 'Closed' },
  { label: 'Became an application', status: 'Closed' },
  { label: 'Referred me on', status: 'Closed' },
  { label: 'Talked, ended well', status: 'Closed' },
];

export function closePerson({ dataRoot }, id, reason, today) {
  const r = CLOSE_REASONS.find((x) => x.label === reason);
  if (!r) throw new Error(`reason must be one of: ${CLOSE_REASONS.map((x) => x.label).join(', ')}`);
  return change(dataRoot, id, (row) => {
    row.status = r.status;
    row.notes = addDatedNote(row.notes, today, `closed: ${reason}`);
    row.next_date = '';
    row.updated = today;
  });
}

// A draft nobody sent for this long leaves First messages for a folded line where the user
// parks it (Closed, never sent: nothing counts as contacted) or keeps it.
export const STALE_DRAFT_DAYS = 30;
/** True for a Drafted person found STALE_DRAFT_DAYS or more ago with no send day still ahead. */
export function staleDraft(p, today) {
  if (p.status !== 'Drafted' || (p.next_date && p.next_date > today)) return false;
  const since = p.next_date || p.added;
  return !!since && daysBetween(since, today) >= STALE_DRAFT_DAYS;
}

/**
 * One-click decisions on Today, each a dated note:
 *   dead      quiet for a month: Dormant ("closed, no reply"), no next date
 *   wait      quiet for a month: still waiting, asked again in QUIET_DAYS
 *   park      a draft never sent: Closed ("parked, never sent")
 *   keep      a draft never sent: kept, asked again in STALE_DRAFT_DAYS
 *   one-more  two follow-ups, no reply: one more try, next date a week out
 *   later     nothing planned: next date a week out
 */
export const DECISIONS = ['dead', 'wait', 'park', 'keep', 'one-more', 'later'];
export function decidePerson({ dataRoot }, id, what, today) {
  if (!DECISIONS.includes(what)) throw new Error(`decision must be one of ${DECISIONS.join(', ')}`);
  return change(dataRoot, id, (r) => {
    const set = {
      dead: { status: 'Dormant', next_date: '', note: 'closed, no reply' },
      wait: { next_date: addDays(today, QUIET_DAYS), note: 'still waiting' },
      park: { status: 'Closed', next_date: '', note: 'parked, never sent' },
      keep: { next_date: addDays(today, STALE_DRAFT_DAYS), note: 'kept the draft' },
      'one-more': { next_date: addDays(today, NEXT_FOLLOW_UP_DAYS), note: 'one more follow-up planned' },
      later: { next_date: addDays(today, NEXT_FOLLOW_UP_DAYS), note: 'next date set' },
    }[what];
    if (set.status) r.status = set.status;
    r.next_date = set.next_date;
    r.notes = addDatedNote(r.notes, today, set.note);
    r.updated = today;
  });
}
