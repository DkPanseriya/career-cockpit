// people.tsv and events.tsv are shared with the cockpit, which appends its own columns.
// A file written before those columns existed must upgrade without losing or shifting a value,
// and a column this version does not know (written by a newer cockpit) must survive capture's writes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addRecord, ensureIds, TABLES } from '../lib/records.mjs';
import { readTable } from '../lib/tsv.mjs';
import { tmp } from './fakes.mjs';

test('an older people.tsv upgrades to the full header on the next write, values in place, ids given', () => {
  const dir = tmp('upgrade');
  const old = ['name', 'role', 'company', 'link', 'why', 'next_step', 'next_date', 'draft', 'item', 'added'];
  fs.writeFileSync(path.join(dir, 'people.tsv'), `${old.join('\t')}\nJonas Reuter\tHead of Operations\tFernlicht\thttps://linkedin.com/posts/jonas-reuter_hiring-1\tHiring\tSend the draft\t2026-11-18\t\tc2\t2026-11-14\n`);
  const r = addRecord(dir, 'people', { name: 'Ada Example', company: 'Nordkai Freight' });
  assert.equal(r.row.id, 'P1');
  const lines = fs.readFileSync(path.join(dir, 'people.tsv'), 'utf8').trim().split('\n');
  assert.deepEqual(lines[0].split('\t'), TABLES.people.columns, 'header upgraded');
  const rows = readTable(path.join(dir, 'people.tsv'), TABLES.people.columns);
  assert.equal(rows[0].next_date, '2026-11-18');
  assert.equal(rows[0].added, '2026-11-14');
  assert.match(rows[0].id, /^p[0-9a-f]{6}$/, 'the old row keeps the id readers derived for it');
  assert.equal(rows[1].status, '', 'capture leaves status blank; the cockpit reads blank as Identified');
});

test('a column capture does not know is kept when capture writes', () => {
  const dir = tmp('newer');
  fs.writeFileSync(path.join(dir, 'events.tsv'), `${[...TABLES.events.columns, 'future_col'].join('\t')}\nRoute Hack\t2026-11-24\t\t\t\t\thttps://events.example.test/route-hack\t\t\t2026-11-10\tE1\t\t\t\t\t\t\t\t\t\tfrom a newer cockpit\n`);
  addRecord(dir, 'events', { name: 'Route Hack', link: 'https://events.example.test/route-hack', city: 'Hamburg' });
  const txt = fs.readFileSync(path.join(dir, 'events.tsv'), 'utf8');
  assert.match(txt.split('\n')[0], /\tfuture_col$/);
  assert.match(txt, /\tfrom a newer cockpit\n/);
  assert.match(txt, /Route Hack\t2026-11-24\tHamburg\t/);
});

test('two people named on one post (one link) are both kept; the same person twice is kept once', () => {
  const dir = tmp('twopeople');
  const link = 'https://people.example.test/posts/hiring?utm_source=phone';
  const a = addRecord(dir, 'people', { name: 'Ada Example', role: 'Head of Perception', company: 'Fernlicht', link, item: 'c1' });
  const b = addRecord(dir, 'people', { name: 'Ben Beispiel', role: 'Recruiter', company: 'Fernlicht', link, item: 'c1' });
  assert.equal(a.what, 'added');
  assert.equal(b.what, 'added', 'the second name on the same link is another person, not "Already in"');
  assert.notEqual(a.row.id, b.row.id);
  const again = addRecord(dir, 'people', { name: ' ada example ', link, why: 'Posted it herself' });
  assert.equal(again.what, 'kept');
  assert.equal(again.row.id, a.row.id, 'the same name merges into the same row, case and spacing aside');
  const rows = readTable(path.join(dir, 'people.tsv'), TABLES.people.columns);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].why, 'Posted it herself');
  assert.equal(rows[1].role, 'Recruiter', 'the second person kept their own fields');
});

test('a row with no name still merges: into the unnamed row on that link, or into the first when the new one has no name', () => {
  const dir = tmp('noname');
  const link = 'https://people.example.test/posts/hiring-2';
  addRecord(dir, 'people', { link, why: 'A post, author not known yet' });
  const named = addRecord(dir, 'people', { name: 'Cleo Beispiel', link, role: 'CTO' });
  assert.equal(named.what, 'kept', 'a name is filled into the nameless row on that link');
  assert.equal(named.row.name, 'Cleo Beispiel');
  assert.equal(named.row.why, 'A post, author not known yet');
  addRecord(dir, 'people', { name: 'Dan Beispiel', link });
  const nameless = addRecord(dir, 'people', { link, next_step: 'Write to both' });
  assert.equal(nameless.what, 'kept', 'a row without a name merges into the first row on the link');
  assert.equal(nameless.row.name, 'Cleo Beispiel');
  assert.equal(readTable(path.join(dir, 'people.tsv'), TABLES.people.columns).length, 2);
});

test('two older rows that share a link and have no ids read as two different ids, before and after a write', () => {
  const dir = tmp('legacy-shared');
  const old = ['name', 'role', 'company', 'link', 'why', 'next_step', 'next_date', 'draft', 'item', 'added'];
  const link = 'https://people.example.test/posts/legacy';
  fs.writeFileSync(path.join(dir, 'people.tsv'), `${old.join('\t')}\nAda\tLead\tX\t${link}\t\t\t\t\tc1\t2026-11-14\nBen\tHR\tX\t${link}\t\t\t\t\tc1\t2026-11-14\n`);
  const before = ensureIds('people', readTable(path.join(dir, 'people.tsv'), TABLES.people.columns)).map((r) => r.id);
  assert.notEqual(before[0], before[1]);
  addRecord(dir, 'people', { name: 'Cleo', company: 'Y' });
  const after = readTable(path.join(dir, 'people.tsv'), TABLES.people.columns).slice(0, 2).map((r) => r.id);
  assert.deepEqual(after, before);
});

test('an event entry outside the six values is refused, in the same words as a status', () => {
  const dir = tmp('entry');
  assert.throws(() => addRecord(dir, 'events', { name: 'Route Hack', date: '2026-11-24', entry: 'closed' }), /entry must be one of open, registration, application, invite only, students only, sold out/);
  assert.equal(addRecord(dir, 'events', { name: 'Route Hack', date: '2026-11-24', entry: 'Sold Out' }).row.entry, 'sold out');
});
