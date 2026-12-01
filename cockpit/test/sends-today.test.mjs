// Sends, streak, Today zones and the board.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readStates } from '../lib/careerops-read.mjs';
import { loadCockpit } from '../lib/index.mjs';
import { DAILY_TARGET, DAY_COUNTS_AT, reconcileApplications, sendsSummary } from '../lib/sends.mjs';
import { boardModel, DO_ORDER, todayModel } from '../lib/today.mjs';
import { demoFolder, TODAY } from './fakes.mjs';

const { states } = readStates({ dataRoot: demoFolder(), projectRoot: demoFolder() });
const row = (num, status, date = '2026-11-01') => ({ num, status, date, company: `C${num}`, role: 'R' });

test('constants', () => {
  assert.equal(DAILY_TARGET, 10);
  assert.equal(DAY_COUNTS_AT, 5);
});

test('an imported Applied row (no ledger line) is counted once, dated by the tracker', () => {
  const first = reconcileApplications({ rows: [row(1, 'Evaluated')], ledger: [], states, sends: [], snapshot: null, today: TODAY });
  assert.equal(first.sends.length, 0);
  const imported = reconcileApplications({ rows: [row(1, 'Evaluated'), row(2, 'Applied', '2026-11-14')], ledger: [], states, sends: first.sends, snapshot: first.snapshot, today: TODAY });
  assert.equal(imported.added.length, 1);
  assert.equal(imported.added[0].date, '2026-11-14');
  assert.equal(imported.added[0].source, 'tracker');
  const again = reconcileApplications({ rows: [row(1, 'Evaluated'), row(2, 'Interview', '2026-11-14')], ledger: [], states, sends: imported.sends, snapshot: imported.snapshot, today: TODAY });
  assert.equal(again.sends.length, 1, 'moving on to Interview does not count a second application');
});

test('ledger and snapshot agree on one application; an undo takes it back', () => {
  const ledger = [{ row: 1, date: '2026-11-15', from: 'Evaluated', to: 'Applied', undo: false }];
  const a = reconcileApplications({ rows: [row(1, 'Applied')], ledger, states, sends: [], snapshot: { rows: { 1: 'Evaluated' } }, today: TODAY });
  assert.equal(a.sends.length, 1);
  assert.equal(a.sends[0].source, 'ledger');
  const b = reconcileApplications({ rows: [row(1, 'Applied')], ledger, states, sends: a.sends, snapshot: a.snapshot, today: TODAY });
  assert.equal(b.sends.length, 1, 'never counted twice');
  const undone = [...ledger, { row: 1, date: '2026-11-15', from: '-', to: '-', undo: true }];
  const c = reconcileApplications({ rows: [row(1, 'Evaluated')], ledger: undone, states, sends: b.sends, snapshot: b.snapshot, today: TODAY });
  assert.equal(c.sends.length, 0);
  assert.equal(c.removed.length, 1);
  const rejected = reconcileApplications({ rows: [row(1, 'Rejected')], ledger, states, sends: b.sends, snapshot: b.snapshot, today: TODAY });
  assert.equal(rejected.sends.length, 1, 'a rejection after applying keeps the application');
  const skip = reconcileApplications({ rows: [row(3, 'SKIP')], ledger: [], states, sends: [], snapshot: null, today: TODAY });
  assert.equal(skip.sends.length, 0);
});

test('streak: a day counts at 5, one rest day a week, today never breaks it', () => {
  const s = (date, n) => Array.from({ length: n }, () => ({ date, type: 'message' }));
  // Sunday 2026-11-15. Sat 6, Fri 0 (rest), Thu 5, Wed 2 (second miss that week: stop).
  const sends = [...s('2026-11-14', 6), ...s('2026-11-12', 5), ...s('2026-11-11', 2), ...s('2026-11-10', 9)];
  const r = sendsSummary(sends, TODAY);
  assert.equal(r.streak, 2);
  assert.equal(r.today, 0);
  assert.equal(r.restLeft, 0);
  const across = [...s('2026-11-14', 5), ...s('2026-11-08', 0), ...s('2026-11-12', 5), ...s('2026-11-11', 5), ...s('2026-11-10', 5), ...s('2026-11-09', 5), ...s('2026-11-07', 5)];
  assert.equal(sendsSummary(across, TODAY).streak, 6, 'Fri the 13th is this week\'s rest day, Sun the 8th last week\'s');
  assert.equal(sendsSummary([...s(TODAY, 5)], TODAY).streak, 1);
  assert.equal(sendsSummary([], TODAY).streak, 0);
});

