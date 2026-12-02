// Leads: the saved items and what came of them, the stage rules, the next move, the joins by item,
// search, a lead's own plan and follow-up (leads.tsv), and the rules that keep Today from
// listing one thing twice.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { addDays } from '../lib/dates.mjs';
import { closeLead, leadDetail, leadsFrom, leadsToProcess, leadStage, loadCockpit, markLeadStep, readLeadRows, reopenLead, saveLeadPlan, searchInstall, updateLead } from '../lib/index.mjs';
import { personTrack, readStepMarks } from '../lib/people.mjs';
import { dayOffset, isNoReplyStep, parseActionPlan, planProgress, whenDay } from '../lib/plan.mjs';
import { readRows, updateRows } from '../lib/store.mjs';
import { demoFolder, standIn, tmp, TODAY } from './fakes.mjs';

const STATES = [{ id: 'applied', label: 'Applied', aliases: [], terminal: false }, { id: 'rejected', label: 'Rejected', aliases: [], terminal: true }];
const cap = (o) => ({ id: 'c1', saved_at: '2026-11-10T08:00:00.000Z', source: 'phone', link: '', text: '', note: '', status: 'processed', kind: 'other', verdict: 'v', next_step: 'n', result: '', sent_to: '', ...o });
const person = (o) => ({ id: 'P1', name: 'Ada Example', role: 'Lead', company: 'X', status: 'In process', item: 'c1', plan: '', next_date: '', next_step: '', track: { due: '', move: 'theirs' }, ...o });
const event = (o) => ({ id: 'E1', name: 'Route Hack', status: 'Watching', item: 'c1', date: '2026-12-20', deadline: '', ...o });
const todayView = (...items) => ({ zones: [{ id: 'do', items }, { id: 'wait', items: [] }] });
const leadsOf = (o) => leadsFrom({ today: TODAY, states: STATES, ...o });
const one = (o) => leadsOf(o)[0];

test('stage: not looked at, sent back, open, handled, nothing kept; each derived, never stored', () => {
  assert.equal(leadStage('new', { live: 3 }), 'new');
  assert.equal(leadStage('sent_back', { live: 3 }), 'sent_back');
  assert.equal(leadStage('processed', { live: 1, kept: 1 }), 'open');
  assert.equal(leadStage('processed', { live: 0, kept: 2 }), 'handled');
  assert.equal(leadStage('processed', { live: 0, kept: 0 }), 'nothing');
  assert.equal(leadStage('processed', { live: 2, kept: 2, closed: true }), 'handled', 'closed by the user wins over live rows');

  assert.equal(one({ captures: [cap({ status: 'new', kind: '' })] }).stageLabel, 'Not looked at');
  assert.equal(one({ captures: [cap({ status: 'sent_back' })] }).stageLabel, 'Sent back');
  assert.equal(one({ captures: [cap()], people: [person()] }).stageLabel, 'Open');
  assert.equal(one({ captures: [cap()], people: [person({ status: 'Closed' })] }).stageLabel, 'Handled');
  assert.equal(one({ captures: [cap()], events: [event({ date: '2026-11-01' })] }).stageLabel, 'Handled', 'an event that is over has ended');
  assert.equal(one({ captures: [cap()], events: [event({ status: 'Archived' })] }).stageLabel, 'Handled');
  assert.equal(one({ captures: [cap()] }).stageLabel, 'Nothing kept');
  assert.equal(one({ captures: [cap()], companies: [{ name: 'Lumen', item: 'c1' }] }).stageLabel, 'Handled', 'a company row is kept, and has nothing to end');
  assert.equal(leadsToProcess(leadsOf({ captures: [cap({ id: 'c1', status: 'new' }), cap({ id: 'c2', status: 'sent_back' }), cap({ id: 'c3' })] })), 2);
});

test('rows join a lead by item, and only by item; the briefs and drafts its people name come along', () => {
  const leads = leadsOf({
    captures: [cap({ id: 'c1' }), cap({ id: 'c2' })],
    people: [person({ id: 'P1', item: 'c1', brief: 'briefs/x.md', draft: 'drafts/P1.md' }), person({ id: 'P2', name: 'Ben', item: 'c1', brief: 'briefs/x.md' }), person({ id: 'P3', name: 'Other', item: 'c2' }), person({ id: 'P4', name: 'Stray', item: '' })],
    events: [event({ id: 'E1', item: 'c1' }), event({ id: 'E2', item: 'c2', name: 'Other event' })],
    companies: [{ name: 'Lumenfeld', link: 'https://x.example.test', line: 'seed', item: 'c2' }],
  });
  const a = leads.find((l) => l.id === 'c1');
  const b = leads.find((l) => l.id === 'c2');
  assert.deepEqual(a.people.map((p) => p.id), ['P1', 'P2']);
  assert.deepEqual(a.events.map((e) => e.id), ['E1']);
  assert.deepEqual(b.people.map((p) => p.id), ['P3']);
  assert.deepEqual(b.companies.map((c) => c.name), ['Lumenfeld']);
  assert.deepEqual(a.files.map((f) => f.path), ['briefs/x.md', 'drafts/P1.md'], 'one brief shared by two people is listed once');
});

