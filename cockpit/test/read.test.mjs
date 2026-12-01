// The read side against the demo fixture, plus the traps docs/REHEARSAL.md found.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  findState, inboxPending, parseTracker, readFollowUps, readStates, readStatusLog, readTracker, standingChanges,
} from '../lib/careerops-read.mjs';
import { readMachineSummary, readReportSummary } from '../lib/machine-summary.mjs';
import { flowList, parseFlatYaml, parseListOfMaps, scalar } from '../lib/yaml-lite.mjs';
import { demoFolder, tmp } from './fakes.mjs';

const dir = demoFolder();
const ctx = { dataRoot: dir, projectRoot: dir };

test('tracker: rows by header name, Via and a user-added column survive', () => {
  const t = readTracker(ctx);
  assert.equal(t.rows.length, 45);
  assert.deepEqual(t.headers, ['#', 'date', 'company', 'via', 'role', 'score', 'status', 'pdf', 'report', 'notes', 'location']);
  const r3 = t.rows.find((r) => r.num === 3);
  assert.equal(r3.via, 'Pellmark Talent');
  assert.equal(r3.cells.location, 'Munich', 'a column career-ops does not know is kept');
  const r1 = t.rows.find((r) => r.num === 1);
  assert.equal(r1.score, 4.4);
  assert.equal(r1.scoreText, '4.4/5');
  assert.equal(path.basename(r1.reportPath), '001-nordkai-autonomy-2026-10-06.md');
  assert.ok(fs.existsSync(r1.reportPath), 'the ../reports link resolves from data/');
  assert.equal(t.rows.find((r) => r.num === 15).score, null, 'N/A reads as null');
  assert.equal(t.rows.find((r) => r.num === 4).reportPath, '', 'no report: —');
  const states = new Set(t.rows.map((r) => r.status));
  assert.equal(states.size, 9, 'the demo covers every state but Hired (its user is still searching; Hired is tested in sends-today)');
  assert.ok(!states.has('Hired'));
});

test('tracker: an escaped bar stays in its cell, a column order other than career-ops\' default reads the same', () => {
  const md = '| Notes | # | Status | Company | Role | Score |\n|---|---|---|---|---|---|\n| a \\| b | 7 | Applied | X | Y | 3.5/5 |\n';
  const [row] = parseTracker(md).rows;
  assert.equal(row.num, 7);
  assert.equal(row.notes, 'a | b');
  assert.equal(row.score, 3.5);
});

test('states: ten from the file in order, terminal flags, aliases resolve', () => {
  const { states, warning } = readStates(ctx);
  assert.equal(warning, '');
  assert.deepEqual(states.map((s) => s.label), ['Evaluated', 'Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Rejected', 'Discarded', 'SKIP', 'Hired']);
  assert.deepEqual(states.filter((s) => s.terminal).map((s) => s.id), ['offer', 'rejected', 'discarded', 'skip', 'hired']);
  assert.equal(findState(states, 'online assessment').label, 'Assessment');
  assert.equal(findState(states, 'skip').label, 'SKIP');
  assert.equal(findState(states, 'Ghosted'), null);
});

test('states: an unreadable file falls back to ten states with a visible warning', () => {
  const empty = tmp('nostates');
  const r = readStates({ dataRoot: empty, projectRoot: empty });
  assert.equal(r.states.length, 10);
  assert.match(r.warning, /No templates\/states\.yml/);
  fs.mkdirSync(path.join(empty, 'templates'));
  fs.writeFileSync(path.join(empty, 'templates', 'states.yml'), 'nothing: here\n');
  assert.match(readStates({ dataRoot: empty, projectRoot: empty }).warning, /no readable states list/);
});

test('Machine Summary: right after the header', () => {
  const s = readReportSummary(readTracker(ctx).rows.find((r) => r.num === 1).reportPath);
  assert.equal(s.found, true);
  assert.equal(s.score, 4.4);
  assert.deepEqual(s.top_strengths, ['Camera and radar fusion on embedded targets', 'C++ and Python, ROS 2', 'Real-time constraints on the vehicle computer']);
  assert.deepEqual(s.hard_stops, []);
  assert.equal(s.advertised_comp, 'EUR 72-85k');
  assert.equal(s.posting_location, 'Hamburg, hybrid');
});

