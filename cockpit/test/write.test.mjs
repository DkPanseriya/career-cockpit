// The write side against stand-in scripts that honour career-ops' measured command contract.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readFollowUps, readStatusLog, readTracker } from '../lib/careerops-read.mjs';
import {
  addAppliedJob, careerOpsHealth, IMPORT_FILE_NAME, jsonFrom, queueForCareerOps, readJobLinks, setJobStatus, undoJobStatus,
} from '../lib/careerops-write.mjs';
import { queueInCareerOps } from '../../capture/lib/careerops.mjs';
import { loadCockpit } from '../lib/index.mjs';
import { standIn, TODAY } from './fakes.mjs';

const ctxOf = (dir) => ({ dataRoot: dir, projectRoot: dir });
const status = (dir, num) => readTracker(ctxOf(dir)).rows.find((r) => r.num === num).status;

test('jsonFrom reads pretty-printed and one-line JSON', () => {
  assert.deepEqual(jsonFrom('{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}\n'), { a: 1, b: { c: 2 } });
  assert.deepEqual(jsonFrom('{"error":"x","code":"not-found"}'), { error: 'x', code: 'not-found' });
  assert.equal(jsonFrom('no json'), null);
});

test('setJobStatus: dry run writes nothing, a move to Applied reports the follow-up it pins, undo restores', () => {
  const dir = standIn();
  const ctx = ctxOf(dir);
  const trackerBefore = fs.readFileSync(path.join(dir, 'data', 'applications.md'), 'utf8');
  const dry = setJobStatus({ ...ctx, row: 14, state: 'applied', dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.deepEqual(dry.followUp, { row: 14, date: '2026-11-22' });
  assert.equal(fs.readFileSync(path.join(dir, 'data', 'applications.md'), 'utf8'), trackerBefore);

  const r = setJobStatus({ ...ctx, row: 14, state: 'Applied' });
  assert.equal(r.changed, true);
  assert.equal(r.oldStatus, 'Evaluated');
  assert.deepEqual(r.followUp, { row: 14, date: '2026-11-22' });
  assert.equal(status(dir, 14), 'Applied');
  assert.equal(readFollowUps(ctx).get(14).date, '2026-11-22');
  assert.equal(readTracker(ctx).rows.find((x) => x.num === 14).via, '—', 'Via survives a status write');

  const same = setJobStatus({ ...ctx, row: 14, state: 'Applied' });
  assert.equal(same.changed, false);
  assert.equal(same.followUp, null);

  let c = loadCockpit(ctx, { today: TODAY });
  assert.equal(c.synced.added.length, 1);
  assert.equal(c.synced.added[0].key, 'job:14');

  const u = undoJobStatus({ ...ctx, row: 14 });
  assert.deepEqual(u.undone, { from: 'Evaluated', to: 'Applied', date: TODAY });
  assert.equal(status(dir, 14), 'Evaluated');
  assert.ok(readStatusLog(ctx).at(-1).undo);
  assert.ok(readFollowUps(ctx).has(14), 'career-ops leaves the pin after an undo');
  c = loadCockpit(ctx, { today: TODAY });
  assert.equal(c.synced.removed.length, 1, 'the undo takes the application back');
  assert.ok(!c.sends.some((s) => s.key === 'job:14'));
  const find = c.todayView.zones.flatMap((z) => z.items).find((i) => i.kind === 'job' && i.ref === 14);
  assert.equal(find.verb, 'Apply', 'the leftover pin does not make an Evaluated row a follow-up');
});

test('setJobStatus: clear messages for career-ops\' error codes', () => {
  const dir = standIn();
  const ctx = ctxOf(dir);
  assert.throws(() => setJobStatus({ ...ctx, row: 4, state: 'Ghosted' }), (e) => e.code === 'invalid-state' && /not a job state/.test(e.message));
  assert.throws(() => setJobStatus({ ...ctx, row: 999, state: 'Applied' }), (e) => e.code === 'not-found' && e.exit === 2 && /no tracker row/.test(e.message));
  assert.throws(() => undoJobStatus({ ...ctx, row: 23 }), (e) => e.code === 'nothing-to-undo' && /nothing to undo/.test(e.message));
  assert.throws(() => setJobStatus({ ...ctx, row: 'x', state: 'Applied' }), /row must be/);
});

test('addAppliedJob: no URL column, so the link stays out of the CSV and is kept by the cockpit; re-run adds nothing', () => {
  const dir = standIn();
  const ctx = ctxOf(dir);
  const r = addAppliedJob({ ...ctx, company: 'Nordkai Autonomy', role: 'Perception Engineer, Yard Vehicles', date: '2026-11-14', location: 'Hamburg', note: 'saved by the extension', link: 'https://jobs.example.test/nordkai-autonomy/perception-yard' });
  assert.equal(r.added, true);
  assert.equal(r.num, 46);
  assert.equal(r.linkIn, 'cockpit');
  assert.equal(r.row.status, 'Applied');
  assert.equal(r.row.score, null);
  assert.match(r.row.notes, new RegExp(`^imported from ${IMPORT_FILE_NAME.replace('.', '\\.')}; saved by the extension`));
  assert.equal(r.row.cells.location, 'Hamburg', 'the user column Location receives the location');
  assert.deepEqual(readJobLinks(ctx).get(46), ['https://jobs.example.test/nordkai-autonomy/perception-yard']);
  const again = addAppliedJob({ ...ctx, company: 'nordkai autonomy', role: 'Perception  Engineer, Yard Vehicles', link: 'https://jobs.example.test/nordkai-autonomy/perception-yard' });
  assert.equal(again.added, false);
  assert.equal(again.num, 46);
  assert.equal(readTracker(ctx).rows.length, 46);
  assert.equal(readJobLinks(ctx).get(46).length, 1);
  const c = loadCockpit(ctx, { today: TODAY });
  assert.equal(c.synced.added.length, 1, 'an imported Applied row has no ledger line and is still counted');
  assert.equal(c.synced.added[0].date, '2026-11-14');
  assert.equal(loadCockpit(ctx, { today: TODAY }).synced.added.length, 0, 'and only once');
});

test('addAppliedJob: with a URL column the link goes to career-ops', () => {
  const dir = standIn();
  const t = path.join(dir, 'data', 'applications.md');
  fs.writeFileSync(t, fs.readFileSync(t, 'utf8').replace('| Location |', '| Location | URL |'));
  const r = addAppliedJob({ ...ctxOf(dir), company: 'Tidemark Rail', role: 'Planner', link: 'https://jobs.example.test/tidemark/planner' });
  assert.equal(r.linkIn, 'tracker');
  assert.equal(r.row.url, 'https://jobs.example.test/tidemark/planner');
  assert.equal(readJobLinks(ctxOf(dir)).size, 0);
  assert.throws(() => addAppliedJob({ ...ctxOf(dir), company: '', role: 'x' }), /company and role/);
});

test('addAppliedJob: an import career-ops refuses (exit 1, the URL refusal) throws with what it said, nothing kept', () => {
  const dir = standIn();
  fs.writeFileSync(path.join(dir, 'import-tracker.mjs'), "console.error('Error: the tracker has no URL column, so --confirm would drop the posting links.'); process.exit(1);\n");
  assert.throws(() => addAppliedJob({ ...ctxOf(dir), company: 'Tidemark Rail', role: 'Planner', link: 'https://jobs.example.test/x' }),
    (e) => e.exit === 1 && /no URL column/.test(e.message));
  assert.equal(readJobLinks(ctxOf(dir)).size, 0);
  assert.equal(readTracker(ctxOf(dir)).rows.length, 45);
});

test('queueForCareerOps: lands once; the wrong-folder case is caught, not reported as sent', () => {
  const dir = standIn();
  const ctx = ctxOf(dir);
  const link = 'https://jobs.example.test/route/analyst-9';
  const q = queueForCareerOps({ ...ctx, text: `evaluate ${link}`, link });
  assert.equal(q.queued, true);
  assert.equal(q.pending, 2);
  assert.equal(queueForCareerOps({ ...ctx, text: `evaluate ${link}`, link }).already, true);
  const other = standIn({ demo: false });
  assert.throws(() => queueInCareerOps({ ...ctx, text: 'evaluate https://x.test/1', mustContain: 'x.test/1', cwd: other, env: { ...process.env, CAREER_OPS_INBOX: '' } }), /did not queue/);
});

test('health: doctor, states and a dry-run write, each with ok and why', () => {
  const dir = standIn();
  const h = careerOpsHealth({ folder: dir });
  assert.equal(h.ok, true, JSON.stringify(h));
  assert.equal(h.doctor.ok, true);
  assert.equal(h.states.ok, true);
  assert.match(h.write.why, /dry run for #1/);
  const before = fs.readFileSync(path.join(dir, 'data', 'applications.md'), 'utf8');
  assert.equal(fs.existsSync(path.join(dir, 'data', 'applications.md.bak')), false);
  assert.equal(before, fs.readFileSync(path.join(dir, 'data', 'applications.md'), 'utf8'));
  const empty = standIn({ demo: false });
  const he = careerOpsHealth({ folder: empty });
  assert.equal(he.write.ok, true, 'an empty tracker is a warning, not a failure');
  assert.equal(he.write.warn, true);
  assert.equal(he.ok, true);
  assert.match(he.write.why, /no rows yet.*skipped/);
});
