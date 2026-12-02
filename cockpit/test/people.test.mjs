// People, Action plans and step marks: whose move, the day a person is about, quiet versus
// left out, and the writes that move a person to In process.
import assert from 'node:assert/strict';
import test from 'node:test';
import { addPerson, followedUp, markSent, markStep, peopleWithTracks, personTrack, readPeople, savePlan, updatePerson } from '../lib/people.mjs';
import { applyStepMark, leadDay, moveOf, parseActionPlan, planProgress, stepIsMine, whenDay } from '../lib/plan.mjs';
import { readSends } from '../lib/sends.mjs';
import { readRows } from '../lib/store.mjs';
import { demoFolder, TODAY } from './fakes.mjs';

const PLAN = `# X

## Action plan

### 1. Connection note to Ada
- When: now
- Who: Ada, lead
- Link: https://example.test/ada
- Files: cv.pdf; letter.pdf
Use the short CV.
\`\`\`
Hi Ada
\`\`\`
If she answered in German:
\`\`\`
Hallo Ada
\`\`\`

### 2. Optional: send the portfolio
- When: now, optional

### 3. Follow-up after she accepts
- When: 3 days after she accepts

## Phone summary
### 9. Not a step
`;

test('plan: parse steps, fields, copy texts and their labels; the next section ends the plan', () => {
  const s = parseActionPlan(PLAN);
  assert.equal(s.length, 3);
  assert.deepEqual(s.map((x) => x.key), ['connection-note-to-ada', 'optional-send-the-portfolio', 'follow-up-after-she-accepts']);
  assert.deepEqual(s[0].files, ['cv.pdf', 'letter.pdf']);
  assert.equal(s[0].note, 'Use the short CV.');
  assert.deepEqual(s[0].copy, [{ text: 'Hi Ada', label: '' }, { text: 'Hallo Ada', label: 'If she answered in German:' }]);
  assert.equal(parseActionPlan('no plan').length, 0);
});

test('plan: whose move a When line gives, and the day it names', () => {
  assert.equal(stepIsMine('now'), true);
  assert.equal(stepIsMine('3 days after she accepts'), false);
  assert.equal(stepIsMine('day 3, if accepted'), false);
  assert.equal(stepIsMine('Tuesday morning'), true);
  assert.equal(stepIsMine('', 'Call, if he replies'), false);
  assert.equal(whenDay('29 Nov (after the deadline)', TODAY), '2026-11-29');
  assert.equal(whenDay('when he accepts (check Jan 3)', TODAY), '2027-01-03', 'a day without a year is the one within half a year');
  assert.equal(whenDay('now (applied 2026-10-15)', TODAY), '');
  assert.equal(whenDay('by mid-December', TODAY), '');
  assert.equal(whenDay('31 Feb', TODAY), '');
});

test('plan: an optional step is passed over, skipped steps are passed, marks override the When line', () => {
  const s = parseActionPlan(PLAN);
  const tick = new Map([['connection-note-to-ada', '2026-11-10']]);
  assert.equal(planProgress(s, tick, TODAY).next.key, 'follow-up-after-she-accepts', 'optional step 2 passed over');
  assert.equal(planProgress(s, tick, TODAY).next.mine, false);
  const takenUp = new Map([...tick, ['optional-send-the-portfolio', { state: 'mine' }]]);
  assert.equal(planProgress(s, takenUp, TODAY).next.key, 'optional-send-the-portfolio');
  const theirs = new Map([['connection-note-to-ada', { state: 'theirs' }]]);
  assert.equal(planProgress(s, theirs, TODAY).next.mine, false);
  const skipped = new Map([['connection-note-to-ada', { state: 'skipped' }]]);
  const p = planProgress(s, skipped, TODAY);
  assert.equal(p.skipped, 1);
  assert.equal(p.done, 0);
});

test('step marks: tick clears skip and day, a done step takes no day, bad values throw', () => {
  assert.deepEqual(applyStepMark({ state: 'skipped' }, { done: true }, TODAY), { done_at: TODAY, state: '', due: '' });
  assert.equal(applyStepMark({ done_at: TODAY }, { done: false }, TODAY), null);
  assert.deepEqual(applyStepMark(null, { due: '2026-11-20' }, TODAY), { done_at: '', state: '', due: '2026-11-20' });
  assert.throws(() => applyStepMark({ done_at: TODAY }, { due: '2026-11-20' }, TODAY), /no due date/);
  assert.throws(() => applyStepMark(null, { state: 'later' }, TODAY), /state must be/);
  assert.throws(() => applyStepMark(null, { due: '20.11.2026' }, TODAY), /YYYY-MM-DD/);
});

