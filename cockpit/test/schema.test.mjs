// One schema shared with capture: older files read and upgrade, nobody drops columns.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addRecord, TABLES } from '../../capture/lib/records.mjs';
import { addEvent, eventStanding, readEvents, updateEvent } from '../lib/events.mjs';
import { addLink, cockpitDir, linksOf, readRows, removeLink } from '../lib/store.mjs';
import { readPeople } from '../lib/people.mjs';
import { tmp, TODAY } from './fakes.mjs';

const OLD_EVENTS = 'name\tdate\tcity\tfee\tentry\tdeadline\tlink\tverified\titem\tadded\n'
  + 'Hamburg Ops Meetup\t2026-11-19\tHamburg\tfree\tregistration\t2026-11-18\thttps://lu.ma/hamburg-ops-meetup\torganiser page\tc3\t2026-11-10\n';

test('an events file written by the older capture columns reads, and upgrades safely on the next write', () => {
  const root = tmp('oldevents');
  const dir = cockpitDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.tsv'), OLD_EVENTS);
  const [e] = readEvents({ dataRoot: root });
  assert.equal(e.name, 'Hamburg Ops Meetup');
  assert.equal(e.status, 'Watching', 'a blank status reads as Watching');
  assert.match(e.id, /^e[0-9a-f]{6}$/, 'a row without an id gets a stable one');
  assert.equal(readEvents({ dataRoot: root })[0].id, e.id);
  assert.equal(eventStanding(e, TODAY), 'register');
  const up = updateEvent({ dataRoot: root }, e.id, { score: '7', score_why: 'hiring managers attend', type: 'meetup' }, TODAY);
  assert.equal(up.id, e.id, 'the id it read as is the id it is stored under');
  const lines = fs.readFileSync(path.join(dir, 'events.tsv'), 'utf8').trim().split('\n');
  assert.deepEqual(lines[0].split('\t'), TABLES.events.columns);
  assert.match(lines[1], /^Hamburg Ops Meetup\t2026-11-19\tHamburg\tfree\tregistration\t2026-11-18\t/, 'capture\'s columns keep their places');
  assert.equal(readEvents({ dataRoot: root })[0].score, '7');
  // capture adds a second event into the upgraded file: it gets the next id, nothing is lost
  const added = addRecord(dir, 'events', { name: 'Route Hack', date: '2026-11-24', link: 'https://events.example.test/route-hack' });
  assert.equal(added.row.id, 'E1');
  assert.equal(readEvents({ dataRoot: root }).find((x) => x.name === 'Hamburg Ops Meetup').score_why, 'hiring managers attend');
});

test('a column neither program knows survives both programs\' writes', () => {
  const root = tmp('extra');
  const dir = cockpitDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'people.tsv'), 'name\tcompany\tlink\tmy_column\nAda\tNordkai Freight\thttps://linkedin.com/in/ada\tkeep me\n');
  addRecord(dir, 'people', { name: 'Ben', company: 'Fernlicht' });
  const [ada] = readPeople({ dataRoot: root });
  assert.equal(ada.status, 'Identified');
  const head = fs.readFileSync(path.join(dir, 'people.tsv'), 'utf8').split('\n')[0].split('\t');
  assert.equal(head.at(-1), 'my_column');
  assert.match(fs.readFileSync(path.join(dir, 'people.tsv'), 'utf8'), /\tkeep me\n/);
});

test('events: add checks values; status changes are dated', () => {
  const root = tmp('events');
  const r = addEvent({ dataRoot: root }, { name: 'Port Data Summit', date: '2026-12-05', type: 'conference', score: '6' });
  assert.equal(r.row.status, 'Watching');
  assert.throws(() => addEvent({ dataRoot: root }, { name: 'x', score: '11' }), /1 to 10/);
  assert.throws(() => addEvent({ dataRoot: root }, { name: 'x', type: 'party' }), /type must be/);
  assert.throws(() => addEvent({ dataRoot: root }, { name: 'x', date: '5 Dec' }), /YYYY-MM-DD/);
  const u = updateEvent({ dataRoot: root }, r.row.id, { status: 'Registered' }, TODAY);
  assert.match(u.notes, /2026-11-15: status Registered/);
  assert.equal(eventStanding(u, TODAY), 'upcoming');
});

test('links: person or event to a tracker row, both directions readable, no duplicates', () => {
  const root = tmp('links');
  assert.equal(addLink(root, 'person:P1', 'job:5', 'his post', TODAY), true);
  assert.equal(addLink(root, 'person:P1', 'job:5', 'again', TODAY), false);
  addLink(root, 'event:E1', 'person:P1', 'speaks', TODAY);
  assert.throws(() => addLink(root, 'job:5', 'person:P1'), /a link goes from/);
  const links = readRows(root, 'links');
  assert.deepEqual(linksOf(links, 'person:P1').map((l) => l.ref), ['job:5', 'event:E1']);
  assert.equal(removeLink(root, 'person:P1', 'job:5'), true);
  assert.equal(readRows(root, 'links').length, 1);
});

test('lock files end in .lock and are gone after a write', () => {
  const root = tmp('locks');
  addEvent({ dataRoot: root }, { name: 'x', date: '2026-12-01' });
  const left = fs.readdirSync(cockpitDir(root));
  assert.deepEqual(left, ['events.tsv']);
});
