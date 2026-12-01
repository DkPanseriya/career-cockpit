// The record commands of the cockpit CLI, run as a skill would run them, against the demo in
// a stand-in career-ops folder.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readPeople } from '../lib/people.mjs';
import { readSends } from '../lib/sends.mjs';
import { readRows } from '../lib/store.mjs';
import { inboxPending } from '../lib/careerops-read.mjs';
import { standIn, tmp, TODAY } from './fakes.mjs';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'cockpit.mjs');
const dir = standIn();
const home = tmp('home');

function cockpit(...args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [BIN, ...args], {
      env: { ...process.env, CAREER_OPS_DIR: dir, CAREER_COCKPIT_HOME: home, COCKPIT_TODAY: TODAY }, encoding: 'utf8', timeout: 60_000, windowsHide: true,
    }, (err, stdout, stderr) => {
      let json = null;
      try { json = JSON.parse(stdout); } catch { /* text output */ }
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr, json });
    });
  });
}

test('cli: state --json lists Today with counts, jobs, people and events', async () => {
  const r = await cockpit('state', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.today, TODAY);
  assert.deepEqual(r.json.zones.map((z) => z.id), ['do', 'wait', 'back', 'arch']);
  assert.equal(r.json.counts.do, r.json.zones[0].items.length);
  assert.ok(r.json.jobs.some((j) => j.company === 'Fernlicht Robotics'));
  assert.ok(r.json.people.some((p) => p.id === 'P1'));
  assert.equal(path.resolve(r.json.careerOps.dataRoot), path.resolve(dir));
  assert.ok(r.json.dataDir.endsWith(path.join('data', 'cockpit')));
  assert.ok(Array.isArray(r.json.profile));
  const text = await cockpit('state');
  assert.match(text.stdout, /^Today 2026-11-15: Do now \d+/);
});

test('cli: person add, update, note, show; a bad value exits 1 and says what is allowed', async () => {
  const add = await cockpit('person', 'add', '--name', 'Ada Example', '--role', 'Head of Data', '--company', 'Kranwerk Data', '--link', 'https://people.example.test/ada-example', '--why', 'Posted about a data role', '--next-date', '2026-11-18', '--json');
  assert.equal(add.code, 0, add.stderr);
  assert.equal(add.json.what, 'added');
  const id = add.json.person.id;
  assert.equal((await cockpit('person', 'update', id, '--next-step', 'Send the note', '--json')).json.person.next_step, 'Send the note');
  assert.equal((await cockpit('person', 'note', id, 'met at the fair')).code, 0);
  const show = await cockpit('person', 'show', id, '--json');
  assert.equal(show.json.person.name, 'Ada Example');
  assert.match(show.json.person.notes, /2026-11-15: met at the fair/);
  const badStatus = await cockpit('person', 'update', id, '--status', 'Ghosted');
  assert.equal(badStatus.code, 1);
  assert.match(badStatus.stderr, /status must be one of/);
  const badFlag = await cockpit('person', 'add', '--name', 'X', '--email', 'x@example.test');
  assert.equal(badFlag.code, 1);
  assert.match(badFlag.stderr, /Unknown option --email/);
  const badLink = await cockpit('person', 'add', '--name', 'X', '--link', 'javascript:alert(1)');
  assert.equal(badLink.code, 1);
  const badDraft = await cockpit('person', 'update', id, '--draft', '../../cv.md', '--json');
  assert.equal(badDraft.code, 1);
  assert.match(badDraft.json.error, /not inside data\/cockpit/);
  assert.equal((await cockpit('person', 'show', 'P99')).code, 1);
});

test('cli: plan set validates, step --done moves the person to In process and counts one send', async () => {
  const empty = path.join(tmp('plan'), 'empty.md');
  fs.writeFileSync(empty, '# Notes\n\nNo plan here.\n');
  const refused = await cockpit('plan', 'set', 'P3', '--file', empty);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /no steps/);
  const add = await cockpit('person', 'add', '--name', 'Bo Planner', '--company', 'Ankerlicht Foods', '--json');
  const id = add.json.person.id;
  const file = path.join(tmp('plan'), 'plan.md');
  fs.writeFileSync(file, '# Bo\n\n## Action plan\n\n### 1. Connection note to Bo\n- When: now\n```text\nHi Bo\n```\n\n### 2. Follow up after he accepts\n- When: 3 days after he accepts\n');
  const set = await cockpit('plan', 'set', id, '--file', file, '--json');
  assert.equal(set.code, 0, set.stderr);
  assert.equal(set.json.steps.length, 2);
  assert.equal(set.json.steps[0].mine, true);
  assert.equal(set.json.steps[1].mine, false);
  const before = readSends(dir).length;
  const tick = await cockpit('step', id, '1', '--done', '--json');
  assert.equal(tick.code, 0, tick.stderr);
  assert.equal(tick.json.people[0].status, 'In process');
  assert.equal(readSends(dir).length, before + 1);
  const day = await cockpit('step', id, '2', '--day', '2026-11-20', '--json');
  assert.equal(day.json.mark.due, '2026-11-20');
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === id).next_date, '2026-11-20', 'a day on the next step is the follow-up date');
  assert.equal((await cockpit('step', id, '2', '--clear', '--json')).json.mark, null);
  assert.equal((await cockpit('step', id, '9', '--done')).code, 1);
  assert.match((await cockpit('step', id, '2', '--done', '--skip')).stderr, /one of/);
  assert.match((await cockpit('step', id, '2', '--day', 'tomorrow')).stderr, /YYYY-MM-DD/);
  const shown = await cockpit('plan', 'show', id, '--json');
  assert.equal(shown.json.steps[0].done, true);
  assert.equal((await cockpit('person', 'sent', 'P3', '--json')).json.person.status, 'In process');
  assert.equal((await cockpit('person', 'close', 'P3', '--reason', 'Bored')).code, 1);
  assert.equal((await cockpit('person', 'close', 'P3', '--reason', 'No reply', '--json')).json.person.status, 'Dormant');
});

