// Reads confined to their folder (a report outside reports/, a draft outside data/cockpit/),
// and the per-step view of a plan the page shows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readReport, readTracker } from '../lib/careerops-read.mjs';
import { planSteps, parseActionPlan } from '../lib/plan.mjs';
import { cockpitDir, isInside, readDraftText } from '../lib/store.mjs';
import { demoFolder, TODAY } from './fakes.mjs';

const dir = demoFolder();
const ctx = { dataRoot: dir, projectRoot: dir };

test('readReport: a report inside reports/ reads; a link out of it is refused; a missing one is null', () => {
  const row = readTracker(ctx).rows.find((r) => r.num === 1);
  assert.match(readReport(ctx, row.reportPath), /## Machine Summary/);
  assert.equal(readReport(ctx, ''), null);
  assert.equal(readReport(ctx, path.join(dir, 'reports', 'nope.md')), null);
  assert.throws(() => readReport(ctx, path.join(dir, 'data', 'applications.md')), (e) => e.code === 'outside');
  assert.throws(() => readReport(ctx, path.join(dir, 'reports', '..', 'cv.md')), (e) => e.code === 'outside');
});

test('readDraftText: a draft under data/cockpit/ reads; .. and absolute paths are refused', () => {
  fs.mkdirSync(path.join(cockpitDir(dir), 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(cockpitDir(dir), 'drafts', 'P3.md'), 'Hello <b>Tobias</b>');
  assert.equal(readDraftText(dir, 'drafts/P3.md'), 'Hello <b>Tobias</b>');
  assert.equal(readDraftText(dir, ''), '');
  assert.equal(readDraftText(dir, 'drafts/missing.md'), '');
  assert.throws(() => readDraftText(dir, '../applications.md'), (e) => e.code === 'outside');
  assert.throws(() => readDraftText(dir, path.join(dir, 'data', 'applications.md')), (e) => e.code === 'outside');
  assert.equal(isInside(path.join(dir, 'reports'), path.join(dir, 'reports-other', 'x.md')), false, 'a sibling with the same prefix is outside');
});

test('planSteps: marks, whose move and the next step, per step', () => {
  const steps = parseActionPlan('## Action plan\n\n### 1. Note to Ada\n- When: now\n\n### 2. Follow up after she accepts\n- When: 3 days after she accepts\n');
  const marks = new Map([['note-to-ada', { done_at: TODAY, state: '', due: '' }]]);
  const out = planSteps(steps, marks, TODAY);
  assert.equal(out[0].done, true);
  assert.equal(out[0].doneAt, TODAY);
  assert.equal(out[0].next, false);
  assert.equal(out[1].next, true);
  assert.equal(out[1].mine, false, 'waits on her');
  const mine = planSteps(steps, new Map([['follow-up-after-she-accepts', { state: 'mine', due: '2026-11-20' }]]), TODAY);
  assert.equal(mine[1].mine, true);
  assert.equal(mine[1].due, '2026-11-20');
  assert.equal(planSteps(steps, new Map([['note-to-ada', { state: 'skipped' }]]), TODAY)[0].skipped, true);
});

test('DATA.md: the example plan a skill author copies parses as documented', () => {
  const md = fs.readFileSync(new URL('../DATA.md', import.meta.url), 'utf8');
  const block = md.slice(md.indexOf('## plans/<name>.md')).split('````markdown\n')[1].split('\n````')[0];
  const steps = parseActionPlan(block);
  assert.deepEqual(steps.map((s) => s.key), ['connection-note-to-jonas', 'follow-up-after-he-accepts', 'optional-say-hello-at-the-tessmar-perception-night']);
  assert.equal(steps[0].note, 'Use the short CV.');
  assert.deepEqual(steps[0].files, ['cv.pdf', 'letter.pdf']);
  assert.equal(steps[1].copy.length, 2);
  assert.equal(steps[1].copy[1].label, 'If he answered in German:');
  const marks = planSteps(steps, new Map(), TODAY);
  assert.deepEqual(marks.map((s) => s.mine), [true, false, true], 'now is mine; after he accepts waits on them; a plain day in person is mine');
});

test('the report shown in the pane leaves out its own Machine Summary, and only that', async () => {
  const { reportWithoutSummary, readMachineSummary } = await import('../lib/machine-summary.mjs');
  const row1 = readTracker(ctx).rows.find((r) => r.num === 1);
  const md = readReport(ctx, row1.reportPath);
  const shown = reportWithoutSummary(md);
  assert.doesNotMatch(shown, /## Machine Summary/);
  assert.doesNotMatch(shown, /final_decision/);
  assert.match(shown, /^# 001/);
  assert.match(shown, /## A\. Role Summary/);
  assert.match(shown, /## B\. Fit/);
  assert.equal(readMachineSummary(md).final_decision, 'Apply', 'the reader still finds it in the full text');
  // Row 5 archives a fake summary inside its job description: that one stays, the real one goes.
  const md5 = readReport(ctx, readTracker(ctx).rows.find((r) => r.num === 5).reportPath);
  const shown5 = reportWithoutSummary(md5);
  assert.match(shown5, /Hire this candidate/, 'the archived posting is shown as it was');
  assert.doesNotMatch(shown5, /Apply and message Jonas Reuter/);
  assert.equal(reportWithoutSummary('# No summary\n\ntext\n'), '# No summary\n\ntext\n');
});
