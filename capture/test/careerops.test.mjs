// send-job and settings, against a career-ops stand-in that behaves as docs/REHEARSAL.md
// recorded: doctor.mjs --json names the folder that contains data/, and agent-inbox.mjs
// works relative to its working directory and says "No pending items." elsewhere.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readCaptures } from '../lib/captures.mjs';
import { inboxLines, queueInCareerOps } from '../lib/careerops.mjs';
import { fakeCareerOps, runCli, tmp, writeConfig } from './fakes.mjs';

const pending = (co) => inboxLines(path.join(co, 'data', 'agent-inbox.md')).filter((l) => !l.done);

test('send-job queues the link in career-ops inbox once, with the note', async () => {
  const co = fakeCareerOps();
  const home = tmp('home');
  writeConfig(home, { queues: {}, careerOps: co });
  await runCli(home, ['add', 'https://www.linkedin.com/jobs/view/4012345678/?trk=x', '--note', 'worth it?']);
  const data = path.join(co, 'data', 'cockpit');
  assert.equal(readCaptures(data).length, 1, 'with career-ops set, captures live in <data_root>/data/cockpit/');

  const r = await runCli(home, ['send-job', 'c1']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /queued in career-ops' inbox/);
  const lines = pending(co);
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /evaluate https:\/\/linkedin\.com\/jobs\/view\/4012345678 \(note: worth it\?\)/);
  assert.match(readCaptures(data)[0].sent_to, /^career-ops inbox \d{4}-\d{2}-\d{2}$/);

  const again = await runCli(home, ['send-job', 'c1']);
  assert.equal(again.code, 0);
  assert.match(again.stdout, /already handed/);
  assert.equal(pending(co).length, 1, 'never queued twice');
  assert.ok(!fs.existsSync(path.join(home, 'CareerCockpit')), 'nothing written to the plain-files folder');
});

test('send-job finds a link career-ops already has and does not queue it again', async () => {
  const co = fakeCareerOps();
  const home = tmp('home');
  writeConfig(home, { queues: {}, careerOps: co });
  fs.writeFileSync(path.join(co, 'data', 'agent-inbox.md'), '# Agent Inbox\n\n- [x] 2026-11-14 10:00 — evaluate https://linkedin.com/jobs/view/4012345678 → result: scored 3.9\n');
  await runCli(home, ['add', 'https://www.linkedin.com/jobs/view/4012345678/']);
  const r = await runCli(home, ['send-job', 'c1']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /already has this link/);
  assert.equal(pending(co).length, 0);
});

test('agent-inbox.mjs run from the wrong folder is detected as a failure', () => {
  const co = fakeCareerOps();
  const elsewhere = tmp('elsewhere');
  const { CAREER_OPS_INBOX, ...env } = process.env;
  assert.throws(
    () => queueInCareerOps({ projectRoot: co, dataRoot: co, text: 'evaluate https://example.test/jobs/1', mustContain: 'https://example.test/jobs/1', cwd: elsewhere, env }),
    /career-ops did not queue the item: pending items in .* went from 0 to 0/,
  );
  assert.ok(fs.existsSync(path.join(elsewhere, 'data', 'agent-inbox.md')), 'the stand-in wrote where a wrong working folder sends it');
  assert.equal(pending(co).length, 0);
  // The way capture runs it (cwd = data root, CAREER_OPS_INBOX set) lands in the right file.
  const ok = queueInCareerOps({ projectRoot: co, dataRoot: co, text: 'evaluate https://example.test/jobs/1', mustContain: 'https://example.test/jobs/1' });
  assert.equal(ok.pending, 1);
});

test('an agent-inbox that exits 0 without queuing fails send-job loudly and records nothing', async () => {
  const co = fakeCareerOps({ inbox: 'silent' });
  const home = tmp('home');
  writeConfig(home, { queues: {}, careerOps: co });
  await runCli(home, ['add', 'https://jobs.nordkai-freight.example/ops-analyst-7']);
  const r = await runCli(home, ['send-job', 'c1']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /career-ops did not queue the item/);
  assert.match(r.stderr, /No pending items\./);
  assert.equal(readCaptures(path.join(co, 'data', 'cockpit'))[0].sent_to, '');
});

