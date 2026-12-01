// Link normalising and the Sheet's pure helpers. The same table runs through sheet/Code.gs
// (in a vm, as Apps Script would) and lib/link.mjs, which must agree.
import assert from 'node:assert/strict';
import test from 'node:test';
import { firstLink, normaliseLink, splitShare } from '../lib/link.mjs';
import { parseShare, shareBody } from '../lib/share.mjs';
import { loadAppsScript } from './fakes.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));
const { ctx } = loadAppsScript();

const TABLE = [
  ['https://www.linkedin.com/jobs/view/4012345678/?trk=public_jobs&refId=abc&trackingId=x', 'https://linkedin.com/jobs/view/4012345678'],
  ['https://de.linkedin.com/posts/jonas-reuter_hiring-activity-123?utm_source=share&utm_medium=member_ios', 'https://linkedin.com/posts/jonas-reuter_hiring-activity-123'],
  ['http://Jobs.Nordkai-Freight.example/careers/ops-analyst-7/#apply', 'https://jobs.nordkai-freight.example/careers/ops-analyst-7'],
  ['https://boards.example/havelgrund/jobs/42?gh_src=abc&gh_jid=42', 'https://boards.example/havelgrund/jobs/42?gh_jid=42'],
  ['https://lu.ma/hamburg-ops-meetup?ref=newsletter&tk=keep', 'https://lu.ma/hamburg-ops-meetup?tk=keep'],
  ['https://example.test/a?fbclid=1&gclid=2&igshid=3', 'https://example.test/a'],
  ['not a link', 'not a link'],
  ['', ''],
];

test('Code.gs and lib/link.mjs normalise every link the same way', () => {
  for (const [raw, want] of TABLE) {
    assert.equal(normaliseLink(raw), want, `node: ${raw}`);
    assert.equal(ctx.normaliseLink(raw), want, `sheet: ${raw}`);
  }
});

test('the first link is found in shared text, without trailing punctuation', () => {
  const t = 'Jonas Reuter is hiring (https://www.linkedin.com/posts/jonas-reuter_x-1?utm_source=share). Worth a look.';
  assert.equal(firstLink(t), 'https://www.linkedin.com/posts/jonas-reuter_x-1?utm_source=share');
  assert.equal(ctx.firstLink(t), firstLink(t));
  assert.deepEqual(plain(ctx.splitShare(t, '')), splitShare(t, ''));
  assert.equal(splitShare(t).link, 'https://linkedin.com/posts/jonas-reuter_x-1');
});

test('the Sheet finds a duplicate through tracking parameters', () => {
  const items = [{ link: 'https://linkedin.com/jobs/view/4012345678' }, { link: '' }];
  assert.equal(ctx.findDuplicate(items, 'https://www.linkedin.com/jobs/view/4012345678/?trk=x'), 0);
  assert.equal(ctx.findDuplicate(items, 'https://linkedin.com/jobs/view/999'), -1);
  assert.equal(ctx.findDuplicate(items, ''), -1);
});

test('a second share with a note reopens a sorted row; without a note nothing changes', () => {
  const sorted = { id: 'q1', note: 'worth it?', status: 'processed' };
  const same = plain(ctx.mergeNote(sorted, '', 'now'));
  assert.equal(same.changed, false);
  const asked = plain(ctx.mergeNote(sorted, 'ask Jonas first?', 'now'));
  assert.equal(asked.changed, true);
  assert.equal(asked.item.status, 'sent back');
  assert.equal(asked.item.note, 'worth it? | ask Jonas first?');
});

test('the Sheet refuses unknown kinds and statuses and keeps formulas out', () => {
  assert.equal(ctx.checkUpdate({ kind: 'spam' }), 'bad-kind');
  assert.equal(ctx.checkUpdate({ status: 'archived' }), 'bad-status');
  assert.equal(ctx.checkUpdate({ kind: 'job', status: 'sent_back' }), '');
  assert.equal(ctx.normaliseStatus('Sent Back'), 'sent back');
  assert.equal(ctx.safeCell('=IMPORTXML("x")'), "'=IMPORTXML(\"x\")");
  assert.equal(ctx.safeCell('plain'), 'plain');
  const u = plain(ctx.applyUpdate({ id: 'q1', note: 'n', status: 'new' }, { kind: 'job', verdict: 'v', status: 'processed', note: 'changed' }, 'now'));
  assert.equal(u.kind, 'job');
  assert.equal(u.status, 'processed');
  assert.equal(u.note, 'n', 'update never touches the note');
});

test('a share body round-trips: text, link, note and marker', () => {
  const body = shareBody({ text: 'Fernlicht is hiring an ops analyst', link: 'https://example.test/p/1', note: 'ask\nJonas?', at: '2026-11-15T09:00:00Z', source: 'phone' });
  const p = parseShare(body);
  assert.equal(p.text, 'Fernlicht is hiring an ops analyst');
  assert.equal(p.link, 'https://example.test/p/1');
  assert.equal(p.note, 'ask Jonas?');
  assert.equal(p.sharedAt, '2026-11-15T09:00:00Z');
  assert.equal(p.source, 'phone');
  assert.equal(parseShare('https://lnkd.in/abc').link, 'https://lnkd.in/abc');
});
