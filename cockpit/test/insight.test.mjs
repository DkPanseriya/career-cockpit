// The page's small derivations: days in stage, how far the search got, this week by kind,
// and the fields a board card carries.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readStates, readStatusLog, readTracker } from '../lib/careerops-read.mjs';
import { loadCockpit } from '../lib/index.mjs';
import { reachedFunnel, stageSince } from '../lib/insight.mjs';
import { sendsSummary } from '../lib/sends.mjs';
import { demoFolder, TODAY } from './fakes.mjs';

const dir = demoFolder();
const ctx = { dataRoot: dir, projectRoot: dir };
const { states } = readStates(ctx);

test('stage since: the last standing change into the current status, else the tracker date', () => {
  const rows = readTracker(ctx).rows;
  const since = stageSince(rows, readStatusLog(ctx), states);
  assert.equal(since.get(1), '2026-10-26', 'Interview since the ledger line 20 days ago');
  assert.equal(since.get(9), '2026-11-12', 'Offer since 3 days ago, not since it was applied');
  assert.equal(since.get(13), rows.find((r) => r.num === 13).date, 'the undone application leaves the tracker date');
  assert.equal(since.get(15), rows.find((r) => r.num === 15).date, 'an imported row has no ledger line');
  const odd = stageSince([{ num: 1, status: 'Rejected', date: '2026-01-02' }], [{ row: 1, date: '2026-01-05', to: 'Applied' }], states);
  assert.equal(odd.get(1), '2026-01-02', 'a ledger line into another state does not date this one');
});

test('reached: applied, answered, interview, offer, counting rows that later closed', () => {
  const f = reachedFunnel(readTracker(ctx).rows, readStatusLog(ctx), states);
  assert.deepEqual(f.stages.map((s) => [s.id, s.n]), [['applied', 29], ['answered', 10], ['interview', 4], ['offer', 1]]);
  assert.equal(f.furthest, 'Offer');
  assert.equal(f.total, 45);
  const none = reachedFunnel([{ num: 1, status: 'Evaluated' }], [], states);
  assert.equal(none.furthest, '');
  assert.equal(none.stages[0].n, 0);
});

test('this week by kind, Monday to Sunday', () => {
  const s = (date, type) => ({ date, type });
  const r = sendsSummary([s('2026-11-10', 'application'), s('2026-11-15', 'message'), s('2026-11-15', 'followup'), s('2026-11-09', 'application'), s('2026-11-08', 'application')], TODAY);
  assert.deepEqual(r.weekByType, { applications: 2, messages: 1, followups: 1 });
});

test('last week is compared up to the same weekday, not as a whole week', () => {
  const s = (date, n) => Array.from({ length: n }, () => ({ date, type: 'message' }));
  // Tuesday 2026-11-17. This week: Mon 4, Tue 3. Last week: Mon 2, Tue 3, then Wed to Sun 20 more.
  const sends = [...s('2026-11-16', 4), ...s('2026-11-17', 3), ...s('2026-11-09', 2), ...s('2026-11-10', 3), ...s('2026-11-12', 12), ...s('2026-11-14', 8)];
  const r = sendsSummary(sends, '2026-11-17');
  assert.equal(r.week, 7);
  assert.equal(r.lastWeek, 25);
  assert.equal(r.lastWeekToDate, 5, 'Monday and Tuesday of last week only');
  assert.equal(sendsSummary(sends, '2026-11-22').lastWeekToDate, 25, 'on a Sunday it is the whole week');
  assert.equal(sendsSummary(sends, '2026-11-16').lastWeekToDate, 2, 'on a Monday it is last Monday');
});

test('jobs and board cards carry location, days in stage, the next thing and links', () => {
  const c = loadCockpit(ctx, { today: TODAY, sync: false });
  const job = (n) => c.jobs.find((j) => j.num === n);
  assert.equal(job(1).location, 'Hamburg, hybrid');
  assert.equal(job(15).location, '', 'an imported row with no Location and no report has none');
  assert.equal(job(3).via, 'Pellmark Talent');
  assert.equal(job(5).via, '', 'the tracker dash reads as no Via');
  assert.equal(job(23).nextAction, 'Apply this week; message Tobias Hennig');
  assert.deepEqual(job(5).linked.sort(), ['event:E1', 'person:P1']);
  const card = (n) => c.board.columns.flatMap((col) => col.cards).find((x) => x.num === n);
  assert.equal(card(13).followUp, '', 'the pin career-ops leaves after an undo is not shown on an Evaluated card');
  assert.equal(card(12).followUp, '2026-11-12');
  assert.equal(card(1).stageSince, '2026-10-26');
  const item = c.todayView.zones[0].items.find((i) => i.kind === 'job' && i.ref === 23);
  assert.equal(item.location, 'Munich');
  assert.deepEqual(item.linked.sort(), ['event:E2', 'person:P3']);
  assert.equal(c.funnel.furthest, 'Offer');
});