test('send-job without career-ops, or on an item with no link, says what to do', async () => {
  const home = tmp('home');
  writeConfig(home, { queues: {} });
  await runCli(home, ['add', 'Havelgrund Logistik is growing their ops team']);
  const none = await runCli(home, ['send-job', 'c1']);
  assert.equal(none.code, 1);
  assert.match(none.stderr, /career-ops is not set/);
  const co = fakeCareerOps();
  writeConfig(home, { queues: {}, careerOps: co });
  await runCli(home, ['add', 'Havelgrund Logistik is growing their ops team']);
  const nolink = await runCli(home, ['send-job', 'c1']);
  assert.match(nolink.stderr, /has no link/);
});

test('data folder: plain files without career-ops, <data_root>/data/cockpit with it, a stop when doctor says no', async () => {
  const home = tmp('home');
  writeConfig(home, { queues: {} });
  const plain = JSON.parse((await runCli(home, ['config', '--json'])).stdout);
  assert.equal(plain.dataDir, path.join(home, 'CareerCockpit', 'data'));
  assert.equal(plain.careerOps, null);
  assert.equal(plain.configFile, path.join(home, '.career-cockpit', 'config.json'));

  const co = fakeCareerOps();
  writeConfig(home, { queues: {}, careerOps: co });
  const withCo = JSON.parse((await runCli(home, ['config', '--json'])).stdout);
  assert.equal(withCo.dataDir, path.join(co, 'data', 'cockpit'));
  assert.equal(withCo.careerOps.dataRoot, co);
  assert.equal(withCo.cv, path.join(co, 'cv.md'), 'career-ops cv.md is used when no cv is set');

  const unsafe = fakeCareerOps({ doctor: 'unsafe' });
  writeConfig(home, { queues: {}, careerOps: unsafe });
  const bad = await runCli(home, ['list']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /career-ops reports no usable data folder \(unsafe-root/);

  writeConfig(home, { queues: {}, careerOps: tmp('not-careerops') });
  assert.match((await runCli(home, ['list'])).stderr, /No doctor\.mjs in/);
});

test('config set writes one file under the home folder and hides secrets when shown', async () => {
  const home = tmp('home');
  const set = (k, v) => runCli(home, ['config', 'set', k, v]);
  assert.equal((await set('sheet.url', 'https://script.google.com/macros/s/demo/exec')).code, 0);
  assert.equal((await set('sheet.key', 'abcdef0123456789abcdef01')).code, 0);
  assert.equal((await set('github.repo', 'https://github.com/demo/career-inbox/')).code, 0);
  assert.match((await set('github.repo', 'not a repo')).stderr, /your-user\/career-inbox/);
  assert.match((await set('colour', 'blue')).stderr, /Unknown setting/);
  const cfg = JSON.parse(fs.readFileSync(path.join(home, '.career-cockpit', 'config.json'), 'utf8'));
  assert.equal(cfg.queues.github.repo, 'demo/career-inbox');
  const shown = await runCli(home, ['config', '--json']);
  assert.ok(!shown.stdout.includes('abcdef0123456789abcdef01'), 'the key is not printed');
  assert.deepEqual(JSON.parse(shown.stdout).queues, ['sheet', 'github']);
  assert.equal((await set('sheet.key', '')).code, 0);
  assert.deepEqual(JSON.parse((await runCli(home, ['config', '--json'])).stdout).queues, ['github']);
});

test('row adds people, events and companies once, by link or name', async () => {
  const home = tmp('home');
  writeConfig(home, { queues: {} });
  const add = (args) => runCli(home, ['row', ...args]);
  assert.equal((await add(['people', '--name', 'Jonas Reuter', '--role', 'Head of Operations', '--company', 'Fernlicht', '--link', 'https://www.linkedin.com/posts/jonas-reuter_hiring-1?utm_source=share', '--why', 'Hiring an ops analyst in Hamburg', '--next-step', 'Send the draft', '--next-date', '2026-11-18', '--item', 'c2'])).code, 0);
  const again = await add(['people', '--name', 'Jonas Reuter', '--link', 'https://linkedin.com/posts/jonas-reuter_hiring-1', '--draft', 'drafts/c2-jonas-reuter.md']);
  assert.match(again.stdout, /Already in .* as P1$/m, 'the row id is printed');
  const asJson = JSON.parse((await add(['people', '--name', 'Jonas Reuter', '--link', 'https://linkedin.com/posts/jonas-reuter_hiring-1', '--json'])).stdout);
  assert.equal(asJson.row.id, 'P1');
  await add(['events', '--name', 'Hamburg Ops Meetup', '--date', '2026-11-19', '--city', 'Hamburg', '--fee', 'free', '--entry', 'registration', '--deadline', '2026-11-18', '--link', 'https://lu.ma/hamburg-ops-meetup', '--verified', 'organiser page']);
  await add(['companies', '--name', 'Tallowfield Analytics', '--line', 'Logistics analytics, Hamburg']);
  await add(['companies', '--name', 'tallowfield analytics']);
  const data = path.join(home, 'CareerCockpit', 'data');
  const people = fs.readFileSync(path.join(data, 'people.tsv'), 'utf8').trim().split('\n');
  assert.equal(people.length, 2);
  assert.match(people[1], /drafts\/c2-jonas-reuter\.md/, 'an empty field is filled on the second call');
  assert.equal(fs.readFileSync(path.join(data, 'companies-seen.tsv'), 'utf8').trim().split('\n').length, 2);
  assert.match(fs.readFileSync(path.join(data, 'events.tsv'), 'utf8'), /Hamburg Ops Meetup\t2026-11-19\tHamburg\tfree/);
  const bad = await add(['people', '--colour', 'blue', '--name', 'x']);
  assert.match(bad.stderr, /people has no field colour/);
});

test('send-job: a post link is refused when its text names a posting, --link hands over the posting and records it', async () => {
  const co = fakeCareerOps();
  const home = tmp('home');
  writeConfig(home, { queues: {}, careerOps: co });
  const post = 'https://people.example.test/kai/posts/hiring';
  const posting = 'https://jobs.example.test/vellmar/ml-engineer-munich';
  await runCli(home, ['add', `${post} We hire an ML engineer, see ${posting} and https://vellmar.example.test/about`]);
  const refused = await runCli(home, ['send-job', 'c1']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /c1's link is a post; pass --link <posting>; found: https:\/\/jobs\.example\.test\/vellmar\/ml-engineer-munich, https:\/\/vellmar\.example\.test\/about/);
  assert.equal(pending(co).length, 0);
  assert.equal((await runCli(home, ['send-job', 'c1', '--link', 'not a url'])).code, 1);
  const ok = await runCli(home, ['send-job', 'c1', '--link', posting + '?utm_source=x']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(pending(co)[0].text, /evaluate https:\/\/jobs\.example\.test\/vellmar\/ml-engineer-munich/);
  const row = readCaptures(path.join(co, 'data', 'cockpit'))[0];
  assert.equal(row.sent_link, posting);
  assert.match(row.sent_to, /^career-ops inbox/);
});

test('send-job: a post that names no posting is still handed over as before; a job page is not a post', async () => {
  const co = fakeCareerOps();
  const home = tmp('home');
  writeConfig(home, { queues: {}, careerOps: co });
  await runCli(home, ['add', 'https://people.example.test/kai/posts/hiring-2', '--note', 'no posting named']);
  assert.equal((await runCli(home, ['send-job', 'c1'])).code, 0);
  const { plainUrl, normaliseLink, isPostLink } = await import('../lib/link.mjs');
  assert.equal(plainUrl('[jobs.example.test](https://jobs.example.test/a/b?utm_source=x)'), 'https://jobs.example.test/a/b?utm_source=x');
  assert.equal(normaliseLink('[jobs.example.test](https://jobs.example.test/a/b/?utm_source=x)'), 'https://jobs.example.test/a/b');
  assert.equal(isPostLink('https://www.linkedin.com/jobs/view/4012345678/'), false);
  assert.equal(isPostLink('https://www.linkedin.com/posts/kai_hiring-123'), true);
  assert.equal(isPostLink('https://www.linkedin.com/feed/update/urn:li:activity:1/'), true);
});