test('jobs: matched by the capture link against tracker urls, by the result, by a person linked to a row; else "sent to career-ops\' inbox"', () => {
  const jobs = [7, 8, 9].map((num) => ({ num, company: `Co${num}`, role: 'Engineer', status: 'Applied', score: 4, followUp: '' }));
  const trackerRows = [{ num: 7, url: 'https://jobs.example.test/x/engineer?utm_source=phone' }];
  const byLink = one({ captures: [cap({ link: 'https://jobs.example.test/x/engineer', sent_to: 'career-ops inbox' })], jobs, trackerRows });
  assert.deepEqual(byLink.jobs.map((j) => [j.num, j.via]), [[7, 'its link']]);
  assert.equal(byLink.handoff, '', 'matched, so it is not still waiting in the inbox');
  const byResult = one({ captures: [cap({ result: 'people.tsv P1; career-ops evaluated the job as #8' })], jobs });
  assert.deepEqual(byResult.jobs.map((j) => j.num), [8]);
  const byPerson = one({ captures: [cap()], people: [person()], jobs, links: [{ from: 'person:P1', to: 'job:9', note: '' }] });
  assert.deepEqual(byPerson.jobs.map((j) => j.num), [9]);
  const waiting = one({ captures: [cap({ link: 'https://jobs.example.test/never', sent_to: 'career-ops inbox 2026-11-14' })], jobs, trackerRows });
  assert.equal(waiting.jobs.length, 0);
  assert.equal(waiting.handoff, "sent to career-ops' inbox");
  assert.equal(waiting.stageLabel, 'Open', 'a pending evaluation is something live');
  const rejected = one({ captures: [cap({ result: 'evaluated as #7' })], jobs: [{ ...jobs[0], status: 'Rejected' }] });
  assert.equal(rejected.stageLabel, 'Handled', 'a job in a terminal state has ended');
});

test('the next move: the earliest day among what is the user\'s own, else among everything live; zones follow', () => {
  const doP = { kind: 'person', ref: 'P2', zone: 'do', verb: 'Next step', why: 'Step 2 of 3: Follow-up' };
  const l = one({
    captures: [cap()],
    people: [person({ id: 'P1', name: 'Early but theirs', track: { due: '2026-11-16', move: 'theirs' } }), person({ id: 'P2', name: 'Late and mine', track: { due: '2026-11-30', move: 'mine' } }), person({ id: 'P3', name: 'Mine earlier', track: { due: '2026-11-20', move: 'mine' } })],
    todayView: todayView(doP, { kind: 'person', ref: 'P3', zone: 'do', verb: 'Follow up', why: 'Follow-up date has come' }),
  });
  assert.equal(l.next.ref, 'P3');
  assert.equal(l.next.day, '2026-11-20');
  assert.equal(l.zone, 'do');
  assert.equal(l.verb, 'Follow up');
  assert.equal(l.view, 'next');

  const waiting = one({ captures: [cap()], people: [person({ track: { due: '2026-11-25', move: 'theirs' } }), person({ id: 'P2', name: 'B', track: { due: '2026-11-18', move: 'theirs' } })] });
  assert.equal(waiting.zone, 'wait');
  assert.equal(waiting.view, 'onthem');
  assert.equal(waiting.next.ref, 'P2', 'nothing is mine: the earliest of all');

  const ev = one({ captures: [cap()], events: [event({ deadline: '2026-11-18', date: '2026-12-20' })] });
  assert.equal(ev.next.day, '2026-11-18', 'the registration deadline comes before the date');
  const evAfter = one({ captures: [cap()], events: [event({ deadline: '2026-11-01', date: '2026-12-20' })] });
  assert.equal(evAfter.next.day, '2026-12-20', 'a deadline that has passed is not the next day');

  const fresh = one({ captures: [cap({ status: 'new' })] });
  assert.equal(fresh.zone, 'do');
  assert.equal(fresh.verb, 'Process');
  assert.match(fresh.why, /process my inbox/);
  assert.equal(one({ captures: [cap()], people: [person({ status: 'Closed' })] }).zone, 'arch');
  assert.equal(one({ captures: [cap()] }).view, 'nothing');
});

test('search finds a lead by its note, text, verdict or link', () => {
  const dir = demoFolder();
  const hit = (q) => searchInstall({ dataRoot: dir, projectRoot: dir }, q).groups.find((g) => g.id === 'lead')?.items.map((i) => i.ref) || [];
  assert.deepEqual(hit('fallback'), ['c3'], 'the note');
  assert.deepEqual(hit('Lumenfeld'), ['c2'], 'the text');
  assert.deepEqual(hit('recruiting tool sales'), ['c8'], 'the verdict');
  assert.deepEqual(hit('lumenfeld-robotics'), ['c2'], 'the link');
  const item = searchInstall({ dataRoot: dir, projectRoot: dir }, 'fallback').groups.find((g) => g.id === 'lead').items[0];
  assert.equal(item.status, 'Processed');
});

test('the title is the subject of the lead, not the note', () => {
  const t = (o) => one({ captures: [cap({ note: 'my note', text: 'Saved text here', link: 'https://x.example.test/a/b?utm=1', ...o.cap })], ...o });
  assert.equal(t({ people: [person()] }).title, 'Ada Example, X');
  assert.equal(t({ people: [person(), person({ id: 'P2', name: 'Ben' }), person({ id: 'P3', name: 'Cy' })] }).title, 'Ada Example, X and 2 more');
  assert.equal(t({ cap: { kind: 'event' }, events: [event()] }).title, 'Route Hack');
  assert.equal(t({ cap: { kind: 'company' }, companies: [{ name: 'Lumenfeld', item: 'c1' }] }).title, 'Lumenfeld');
  assert.equal(t({ cap: { kind: 'job', result: 'as #8' }, jobs: [{ num: 8, company: 'Co8', role: 'Engineer', status: 'Applied' }] }).title, 'Co8: Engineer');
  assert.equal(t({ cap: { status: 'new' } }).title, 'Saved text here');
  assert.equal(t({ cap: { status: 'new', text: '' } }).title, 'x.example.test/a/b');
  assert.equal(t({}).note, 'my note');
});

