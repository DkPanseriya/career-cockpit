// Writes several views share. A status change goes through career-ops' set-status.mjs on the
// server; every other write is the cockpit's own. Each answers with a toast that offers Undo:
// the server hands back a token, and POST /api/undo puts the change back (career-ops' own
// set-status.mjs --undo for a status, the rows as they were for the cockpit's files).
import { api, toast } from './dom.js';
import { S, refresh } from './state.js';
import { addDays, shortDate } from './text.js';

const sentLine = () => (S.data?.streak ? ` ${S.data.streak.today} of ${S.data.streak.target} sent today.` : '');

async function undo(token, what = 'Undone') {
  try {
    const r = await api('POST', '/api/undo', { token });
    toast(r.jobs?.length ? `${what}. Back to ${r.jobs.join(', ')}.` : `${what}.`);
  } catch (e) { toast(e.message, { err: true }); }
  await refresh();
}

/** A toast for a write that returned an undo token. `sent` adds where the day stands. */
export function done(res, msg, { sent = false } = {}) {
  toast(`${msg}${sent ? sentLine() : ''}`, { good: sent, undo: res?.undo ? { label: 'Undo', fn: () => undo(res.undo) } : null });
}

/** A write, a fresh read, then the toast. Returns the answer, or null when it failed (the message is shown). */
export async function call(method, path, body, msg, opts) {
  let res;
  try { res = await api(method, path, body); } catch (e) { await refresh(); toast(e.message, { err: true }); return null; }
  await refresh();
  done(res, typeof msg === 'function' ? msg(res) : msg, opts);
  return res;
}

/** Move an application to another state. On failure the data is read again, so the card goes back. */
export async function moveJob(num, status) {
  const job = (S.data?.jobs || []).find((j) => j.num === num);
  let res;
  try { res = await api('POST', `/api/job/${num}/status`, { status }); } catch (e) {
    await refresh();
    toast(e.message, { err: true });
    return null;
  }
  await refresh();
  if (!res.changed) { toast(`Already ${res.newStatus}`); return res; }
  const fu = res.followUp?.date ? ` Follow-up on ${shortDate(res.followUp.date, S.data.today)}.` : '';
  // A move to Applied is a send: say where the day stands.
  const sent = res.newStatus === 'Applied' && S.data?.streak ? sentLine() : '';
  toast(`${job ? `${job.company}: ` : ''}${res.oldStatus} to ${res.newStatus}.${sent}${fu}`, { good: !!sent, undo: { label: 'Undo', fn: () => undo(res.undo, `${job ? `${job.company}: ` : ''}undone`) } });
  return res;
}

// ---------------------------------------------------------------- Today's row actions

/** Label, whether it is the row's main button, and its tooltip, per action id (lib/today.mjs `acts`). */
export const ACT = {
  applied: ['Applied', true, 'Set status Applied: it counts as a send'],
  pass: ['Pass', false, 'Set status Discarded'],
  'to-interview': ['Interview', true, 'Set status Interview'],
  'to-offer': ['Offer', true, 'Set status Offer'],
  accept: ['Accepted', true, 'Set status Hired'],
  decline: ['Declined', false, 'Set status Discarded'],
  no: ['Got a no', false, 'Set status Rejected, with a dated note'],
  'app-followed': ['Followed up', true, 'A dated note and one send; next follow-up in a week'],
  'close-out': ['Close out', true, 'Set status Discarded, with a dated note'],
  'keep-waiting': ['Keep waiting', false, 'Ask again in 30 days'],
  replied: ['Sent my reply', true, 'Logged as a follow-up; next date in a week'],
  'step-done': ['Step done', true, 'Tick the plan step'],
  'person-followed': ['Followed up', true, 'Next follow-up in a week'],
  'close-noreply': ['Close', false, 'Ended: no reply (Dormant)'],
  'one-more': ['One more', true, 'One more follow-up, a week out'],
  later: ['In 7 days', true, 'Set the next date a week out'],
  dead: ['Dead', true, 'Move to Dormant with a dated note'],
  wait: ['Still waiting', false, 'Ask again in 30 days'],
  sent: ['Mark sent', true, 'The first message went out: In process, follow-up in 3 days'],
  park: ['Park', true, 'Closed, never sent: nothing counts as contacted'],
  keep: ['Keep', false, 'Keep the draft; ask again in 30 days'],
  'lead-step-done': ['Step done', true, 'Tick the step of the lead\'s own plan'],
  'lead-close-deadline': ['Close', false, 'Close the lead: deadline passed (also ends its live people and watched events)'],
  'lead-close-handoff': ['Close', false, 'Close the lead (reason Other)'],
  'lead-later': ['In 7 days', true, 'Set a new date a week out'],
  'lead-followed': ['Followed up', true, 'A dated note; next follow-up in a week'],
  registered: ['Registered', true, 'Set status Registered'],
  'not-this': ['Not this one', false, 'Set status Skipped'],
};

