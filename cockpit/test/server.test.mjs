// The web server against the demo search in a stand-in career-ops folder: the guards (Host,
// cross-site writes, content type, body size, paths), the state it serves, and the writes
// that go through career-ops' scripts or the lib.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { readTracker } from '../lib/careerops-read.mjs';
import { readSends } from '../lib/sends.mjs';
import { cockpitDir, readRows, updateRows } from '../lib/store.mjs';
import { createCockpitServer, BODY_LIMIT } from '../server.mjs';
import { standIn, TODAY } from './fakes.mjs';
import { escapeHtml, prettyDates, relDay, renderMarkdown, safeUrl } from '../public/js/text.js';

let dir;
let app;
let port;

function req(method, p, { body, headers = {}, raw } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw !== undefined ? raw : body === undefined ? '' : JSON.stringify(body);
    const h = { Host: `127.0.0.1:${port}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers };
    if (data) h['Content-Length'] = Buffer.byteLength(data);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(b); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text: b, json });
      });
    });
    r.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? resolve({ status: 0, error: e.code }) : reject(e)));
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

test('guards: a wrong Host is refused, before anything is read', async () => {
  const r = await req('GET', '/api/state', { headers: { Host: `evil.example:${port}` } });
  assert.equal(r.status, 421);
  const p = await req('GET', '/api/state', { headers: { Host: 'localhost:1' } });
  assert.equal(p.status, 421, 'the right name with another port is refused too');
  assert.equal((await req('GET', '/api/state', { headers: { Host: `localhost:${port}` } })).status, 200);
});

test('guards: cross-site writes, writes without JSON and oversized bodies are refused', async () => {
  const cross = await req('POST', '/api/person/P1/note', { body: { text: 'x' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  const site = await req('POST', '/api/person/P1/note', { body: { text: 'x' }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(site.status, 403);
  const form = await req('POST', '/api/person/P1/note', { raw: 'text=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.status, 415);
  const plain = await req('POST', '/api/person/P1/note', { raw: '{"text":"x"}', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(plain.status, 415, 'a no-preflight text/plain post is refused');
  const big = await req('POST', '/api/person/P1/note', { raw: JSON.stringify({ text: 'x'.repeat(BODY_LIMIT + 10) }), headers: { 'Content-Type': 'application/json' } });
  assert.ok(big.status === 413 || big.status === 0, `oversized body refused (got ${big.status})`);
  const own = await req('POST', '/api/person/P1/note', { body: { text: 'own origin' }, headers: { Origin: `http://127.0.0.1:${port}` } });
  assert.equal(own.status, 200, 'our own origin may write');
  assert.ok(!readRows(dir, 'people').find((p) => p.id === 'P1').notes.includes(': x'), 'no refused write landed');
});