test('demo: eight saved items, one per kind of outcome, and Today lists none of them twice', () => {
  const dir = demoFolder();
  const c = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY, sync: false });
  const by = Object.fromEntries(c.leads.map((l) => [l.id, l]));
  assert.equal(c.leads.length, 8);
  assert.deepEqual(Object.fromEntries(c.leads.map((l) => [l.id, l.stage])),
    { c1: 'open', c2: 'handled', c3: 'open', c4: 'open', c5: 'handled', c6: 'open', c7: 'new', c8: 'nothing' });
  assert.deepEqual(by.c1.people.map((p) => p.id), ['P1']);
  assert.deepEqual(by.c1.events.map((e) => e.id), ['E1']);
  assert.deepEqual(by.c1.jobs.map((j) => j.num), [5], 'the job the result names and the person is linked to');
  assert.equal(by.c1.zone, 'do', 'Jonas\'s next step is due today');
  assert.deepEqual(by.c3.people.map((p) => p.name), ['Lena Wiesner', 'Jakob Rehm'], 'two people on one post, both kept');
  assert.equal(by.c3.files[0].path, 'drafts/P14-lena-wiesner.md');
  assert.equal(by.c6.handoff, "sent to career-ops' inbox");
  assert.equal(by.c7.zone, 'do');
  assert.equal(leadsToProcess(c.leads), 1);
  // c4 has its own plan and no person: it is on Today once, under Waiting, with the planned day.
  assert.equal(by.c4.people.length, 0);
  assert.equal(by.c4.own.progress.next.title, 'Write the application');
  assert.equal(by.c4.own.day, addDays(TODAY, 20));
  const rows = c.todayView.zones.flatMap((z) => z.items).filter((i) => i.kind === 'lead');
  assert.deepEqual(rows.map((r) => [r.ref, r.zone, r.day]), [['c4', 'wait', addDays(TODAY, 20)]]);
  // A search hit and a pane for it
  const d = leadDetail({ dataRoot: dir, projectRoot: dir }, 'c4', TODAY);
  assert.equal(d.steps.length, 3);
  assert.equal(d.steps[0].done, true);
  assert.throws(() => leadDetail({ dataRoot: dir, projectRoot: dir }, 'c99', TODAY), /No lead c99/);
});

// ------------------------------------------------------------------ the lead's own plan (leads.tsv)

const PLAN = `# Fellowship

## Action plan

### 1. Check eligibility
- When: now

### 2. Write the application
- When: by 15 Jan 2027
- Files: cv.pdf

### 3. Follow up after the programme answers
- When: day 14, if no reply
`;

test('lead plan: stored as plans/<item>.md, ticked through steps.tsv, next date set, closed and reopened; every write is dated', () => {
  const dir = demoFolder();
  const ctx = { dataRoot: dir, projectRoot: dir };
  assert.throws(() => saveLeadPlan(ctx, 'c99', PLAN, TODAY), /No lead c99/);
  assert.throws(() => saveLeadPlan(ctx, 'c2', '# nothing', TODAY), /no steps/);
  const r = saveLeadPlan(ctx, 'c2', PLAN, TODAY);
  assert.equal(r.plan, 'plans/c2.md');
  assert.ok(fs.existsSync(path.join(dir, 'data', 'cockpit', 'plans', 'c2.md')));
  assert.equal(readLeadRows(ctx).get('c2').status, 'open');
  const tick = markLeadStep(ctx, { item: 'c2', step: 'check-eligibility', done: true }, TODAY);
  assert.equal(tick.mark.done_at, TODAY);
  assert.deepEqual(readStepMarks(ctx).get('plans/c2.md').get('check-eligibility'), { done_at: TODAY, state: '', due: '' });
  assert.throws(() => markLeadStep(ctx, { item: 'c2', step: 'nope', done: true }, TODAY), /No step/);
  const up = updateLead(ctx, 'c2', { next_date: '2026-12-01', note: 'asked them about the deadline' }, TODAY);
  assert.equal(up.next_date, '2026-12-01');
  assert.match(up.notes, /2026-11-15: next date 2026-12-01 \| 2026-11-15: asked them about the deadline/);
  assert.throws(() => updateLead(ctx, 'c2', { next_date: 'soon' }, TODAY), /YYYY-MM-DD/);
  assert.throws(() => closeLead(ctx, 'c2', 'Because', TODAY), /reason must be one of/);
  const closed = closeLead(ctx, 'c2', 'Deadline passed', TODAY);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.next_date, '');
  assert.match(closed.notes, /2026-11-15: closed: Deadline passed$/);
  let c = loadCockpit(ctx, { today: TODAY, sync: false });
  assert.equal(c.leads.find((l) => l.id === 'c2').stage, 'handled');
  assert.equal(c.todayView.zones.flatMap((z) => z.items).some((i) => i.kind === 'lead' && i.ref === 'c2'), false, 'a closed lead has nothing on Today');
  reopenLead(ctx, 'c2', TODAY);
  c = loadCockpit(ctx, { today: TODAY, sync: false });
  assert.equal(c.leads.find((l) => l.id === 'c2').stage, 'open', 'reopened with a plan step left to do');
  assert.equal(readRows(dir, 'leads').length, 2, 'c4 (demo) and c2');
});

test('closed in leads.tsv is Handled whatever its people and events say', () => {
  const own = new Map([['c1', { row: { item: 'c1', plan: '', next_date: '', status: 'closed', notes: '2026-11-14: closed: Not a fit' }, steps: [], marks: new Map() }]]);
  const l = one({ captures: [cap()], people: [person()], events: [event()], own });
  assert.equal(l.stage, 'handled');
  assert.equal(l.zone, 'arch');
  assert.match(l.why, /Closed: Not a fit/);
  assert.equal(l.closed, true);
});