test('demo: believable streak, sync adds nothing, imported rows counted once', () => {
  const dir = demoFolder();
  const c = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY });
  assert.deepEqual(c.synced, { added: [], removed: [] });
  assert.ok(c.streak.streak >= 10, `streak ${c.streak.streak}`);
  assert.equal(c.streak.today, 3);
  const apps = c.sends.filter((s) => s.type === 'application');
  assert.equal(new Set(apps.map((s) => s.key)).size, apps.length);
  assert.ok(apps.some((s) => s.key === 'job:19'), 'the imported Havelgrund Sensorik row');
  assert.ok(!apps.some((s) => s.key === 'job:13'), 'the undone application');
  const again = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY });
  assert.equal(again.sends.length, c.sends.length);
});

test('Today: zones, verbs and the Do now order on the demo', () => {
  const dir = demoFolder();
  const c = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY, sync: false });
  const [doNow, waiting, backlog, archive] = c.todayView.zones;
  assert.deepEqual(c.todayView.zones.map((z) => z.label), ['Do now', 'Waiting', 'Backlog', 'Archive']);
  const groups = doNow.items.map((i) => DO_ORDER.indexOf(i.group));
  assert.deepEqual(groups, [...groups].sort((a, b) => a - b), 'answers, deadlines, apply, steps, follow-ups, first messages, decisions');
  const find = (kind, ref) => c.todayView.zones.flatMap((z) => z.items).find((i) => i.kind === kind && String(i.ref) === String(ref));
  assert.equal(find('job', 25).verb, 'Reply', 'Responded');
  assert.equal(find('job', 9).verb, 'Decide', 'an Offer is decided');
  assert.equal(find('job', 9).why, 'Offer: accept, negotiate or decline');
  assert.equal(find('job', 9).group, 'answers', 'an Offer stays at the top');
  assert.equal(find('job', 7).verb, 'Next step', 'Assessment');
  assert.equal(find('job', 7).why, 'Assessment: do the test');
  assert.equal(find('job', 1).why, 'Interview: prepare the next round');
  assert.equal(find('job', 23).verb, 'Apply');
  assert.equal(find('job', 21).zone, 'back', 'Evaluated below 4.0');
  assert.equal(find('job', 12).verb, 'Follow up');
  assert.equal(find('job', 8).verb, 'Decide', 'Applied 65 days, no answer');
  assert.equal(find('job', 8).since, 'applied', 'its day is when it was applied, not a due day');
  assert.equal(find('person', 'P7').since, 'contacted');
  assert.equal(find('job', 17).zone, 'wait');
  assert.equal(find('job', 17).since, '', 'waiting with a follow-up date: the day is that date');
  assert.equal(find('job', 15).zone, 'wait');
  assert.equal(find('job', 15).since, 'applied', 'waiting with no follow-up date: the day is when it was applied, never overdue');
  assert.equal(find('job', 3).zone, 'arch');
  assert.equal(find('event', 'E2').verb, 'Register', 'the hackathon closes in four days');
  assert.equal(find('event', 'E2').day, '2026-11-19');
  assert.equal(find('event', 'E3').zone, 'back', 'scored 5, a month out');
  assert.equal(find('event', 'E4').zone, 'wait');
  assert.equal(find('person', 'P3').verb, 'First message');
  assert.equal(find('person', 'P1').verb, 'Next step', 'Jonas: his step is due today');
  assert.equal(find('person', 'P6').zone, 'wait', 'a meeting on a later day');
  assert.equal(find('person', 'P5').zone, 'arch', 'dormant');
  assert.equal(find('person', 'P7').why, 'Contacted 35 days ago, no reply: dead, or still waiting?', 'a contact gone quiet for a month');
  assert.equal(find('person', 'P7').group, 'decide');
  assert.equal(find('event', 'E2').day, '2026-11-19', 'the hackathon closes in four days');
  // The demo's Do now is a day's work: every group shows, 12 to 18 items, Answers at most 8.
  assert.ok(doNow.items.length >= 12 && doNow.items.length <= 18, `Do now has ${doNow.items.length}`);
  assert.ok(doNow.items.filter((i) => i.group === 'answers').length <= 8);
  assert.equal(find('person', 'P8').verb, 'Reply', 'a recruiter who answered');
  assert.equal(find('person', 'P11').zone, 'wait', 'a first message out, waiting on him');
  assert.equal(find('person', 'P9').zone, 'back', 'found, nothing drafted');
  assert.equal(find('person', 'P10').zone, 'arch', 'closed: role filled');
  assert.equal(find('job', 31).why, 'Interview: prepare the next round', 'a second interview');
  assert.equal(find('event', 'E6').zone, 'arch', 'skipped');
  assert.equal(find('event', 'E8').zone, 'back', 'scored 8, registration a little over two weeks out');
  for (const g of DO_ORDER) assert.ok(doNow.items.some((i) => i.group === g), `a ${g} item`);
  assert.ok(!c.jobs.some((j) => j.status === 'Hired'), 'the demo user is still searching');
  assert.ok(waiting.items.length && backlog.items.length && archive.items.length);
  assert.equal(doNow.items.filter((i) => i.group === 'apply')[0].ref, 23, 'apply by score');
});

