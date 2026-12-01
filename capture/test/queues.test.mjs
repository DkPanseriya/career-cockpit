// The three queues end to end: a share lands, `capture pull` copies it once, `capture done`
// writes the outcome back, an interrupted run resumes without a duplicate, and an item
// you send back comes back with your new note.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { readCaptures } from '../lib/captures.mjs';
import { folderQueue, githubQueue, sheetQueue } from '../lib/queues.mjs';
import { shareBody } from '../lib/share.mjs';
import { pull } from '../lib/sync.mjs';
import { fakeGitHub, fakeSheet, ROOT, runCli, tmp, writeConfig } from './fakes.mjs';

const dataOf = (home) => path.join(home, 'CareerCockpit', 'data');
const JOB = 'https://www.linkedin.com/jobs/view/4012345678/';

// The share page's own sender, run as the browser would run it.
function pageSender() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'phone', 'send.js'), 'utf8'), ctx);
  return ctx.CaptureSend;
}
const at = (n) => `2026-11-1${n}T08:00:00.000Z`;

test('Sheet queue: share page saves, pull copies once, done writes the verdict into the row', async (t) => {
  const sheet = await fakeSheet();
  t.after(() => sheet.close());
  const home = tmp('home');
  writeConfig(home, { queues: { sheet: { url: sheet.url, key: sheet.key } } });
  const send = pageSender();
  const conn = { type: 'sheet', url: sheet.url, key: sheet.key };

  const first = await send.sendOne(fetch, conn, { ...send.splitInput(`Ops analyst at Nordkai Freight ${JOB}?trk=public_jobs&refId=1`), note: 'worth it?', source: 'phone', at: at(4) });
  const again = await send.sendOne(fetch, conn, { ...send.splitInput(`${JOB}?utm_source=share`), note: '', source: 'phone', at: at(4) });
  assert.equal(first.duplicate, false);
  assert.equal(again.duplicate, true, 'the same link with other tracking is one row in the Sheet');
  await send.sendOne(fetch, conn, { link: '', text: 'Tallowfield Analytics, Marschland Cargo', note: '', source: 'phone', at: at(5) });
  assert.equal(sheet.items().length, 2);

  const wrong = await send.sendOne(fetch, { ...conn, key: 'nope' }, { link: 'https://x.test/1', text: '', note: '', at: at(5) }).catch((e) => e);
  assert.equal(wrong.refused, true, 'a wrong key is a setup problem, not a retry');

  const p1 = await runCli(home, ['pull']);
  assert.equal(p1.code, 0, p1.stderr);
  const p2 = await runCli(home, ['pull']);
  assert.equal(p2.code, 0, p2.stderr);
  const rows = readCaptures(dataOf(home));
  assert.equal(rows.length, 2, 'pulling twice copies nothing twice');
  const job = rows.find((r) => r.link);
  assert.equal(job.link, 'https://linkedin.com/jobs/view/4012345678');
  assert.equal(job.note, 'worth it?');
  assert.equal(job.queue, 'sheet');

  const list = JSON.parse((await runCli(home, ['list', '--json'])).stdout);
  assert.equal(list.length, 2);

  const d = await runCli(home, ['done', job.id, '--kind', 'job', '--verdict', 'Good fit for operations analytics in Hamburg.', '--next', 'Apply by Friday.', '--result', 'career-ops inbox']);
  assert.equal(d.code, 0, d.stderr);
  const row = sheet.items().find((i) => i.link === job.link);
  assert.equal(row.status, 'processed');
  assert.equal(row.kind, 'job');
  assert.equal(row.verdict, 'Good fit for operations analytics in Hamburg.');
  assert.equal(row.next_step, 'Apply by Friday.');
  assert.equal(row.result, 'career-ops inbox');
  assert.equal(readCaptures(dataOf(home)).find((r) => r.id === job.id).written_back, 'yes');

  // You send it back from the sheet with a question: it comes back open, with the question as the note.
  sheet.setCell(row.id, 'status', 'sent back');
  sheet.setCell(row.id, 'note', 'Is the salary stated anywhere?');
  await runCli(home, ['pull']);
  const back = readCaptures(dataOf(home)).find((r) => r.id === job.id);
  assert.equal(back.status, 'sent_back');
  assert.equal(back.note, 'Is the salary stated anywhere?');
  const open = JSON.parse((await runCli(home, ['list', '--json'])).stdout);
  assert.deepEqual(open.map((r) => r.status), ['new', 'sent_back'], 'new items first, then sent back');
});