test('Today: a lead\'s own step or date counts only when no person of that lead carries the same plan', () => {
  const steps = parseActionPlan(PLAN);
  const row = { item: 'c1', plan: 'plans/c1.md', next_date: '', status: 'open', notes: '' };
  const own = new Map([['c1', { row, steps, marks: new Map() }]]);
  const alone = one({ captures: [cap()], own });
  assert.equal(alone.own.item.zone, 'do');
  assert.equal(alone.own.item.verb, 'Next step');
  assert.equal(alone.own.item.why, 'Step 1 of 3: Check eligibility');
  const shared = one({ captures: [cap()], people: [person({ plan: 'plans/c1.md' })], own });
  assert.equal(shared.own.shared, true);
  assert.equal(shared.own.item, null, 'the person carries the plan: Today lists the person, not the lead');
  // only a date: Follow up when it has come, waiting before
  const dated = (d) => one({ captures: [cap()], own: new Map([['c1', { row: { item: 'c1', plan: '', next_date: d, status: 'open', notes: '' }, steps: [], marks: new Map() }]]) });
  assert.equal(dated('2026-11-15').own.item.verb, 'Follow up');
  assert.equal(dated('2026-11-20').own.item.zone, 'wait');
  assert.equal(dated('2026-11-20').next.day, '2026-11-20', 'a lead\'s next date is its next day');
});

// ------------------------------------------------------------------ C2 to C4

test('C2: a dated step "by 15 Jan 2027" is read by whenDay and shown on Today as the lead\'s day', () => {
  assert.equal(whenDay('by 15 Jan 2027', TODAY), '2027-01-15');
  assert.equal(whenDay('apply by Jan 15, 2027', TODAY), '2027-01-15');
  const steps = parseActionPlan(PLAN);
  const marks = new Map([['check-eligibility', { done_at: TODAY, state: '', due: '' }]]);
  const nx = planProgress(steps, marks, TODAY).next;
  assert.equal(nx.title, 'Write the application');
  assert.equal(nx.planned, '2027-01-15');
  const own = new Map([['c1', { row: { item: 'c1', plan: 'plans/c1.md', next_date: '', status: 'open', notes: '' }, steps, marks }]]);
  const l = one({ captures: [cap()], own });
  assert.equal(l.own.item.zone, 'wait', 'the user\'s step, on a later day');
  assert.equal(l.own.item.day, '2027-01-15');
});

test('C3: once they answered, a step for the silence ("if no reply") is passed, with no mark written; a stale follow-up date calls nothing due', () => {
  const steps = parseActionPlan(`## Action plan

### 1. Connection note
- When: done

### 2. Nudge if no reply
- When: day 7, if no reply

### 3. Prepare for the call
- When: now
`);
  assert.equal(isNoReplyStep(steps[1]), true);
  assert.equal(isNoReplyStep({ title: 'Reply in German if he answered in German', when: 'now' }), false);
  const marks = new Map([['connection-note', { done_at: '2026-11-01', state: '', due: '' }]]);
  assert.equal(planProgress(steps, marks, TODAY).next.key, 'nudge-if-no-reply');
  const after = planProgress(steps, marks, TODAY, { replied: true });
  assert.equal(after.next.key, 'prepare-for-the-call');
  assert.equal(after.skipped, 1);
  assert.equal(marks.size, 1, 'nothing was written');
  const p = { id: 'P1', status: 'Replied', next_date: '2026-11-08', notes: '2026-11-01: sent | 2026-11-10: replied: happy to talk | 2026-11-10: status Replied' };
  const t = personTrack(p, { steps, marks, today: TODAY });
  assert.equal(t.plan.next.key, 'prepare-for-the-call');
  assert.equal(t.due, '', 'the follow-up date of 8 Nov was for the silence; they answered on 10 Nov');
  const fresh = personTrack({ ...p, next_date: '2026-11-20' }, { steps, marks, today: TODAY });
  assert.equal(fresh.due, '2026-11-20', 'a date set after the reply stands');
  const quiet = personTrack({ ...p, status: 'In process', notes: '2026-11-01: sent' }, { steps, marks, today: TODAY });
  assert.equal(quiet.plan.next.key, 'nudge-if-no-reply', 'not replied: the step is still the next one');
});

test('C4: the first follow-up day is "day N" of the next step when it names one, else three days', async () => {
  assert.equal(dayOffset('day 7, if no reply'), 7);
  assert.equal(dayOffset('3 days after he accepts'), 3);
  const { addPerson, markSent, markStep, savePlan, readPeople } = await import('../lib/people.mjs');
  const dir = demoFolder();
  const ctx = { dataRoot: dir };
  const plan = `## Action plan

### 1. Connection note
- When: now

### 2. Follow up
- When: day 7, if no reply
`;
  const a = addPerson(ctx, { name: 'Sent Sam', company: 'Q', link: 'https://people.example.test/sam' });
  savePlan(ctx, a.row.id, plan, TODAY);
  assert.equal(markSent(ctx, a.row.id, TODAY).next_date, addDays(TODAY, 7), 'by "mark sent"');
  const b = addPerson(ctx, { name: 'Tick Tina', company: 'Q', link: 'https://people.example.test/tina' });
  savePlan(ctx, b.row.id, plan, TODAY);
  markStep(ctx, { plan: `plans/${b.row.id}.md`, step: 'connection-note', done: true }, TODAY);
  assert.equal(readPeople(ctx).find((p) => p.id === b.row.id).next_date, addDays(TODAY, 7), 'by the first tick');
  const c = addPerson(ctx, { name: 'Plain Pia', company: 'Q', link: 'https://people.example.test/pia' });
  savePlan(ctx, c.row.id, plan.replace('day 7, if no reply', '3 days after the note'), TODAY);
  assert.equal(markSent(ctx, c.row.id, TODAY).next_date, addDays(TODAY, 3), 'no "day N": the usual three days');
});