const STATUS_OF = { applied: 'Applied', pass: 'Discarded', 'to-interview': 'Interview', 'to-offer': 'Offer', accept: 'Hired', decline: 'Discarded' };
const DECIDE_MSG = { dead: 'moved to Dormant', wait: 'asked again in 30 days', park: 'parked, never sent', keep: 'kept, asked again in 30 days', 'one-more': 'one more follow-up, a week out', later: 'next date in a week' };

/** Run one action on a Today item. */
export function runAct(i, a) {
  const who = i.kind === 'job' ? i.company || i.title : i.kind === 'person' ? i.name || i.title : i.title;
  if (i.kind === 'job') {
    if (STATUS_OF[a]) return moveJob(i.ref, STATUS_OF[a]);
    if (a === 'app-followed') return call('POST', `/api/job/${i.ref}/followed-up`, {}, `${who}: follow-up logged, next in a week.`, { sent: true });
    if (a === 'no') return call('POST', `/api/job/${i.ref}/no`, {}, `${who}: a no, set to Rejected.`);
    if (a === 'close-out') return call('POST', `/api/job/${i.ref}/close-out`, {}, `${who}: closed out.`);
    if (a === 'keep-waiting') return call('POST', `/api/job/${i.ref}/keep-waiting`, {}, `${who}: asked again in 30 days.`);
  }
  if (i.kind === 'person') {
    const id = encodeURIComponent(i.ref);
    if (a === 'sent') return call('POST', `/api/person/${id}/sent`, {}, `${who}: sent. Follow-up in three days.`, { sent: true });
    if (a === 'replied' || a === 'person-followed') return call('POST', `/api/person/${id}/followed-up`, {}, `${who}: ${a === 'replied' ? 'reply' : 'follow-up'} logged, next in a week.`, { sent: true });
    if (a === 'step-done') return call('POST', `/api/person/${id}/step`, { step: i.stepKey, done: true }, `${who}: step done.`, { sent: true });
    if (a === 'close-noreply') return call('POST', `/api/person/${id}/close`, { reason: 'No reply' }, `${who}: closed, no reply.`);
    if (DECIDE_MSG[a]) return call('POST', `/api/person/${id}/decide`, { what: a }, `${who}: ${DECIDE_MSG[a]}.`);
  }
  if (i.kind === 'lead') {
    const id = encodeURIComponent(i.ref);
    if (a === 'lead-step-done') return call('POST', `/api/lead/${id}/step`, { step: i.stepKey, done: true }, `${who}: step done.`);
    if (a === 'lead-close-deadline') return call('POST', `/api/lead/${id}/close`, { reason: 'Deadline passed' }, `${who}: closed, deadline passed.`);
    if (a === 'lead-close-handoff') return call('POST', `/api/lead/${id}/close`, { reason: 'Other' }, `${who}: closed.`);
    if (a === 'lead-later') return call('PATCH', `/api/lead/${id}`, { next_date: addDays(S.data.today, 7) }, `${who}: new date in a week.`);
    if (a === 'lead-followed') return call('PATCH', `/api/lead/${id}`, { next_date: addDays(S.data.today, 7), note: 'followed up' }, `${who}: follow-up noted, next in a week.`);
  }
  if (i.kind === 'event') {
    const id = encodeURIComponent(i.ref);
    if (a === 'registered') return call('PATCH', `/api/event/${id}`, { status: 'Registered' }, `${who}: registered.`);
    if (a === 'not-this') return call('PATCH', `/api/event/${id}`, { status: 'Skipped' }, `${who}: not this one.`);
  }
  toast(`No action ${a} for this row`, { err: true });
  return null;
}

/** One decision for several rows at once (Today asks first, in the page, naming the count). */
export async function runBulk(items, action, label) {
  if (!items.length) return null;
  return call('POST', '/api/bulk', { action, refs: items.map((i) => `${i.kind}:${i.ref}`) }, (r) => `${label}: done for ${r.done}.`);
}