test('a plan whose next step has a day: that day wins over an older follow-up date', () => {
  const s = parseActionPlan(PLAN);
  const marks = new Map([['connection-note-to-ada', '2026-11-10'], ['follow-up-after-she-accepts', { due: '2026-11-20' }]]);
  const prog = planProgress(s, marks, TODAY);
  assert.equal(leadDay(prog, '2026-11-13', TODAY), '2026-11-20');
  assert.equal(moveOf('In process', prog, '2026-11-13', TODAY), 'theirs', 'the day lies ahead on their step');
  const noDay = planProgress(s, new Map([['connection-note-to-ada', '2026-11-10']]), TODAY);
  assert.equal(leadDay(noDay, '2026-11-13', TODAY), '2026-11-13');
  assert.equal(moveOf('In process', noDay, '2026-11-13', TODAY), 'mine', 'their step, but the follow-up date has come');
  assert.equal(moveOf('Replied', null, '', TODAY), 'mine', 'someone who answered is the user\'s move');
  assert.equal(moveOf('Replied', null, '2026-11-20', TODAY), 'later');
});

test('quiet versus left out', () => {
  const base = { id: 'X', status: 'In process', added: '2026-09-01', next_date: '' };
  const quiet = personTrack({ ...base, notes: '2026-10-10: sent' }, { today: TODAY });
  assert.equal(quiet.quiet, true, 'contacted 36 days ago, nothing planned');
  assert.equal(quiet.flag, null, 'quiet is asked, not flagged; never closed by the clock');
  const left = personTrack({ ...base, notes: '2026-10-20: sent | 2026-10-30: followed up | 2026-11-08: followed up', next_date: '2026-11-14' }, { today: TODAY });
  assert.equal(left.quiet, false);
  assert.equal(left.flag.kind, 'leftout');
  assert.equal(left.followups, 2);
  const planned = personTrack({ ...base, notes: '2026-10-10: sent', next_date: '2026-11-20' }, { today: TODAY });
  assert.equal(planned.quiet, false, 'a date ahead is a plan');
  const nodate = personTrack({ ...base, notes: '2026-11-10: sent' }, { today: TODAY });
  assert.equal(nodate.flag.kind, 'nodate');
});

test('demo people: tracks as expected', () => {
  const dir = demoFolder();
  const people = peopleWithTracks({ dataRoot: dir }, { sends: readSends(dir), today: TODAY });
  const by = Object.fromEntries(people.map((p) => [p.name.split(' ')[0], p]));
  assert.equal(by.Jonas.track.plan.total, 3);
  assert.equal(by.Jonas.track.plan.next.n, 2);
  assert.equal(by.Jonas.track.due, TODAY, 'the day on step 2 wins over the older next date');
  assert.equal(by.Leonie.track.move, 'later', 'a call planned on a later day');
  assert.equal(by.Ole.status, 'Dormant');
  assert.equal(by.Jonas.track.move, 'mine');
  assert.equal(by.Mira.track.move, 'later');
});

test('first ticked step moves a draft to In process with a note, a follow-up date and one message send; untick same day reverts', () => {
  const dir = demoFolder();
  const ctx = { dataRoot: dir };
  const tobias = readPeople(ctx).find((p) => p.name === 'Tobias Hennig');
  assert.equal(tobias.status, 'Drafted');
  const r = markStep(ctx, { plan: tobias.plan, step: 'connection-note-to-tobias', done: true }, TODAY);
  assert.equal(r.people[0].status, 'In process');
  assert.equal(r.people[0].moved, true);
  const after = readPeople(ctx).find((p) => p.id === tobias.id);
  assert.match(after.notes, /2026-11-15: started \(Connection note to Tobias\)/);
  assert.equal(after.next_date, '2026-11-18');
  assert.equal(readSends(dir).filter((s) => s.key === `person:${tobias.id}`).length, 1);
  markStep(ctx, { plan: tobias.plan, step: 'follow-up-after-he-accepts', done: true }, TODAY);
  assert.equal(readSends(dir).filter((s) => s.key === `person:${tobias.id}`).length, 1, 'a second tick is not a second first message');
  markStep(ctx, { plan: tobias.plan, step: 'follow-up-after-he-accepts', done: false }, TODAY);
  markStep(ctx, { plan: tobias.plan, step: 'connection-note-to-tobias', done: false }, TODAY);
  const back = readPeople(ctx).find((p) => p.id === tobias.id);
  assert.equal(back.status, 'Drafted');
  assert.doesNotMatch(back.notes, /started/);
  assert.equal(readSends(dir).filter((s) => s.key === `person:${tobias.id}`).length, 0);
  assert.throws(() => markStep(ctx, { plan: tobias.plan, step: 'nope', done: true }, TODAY), /No step/);
  assert.throws(() => markStep(ctx, { plan: '../../evil.md', step: 'x', done: true }, TODAY), /not a plan file/);
});