test('GitHub queue: pull copies open issues once, done comments and closes, reopened issue comes back', async (t) => {
  const gh = await fakeGitHub();
  t.after(() => gh.close());
  const home = tmp('home');
  writeConfig(home, { queues: { github: { repo: gh.repo, token: gh.token } } });
  const send = pageSender();
  await send.sendOne(fetch, { type: 'github', repo: gh.repo, token: gh.token, api: gh.api }, { link: `${JOB}?trk=a`, text: 'Ops analyst, Nordkai Freight', note: 'worth it?', source: 'phone', at: at(4) });
  gh.open(shareBody({ text: '', link: `${JOB}?utm_source=share&utm_medium=member_ios`, at: at(5), source: 'shortcut' }));
  gh.open(shareBody({ text: 'Jonas Reuter at Fernlicht is hiring an operations analyst', link: 'https://www.linkedin.com/posts/jonas-reuter_hiring-1', note: 'message him?', at: at(6), source: 'shortcut' }));

  const env = { CAPTURE_GITHUB_API: gh.api };
  assert.equal((await runCli(home, ['pull'], env)).code, 0);
  assert.equal((await runCli(home, ['pull'], env)).code, 0);
  let rows = readCaptures(dataOf(home));
  assert.equal(rows.length, 2, 'the same job link from two issues is one item');
  const job = rows.find((r) => r.link.includes('jobs/view'));
  assert.equal(job.also, 'github:2');
  assert.equal(gh.issues.get(1).state, 'open', 'pull never closes anything');

  const d = await runCli(home, ['done', job.id, '--kind', 'job', '--verdict', 'Fits.', '--next', 'Apply this week.'], env);
  assert.equal(d.code, 0, d.stderr);
  for (const n of [1, 2]) {
    assert.equal(gh.issues.get(n).state, 'closed', `issue ${n} closed`);
    assert.equal(gh.issues.get(n).thread.length, 1, `issue ${n} has one outcome comment`);
    assert.match(gh.issues.get(n).thread[0].body, /Verdict: Fits\./);
  }

  // Reopen with a question in a comment.
  gh.issues.get(1).state = 'open';
  gh.issues.get(1).thread.push({ id: 9, body: 'Does it need German?' });
  await runCli(home, ['pull'], env);
  rows = readCaptures(dataOf(home));
  const back = rows.find((r) => r.id === job.id);
  assert.equal(back.status, 'sent_back');
  assert.equal(back.note, 'Does it need German?');
  await runCli(home, ['done', job.id, '--kind', 'job', '--verdict', 'German is a plus, not required.', '--next', 'Apply.'], env);
  assert.equal(gh.issues.get(1).state, 'closed');
  assert.equal(gh.issues.get(1).thread.length, 3);
});

test('synced folder: pull reads settled files once, done appends the outcome and moves the file to done/', async () => {
  const home = tmp('home');
  const dir = tmp('folder');
  writeConfig(home, { queues: { folder: { path: dir } } });
  const old = new Date(Date.now() - 60_000);
  const write = (name, body, settled = true) => {
    fs.writeFileSync(path.join(dir, name), body);
    if (settled) fs.utimesSync(path.join(dir, name), old, old);
  };
  write('share-1.txt', shareBody({ text: 'Hamburg ops meetup, Thursday', link: 'https://lu.ma/hamburg-ops-meetup?utm_source=x', note: 'go?', at: at(4), source: 'shortcut' }));
  write('share-2.txt', `https://lu.ma/hamburg-ops-meetup\n\n_shared ${at(5)} from shortcut_`);
  write('share-3.txt', 'still arriving https://example.test/x', false);
  write('notes.pdf', 'ignored');

  assert.equal((await runCli(home, ['pull'])).code, 0);
  assert.equal((await runCli(home, ['pull'])).code, 0);
  let rows = readCaptures(dataOf(home));
  assert.equal(rows.length, 1, 'the second file with the same link joins the first item; the fresh file waits');
  assert.equal(rows[0].also, 'folder:share-2.txt');
  assert.ok(fs.existsSync(path.join(dir, 'share-1.txt')), 'pull leaves the file where it is');

  const d = await runCli(home, ['done', rows[0].id, '--kind', 'event', '--verdict', 'Free meetup, open to all.', '--next', 'Register by Monday.']);
  assert.equal(d.code, 0, d.stderr);
  const moved = fs.readFileSync(path.join(dir, 'done', 'share-1.txt'), 'utf8');
  assert.match(moved, /--- Sorted by Claude \(c1 [0-9a-f]{8}\) ---\nKind: event\nVerdict: Free meetup, open to all\.\nNext step: Register by Monday\.\n--- end ---/);
  assert.ok(fs.existsSync(path.join(dir, 'done', 'share-2.txt')));
  assert.ok(!fs.existsSync(path.join(dir, 'share-1.txt')));

  // Moved back with a new note: sent back.
  fs.writeFileSync(path.join(dir, 'share-1.txt'), `${moved}\nNote: is it in English?\n`);
  fs.utimesSync(path.join(dir, 'share-1.txt'), old, old);
  fs.utimesSync(path.join(dir, 'share-3.txt'), old, old);
  await runCli(home, ['pull']);
  rows = readCaptures(dataOf(home));
  assert.equal(rows.find((r) => r.id === 'c1').status, 'sent_back');
  assert.equal(rows.find((r) => r.id === 'c1').note, 'is it in English?');
  assert.equal(rows.length, 2, 'the settled file is now read');
});