test('cli: step --done on a follow-up that is the user\'s own move counts one send; --undone takes it back; on them counts nothing', async () => {
  const sent = () => readSends(dir).filter((s) => s.key === `person:P1:${TODAY}` && s.type === 'followup').length;
  assert.equal(sent(), 0);
  assert.equal((await cockpit('step', 'P1', '2', '--done')).code, 0);
  assert.equal(sent(), 1);
  assert.equal((await cockpit('step', 'P1', '2', '--undone')).code, 0);
  assert.equal(sent(), 0);
  assert.equal((await cockpit('step', 'P1', '2', '--on-them')).code, 0);
  assert.equal((await cockpit('step', 'P1', '2', '--done')).code, 0);
  assert.equal(sent(), 0, 'a step on them is not a send');
  assert.equal((await cockpit('step', 'P1', '2', '--undone')).code, 0);
  assert.equal((await cockpit('step', 'P1', '2', '--skip')).code, 0);
  assert.equal(sent(), 0, 'a skipped step is not a send');
  assert.equal((await cockpit('step', 'P1', '2', '--mine')).code, 0);
  assert.equal((await cockpit('step', 'P1', '2', '--done')).code, 0);
  assert.equal((await cockpit('person', 'followed-up', 'P1')).code, 0);
  assert.equal(sent(), 1, 'tick and Followed up on one day are one follow-up');
});

test('cli: event add, score, update; link; inbox', async () => {
  const add = await cockpit('event', 'add', '--name', 'Cargo Data Day', '--type', 'conference', '--date', '2026-12-03', '--city', 'Bremen', '--fee', 'free', '--entry', 'registration', '--link', 'https://events.example.test/cargo-data-day', '--verified', 'verified', '--json');
  assert.equal(add.code, 0, add.stderr);
  const id = add.json.event.id;
  assert.equal(add.json.event.status, 'Watching');
  const again = await cockpit('event', 'add', '--name', 'Cargo Data Day', '--link', 'https://events.example.test/cargo-data-day', '--json');
  assert.equal(again.json.what, 'kept', 'the same link is the same event');
  const score = await cockpit('event', 'score', id, '8', '--why', 'Freight data leads in one room; small', '--json');
  assert.equal(score.json.event.score, '8');
  assert.equal(score.json.event.score_why, 'Freight data leads in one room; small');
  assert.equal((await cockpit('event', 'score', id, '11', '--why', 'x')).code, 1);
  assert.equal((await cockpit('event', 'score', id, '7')).code, 1, 'a score needs its why');
  assert.match((await cockpit('event', 'update', id, '--date', '3 Dec')).stderr, /YYYY-MM-DD/);
  assert.match((await cockpit('event', 'update', id, '--status', 'Registered', '--json')).json.event.notes, /status Registered/);
  assert.match((await cockpit('event', 'note', id, 'date checked at the organiser', '--json')).json.event.notes, /2026-11-15: date checked at the organiser/);
  const link = await cockpit('link', `event:${id}`, 'job:22', '--note', 'Marschland presents', '--json');
  assert.equal(link.json.added, true);
  assert.ok(readRows(dir, 'links').some((l) => l.from === `event:${id}` && l.to === 'job:22'));
  assert.equal((await cockpit('link', 'job:5', 'person:P1')).code, 1);
  const before = inboxPending({ dataRoot: dir });
  const q = await cockpit('inbox', 'evaluate https://jobs.example.test/cargo/analyst', '--json');
  assert.equal(q.code, 0, q.stderr);
  assert.equal(inboxPending({ dataRoot: dir }), before + 1);
  assert.equal((await cockpit('inbox', 'evaluate https://jobs.example.test/cargo/analyst', '--json')).json.already, true);
});

