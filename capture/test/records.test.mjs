// people.tsv and events.tsv are shared with the cockpit, which appends its own columns.
// A file written before those columns existed must upgrade without losing or shifting a value,
// and a column this version does not know (written by a newer cockpit) must survive capture's writes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addRecord, TABLES } from '../lib/records.mjs';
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