test('guards: headers, and path traversal on static files, reports and drafts', async () => {
  const page = await req('GET', '/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.match(page.headers['content-security-policy'], /default-src 'self'/);
  for (const p of ['/..%2f..%2fpackage.json', '/%2e%2e/server.mjs', '/js/..%5c..%5cserver.mjs', '/..\\server.mjs']) {
    const r = await req('GET', p);
    assert.ok([400, 403, 404].includes(r.status), `${p} refused (got ${r.status})`);
    assert.ok(!r.text.includes('createCockpitServer'));
  }
  // A tracker row whose report link points outside reports/ is not read.
  const tracker = path.join(dir, 'data', 'applications.md');
  const before = fs.readFileSync(tracker, 'utf8');
  assert.match(before, /\[2\]\(\.\.\/reports\//);
  fs.writeFileSync(tracker, before.replace(/\[2\]\([^)]*\)/, '[2](../cv.md)'));
  fs.writeFileSync(path.join(dir, 'cv.md'), 'SECRET CV');
  const job2 = await req('GET', '/api/job/2');
  fs.writeFileSync(tracker, before);
  assert.equal(job2.status, 200);
  assert.equal(job2.json.report, null);
  assert.ok(!job2.text.includes('SECRET CV'));
  // A draft path that leaves data/cockpit/ is not read either.
  updateRows(dir, 'people', (rows) => { rows.find((r) => r.id === 'P3').draft = '../../cv.md'; });
  const p3 = await req('GET', '/api/person/P3');
  assert.equal(p3.status, 200);
  assert.equal(p3.json.draft.text, '');
  assert.match(p3.json.draft.error, /not inside/);
  assert.ok(!p3.text.includes('SECRET CV'));
  updateRows(dir, 'people', (rows) => { rows.find((r) => r.id === 'P3').draft = ''; });
});

test('/api/state: the shape the page needs', async () => {
  const r = await req('GET', '/api/state');
  assert.equal(r.status, 200);
  const s = r.json;
  assert.equal(s.setup, null);
  assert.equal(s.today, TODAY);
  assert.deepEqual(s.zones.map((z) => z.id), ['do', 'wait', 'back', 'arch']);
  assert.deepEqual(Object.keys(s.todayView.counts), ['do', 'wait', 'back', 'arch']);
  assert.ok(s.todayView.counts.do > 0);
  assert.ok(s.board.columns.some((c) => c.terminal) && s.board.columns.some((c) => !c.terminal));
  assert.equal(s.jobs.length, 45);
  assert.equal(s.people.length, 15);
  assert.ok(s.people[0].track && Array.isArray(s.people[0].steps));
  assert.equal(s.events.length, 9);
  assert.equal(s.streak.days.length, 28);
  assert.equal(s.inboxPending, 1);
  assert.ok(Array.isArray(s.verbs) && s.closeReasons.includes('No reply'));
  assert.equal(s.sends, undefined, 'the raw sends log stays on the server');
});

test('jobs: a status write through set-status.mjs, its follow-up date, and the undo', async () => {
  const bad = await req('POST', '/api/job/14/status', { body: { status: 'Ghosted' } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /not a job state/);
  const r = await req('POST', '/api/job/14/status', { body: { status: 'Applied' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.newStatus, 'Applied');
  assert.equal(r.json.followUp.date, '2026-11-22');
  assert.equal(readTracker({ dataRoot: dir }).rows.find((x) => x.num === 14).status, 'Applied');
  assert.equal((await req('GET', '/api/job/14')).json.followUp.date, '2026-11-22', 'the pin shows while Applied');
  await req('GET', '/api/state');
  assert.ok(readSends(dir).some((s) => s.key === 'job:14'), 'the application counts');
  const u = await req('POST', '/api/job/14/undo', { body: {} });
  assert.equal(u.status, 200, u.text);
  assert.equal(readTracker({ dataRoot: dir }).rows.find((x) => x.num === 14).status, 'Evaluated');
  assert.equal((await req('GET', '/api/job/14')).json.followUp, null, 'the pin career-ops leaves after an undo is not shown');
  await req('GET', '/api/state');
  assert.ok(!readSends(dir).some((s) => s.key === 'job:14'), 'the undo takes it back');
  const missing = await req('POST', '/api/job/99/status', { body: { status: 'Applied' } });
  assert.equal(missing.status, 404);
  const j = await req('GET', '/api/job/1');
  assert.equal(j.json.summary.found, true);
  assert.ok(j.json.linked.length >= 0 && j.json.states.includes('Applied'));
});

test('people: the first ticked step moves a person to In process and counts one send', async () => {
  const s = (await req('GET', '/api/state')).json;
  const drafted = s.people.find((p) => p.status === 'Drafted' && p.plan);
  assert.ok(drafted, 'the demo has a drafted person with a plan');
  const detail = (await req('GET', `/api/person/${drafted.id}`)).json;
  const first = detail.steps[0];
  const sendsBefore = readSends(dir).filter((x) => x.key === `person:${drafted.id}`).length;
  const r = await req('POST', `/api/person/${drafted.id}/step`, { body: { step: first.key, done: true } });
  assert.equal(r.status, 200, r.text);
  const me = r.json.people.find((p) => p.id === drafted.id);
  assert.equal(me.status, 'In process');
  assert.equal(me.moved, true);
  assert.equal(readSends(dir).filter((x) => x.key === `person:${drafted.id}`).length, sendsBefore + 1);
  const again = await req('GET', `/api/person/${drafted.id}`);
  assert.equal(again.json.steps[0].done, true);
  assert.match(again.json.story[0].label, /started|Sent|Step 1/);
  const bad = await req('POST', `/api/person/${drafted.id}/close`, { body: { reason: 'Bored' } });
  assert.equal(bad.status, 400);
  assert.equal((await req('GET', '/api/person/NOPE')).status, 404);
});

test('people: ticking a follow-up step that is the user\'s own move counts one send, unticking takes it back', async () => {
  const sentToday = async () => (await req('GET', '/api/state')).json.streak.today;
  const step = async (body) => { const r = await req('POST', '/api/person/P1/step', { body: { step: 'follow-up-message-to-jonas', ...body } }); assert.equal(r.status, 200, r.text); };
  const before = await sentToday();
  // Tick, untick: one send, then none.
  await step({ done: true });
  assert.equal(await sentToday(), before + 1);
  await step({ done: false });
  assert.equal(await sentToday(), before, 'unticking the same day takes the send back');
  // Skipped: nothing. Brought back, marked on them and ticked: nothing.
  await step({ state: 'skipped' });
  assert.equal(await sentToday(), before);
  await step({ state: 'theirs' });
  await step({ done: true });
  assert.equal(await sentToday(), before, 'a step on them is not a send');
  await step({ done: false });
  await step({ state: 'mine' });
  // Tick, then the button the same day, then untick: one follow-up, and it stands.
  await step({ done: true });
  assert.equal(await sentToday(), before + 1);
  assert.equal((await req('POST', '/api/person/P1/followed-up', { body: {} })).status, 200);
  assert.equal(await sentToday(), before + 1, 'tick and button on one day are one follow-up');
  const untick = await req('POST', '/api/person/P1/step', { body: { step: 'follow-up-message-to-jonas', done: false } });
  assert.equal(untick.status, 200, untick.text);
  assert.equal(await sentToday(), before + 1, 'the follow-up from the button stands');
});

test('script text in a note or a report comes back as data', async () => {
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const n = await req('POST', '/api/person/P2/note', { body: { text: evil } });
  assert.equal(n.status, 200);
  const p = await req('GET', '/api/person/P2');
  assert.match(p.headers['content-type'], /^application\/json/);
  assert.ok(p.json.person.notes.includes(evil), 'stored and returned verbatim as a JSON string');
  const rep = readTracker({ dataRoot: dir }).rows.find((x) => x.num === 1).reportPath;
  fs.appendFileSync(rep, `\n${evil}\n`);
  const j = await req('GET', '/api/job/1');
  assert.ok(j.json.report.includes(evil));
  assert.match(j.headers['content-type'], /^application\/json/);
});

test('the page helpers escape before they format', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  const html = renderMarkdown('# Hi <b>\n\n<script>alert(1)</script>\n\n- **bold** and `<i>code</i>`\n\n[ok](https://example.test/a?b=1&c=2) [bad](javascript:alert(1)) [data](data:text/html,x)\n\n| a | b |\n|---|---|\n| <u>1</u> | 2 |');
  assert.ok(!/<script|<b>|<u>|<i>/.test(html), html);
  assert.match(html, /<h1>Hi &lt;b&gt;<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<code>&lt;i&gt;code&lt;\/i&gt;<\/code>/);
  assert.match(html, /<a href="https:\/\/example\.test\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.ok(!/href="javascript|href="data/i.test(html));
  assert.match(html, /<table>/);
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.deepEqual(relDay('2026-11-09', '2026-11-15'), { text: '6d overdue', tone: 'over' }, 'a Do now day that passed is overdue');
  assert.deepEqual(relDay('2026-11-09', '2026-11-15', { due: false, prefix: 'applied' }), { text: 'applied 6d ago', tone: '' }, 'elsewhere a past day is neutral');
  assert.deepEqual(relDay('2026-11-18', '2026-11-15', { due: false }), { text: 'in 3d', tone: '' });
  assert.deepEqual(relDay('2026-11-15', '2026-11-15'), { text: 'today', tone: 'today' }, 'due today is the signal colour, not overdue red');
  assert.deepEqual(relDay('2026-10-20', '2026-11-15'), { text: '26d overdue', tone: 'over old' }, 'past two weeks the red fades');
  assert.equal(safeUrl(' https://a.test/x '), 'https://a.test/x');
  assert.equal(prettyDates('Follow-up date 2026-11-14 has come; set 2026-13-40', '2026-11-15'), 'Follow-up date 14 Nov has come; set 2026-13-40', 'a real day reads short, an impossible one stays');
  assert.equal(prettyDates('due 2027-01-04', '2026-11-15'), 'due 4 Jan 2027');
});

test('setup: with no career-ops folder the server starts and says what to set', async () => {
  const empty = createCockpitServer({ folder: '', port: 0 });
  const { port: p } = await empty.listen();
  try {
    const r = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: p, path: '/api/state', headers: { Host: `127.0.0.1:${p}` } }, (res) => {
        let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(b) }));
      });
    });
    assert.equal(r.status, 200);
    assert.ok(r.json.setup);
    assert.match(r.json.setup.reason, /No career-ops folder/);
    assert.match(r.json.setup.how, /--career-ops/);
  } finally { await empty.close(); }
  const broken = createCockpitServer({ folder: path.join(cockpitDir(dir), 'nowhere'), port: 0 });
  const { port: q } = await broken.listen();
  try {
    const r = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: q, path: '/api/state', headers: { Host: `localhost:${q}` } }, (res) => {
        let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve(JSON.parse(b)));
      });
    });
    assert.match(r.setup.reason, /doctor\.mjs/);
  } finally { await broken.close(); }
});

