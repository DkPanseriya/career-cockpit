// Round 1 of the everyday layer: the one-click actions on Today and their Undo, the
// application notes the cockpit keeps itself, the 3.5 to 3.9 group, stale drafts, bulk
// clean-up, search, company briefs, and demo --force clearing an older demo's reports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { readTracker } from '../lib/careerops-read.mjs';
import { loadCockpit } from '../lib/index.mjs';
import { readAppNotes } from '../lib/appnotes.mjs';
import { decidePerson, readPeople, staleDraft, STALE_DRAFT_DAYS } from '../lib/people.mjs';
import { closestWords, fold, indexRecords, searchInstall, searchRecords } from '../lib/search.mjs';
import { readSends } from '../lib/sends.mjs';
import { briefPathFor, checkBriefPath, cockpitDir, readBriefText, readRows } from '../lib/store.mjs';
import { APPLY_THRESHOLD, SECOND_LOOK_MAX, SECOND_LOOK_MIN, todayModel } from '../lib/today.mjs';
import { createCockpitServer } from '../server.mjs';
import { demoFolder, standIn, TODAY } from './fakes.mjs';

let dir;
let app;
let port;
function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const h = { Host: `127.0.0.1:${port}`, ...(body !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text: b }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
before(async () => {
  dir = standIn();
  app = createCockpitServer({ folder: dir, port: 0, today: () => TODAY });
  ({ port } = await app.listen());
});
after(() => app.close());

const state = async () => (await req('GET', '/api/state')).json;
const find = (s, kind, ref) => s.todayView.zones.flatMap((z) => z.items).find((i) => i.kind === kind && String(i.ref) === String(ref));
const status = (n) => readTracker({ dataRoot: dir }).rows.find((r) => r.num === n).status;

test('Today rows carry the actions that finish them', async () => {
  const s = await state();
  assert.deepEqual(find(s, 'job', 23).acts, ['applied', 'pass']);
  assert.deepEqual(find(s, 'job', 12).acts, ['app-followed', 'no']);
  assert.deepEqual(find(s, 'job', 8).acts, ['close-out', 'keep-waiting']);
  assert.deepEqual(find(s, 'job', 9).acts, ['accept', 'decline'], 'an offer');
  assert.deepEqual(find(s, 'job', 1).acts, ['to-offer', 'no'], 'an interview');
  assert.deepEqual(find(s, 'person', 'P7').acts, ['dead', 'wait'], 'quiet for a month');
  assert.deepEqual(find(s, 'person', 'P3').acts, ['sent']);
  assert.deepEqual(find(s, 'person', 'P1').acts, ['step-done']);
  assert.equal(find(s, 'person', 'P1').stepKey, 'follow-up-message-to-jonas');
  assert.deepEqual(find(s, 'person', 'P12').acts, ['park', 'keep'], 'a draft nobody sent for a month');
  assert.deepEqual(find(s, 'event', 'E2').acts, ['registered', 'not-this']);
});

test('application Followed up: our note, a week to the next follow-up, one send; Undo takes all of it back', async () => {
  const before = readSends(dir).length;
  const r = await req('POST', '/api/job/12/followed-up', {});
  assert.equal(r.status, 200, r.text);
  const notes = readAppNotes(dir, readTracker({ dataRoot: dir }).rows).get(12);
  assert.match(notes.notes, /2026-11-15: followed up/);
  assert.equal(notes.next_date, '2026-11-22');
  assert.equal(readSends(dir).filter((x) => x.key === 'job:12:2026-11-15' && x.type === 'followup').length, 1);
  const s = await state();
  assert.equal(find(s, 'job', 12).zone, 'wait', 'the later of the pin (14 Nov) and ours (22 Nov) is ahead');
  assert.equal(s.jobs.find((j) => j.num === 12).followUp, '2026-11-22');
  assert.equal(fs.readFileSync(path.join(dir, 'data', 'follow-ups.md'), 'utf8').includes('2026-11-22'), false, "career-ops' follow-ups file is never written");
  const u = await req('POST', '/api/undo', { token: r.json.undo });
  assert.equal(u.status, 200, u.text);
  assert.equal(readSends(dir).length, before);
  assert.equal(readAppNotes(dir, readTracker({ dataRoot: dir }).rows).has(12), false);
  assert.equal((await req('POST', '/api/undo', { token: r.json.undo })).status, 410, 'one undo per token');
});

test('Got a no and Close out go through set-status with our note, and undo through set-status --undo', async () => {
  const no = await req('POST', '/api/job/2/no', {});
  assert.equal(no.status, 200, no.text);
  assert.equal(status(2), 'Rejected');
  assert.match(readAppNotes(dir, readTracker({ dataRoot: dir }).rows).get(2).notes, /got a no/);
  await req('POST', '/api/undo', { token: no.json.undo });
  assert.equal(status(2), 'Applied');
  assert.equal(readAppNotes(dir, readTracker({ dataRoot: dir }).rows).has(2), false);
  const close = await req('POST', '/api/job/8/close-out', {});
  assert.equal(status(8), 'Discarded');
  assert.match(readAppNotes(dir, readTracker({ dataRoot: dir }).rows).get(8).notes, /closed out, no reply in 6\d days/);
  await req('POST', '/api/undo', { token: close.json.undo });
  assert.equal(status(8), 'Applied');
});

test('Keep waiting takes a 60-day application off Do now for a month', async () => {
  const r = await req('POST', '/api/job/8/keep-waiting', {});
  assert.equal(find(await state(), 'job', 8).zone, 'wait');
  await req('POST', '/api/undo', { token: r.json.undo });
  assert.equal(find(await state(), 'job', 8).zone, 'do');
});

test('a renumbered tracker row is noticed: our note for another job is not applied', () => {
  const d = demoFolder();
  fs.mkdirSync(cockpitDir(d), { recursive: true });
  fs.writeFileSync(path.join(cockpitDir(d), 'app-notes.tsv'), 'job\tcompany\trole\tnext_date\tnotes\tupdated\n12\tSomeone Else\tOther Role\t2027-01-01\t2026-11-01: followed up\t2026-11-01\n');
  const n = readAppNotes(d, readTracker({ dataRoot: d }).rows).get(12);
  assert.equal(n.mismatch, true);
  assert.equal(n.next_date, '');
  const c = loadCockpit({ dataRoot: d, projectRoot: d }, { today: TODAY, sync: false });
  assert.equal(c.jobs.find((j) => j.num === 12).followUp, '2026-11-12', "career-ops' pin only");
});

test('person decisions with Undo; every other person write offers Undo too', async () => {
  const r = await req('POST', '/api/person/P7/decide', { what: 'dead' });
  assert.equal(r.status, 200, r.text);
  let p = readPeople({ dataRoot: dir }).find((x) => x.id === 'P7');
  assert.equal(p.status, 'Dormant');
  assert.match(p.notes, /2026-11-15: closed, no reply/);
  await req('POST', '/api/undo', { token: r.json.undo });
  p = readPeople({ dataRoot: dir }).find((x) => x.id === 'P7');
  assert.equal(p.status, 'In process');
  assert.doesNotMatch(p.notes, /closed, no reply/);
  assert.equal((await req('POST', '/api/person/P7/decide', { what: 'vanish' })).status, 400);
  const sends = readSends(dir).length;
  const sent = await req('POST', '/api/person/P3/sent', {});
  assert.equal(readSends(dir).length, sends + 1);
  await req('POST', '/api/undo', { token: sent.json.undo });
  assert.equal(readSends(dir).length, sends, 'the first message is taken back');
  assert.equal(readPeople({ dataRoot: dir }).find((x) => x.id === 'P3').status, 'Drafted');
  const tick = await req('POST', '/api/person/P1/step', { step: 'follow-up-message-to-jonas', done: true });
  assert.ok(tick.json.undo);
  await req('POST', '/api/undo', { token: tick.json.undo });
  const marks = readRows(dir, 'steps').find((m) => m.plan === 'plans/P1.md' && m.step === 'follow-up-message-to-jonas');
  assert.equal(marks.done_at, '', 'the tick is undone');
  assert.equal(marks.state, 'mine');
  const ev = await req('PATCH', '/api/event/E2', { status: 'Registered' });
  await req('POST', '/api/undo', { token: ev.json.undo });
  assert.equal(readRows(dir, 'events').find((e) => e.id === 'E2').status, 'Watching');
});

test('decisions: still waiting, park, keep, one more', () => {
  const d = demoFolder();
  const ctx = { dataRoot: d };
  assert.equal(decidePerson(ctx, 'P7', 'wait', TODAY).next_date, '2026-12-15');
  const park = decidePerson(ctx, 'P12', 'park', TODAY);
  assert.equal(park.status, 'Closed');
  assert.match(park.notes, /parked, never sent/);
  const d2 = demoFolder();
  const keep = decidePerson({ dataRoot: d2 }, 'P12', 'keep', TODAY);
  assert.equal(staleDraft(keep, TODAY), false, 'kept: asked again in a month');
  assert.equal(staleDraft({ status: 'Drafted', added: '2026-10-15', next_date: '' }, TODAY), true);
  assert.equal(staleDraft({ status: 'Drafted', added: '2026-10-20', next_date: '' }, TODAY), false, `under ${STALE_DRAFT_DAYS} days`);
  assert.throws(() => decidePerson(ctx, 'P7', 'nope', TODAY), /decision must be/);
});

test('bulk clean-up: several at once, each with its own note, one Undo for all', async () => {
  const r = await req('POST', '/api/bulk', { action: 'dead', refs: ['person:P7', 'person:P2'] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.done, 2);
  for (const id of ['P7', 'P2']) assert.match(readPeople({ dataRoot: dir }).find((x) => x.id === id).notes, /2026-11-15: closed, no reply/);
  await req('POST', '/api/undo', { token: r.json.undo });
  assert.equal(readPeople({ dataRoot: dir }).find((x) => x.id === 'P2').status, 'Conversation');
  assert.equal((await req('POST', '/api/bulk', { action: 'dead', refs: ['job:8'] })).status, 400, 'an action that does not fit the record is refused');
  const jobs = await req('POST', '/api/bulk', { action: 'close-out', refs: ['job:8'] });
  assert.equal(status(8), 'Discarded');
  await req('POST', '/api/undo', { token: jobs.json.undo });
  assert.equal(status(8), 'Applied');
});

test('worth a second look: evaluated from 3.5 up to the apply bar is Do now, below it backlog', () => {
  assert.equal(SECOND_LOOK_MIN, 3.5);
  assert.equal(SECOND_LOOK_MAX, APPLY_THRESHOLD);
  const states = loadCockpit({ dataRoot: dir, projectRoot: dir }, { today: TODAY, sync: false }).states;
  const at = (score) => todayModel({ jobs: [{ num: 1, status: 'Evaluated', score, company: 'C', role: 'R' }], states, today: TODAY }).zones.flatMap((z) => z.items)[0];
  assert.equal(at(3.5).group, 'second');
  assert.equal(at(3.9).group, 'second');
  assert.equal(at(3.4).zone, 'back');
  assert.equal(at(4.0).group, 'apply');
  assert.equal(at(null).zone, 'back');
});

test('search: every word must match, a misspelling finds the nearest word, reports, plans and briefs are read', () => {
  const recs = indexRecords([
    { kind: 'job', ref: 1, title: 'Fernlicht Robotics: Perception Engineer', text: 'camera radar' },
    { kind: 'person', ref: 'P1', title: 'Jonas Reuter, Fernlicht Robotics', text: 'hiring post' },
    { kind: 'event', ref: 'E1', title: 'Tessmar Perception Night', text: 'meetup' },
  ]);
  assert.equal(searchRecords(recs, 'perception radar').total, 1, 'both words in one record');
  const typo = searchRecords(recs, 'fernlict');
  assert.deepEqual(typo.corrected, { fernlict: ['fernlicht'] });
  assert.equal(typo.total, 2);
  assert.deepEqual(closestWords('abc', new Map([['abcd', 1]])), [], 'short words are never guessed');
  assert.equal(fold('Zürich'), 'zurich');
  const hit = searchRecords(recs, 'radar').groups[0].items[0];
  assert.deepEqual(hit.marks[0], [hit.snippet.toLowerCase().indexOf('radar'), hit.snippet.toLowerCase().indexOf('radar') + 5]);
  // Against the demo: a word only in a report, one only in a plan, one only in a brief.
  const d = demoFolder();
  const ctx = { dataRoot: d, projectRoot: d };
  assert.ok(searchInstall(ctx, 'lidar').groups.find((g) => g.id === 'job').items.some((i) => i.ref === 1), 'report text of row 1');
  assert.ok(searchInstall(ctx, 'calibration talk').groups.find((g) => g.id === 'person').items.some((i) => i.ref === 'P1'), "Jonas's plan");
  assert.ok(searchInstall(ctx, 'test hall').groups.find((g) => g.id === 'person').items.some((i) => i.ref === 'P1'), 'the Fernlicht brief');
  assert.equal(searchInstall(ctx, 'qqqzzzx').total, 0);
});

test('search endpoint, and a brief is a confined file shown in the person pane', async () => {
  const r = await req('GET', '/api/search?q=kestrva');
  assert.equal(r.status, 200);
  assert.ok(r.json.corrected.kestrva);
  assert.ok(r.json.total > 0);
  assert.equal((await req('GET', '/api/search?q=a')).json.total, 0, 'one letter searches nothing');
  const p = (await req('GET', '/api/person/P1')).json;
  assert.equal(p.brief.path, 'briefs/fernlicht-robotics.md');
  assert.match(p.brief.text, /What it builds/);
  assert.equal(briefPathFor('Fernlicht Robotics GmbH & Co.'), 'briefs/fernlicht-robotics-gmbh-co.md');
  assert.throws(() => checkBriefPath('../cv.md'), /not a brief file/);
  assert.throws(() => readBriefText(dir, 'briefs/../../cv.md'), /not a brief file/);
});

test('demo --force removes an older demo report under a demo row number, and nothing else', async () => {
  const { writeDemo } = await import('../demo/demo.mjs');
  const d = demoFolder();
  const reports = path.join(d, 'reports');
  fs.writeFileSync(path.join(reports, '005-old-demo-name-2026-01-01.md'), '# 005 — Old\n\n**URL:** https://jobs.example.test/old/role\n');
  fs.writeFileSync(path.join(reports, '006-someone-real-2026-01-01.md'), '# 006 — a real report\n\n**URL:** https://jobs.real.invalid/x\n');
  fs.writeFileSync(path.join(reports, '900-old-demo-2026-01-01.md'), '**URL:** https://jobs.example.test/old/role\n');
  writeDemo(d, TODAY, { force: true });
  const files = fs.readdirSync(reports);
  assert.ok(!files.includes('005-old-demo-name-2026-01-01.md'), 'an older demo report goes');
  assert.ok(files.includes('006-someone-real-2026-01-01.md'), 'a report without the demo address stays');
  assert.ok(files.includes('900-old-demo-2026-01-01.md'), 'a number the demo does not have stays');
});

test('two follow-ups and no reply: Close or One more; nothing planned: In 7 days or Close; One more clears the flag', async () => {
  const { updateRows } = await import('../lib/store.mjs');
  const { peopleWithTracks } = await import('../lib/people.mjs');
  const d = demoFolder();
  updateRows(d, 'people', (rows) => {
    const m = rows.find((r) => r.id === 'P11');
    m.notes = '2026-10-25: sent | 2026-11-01: followed up | 2026-11-08: followed up'; m.next_date = '2026-11-14';
    const r = rows.find((x) => x.id === 'P9');
    r.status = 'In process'; r.notes = '2026-11-10: sent'; r.next_date = '';
  });
  const c = loadCockpit({ dataRoot: d, projectRoot: d }, { today: TODAY, sync: false });
  const it = (id) => c.todayView.zones.flatMap((z) => z.items).find((i) => i.kind === 'person' && i.ref === id);
  assert.deepEqual(it('P11').acts, ['close-noreply', 'one-more']);
  assert.deepEqual(it('P9').acts, ['later', 'close-noreply']);
  decidePerson({ dataRoot: d }, 'P11', 'one-more', TODAY);
  decidePerson({ dataRoot: d }, 'P9', 'later', TODAY);
  const after = peopleWithTracks({ dataRoot: d }, { sends: readSends(d), today: TODAY });
  assert.equal(after.find((p) => p.id === 'P11').track.flag, null, 'one more: a date ahead, no flag');
  assert.equal(after.find((p) => p.id === 'P9').track.flag, null);
});

test('a re-read that changed nothing writes nothing (the page re-reads every 30 seconds)', async () => {
  const d = demoFolder();
  const ctx = { dataRoot: d, projectRoot: d };
  loadCockpit(ctx, { today: TODAY });
  const files = ['tracker-snapshot.json', 'sends.tsv'].map((f) => path.join(cockpitDir(d), f));
  const before = files.map((f) => fs.statSync(f).mtimeMs);
  await new Promise((r) => setTimeout(r, 30));
  loadCockpit(ctx, { today: TODAY });
  assert.deepEqual(files.map((f) => fs.statSync(f).mtimeMs), before);
});

test('our notes for a row written for another job are kept when this job gets its own', async () => {
  const { appFollowedUp } = await import('../lib/appnotes.mjs');
  const d = demoFolder();
  fs.writeFileSync(path.join(cockpitDir(d), 'app-notes.tsv'), 'job\tcompany\trole\tnext_date\tnotes\tupdated\n12\tSomeone Else\tOther Role\t2027-01-01\t2026-11-01: followed up\t2026-11-01\n');
  const row = readTracker({ dataRoot: d }).rows.find((r) => r.num === 12);
  appFollowedUp({ dataRoot: d }, row, TODAY);
  const all = readRows(d, 'appnotes');
  assert.equal(all.length, 2, 'the orphan stays');
  const n = readAppNotes(d, readTracker({ dataRoot: d }).rows).get(12);
  assert.equal(n.mismatch, false);
  assert.equal(n.next_date, '2026-11-22');
});

test('bulk: one ref that does not fit refuses the batch before anything is written', async () => {
  const r = await req('POST', '/api/bulk', { action: 'dead', refs: ['person:P7', 'job:8'] });
  assert.equal(r.status, 400);
  assert.equal(readPeople({ dataRoot: dir }).find((x) => x.id === 'P7').status, 'In process', 'P7 untouched');
  assert.equal((await req('POST', '/api/bulk', { action: 'dead', refs: ['person:NOPE'] })).status, 400);
});