test('a day set on the next step becomes the follow-up date of everyone on the plan', () => {
  const dir = demoFolder();
  const jonas = readPeople({ dataRoot: dir }).find((p) => p.name === 'Jonas Reuter');
  markStep({ dataRoot: dir }, { plan: jonas.plan, step: 'follow-up-message-to-jonas', due: '2026-11-19' }, TODAY);
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === jonas.id).next_date, '2026-11-19');
});

test('mark sent, follow-up, new person with a plan, status change dated', () => {
  const dir = demoFolder();
  const ctx = { dataRoot: dir };
  const added = addPerson(ctx, { name: 'Ada Example', company: 'Nordkai Autonomy', link: 'https://linkedin.com/in/ada-example?utm_source=x' });
  assert.equal(added.what, 'added');
  assert.equal(added.row.id, 'P16');
  assert.equal(added.row.status, 'Identified');
  assert.equal(addPerson(ctx, { name: 'Ada Example', link: 'https://www.linkedin.com/in/ada-example', role: 'Lead' }).what, 'kept');
  const plan = savePlan(ctx, 'P16', PLAN, TODAY);
  assert.equal(plan.plan, 'plans/P16.md');
  assert.equal(plan.steps.length, 3);
  const sent = markSent(ctx, 'P16', TODAY);
  assert.equal(sent.status, 'In process');
  assert.equal(sent.next_date, '2026-11-18');
  const again = markSent(ctx, 'P16', TODAY);
  assert.match(again.notes, /2026-11-15: followed up/, 'mark sent on a live person is a follow-up');
  followedUp(ctx, 'P16', TODAY);
  const sends = readSends(dir).filter((s) => s.key.startsWith('person:P16'));
  assert.deepEqual(sends.map((s) => s.type).sort(), ['followup', 'message'], 'one message; follow-ups on one day count once');
  const up = updatePerson(ctx, 'P16', { status: 'Replied' }, TODAY);
  assert.match(up.notes, /2026-11-15: status Replied/);
  assert.throws(() => updatePerson(ctx, 'P16', { status: 'Ghosted' }, TODAY), /status must be/);
  assert.equal(readRows(dir, 'people').length, 16);
});

test('a ticked step of the user\'s own on someone contacted is one follow-up a day; on them, skipped and re-ticks count nothing', () => {
  const day = (dir) => readSends(dir).filter((s) => s.type === 'followup' && s.key === `person:P1:${TODAY}`);
  const jonas = (dir) => readPeople({ dataRoot: dir }).find((p) => p.id === 'P1');
  const plan = 'plans/P1.md';
  const step2 = 'follow-up-message-to-jonas';

  // Ticked (step 2 is marked "mine"): one send, the button's note and next date.
  let dir = demoFolder();
  markStep({ dataRoot: dir }, { plan, step: step2, done: true }, TODAY);
  assert.equal(day(dir).length, 1);
  assert.match(jonas(dir).notes, /2026-11-15: followed up \(Follow-up message to Jonas\)/);
  assert.equal(jonas(dir).next_date, '2026-11-22');
  // The button the same day: still one send and one follow-up note.
  followedUp({ dataRoot: dir }, 'P1', TODAY);
  assert.equal(day(dir).length, 1);
  assert.equal(jonas(dir).notes.split(' | ').filter((n) => n.startsWith(`${TODAY}: followed up`)).length, 1);
  // Ticked again (already done): nothing more.
  markStep({ dataRoot: dir }, { plan, step: step2, done: true }, TODAY);
  assert.equal(day(dir).length, 1);

  // Untick the same day: the send and the note go.
  dir = demoFolder();
  markStep({ dataRoot: dir }, { plan, step: step2, done: true }, TODAY);
  markStep({ dataRoot: dir }, { plan, step: step2, done: false }, TODAY);
  assert.equal(day(dir).length, 0);
  assert.doesNotMatch(jonas(dir).notes, /followed up/);
  // ...but not when the button recorded a follow-up that day as well.
  dir = demoFolder();
  followedUp({ dataRoot: dir }, 'P1', TODAY);
  markStep({ dataRoot: dir }, { plan, step: step2, done: true }, TODAY);
  markStep({ dataRoot: dir }, { plan, step: step2, done: false }, TODAY);
  assert.equal(day(dir).length, 1, 'the button\'s follow-up stands');

  // Marked "on them", then ticked: nothing. Skipped: nothing.
  dir = demoFolder();
  markStep({ dataRoot: dir }, { plan, step: step2, state: 'theirs' }, TODAY);
  markStep({ dataRoot: dir }, { plan, step: step2, done: true }, TODAY);
  assert.equal(day(dir).length, 0);
  dir = demoFolder();
  markStep({ dataRoot: dir }, { plan, step: step2, state: 'skipped' }, TODAY);
  assert.equal(day(dir).length, 0);
  assert.doesNotMatch(jonas(dir).notes, /followed up/);

  // Mark sent, then tick the first-message step the same day: one action, the message only.
  dir = demoFolder();
  const tobias = readPeople({ dataRoot: dir }).find((p) => p.name === 'Tobias Hennig');
  markSent({ dataRoot: dir }, tobias.id, TODAY);
  markStep({ dataRoot: dir }, { plan: tobias.plan, step: 'connection-note-to-tobias', done: true }, TODAY);
  assert.deepEqual(readSends(dir).filter((s) => s.key.startsWith(`person:${tobias.id}`)).map((s) => s.type), ['message']);
});