test('leads: state carries them, the pane has what came of it, and the lead\'s own follow-up is writable and undoable', async () => {
  const s = (await req('GET', '/api/state')).json;
  assert.equal(s.leads.length, 8);
  assert.equal(s.leads.find((l) => l.id === 'c7').stage, 'new');
  const d = (await req('GET', '/api/lead/c4')).json;
  assert.equal(d.lead.events[0].id, 'E9');
  assert.equal(d.steps.length, 3);
  assert.deepEqual(d.closeReasons.slice(0, 2), ['Done', 'Not a fit']);
  assert.equal((await req('GET', '/api/lead/c99')).status, 404);
  const tick = await req('POST', '/api/lead/c4/step', { body: { step: 'write-the-application', done: true } });
  assert.equal(tick.status, 200, tick.text);
  assert.equal((await req('GET', '/api/lead/c4')).json.steps[1].done, true);
  const back = await req('POST', '/api/undo', { body: { token: tick.json.undo } });
  assert.equal(back.status, 200, back.text);
  assert.equal((await req('GET', '/api/lead/c4')).json.steps[1].done, false, 'undo puts the mark back');
  const date = await req('PATCH', '/api/lead/c4', { body: { next_date: '2026-11-30' } });
  assert.equal(date.json.lead.next_date, '2026-11-30');
  assert.equal((await req('PATCH', '/api/lead/c4', { body: { next_date: 'soon' } })).status, 400);
  assert.equal((await req('POST', '/api/lead/c4/close', { body: { reason: 'Bored' } })).status, 400);
  const closed = await req('POST', '/api/lead/c4/close', { body: { reason: 'Programme closed' } });
  assert.equal(closed.status, 200, closed.text);
  assert.equal((await req('GET', '/api/state')).json.leads.find((l) => l.id === 'c4').stage, 'handled');
  assert.equal((await req('POST', '/api/lead/c4/reopen', { body: {} })).status, 200);
  assert.equal((await req('GET', '/api/state')).json.leads.find((l) => l.id === 'c4').stage, 'open');
  assert.equal((await req('GET', '/api/search?q=fallback')).json.groups[0].id, 'lead');
});

test('undo without a token says what it needs', async () => {
  const r = await req('POST', '/api/undo', { body: {} });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Undo needs the token from the toast/);
});