test('C5: event entry is one of the six values, in capture and in the cockpit', async () => {
  const { addRecord } = await import('../../capture/lib/records.mjs');
  const { updateEvent, addEvent } = await import('../lib/events.mjs');
  const dir = tmp('entry');
  assert.throws(() => addRecord(dir, 'events', { name: 'X', date: '2026-12-01', entry: 'closed' }), /entry must be one of open, registration, application, invite only, students only, sold out/);
  assert.equal(addRecord(dir, 'events', { name: 'X', date: '2026-12-01', entry: 'Invite Only' }).row.entry, 'invite only');
  const root = demoFolder();
  const ctx = { dataRoot: root };
  assert.throws(() => updateEvent(ctx, 'E1', { entry: 'closed' }, TODAY), /entry must be one of/);
  assert.throws(() => addEvent(ctx, { name: 'Y', date: '2026-12-02', entry: 'closed' }), /entry must be one of/);
  assert.equal(updateEvent(ctx, 'E1', { entry: 'sold out' }, TODAY).entry, 'sold out');
});

// ------------------------------------------------------------------ the command line

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'cockpit.mjs');
const root = standIn();
const home = tmp('home');
const cockpit = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...process.env, CAREER_OPS_DIR: root, CAREER_COCKPIT_HOME: home, COCKPIT_TODAY: TODAY }, encoding: 'utf8', timeout: 60_000, windowsHide: true }, (err, stdout, stderr) => {
    let json = null;
    try { json = JSON.parse(stdout); } catch { /* text */ }
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr, json });
  });
});

test('cli: lead show, plan set, update, close, reopen, and step on a lead plan', async () => {
  const file = path.join(tmp('plan'), 'c5.md');
  fs.writeFileSync(file, PLAN);
  assert.equal((await cockpit('lead', 'show', 'c99')).code, 1);
  assert.match((await cockpit('lead', 'show', 'P1')).stderr, /not a saved item/);
  const set = await cockpit('lead', 'plan', 'set', 'c8', '--file', file, '--json');
  assert.equal(set.code, 0, set.stderr);
  assert.equal(set.json.plan, 'plans/c8.md');
  assert.equal(set.json.steps.length, 3);
  const step = await cockpit('step', 'c8', '1', '--done', '--json');
  assert.equal(step.code, 0, step.stderr);
  assert.equal(step.json.mark.done_at, TODAY);
  const upd = await cockpit('lead', 'update', 'c8', '--next-date', '2027-01-10', '--note', 'asked a friend there');
  assert.equal(upd.code, 0, upd.stderr);
  const show = await cockpit('lead', 'show', 'c8', '--json');
  assert.equal(show.json.lead.own.nextDate, '2027-01-10');
  assert.equal(show.json.steps[0].done, true);
  assert.match((await cockpit('lead', 'show', 'c8')).stdout, /\[x\] 1\. Check eligibility/);
  const bad = await cockpit('lead', 'close', 'c8', '--reason', 'Whatever');
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--reason must be one of: Done, Not a fit, Deadline passed, Programme closed, Became an application, Other/);
  assert.equal((await cockpit('lead', 'close', 'c8', '--reason', 'Programme closed')).code, 0);
  assert.equal((await cockpit('lead', 'show', 'c8', '--json')).json.lead.stage, 'handled');
  assert.equal((await cockpit('lead', 'reopen', 'c8')).code, 0);
  assert.equal((await cockpit('lead', 'show', 'c8', '--json')).json.lead.closed, false);
  assert.match((await cockpit('step', 'c7', '1', '--done')).stderr, /no plan of its own/);
});