test('cli: no career-ops folder is a clear error', async () => {
  const r = await new Promise((resolve) => {
    execFile(process.execPath, [BIN, 'state', '--json'], { env: { ...process.env, CAREER_OPS_DIR: '', CAREER_COCKPIT_HOME: home }, encoding: 'utf8', windowsHide: true },
      (err, stdout, stderr) => resolve({ code: err?.code, stdout, stderr }));
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No career-ops folder is set/);
  assert.match(r.stdout, /"error"/);
});

test('cli: a person written by capture row takes a plan through cockpit plan set and shows on Today as a First message', async () => {
  const CAPTURE = path.join(path.dirname(BIN), '..', '..', 'capture', 'bin', 'capture.mjs');
  const capHome = tmp('caphome');
  fs.mkdirSync(path.join(capHome, '.career-cockpit'), { recursive: true });
  fs.writeFileSync(path.join(capHome, '.career-cockpit', 'config.json'), JSON.stringify({ queues: {}, careerOps: dir }));
  const row = await new Promise((resolve) => {
    execFile(process.execPath, [CAPTURE, 'row', 'people', '--name', 'Greta Sand', '--role', 'Recruiter', '--company', 'Quaybright Systems', '--link', 'https://people.example.test/greta-sand/posts/hiring', '--draft', 'drafts/c9-greta-sand.md', '--item', 'c9'], {
      env: { ...process.env, CAREER_COCKPIT_HOME: capHome }, encoding: 'utf8', windowsHide: true,
    }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout, stderr }));
  });
  assert.equal(row.code, 0, row.stderr);
  const id = (row.stdout.match(/ as (P\d+)\s*$/) || [])[1];
  assert.ok(id, `capture printed the id: ${row.stdout}`);
  const file = path.join(tmp('plan'), 'greta.md');
  fs.writeFileSync(file, '## Action plan\n\n### 1. Connection note to Greta\n- When: now\n```text\nHi Greta\n```\n\n### 2. Follow-up after she accepts\n- When: 3 days after she accepts\n');
  const set = await cockpit('plan', 'set', id, '--file', file, '--json');
  assert.equal(set.code, 0, set.stderr);
  const state = await cockpit('state', '--json');
  const item = state.json.zones[0].items.find((i) => i.kind === 'person' && i.ref === id);
  assert.ok(item, 'on Today, Do now');
  assert.equal(item.verb, 'First message');
  assert.equal(item.why, 'Step 1: Connection note to Greta');
  assert.equal(state.json.people.filter((p) => p.name === 'Greta Sand').length, 1, 'the same row, never a second');
  const ev = await new Promise((resolve) => {
    execFile(process.execPath, [CAPTURE, 'row', 'events', '--name', 'Quay Ops Night', '--date', '2026-12-08', '--city', 'Hamburg', '--link', 'https://events.example.test/quay-ops-night', '--verified', 'organiser page', '--json'], {
      env: { ...process.env, CAREER_COCKPIT_HOME: capHome }, encoding: 'utf8', windowsHide: true,
    }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, json: stdout ? JSON.parse(stdout) : null, stderr }));
  });
  assert.equal(ev.code, 0, ev.stderr);
  const scored = await cockpit('event', 'score', ev.json.row.id, '6', '--why', 'Port operations people; small and local', '--json');
  assert.equal(scored.code, 0, scored.stderr);
  assert.equal(scored.json.event.score, '6');
});

test('cli: a company brief is saved under briefs/, named on a person, and search finds it', async () => {
  const md = path.join(tmp('brief'), 'brief.md');
  fs.writeFileSync(md, '# Kestrova Labs\n\n## What it builds\nInspection drones with on-board detection. (company site, product page)\n');
  const set = await cockpit('brief', 'set', '--company', 'Kestrova Labs', '--file', md, '--json');
  assert.equal(set.code, 0, set.stderr);
  assert.equal(set.json.brief, 'briefs/kestrova-labs.md');
  assert.equal((await cockpit('person', 'update', 'P8', '--brief', 'briefs/kestrova-labs.md')).code, 0);
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === 'P8').brief, 'briefs/kestrova-labs.md');
  assert.equal((await cockpit('person', 'update', 'P8', '--brief', '../cv.md')).code, 1, 'a path outside briefs/ is refused');
  const found = await cockpit('search', 'on-board', 'detection', '--json');
  assert.ok(found.json.groups.find((g) => g.id === 'person').items.some((i) => i.ref === 'P8'));
  assert.match((await cockpit('brief', 'show', '--company', 'Kestrova Labs')).stdout, /Inspection drones/);
  assert.equal((await cockpit('brief', 'set', '--company', 'X')).code, 1, '--file is required');
});