test('demo: after his follow-up is ticked, Jonas waits for the meetup day, his own move then', () => {
  const dir = demoFolder();
  markStep({ dataRoot: dir }, { plan: 'plans/P1.md', step: 'follow-up-message-to-jonas', done: true }, TODAY);
  const jonas = peopleWithTracks({ dataRoot: dir }, { sends: readSends(dir), today: TODAY }).find((p) => p.id === 'P1');
  const meetup = readRows(dir, 'events').find((e) => e.name === 'Tessmar Perception Night');
  assert.equal(jonas.track.plan.next.n, 3);
  assert.equal(jonas.track.plan.next.mine, true);
  assert.equal(jonas.track.move, 'later');
  assert.equal(jonas.track.due, meetup.date, 'the day is the meetup, not the follow-up date');
});

test('a misclick: tick, untick, tick the same day is one follow-up, and the untick puts the step back as the user\'s', () => {
  const dir = demoFolder();
  const plan = 'plans/P1.md';
  const step = 'follow-up-message-to-jonas';
  const sends = () => readSends(dir).filter((s) => s.type === 'followup' && s.key === `person:P1:${TODAY}`).length;
  markStep({ dataRoot: dir }, { plan, step, done: true }, TODAY);
  markStep({ dataRoot: dir }, { plan, step, done: false }, TODAY);
  assert.equal(sends(), 0);
  const jonas = peopleWithTracks({ dataRoot: dir }, { sends: readSends(dir), today: TODAY }).find((p) => p.id === 'P1');
  assert.equal(jonas.track.plan.next.n, 2);
  assert.equal(jonas.track.plan.next.mine, true, 'the "mine" mark survives the tick');
  assert.equal(jonas.track.due, TODAY, 'due again today');
  assert.equal(jonas.track.move, 'mine');
  markStep({ dataRoot: dir }, { plan, step, done: true }, TODAY);
  assert.equal(sends(), 1);
  assert.deepEqual(applyStepMark({ state: 'mine' }, { done: true }, TODAY), { done_at: TODAY, state: 'mine', due: '' });
});

test('addPerson: two people on one post are two rows; readers give them different ids; nothing else looks one up by link', () => {
  const dir = demoFolder();
  const ctx = { dataRoot: dir, projectRoot: dir };
  const link = 'https://people.example.test/posts/two-hiring';
  const a = addPerson(ctx, { name: 'Greta Sand', company: 'Quaybright Systems', link, item: 'c9' });
  const b = addPerson(ctx, { name: 'Hans Sand', company: 'Quaybright Systems', link, item: 'c9' });
  assert.equal(a.what, 'added');
  assert.equal(b.what, 'added');
  const rows = readPeople(ctx).filter((p) => p.link === link);
  assert.deepEqual(rows.map((p) => p.name), ['Greta Sand', 'Hans Sand']);
  assert.notEqual(rows[0].id, rows[1].id);
  const marked = updatePerson(ctx, b.row.id, { status: 'Drafted' }, TODAY);
  assert.equal(marked.name, 'Hans Sand');
  assert.equal(readPeople(ctx).find((p) => p.id === a.row.id).status, 'Identified', 'the other person is untouched');
});