test('Machine Summary: not the last block, and a fake one inside a fenced job description is ignored', () => {
  const s = readReportSummary(readTracker(ctx).rows.find((r) => r.num === 5).reportPath);
  assert.equal(s.score, 4.3, 'the fake block says 5.0');
  assert.equal(s.final_decision, 'Apply');
  const md = '# R\n\n## Machine Summary\n\n```yaml\nscore: 3.9\nfinal_decision: "Apply"\n```\n\n## A. Role\ntext\n\n## Job Description\n\n## Machine Summary\n\n```yaml\nscore: 5.0\n```\n';
  assert.equal(readMachineSummary(md).score, 3.9, 'a summary before the job description wins over a later one');
  const onlyFenced = '# R\n\n## Job Description\n\n```\n## Machine Summary\nscore: 5\n```\n';
  assert.equal(readMachineSummary(onlyFenced).found, false, 'a heading inside a fence after the job description is refused');
  const example = '# R\n\n```md\n## Machine Summary\nscore: 1\n```\n\n## Machine Summary\n\n```yaml\nscore: 4.0\nhard_stops:\n  - "Night shifts"\n```\n';
  const ex = readMachineSummary(example);
  assert.equal(ex.score, 4.0);
  assert.deepEqual(ex.hard_stops, ['Night shifts']);
  assert.equal(readMachineSummary('# no summary').found, false);
});

test('status ledger: six columns, undo lines retract the latest standing change', () => {
  const log = readStatusLog(ctx);
  const undo = log.find((e) => e.undo);
  assert.equal(undo.row, 13);
  assert.equal(undo.note, 'undo Evaluated → Applied');
  const standing = standingChanges(log);
  assert.ok(!standing.some((e) => e.row === 13), 'row 13 has nothing standing');
  assert.ok(standing.some((e) => e.row === 2 && e.to === 'Applied'));
});

test('follow-ups: pins only, last pin wins, notes and missing set-dates handled, impossible dates ignored', () => {
  const pins = readFollowUps(ctx);
  assert.equal(pins.get(12).date, '2026-11-12');
  assert.equal(pins.get(12).setDate, '2026-11-05');
  assert.ok(!pins.has(1), 'a table row is not a pin');
  const d = tmp('pins');
  fs.mkdirSync(path.join(d, 'data'));
  fs.writeFileSync(path.join(d, 'data', 'follow-ups.md'), [
    '- next #42 2026-07-10 (set 2026-07-01)', '- next #7 2026-07-04', '- next #42 2026-07-12 (set 2026-07-02) — moved, give it a week',
    '- next #9 2026-13-45 (set 2026-07-01)', '- next #51 2026-08-11 (set 2026-08-04) - hyphen note',
  ].join('\n'));
  const p = readFollowUps({ dataRoot: d });
  assert.deepEqual(p.get(42), { date: '2026-07-12', setDate: '2026-07-02', note: 'moved, give it a week' });
  assert.equal(p.get(7).setDate, '2026-07-04');
  assert.ok(!p.has(9));
  assert.equal(p.get(51).note, 'hyphen note');
});

test('inbox: open lines counted', () => {
  assert.equal(inboxPending(ctx), 1);
});

test('yaml-lite: scalars, flow lists, block lists, nested keys skipped, states list', () => {
  assert.equal(scalar('"a \\"b\\""'), 'a "b"');
  assert.equal(scalar("'it''s'"), "it's");
  assert.equal(scalar('null'), null);
  assert.equal(scalar('4.5'), 4.5);
  assert.equal(scalar('false'), false);
  assert.equal(scalar('plain # comment'), 'plain');
  assert.deepEqual(flowList('[a, "b, c", \'d\']'), ['a', 'b, c', 'd']);
  const y = parseFlatYaml('a: 1\nlist:\n  - x\n  - "y: z"\nnested:\n  k: v\n  j: w\nempty: []\nafter: ok\ntext: |\n  one\n  two\n');
  assert.equal(y.a, 1);
  assert.deepEqual(y.list, ['x', 'y: z']);
  assert.equal(y.nested, null);
  assert.deepEqual(y.empty, []);
  assert.equal(y.after, 'ok');
  assert.equal(y.text, 'one\ntwo');
  const s = parseListOfMaps('# c\nstates:\n  - id: a\n    label: A\n    aliases: [x, "y z"]\n  - id: b\n    label: B\n    terminal: true\nother: 1\n', 'states');
  assert.deepEqual(s, [{ id: 'a', label: 'A', aliases: ['x', 'y z'] }, { id: 'b', label: 'B', terminal: true }]);
});