test('an interrupted pull resumes without a duplicate', async (t) => {
  const gh = await fakeGitHub();
  t.after(() => gh.close());
  const data = tmp('data');
  for (let i = 1; i <= 3; i++) gh.open(shareBody({ link: `https://jobs.havelgrund.example/roles/${i}?utm_source=x`, at: at(i), source: 'phone' }));
  const queues = { github: githubQueue({ repo: gh.repo, token: gh.token, api: gh.api }) };
  let seen = 0;
  await assert.rejects(pull(data, queues, { afterItem: () => { if (++seen === 2) throw new Error('power cut'); } }), /power cut/);
  assert.equal(readCaptures(data).length, 2, 'what was copied before the stop is kept');
  const r = await pull(data, queues);
  assert.equal(r.added.length, 1);
  const rows = readCaptures(data);
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((x) => x.link)).size, 3);
  assert.deepEqual(rows.map((x) => x.id), ['c1', 'c2', 'c3']);
});

test('a write-back that fails is kept locally and retried by the next pull, once', async (t) => {
  const sheet = await fakeSheet();
  const gh = await fakeGitHub();
  t.after(() => Promise.all([sheet.close(), gh.close()]));
  const home = tmp('home');
  writeConfig(home, { queues: { sheet: { url: sheet.url, key: sheet.key }, github: { repo: gh.repo, token: gh.token } } });
  const env = { CAPTURE_GITHUB_API: gh.api };
  await pageSender().sendOne(fetch, { type: 'sheet', url: sheet.url, key: sheet.key }, { link: 'https://marschland-cargo.example/jobs/9', text: '', note: '', at: at(4) });
  gh.open(shareBody({ link: 'https://tallowfield.example/careers/3', at: at(5) }));
  await runCli(home, ['pull'], env);
  const [a, b] = readCaptures(dataOf(home));

  sheet.failNext(1);
  const d1 = await runCli(home, ['done', a.id, '--kind', 'job', '--verdict', 'Too senior.', '--next', 'Skip.'], env);
  assert.equal(d1.code, 0);
  assert.match(d1.stderr, /Not written back: sheet/);
  gh.failNext(1);
  await runCli(home, ['done', b.id, '--kind', 'job', '--verdict', 'Fits.', '--next', 'Apply.'], env);
  let rows = readCaptures(dataOf(home));
  assert.deepEqual(rows.map((r) => [r.status, r.written_back]), [['processed', 'pending'], ['processed', 'pending']]);
  assert.equal(sheet.items()[0].status, 'new');

  const p = await runCli(home, ['pull'], env);
  assert.equal(p.code, 0, p.stderr);
  rows = readCaptures(dataOf(home));
  assert.deepEqual(rows.map((r) => r.written_back), ['yes', 'yes']);
  assert.equal(sheet.items()[0].status, 'processed');
  assert.equal(gh.issues.get(1).state, 'closed');
  assert.equal(gh.issues.get(1).thread.length, 1, 'no second comment after the retry');
  assert.equal(rows.length, 2, 'nothing came back as a new item');
});

test('a queue that cannot be reached is named, and the others still pull', async (t) => {
  const gh = await fakeGitHub();
  t.after(() => gh.close());
  const data = tmp('data');
  gh.open(shareBody({ link: 'https://nordkai-freight.example/jobs/2', at: at(4) }));
  const queues = {
    sheet: sheetQueue({ url: 'http://127.0.0.1:9/exec', key: 'k' }),
    github: githubQueue({ repo: gh.repo, token: 'wrong', api: gh.api }),
    folder: folderQueue({ path: path.join(data, 'missing') }),
  };
  const r = await pull(data, queues);
  assert.equal(r.errors.length, 3);
  assert.match(r.errors.join('\n'), /sheet: could not reach/);
  assert.match(r.errors.join('\n'), /github: GitHub GET .* answered 401/);
  assert.match(r.errors.join('\n'), /folder: the synced folder was not found/);
  const ok = await pull(data, { github: githubQueue({ repo: gh.repo, token: gh.token, api: gh.api }) });
  assert.equal(ok.added.length, 1);
});

test('done refuses an unknown kind or a missing verdict, and records nothing', async () => {
  const home = tmp('home');
  writeConfig(home, { queues: {} });
  assert.equal((await runCli(home, ['add', 'https://example.test/jobs/1', '--note', 'from chat'])).code, 0);
  const bad = await runCli(home, ['done', 'c1', '--kind', 'spam', '--verdict', 'x', '--next', 'y']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--kind must be one of: job, person, event, company, other/);
  const none = await runCli(home, ['done', 'c1', '--kind', 'job', '--next', 'y']);
  assert.match(none.stderr, /--verdict is required/);
  assert.equal(readCaptures(dataOf(home))[0].status, 'new');
  const ok = await runCli(home, ['done', 'c1', '--kind', 'job', '--verdict', 'Fits.', '--next', 'Apply.']);
  assert.equal(ok.code, 0);
  assert.equal(readCaptures(dataOf(home))[0].written_back, '', 'a desk item has no queue to write back to');
});