test('cli: doctor passes on an install with an empty tracker (a warning, exit 0)', async () => {
  const empty = standIn({ demo: false });
  const r = await new Promise((resolve) => {
    execFile(process.execPath, [BIN, 'doctor'], { env: { ...process.env, CAREER_OPS_DIR: empty, CAREER_COCKPIT_HOME: home }, encoding: 'utf8', timeout: 60_000, windowsHide: true }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /warn status writes: The tracker has no rows yet/);
  assert.match(r.stdout, /Cockpit can read and write this install/);
});

// ------------------------------------------------------------------ cold-run fixes

test('1: the first send recomputes the follow-up day: the next step\'s relative day, else three; a pre-send date is not kept', async () => {
  const { addPerson, markSent, savePlan, markStep, readPeople } = await import('../lib/people.mjs');
  const dir = demoFolder();
  const ctx = { dataRoot: dir };
  const plan = (when) => `## Action plan

### 1. Connection note
- When: now

### 2. Follow up
- When: ${when}
`;
  const mk = (name, extra, when) => {
    const a = addPerson(ctx, { name, company: 'Q', link: `https://people.example.test/${name.replace(/ /g, '-')}`, next_date: addDays(TODAY, 10), ...extra });
    if (when) savePlan(ctx, a.row.id, plan(when), TODAY);
    return a.row.id;
  };
  assert.equal(markSent(ctx, mk('Pre Date One', {}, 'day 7, if no reply'), TODAY).next_date, addDays(TODAY, 7));
  assert.equal(markSent(ctx, mk('Pre Date Two', {}, '5 days after the message'), TODAY).next_date, addDays(TODAY, 5), '"N days after" reads like "day N"');
  assert.equal(markSent(ctx, mk('Pre Date Three', {}, ''), TODAY).next_date, addDays(TODAY, 3), 'no plan: three days, not the earlier date of 10');
  const t = mk('Pre Date Four', {}, '4 days after the message');
  markStep(ctx, { plan: `plans/${t}.md`, step: 'connection-note', done: true }, TODAY);
  assert.equal(readPeople(ctx).find((p) => p.id === t).next_date, addDays(TODAY, 4), 'by the first tick too');
});

test('2: cockpit person add takes --item, so a company\'s people join the lead', async () => {
  const add = await cockpit('person', 'add', '--name', 'Cara Item', '--company', 'Lumenfeld Robotics', '--link', 'https://people.example.test/cara-item', '--item', 'c2', '--json');
  assert.equal(add.code, 0, add.stderr);
  assert.equal(add.json.person.item, 'c2');
  const show = await cockpit('lead', 'show', 'c2', '--json');
  assert.deepEqual(show.json.lead.people.map((p) => p.name), ['Cara Item']);
});

test('3 and 7: a lead plan step "day N" is N days after its first done step; a dated "by" step is Do now a week before and overdue after', () => {
  const mkOwn = (planText, marks) => new Map([['c1', { row: { item: 'c1', plan: 'plans/c1.md', next_date: '', status: 'open', notes: '' }, steps: parseActionPlan(planText), marks: new Map(Object.entries(marks)) }]]);
  const relPlan = '## Action plan\n\n### 1. Write to them\n- When: now\n\n### 2. Nudge\n- When: day 7, if no reply\n';
  const done = (d) => ({ 'write-to-them': { done_at: d, state: '', due: '' } });
  const nothing = one({ captures: [cap()], own: mkOwn(relPlan, {}) });
  assert.equal(nothing.own.progress.next.title, 'Write to them');
  const fresh = one({ captures: [cap()], own: mkOwn(relPlan, done(TODAY)) });
  assert.equal(fresh.own.day, addDays(TODAY, 7));
  assert.equal(fresh.own.item.zone, 'wait', 'not due yet');
  const due = one({ captures: [cap()], own: mkOwn(relPlan, done(addDays(TODAY, -8))) });
  assert.equal(due.own.day, addDays(TODAY, -1));
  assert.equal(due.own.item.zone, 'do', 'the nudge is due');
  assert.match(due.own.item.why, /was due \d{4}-\d{2}-\d{2}/, 'a passed relative day is labelled like a passed "by" date');
  const byPlan = (d) => `## Action plan\n\n### 1. Submit the application\n- When: by ${d}\n`;
  const far = one({ captures: [cap()], own: mkOwn(byPlan('2026-12-20'), {}) });
  assert.equal(far.own.item.zone, 'wait');
  const near = one({ captures: [cap()], own: mkOwn(byPlan('2026-11-20'), {}) });
  assert.equal(near.own.item.zone, 'do', 'five days out is within the week');
  assert.equal(near.own.item.day, '2026-11-20');
  assert.match(near.own.item.why, /by 2026-11-20/);
  const late = one({ captures: [cap()], own: mkOwn(`${byPlan('2026-11-10')}\n### 2. Then the interview\n- When: by 2026-12-30\n`, {}) });
  assert.equal(late.own.item.zone, 'do');
  assert.match(late.own.item.why, /was due 2026-11-10/);
  assert.equal(late.own.item.day, '2026-11-10', 'a passed date stays on the row as overdue, not undated');
});

test('4: closing a lead also ends its live people and watched events; --keep-rows does not; undo puts all back', async () => {
  const dir = demoFolder();
  const ctx = { dataRoot: dir, projectRoot: dir };
  const before = loadCockpit(ctx, { today: TODAY, sync: false });
  assert.deepEqual(before.leads.find((l) => l.id === 'c1').alsoCloses.map((x) => x.name), ['Jonas Reuter', 'Tessmar Perception Night']);
  const kept = closeLead(ctx, 'c1', 'Done', TODAY, { keepRows: true });
  assert.deepEqual(kept.alsoClosed, { people: [], events: [] });
  assert.equal(readRows(dir, 'people').find((p) => p.id === 'P1').status, 'In process');
  reopenLead(ctx, 'c1', TODAY);
  const r = closeLead(ctx, 'c1', 'Done', TODAY);
  assert.deepEqual(r.alsoClosed, { people: ['P1'], events: ['E1'] });
  const p1 = readRows(dir, 'people').find((p) => p.id === 'P1');
  assert.equal(p1.status, 'Closed');
  assert.match(p1.notes, /closed: Talked, ended well/);
  assert.equal(readRows(dir, 'events').find((e) => e.id === 'E1').status, 'Skipped');
  assert.match(r.notes, /closed: Done \(also ended P1, E1\)/);
  const c = loadCockpit(ctx, { today: TODAY, sync: false });
  assert.equal(c.todayView.zones.flatMap((z) => z.items).some((i) => i.kind === 'person' && i.ref === 'P1' && i.zone !== 'arch'), false);
  const c3 = closeLead(ctx, 'c3', 'Programme closed', TODAY);
  assert.match(readRows(dir, 'people').find((p) => p.id === 'P14').notes, /closed: Deadline passed/);
  assert.deepEqual(c3.alsoClosed.people.sort(), ['P14', 'P15']);
});

test('4: the page\'s close is undone in one step', async () => {
  const s = await import('../server.mjs');
  const dir = standIn();
  const app = s.createCockpitServer({ folder: dir, port: 0, today: () => TODAY });
  const { port } = await app.listen();
  const call = async (method, p, body) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
  const closed = await call('POST', '/api/lead/c1/close', { reason: 'Not a fit' });
  assert.equal((await call('GET', '/api/state')).people.find((p) => p.id === 'P1').status, 'Closed');
  await call('POST', '/api/undo', { token: closed.undo });
  const st = await call('GET', '/api/state');
  assert.equal(st.people.find((p) => p.id === 'P1').status, 'In process');
  assert.equal(st.events.find((e) => e.id === 'E1').status, 'Watching');
  assert.equal(st.leads.find((l) => l.id === 'c1').closed, false);
  await app.close();
});

test('5 and 8: Today rows of leads use the lead subject; the process line is in todayView', () => {
  const dir = demoFolder();
  const c = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY, sync: false });
  const row = c.todayView.zones.flatMap((z) => z.items).find((i) => i.kind === 'lead');
  assert.equal(row.title, 'Ardelune Founders Fellowship', 'the event, not the note "Founder side of robotics?"');
  assert.equal(row.status, 'Open', 'the status column of a Waiting row is the lead\'s stage');
  assert.equal(c.todayView.processLine, "1 saved lead to process: say 'process my inbox' in Claude Code");
  assert.equal(c.todayView.toProcess, 1);
});