test('Today: Hired and the other answers, outside the demo', () => {
  const jobs = ['Hired', 'Responded', 'Interview', 'Offer'].map((status, i) => ({ num: i + 1, status, company: 'C', role: 'R', score: 4 }));
  const items = todayModel({ jobs, states, today: TODAY }).zones.flatMap((z) => z.items);
  assert.equal(items.find((i) => i.ref === 1).zone, 'arch', 'Hired is archived');
  assert.deepEqual(items.filter((i) => i.zone === 'do').map((i) => i.verb).sort(), ['Decide', 'Next step', 'Reply']);
  const hired = reconcileApplications({ rows: [row(1, 'Hired')], ledger: [], states, sends: [], snapshot: null, today: TODAY });
  assert.equal(hired.sends.length, 1, 'a hire implies an application');
  assert.equal(boardModel({ jobs, states }).columns.find((c) => c.id === 'hired').cards.length, 1);
});

test('Today: an event with no score within 14 days is Do now; a low score is not', () => {
  const ev = (score, deadline) => ({ id: 'E', name: 'x', status: 'Watching', score: String(score ?? ''), date: '2026-11-25', deadline });
  const v = (e) => todayModel({ events: [e], states, today: TODAY }).zones.find((z) => z.items.length).id;
  assert.equal(v(ev(null, '2026-11-20')), 'do');
  assert.equal(v(ev(5, '2026-11-20')), 'back');
  assert.equal(v(ev(9, '2026-12-20')), 'back');
});

test('board: states in file order, terminal ones at the end, cards carry drag targets', () => {
  const dir = demoFolder();
  const c = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY, sync: false });
  const b = c.board;
  assert.deepEqual(b.columns.map((x) => x.label), ['Evaluated', 'Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Rejected', 'Discarded', 'SKIP', 'Hired']);
  assert.deepEqual(b.columns.map((x) => x.terminal), [false, false, false, false, false, true, true, true, true, true]);
  const card = b.columns[0].cards[0];
  assert.equal(card.num, 23);
  assert.equal(card.targets.length, 9);
  assert.ok(!card.targets.includes('Evaluated'));
  const odd = boardModel({ jobs: [{ num: 1, status: 'Ghosted', score: null }], states });
  assert.equal(odd.columns.at(-1).label, 'Unknown');
});

test('demo refuses a folder whose tracker has rows, unless forced', async () => {
  const { writeDemo } = await import('../demo/demo.mjs');
  const dir = demoFolder();
  assert.throws(() => writeDemo(dir, TODAY), /already has rows/);
  const r = writeDemo(dir, TODAY, { force: true });
  assert.equal(r.rows, 45);
  assert.ok(fs.existsSync(path.join(dir, 'data', 'cockpit', 'plans', 'P1.md')));
});

test('demo --force on a later day replaces its own report files and nothing else in reports/', async () => {
  const { writeDemo } = await import('../demo/demo.mjs');
  const { REPORTS } = await import('../demo/demo-data.mjs');
  const dir = demoFolder();
  const reports = path.join(dir, 'reports');
  fs.writeFileSync(path.join(reports, '001-another-company-2026-01-01.md'), 'mine');
  fs.writeFileSync(path.join(reports, 'notes.md'), 'mine');
  writeDemo(dir, '2026-11-16', { force: true });
  const files = fs.readdirSync(reports).sort();
  const own = files.filter((f) => /^\d{3}-.+-\d{4}-\d{2}-\d{2}\.md$/.test(f) && f !== '001-another-company-2026-01-01.md');
  assert.equal(own.length, Object.keys(REPORTS).length, `one file per report: ${own.join(', ')}`);
  assert.ok(own.every((f) => !f.includes('2026-10-06')), 'no file from the earlier day');
  assert.ok(files.includes('001-another-company-2026-01-01.md'), 'a report of another company with the same number stays');
  assert.ok(files.includes('notes.md'));
  const tracker = fs.readFileSync(path.join(dir, 'data', 'applications.md'), 'utf8');
  for (const f of own) assert.ok(tracker.includes(f), `${f} is linked from the tracker`);
});
