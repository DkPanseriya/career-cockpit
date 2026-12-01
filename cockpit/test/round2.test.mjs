// Round 2: companies by plain name, the people side reached, the people board's moves with
// Undo, files a plan step names, event delete with Undo, bulk status for lists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { readPeople } from '../lib/people.mjs';
import { readSends } from '../lib/sends.mjs';
import { alsoAtCompany, movePerson, peopleColumnOf, peopleReached, plainCompany, stepFile } from '../lib/round2.mjs';
import { cockpitDir, readRows } from '../lib/store.mjs';
import { createCockpitServer } from '../server.mjs';
import { demoFolder, standIn, TODAY } from './fakes.mjs';

let dir;
let app;
let port;
function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const h = { Host: `127.0.0.1:${port}`, ...(body !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...headers };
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

test('a company by its plain name: case, accents, punctuation and legal suffixes ignored', () => {
  assert.equal(plainCompany('Fernlicht Robotics GmbH'), 'fernlicht robotics');
  assert.equal(plainCompany('FERNLICHT ROBOTICS, Inc.'), 'fernlicht robotics');
  assert.equal(plainCompany('Zürich Sensorik AG & Co. KG'), 'zurich sensorik');
  assert.equal(plainCompany(''), '');
});

test('also at this company: other applications, the people, events that name it', () => {
  const d = demoFolder();
  const a = alsoAtCompany({ dataRoot: d }, 'Fernlicht Robotics', 'job:5');
  assert.deepEqual(a.jobs.map((j) => j.id), [40], 'the other Fernlicht role, not the one asking');
  assert.deepEqual(a.people.map((p) => p.id), ['P1']);
  assert.deepEqual(a.events.map((e) => e.id), ['E1'], 'the meetup names Fernlicht Robotics');
  const p = alsoAtCompany({ dataRoot: d }, 'fernlicht robotics gmbh', 'person:P1');
  assert.deepEqual(p.jobs.map((j) => j.id).sort((x, y) => x - y), [5, 40]);
  assert.equal(p.people.length, 0);
});

test('the people side reached: written to, replied, talking, met, counting people who ended later', () => {
  const r = peopleReached([
    { status: 'Drafted', notes: '' },
    { status: 'In process', notes: '2026-11-01: sent' },
    { status: 'Dormant', notes: '2026-10-01: sent | 2026-10-05: replied | 2026-10-20: closed: No reply' },
    { status: 'Closed', notes: '2026-09-01: sent | 2026-09-05: status Meeting | 2026-09-20: closed: Role filled' },
  ]);
  assert.deepEqual(r.map((x) => [x.id, x.n]), [['written', 3], ['replied', 2], ['talking', 1], ['met', 1]]);
});

test('the people board: drafted to Sent is Mark sent, dormant back to Sent is a follow-up; Undo puts it back', async () => {
  assert.equal(peopleColumnOf('Drafted'), 'ready');
  assert.equal(peopleColumnOf('Conversation'), 'talking');
  const sends = readSends(dir).length;
  const r = await req('POST', '/api/person/P3/move', { to: 'sent' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.person.status, 'In process');
  assert.equal(readSends(dir).length, sends + 1, 'a first message counted');
  await req('POST', '/api/undo', { token: r.json.undo });
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === 'P3').status, 'Drafted');
  assert.equal(readSends(dir).length, sends);
  const back = await req('POST', '/api/person/P5/move', { to: 'sent' });
  assert.equal(back.json.person.status, 'In process', 'Dormant back to Sent');
  assert.match(back.json.person.notes, /2026-11-15: followed up/);
  assert.equal(readSends(dir).filter((s) => s.key === 'person:P5:2026-11-15' && s.type === 'followup').length, 1);
  await req('POST', '/api/undo', { token: back.json.undo });
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === 'P5').status, 'Dormant');
  assert.equal((await req('POST', '/api/person/P5/move', { to: 'heaven' })).status, 400);
  const d = demoFolder();
  assert.equal(movePerson({ dataRoot: d }, 'P2', 'wins', TODAY).status, 'Meeting');
  assert.equal(movePerson({ dataRoot: d }, 'P2', 'dormant', TODAY).status, 'Dormant');
});

test('event delete with Undo; DELETE keeps the cross-site guard', async () => {
  const before = readRows(dir, 'events').length;
  assert.equal((await req('DELETE', '/api/event/E9', {}, { Origin: 'https://evil.example' })).status, 403);
  const r = await req('DELETE', '/api/event/E9', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(readRows(dir, 'events').length, before - 1);
  await req('POST', '/api/undo', { token: r.json.undo });
  assert.equal(readRows(dir, 'events').length, before);
  assert.equal(readRows(dir, 'events').find((e) => e.id === 'E9').name, 'Ardelune Founders Fellowship');
  assert.equal((await req('DELETE', '/api/event/E99', {})).status, 404);
});

test('bulk on lists: people status, event archive and restore, one Undo', async () => {
  const r = await req('POST', '/api/bulk', { action: 'status:Skipped', refs: ['person:P9', 'person:P12'] });
  assert.equal(r.json.done, 2);
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === 'P9').status, 'Skipped');
  await req('POST', '/api/undo', { token: r.json.undo });
  assert.equal(readPeople({ dataRoot: dir }).find((p) => p.id === 'P9').status, 'Identified');
  const ev = await req('POST', '/api/bulk', { action: 'archive', refs: ['event:E3', 'event:E7'] });
  assert.equal(readRows(dir, 'events').find((e) => e.id === 'E3').status, 'Archived');
  const back = await req('POST', '/api/bulk', { action: 'restore', refs: ['event:E3'] });
  assert.equal(readRows(dir, 'events').find((e) => e.id === 'E3').status, 'Watching');
  await req('POST', '/api/undo', { token: back.json.undo });
  await req('POST', '/api/undo', { token: ev.json.undo });
  assert.equal(readRows(dir, 'events').find((e) => e.id === 'E7').status, 'Watching');
  assert.equal((await req('POST', '/api/bulk', { action: 'status:Ghosted', refs: ['person:P9'] })).status, 400);
});

test('files a plan step names: inside the cockpit folder only, text files readable, missing marked', async () => {
  const d = demoFolder();
  fs.mkdirSync(path.join(cockpitDir(d), 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(cockpitDir(d), 'drafts', 'note.md'), 'hello');
  assert.deepEqual(stepFile(d, 'drafts/note.md'), { name: 'drafts/note.md', path: 'drafts/note.md', exists: true, readable: true });
  assert.equal(stepFile(d, 'cv.pdf').exists, false);
  assert.equal(stepFile(d, '../../cv.md').outside, true);
  assert.equal((await req('GET', '/api/file?path=../../cv.md')).status, 403);
  assert.equal((await req('GET', '/api/file?path=drafts/none.md')).status, 404);
  const p = (await req('GET', '/api/person/P1')).json;
  assert.ok(Array.isArray(p.steps[0].fileInfo));
  assert.deepEqual(p.also.jobs.map((j) => j.id).sort((a, b) => a - b), [5, 40]);
  const s = (await req('GET', '/api/state')).json;
  assert.equal(s.peopleFunnel.length, 4);
});