test('6: lead show prints the saved item\'s next step and the plan\'s next step and day', async () => {
  const out = (await cockpit('lead', 'show', 'c4')).stdout;
  assert.match(out, /Next \(from the saved item\): Decide before the application closes/);
  assert.match(out, /next step 2 "Write the application" \(by \d+ \w+\), next day \d{4}-\d{2}-\d{2}/);
  assert.doesNotMatch(out, /next date none/);
  assert.match((await cockpit('state')).stdout, /1 saved lead to process/);
});

test('9: cockpit start honours COCKPIT_TODAY', async () => {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [BIN, 'start', '--port', '0'], { env: { ...process.env, CAREER_OPS_DIR: root, CAREER_COCKPIT_HOME: home, COCKPIT_TODAY: TODAY }, windowsHide: true });
  try {
    const url = await new Promise((resolve, reject) => {
      let out = '';
      const t = setTimeout(() => reject(new Error('no start line')), 20_000);
      child.stdout.on('data', (d) => { out += d; const m = /Cockpit on (http:\/\/\S+)/.exec(out); if (m) { clearTimeout(t); resolve(m[1]); } });
      child.on('exit', () => reject(new Error(`exited: ${out}`)));
    });
    const st = await (await fetch(`${url}api/state`)).json();
    assert.equal(st.today, TODAY);
  } finally { child.kill(); }
});

test('1: setting Replied clears a follow-up date from before the reply', async () => {
  const { updatePerson, readPeople } = await import('../lib/people.mjs');
  const dir = demoFolder();
  const ctx = { dataRoot: dir };
  const id = 'P11'; // Matteo, In process, next date in two days
  const date = readPeople(ctx).find((x) => x.id === id).next_date;
  assert.ok(date);
  assert.equal(updatePerson(ctx, id, { status: 'Replied' }, addDays(date, 1)).next_date, '', 'a date before the reply goes');
  const q = updatePerson(ctx, 'P7', { status: 'Replied', next_date: '2026-12-20' }, TODAY);
  assert.equal(q.next_date, '2026-12-20', 'a date set in the same update stays');
});

test('3: a plan whose deadline passed with steps open, and a watched event whose registration closed, ask for a decision', () => {
  const steps = parseActionPlan('## Action plan\n\n### 1. Prepare\n- When: by 2026-11-05\n\n### 2. Submit\n- When: by 2026-11-10\n');
  const mk = (nextDate) => new Map([['c1', { row: { item: 'c1', plan: 'plans/c1.md', next_date: nextDate, status: 'open', notes: '' }, steps, marks: new Map() }]]);
  const l = one({ captures: [cap()], own: mk('') });
  assert.equal(l.own.item.verb, 'Decide');
  assert.equal(l.own.item.group, 'decide');
  assert.equal(l.own.item.why, 'Deadline 2026-11-10 passed: close it or set a new date');
  assert.deepEqual(l.own.item.acts, ['lead-close-deadline', 'lead-later']);
  assert.equal(l.zone, 'do');
  const later = one({ captures: [cap()], own: mk('2026-11-22') });
  assert.notEqual(later.own.item.verb, 'Decide', 'a new date set by the user ends the question');
  const dir = demoFolder();
  const root2 = { dataRoot: dir, projectRoot: dir };
  updateRows(dir, 'events', (rows) => { rows.find((e) => e.id === 'E3').deadline = '2026-11-10'; });
  const c = loadCockpit(root2, { today: TODAY, sync: false });
  const it = c.todayView.zones[0].items.find((i) => i.kind === 'event' && i.ref === 'E3');
  assert.equal(it.verb, 'Decide');
  assert.equal(it.day, '2026-11-10');
  assert.match(it.why, /Registration deadline 2026-11-10 passed/);
});

test('2: sent on day 0 (follow-up day 7), replied on day 2: the day-7 date is gone from the row and from the track', async () => {
  const { addPerson, markSent, savePlan, updatePerson, readPeople, peopleWithTracks } = await import('../lib/people.mjs');
  const { personDetail } = await import('../lib/detail.mjs');
  const dir = demoFolder();
  const ctx = { dataRoot: dir };
  const a = addPerson(ctx, { name: 'Reply Rita', company: 'Q', link: 'https://people.example.test/rita' });
  savePlan(ctx, a.row.id, '## Action plan\n\n### 1. Note\n- When: now\n\n### 2. Nudge\n- When: day 7, if no reply\n', TODAY);
  assert.equal(markSent(ctx, a.row.id, TODAY).next_date, addDays(TODAY, 7));
  const day2 = addDays(TODAY, 2);
  const after = updatePerson(ctx, a.row.id, { status: 'Replied' }, day2);
  assert.equal(after.next_date, '');
  const d = personDetail({ dataRoot: dir, projectRoot: dir }, a.row.id, day2);
  assert.equal(d.person.next_date, '');
  assert.notEqual(d.track.due, addDays(TODAY, 7));
  const kept = updatePerson(ctx, a.row.id, { status: 'Conversation', next_date: addDays(TODAY, 9) }, day2);
  assert.equal(kept.next_date, addDays(TODAY, 9), 'a date set in the same update stays');
});

// ------------------------------------------------------------------ the job path, end to end

