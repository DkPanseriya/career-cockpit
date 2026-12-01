// Against a real career-ops checkout, only when CAREER_OPS_DIR names one. It WRITES to that
// checkout (one status change and its undo, one imported row, data/cockpit/), so point it at
// a scratch copy and restore its data/ folder afterwards.
import assert from 'node:assert/strict';
import test from 'node:test';
import { locateCareerOps } from '../../capture/lib/careerops.mjs';
import { readStates, readTracker } from '../lib/careerops-read.mjs';
import { addAppliedJob, careerOpsHealth, readJobLinks, setJobStatus, undoJobStatus } from '../lib/careerops-write.mjs';
import { loadCockpit } from '../lib/index.mjs';
import { localToday } from '../lib/dates.mjs';

const DIR = process.env.CAREER_OPS_DIR;
const say = (t, what, value) => t.diagnostic(`${what}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

test('real career-ops: locate, read, dry run, status write and undo, one import', { skip: !DIR && 'set CAREER_OPS_DIR to a scratch career-ops checkout' }, (t) => {
  const ctx = locateCareerOps(DIR);
  say(t, 'locate', ctx);
  const { states, warning } = readStates(ctx);
  assert.equal(warning, '');
  say(t, 'states', states.map((s) => s.label).join(', '));
  const tracker = readTracker(ctx);
  assert.ok(tracker.rows.length > 0);
  say(t, 'tracker', `${tracker.rows.length} rows, columns ${tracker.headers.join(', ')}`);

  const health = careerOpsHealth({ folder: DIR });
  say(t, 'health', health);
  assert.equal(health.ok, true);

  const target = tracker.rows.find((r) => r.status === 'Evaluated');
  assert.ok(target, 'the checkout needs one Evaluated row');
  const dry = setJobStatus({ ...ctx, row: target.num, state: 'Applied', dryRun: true });
  say(t, 'dry run', { changed: dry.changed, dryRun: dry.dryRun, followUp: dry.followUp });
  assert.equal(readTracker(ctx).rows.find((r) => r.num === target.num).status, 'Evaluated');

  const real = setJobStatus({ ...ctx, row: target.num, state: 'Applied' });
  say(t, 'status write', { changed: real.changed, oldStatus: real.oldStatus, newStatus: real.newStatus, statusLogged: real.statusLogged, followUp: real.followUp });
  assert.equal(readTracker(ctx).rows.find((r) => r.num === target.num).status, 'Applied');
  const synced = loadCockpit(ctx, { today: localToday() }).synced;
  say(t, 'sends after write', synced.added.map((s) => `${s.key} ${s.date} ${s.source}`).join('; ') || 'none');

  const undo = undoJobStatus({ ...ctx, row: target.num });
  say(t, 'undo', { changed: undo.changed, undone: undo.undone });
  assert.equal(readTracker(ctx).rows.find((r) => r.num === target.num).status, 'Evaluated');
  const afterUndo = loadCockpit(ctx, { today: localToday() });
  say(t, 'sends after undo', `removed ${afterUndo.synced.removed.map((s) => s.key).join(', ') || 'none'}`);
  assert.ok(!afterUndo.sends.some((s) => s.key === `job:${target.num}` && s.source !== 'tracker'));

  const imp = addAppliedJob({ ...ctx, company: 'Marschland Mobility', role: 'Perception Engineer, Depot Robots', date: localToday(), location: 'Berlin', note: 'applied on their site', link: 'https://jobs.example.test/marschland-mobility/perception-depot' });
  say(t, 'import', { num: imp.num, added: imp.added, linkIn: imp.linkIn, notes: imp.row.notes, score: imp.row.scoreText });
  assert.equal(imp.row.status, 'Applied');
  const again = addAppliedJob({ ...ctx, company: 'Marschland Mobility', role: 'Perception Engineer, Depot Robots' });
  say(t, 'import again', { num: again.num, added: again.added });
  assert.equal(again.added, false);
  assert.ok(readJobLinks(ctx).get(imp.num) || imp.linkIn === 'tracker');
  const counted = loadCockpit(ctx, { today: localToday() }).synced;
  say(t, 'sends after import', counted.added.map((s) => `${s.key} ${s.date} ${s.source}`).join('; ') || 'none');
});
