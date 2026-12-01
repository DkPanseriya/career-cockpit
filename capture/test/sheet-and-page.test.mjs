// The Sheet script's web app answers, the share page's rules, and the local file's lock.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { readTable, updateTable } from '../lib/tsv.mjs';
import { parseShare } from '../lib/share.mjs';
import { loadAppsScript, ROOT, tmp } from './fakes.mjs';

const call = (gs, body) => JSON.parse(gs.ctx.doPost({ postData: { contents: JSON.stringify(body) }, parameter: {} }).text);

test('Code.gs: save, list by status, update; key checked; nothing else answered', () => {
  const gs = loadAppsScript();
  const key = gs.key();
  assert.deepEqual(call(gs, { key: 'wrong', action: 'list' }), { ok: false, error: 'wrong-key' });
  assert.equal(call(gs, { key, action: 'classify' }).error, 'unknown-action');
  assert.equal(call(gs, { key, action: 'ping' }).error, 'unknown-action', 'no extra actions');
  assert.equal(call(gs, { key, action: 'save', text: '' }).error, 'empty');

  const a = call(gs, { key, action: 'save', text: 'Ops analyst https://www.linkedin.com/jobs/view/1/?trk=x', note: 'worth it?', source: 'phone' });
  const b = call(gs, { key, action: 'save', link: 'https://linkedin.com/jobs/view/1?refId=y' });
  const c = call(gs, { key, action: 'save', text: '=IMPORTRANGE(1) Tallowfield Analytics' });
  assert.equal(a.item.link, 'https://linkedin.com/jobs/view/1');
  assert.equal(a.item.text, 'Ops analyst');
  assert.equal(b.duplicate, true);
  assert.equal(gs.grid.length, 3, 'header and two rows: the second share of the link was a duplicate');
  assert.equal(gs.grid[0].join(','), 'ID,Saved at,Source,Link,Text,Your note,Status,Kind,Verdict,Next step,Result,Updated');
  assert.equal(c.item.text, '=IMPORTRANGE(1) Tallowfield Analytics', 'the text is kept as text');
  assert.ok(gs.written.some((v) => v === "'=IMPORTRANGE(1) Tallowfield Analytics"), 'written with a leading apostrophe, so the sheet never runs it');

  assert.equal(call(gs, { key, action: 'list', status: 'new' }).items.length, 2);
  assert.equal(call(gs, { key, action: 'update', id: a.item.id, fields: { kind: 'job', verdict: 'Fits.', next_step: 'Apply.', status: 'processed' } }).ok, true);
  assert.equal(call(gs, { key, action: 'update', id: a.item.id, fields: { kind: 'spam' } }).error, 'bad-kind');
  assert.equal(call(gs, { key, action: 'update', id: 'nope', fields: { status: 'processed' } }).error, 'not-found');
  assert.equal(call(gs, { key, action: 'list', status: 'new,sent back' }).items.length, 1);
  const done = call(gs, { key, action: 'list', status: 'processed' }).items[0];
  assert.equal(done.verdict, 'Fits.');
  assert.equal(done.next_step, 'Apply.');

  const reshare = call(gs, { key, action: 'save', link: 'https://linkedin.com/jobs/view/1', note: 'still open?' });
  assert.equal(reshare.item.status, 'sent back');
  assert.equal(call(gs, { key, action: 'list', status: 'sent back' }).items.length, 1);

  const plainText = JSON.parse(gs.ctx.doPost({ postData: { contents: 'not json https://example.test/x' }, parameter: { key } }).text);
  assert.equal(plainText.ok, true, 'a share sheet posting plain text still saves');
});

test('the share page: one queue connection, the saved message, no list, a laptop button, CSP for both queues', () => {
  const html = fs.readFileSync(path.join(ROOT, 'phone', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'phone', 'share.js'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'phone', 'sw.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'phone', 'manifest.webmanifest'), 'utf8'));
  assert.match(js, /Saved\. Claude will work through it at your desk\./);
  assert.match(html, /connect-src 'self' https:\/\/api\.github\.com https:\/\/script\.google\.com https:\/\/script\.googleusercontent\.com;/);
  assert.match(html, /value="sheet"/);
  assert.match(html, /value="github"/);
  assert.match(html, /id="bookmarklet"/);
  assert.ok(!/<(ul|ol|table)\b/.test(html), 'no list of saved items on the page');
  assert.ok(html.indexOf('send.js') < html.indexOf('share.js'));
  assert.match(sw, /'send\.js'/);
  assert.equal(manifest.share_target.method, 'GET');
  for (const f of [html, js, fs.readFileSync(path.join(ROOT, 'phone', 'send.js'), 'utf8')]) assert.ok(!f.includes(String.fromCharCode(0x2014)), 'no em dash');
});

test('the share page sender writes the format the laptop reads', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'phone', 'send.js'), 'utf8'), ctx);
  const S = ctx.CaptureSend;
  const item = { ...S.splitInput('Jonas Reuter is hiring\nhttps://www.linkedin.com/posts/jonas-reuter_x-1?utm_source=share'), note: 'message him?', source: 'laptop', at: '2026-11-15T09:00:00Z' };
  const gh = S.requestFor({ type: 'github', repo: 'demo/career-inbox', token: 't' }, item);
  assert.equal(gh.url, 'https://api.github.com/repos/demo/career-inbox/issues');
  const parsed = parseShare(JSON.parse(gh.init.body).body);
  assert.equal(parsed.text, 'Jonas Reuter is hiring');
  assert.equal(parsed.link, 'https://linkedin.com/posts/jonas-reuter_x-1');
  assert.equal(parsed.note, 'message him?');
  assert.equal(parsed.source, 'laptop');
  const sh = S.requestFor({ type: 'sheet', url: 'https://script.google.com/macros/s/demo/exec', key: 'k' }, item);
  assert.equal(sh.init.headers['Content-Type'], 'text/plain;charset=utf-8', 'no preflight request');
  assert.equal(JSON.parse(sh.init.body).action, 'save');
  assert.equal(S.checkConnection({ type: 'sheet', url: 'http://x', key: 'k' }).length > 0, true);
  assert.equal(S.checkConnection({ type: 'github', repo: 'demo/career-inbox', token: 't' }), '');
});

test('two writers at once lose nothing: the lock folder serialises them', async () => {
  const dir = tmp('lock');
  const file = path.join(dir, 'captures.tsv');
  const lib = path.join(ROOT, 'lib', 'tsv.mjs').replace(/\\/g, '/');
  const script = `import { updateTable } from 'file:///${lib.replace(/^\//, '')}';
    for (let i = 0; i < 25; i++) updateTable(${JSON.stringify(file)}, ['id', 'who'], (rows) => { rows.push({ id: String(rows.length + 1), who: process.argv[1] }); });`;
  const run = (who) => new Promise((resolve, reject) => execFile(process.execPath, ['--input-type=module', '-e', script, who], (e) => (e ? reject(e) : resolve())));
  await Promise.all([run('a'), run('b'), run('c')]);
  const rows = readTable(file, ['id', 'who']);
  assert.equal(rows.length, 75);
  assert.equal(new Set(rows.map((r) => r.id)).size, 75);
  assert.ok(!fs.existsSync(`${file}.lock`), 'the lock is released');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no temporary files left');
  updateTable(file, ['id', 'who', 'text'], (r) => { r[0].text = 'line one\nline\ttwo'; });
  assert.equal(readTable(file, ['id', 'text'])[0].text, 'line one\nline\ttwo');
});