test('the job path: a post names a posting, send-job hands over the posting, import-tracker writes a markdown URL cell, and the lead finds the job', async () => {
  const { addAppliedJob } = await import('../lib/careerops-write.mjs');
  const { writeTable } = await import('../../capture/lib/tsv.mjs');
  const { COLUMNS } = await import('../../capture/lib/captures.mjs');
  const { readTracker } = await import('../lib/careerops-read.mjs');
  const dir = standIn();
  const t = path.join(dir, 'data', 'applications.md');
  fs.writeFileSync(t, fs.readFileSync(t, 'utf8').replace('| Location |', '| Location | URL |'));
  const posting = 'https://jobs.example.test/vellmar/ml-engineer-munich';
  const r = addAppliedJob({ dataRoot: dir, projectRoot: dir, company: 'Vellmar', role: 'ML Engineer', link: posting });
  assert.match(fs.readFileSync(t, 'utf8'), /\[jobs\.example\.test\]\(https:\/\/jobs\.example\.test\/vellmar\/ml-engineer-munich\)/, 'written as a markdown link');
  assert.equal(readTracker({ dataRoot: dir }).rows.find((x) => x.num === r.num).url, posting, 'read back as the plain URL');
  const post = 'https://people.example.test/kai-vellmar/posts/hiring-ml';
  const rows = [
    { id: 'c11', saved_at: TODAY + 'T08:00:00.000Z', source: 'phone', link: post, text: 'We hire an ML engineer: ' + posting + ' Write to me.', note: 'Worth a look', status: 'processed', kind: 'job', verdict: 'v', next_step: 'n', sent_to: 'career-ops inbox ' + TODAY, sent_link: posting },
    { id: 'c12', saved_at: TODAY + 'T08:00:00.000Z', source: 'phone', link: post, text: 'Again: ' + posting, note: '', status: 'processed', kind: 'job', verdict: 'v', next_step: 'n', sent_to: 'career-ops inbox ' + TODAY },
    { id: 'c13', saved_at: TODAY + 'T08:00:00.000Z', source: 'phone', link: posting + '?utm_source=x', text: '', note: '', status: 'processed', kind: 'job', verdict: 'v', next_step: 'n', sent_to: 'career-ops inbox ' + TODAY },
  ];
  writeTable(path.join(dir, 'data', 'cockpit', 'captures.tsv'), COLUMNS, rows);
  const c = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY, sync: false });
  const by = Object.fromEntries(c.leads.map((l) => [l.id, l]));
  assert.deepEqual(by.c11.jobs.map((j) => [j.num, j.via]), [[r.num, 'the link handed to career-ops']]);
  assert.deepEqual(by.c12.jobs.map((j) => [j.num, j.via]), [[r.num, 'a link in its text']]);
  assert.deepEqual(by.c13.jobs.map((j) => [j.num, j.via]), [[r.num, 'its link']], 'tracking parameters do not matter');
  assert.equal(by.c11.handoff, '');
  assert.equal(by.c11.sentLink, posting);
  assert.equal(readTracker({ dataRoot: dir }).rows.length, 46);
});

test('3 and 4: a handoff nobody evaluated waits in the inbox, then asks for a decision after 7 days; a terminal job ends the lead', () => {
  const c0 = (o) => cap({ kind: 'job', link: 'https://jobs.example.test/never', sent_to: 'career-ops inbox 2026-11-10', ...o });
  const fresh = one({ captures: [c0({ sent_to: 'career-ops inbox 2026-11-12' })] });
  assert.equal(fresh.why, "Waiting in career-ops' inbox: run its evaluation there");
  assert.equal(fresh.todayItem, null);
  assert.equal(fresh.zone, 'wait');
  const stale = one({ captures: [c0({ sent_to: 'career-ops inbox 2026-11-05' })] });
  assert.equal(stale.zone, 'do');
  assert.equal(stale.todayItem.verb, 'Decide');
  assert.equal(stale.todayItem.why, 'Handed to career-ops 10 days ago, not evaluated yet: evaluate it, or close the lead');
  const older = one({ captures: [c0({ sent_to: 'career-ops inbox 2026-11-01' })] });
  assert.equal(older.todayItem.why, 'Handed to career-ops 14 days ago, not evaluated yet: evaluate it, or close the lead');
  assert.deepEqual(older.todayItem.acts, ['lead-close-handoff']);
  assert.equal(older.todayItem.kind2, 'handoff-stale');
  const done = one({ captures: [c0({ sent_to: 'career-ops inbox 2026-11-01', sent_link: 'https://jobs.example.test/never' })], jobs: [{ num: 3, company: 'Co', role: 'R', status: 'Rejected', score: 3, followUp: '' }], trackerRows: [{ num: 3, url: 'https://jobs.example.test/never' }] });
  assert.equal(done.stage, 'handled');
  assert.equal(done.todayItem, null);
});

test('cli: lead show prints the handoff line', async () => {
  const { writeTable } = await import('../../capture/lib/tsv.mjs');
  const { COLUMNS } = await import('../../capture/lib/captures.mjs');
  const dir = standIn();
  writeTable(path.join(dir, 'data', 'cockpit', 'captures.tsv'), COLUMNS, [{ id: 'c11', saved_at: '2026-11-01T08:00:00.000Z', link: 'https://people.example.test/x/posts/y', text: 't', status: 'processed', kind: 'job', verdict: 'v', next_step: 'n', sent_to: 'career-ops inbox 2026-11-01', sent_link: 'https://jobs.example.test/p' }]);
  const out = await new Promise((resolve) => execFile(process.execPath, [BIN, 'lead', 'show', 'c11'], { env: { ...process.env, CAREER_OPS_DIR: dir, CAREER_COCKPIT_HOME: home, COCKPIT_TODAY: TODAY }, encoding: 'utf8', windowsHide: true }, (e, so) => resolve(so)));
  assert.match(out, /Handoff: career-ops inbox 2026-11-01 \(https:\/\/jobs\.example\.test\/p\)\. sent to career-ops' inbox, no tracker row yet/);
});
