// Test doubles. No network: every server listens on 127.0.0.1 with a random port.
//
// fakeSheet   runs the real sheet/Code.gs in a Node vm with stand-ins for the Apps Script
//             services, behind an HTTP server that answers like a deployed web app: a POST
//             to /exec gets a 302 to /echo, and the GET there returns the JSON.
// fakeGitHub  the few issue endpoints capture uses, with a token check.
// fakeCareerOps  a folder with a doctor.mjs and agent-inbox.mjs that behave as
//             docs/REHEARSAL.md recorded for career-ops v1.40.0.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(ROOT, 'bin', 'capture.mjs');

export const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `cockpit-${name}-`));

/** Run the CLI as a user would, with its own home folder. Async, so fake servers in this process keep answering. */
export function runCli(home, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], {
      env: { ...process.env, CAREER_COCKPIT_HOME: home, CAPTURE_GITHUB_TOKEN: '', ...env },
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
    }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
  });
}

export function writeConfig(home, cfg) {
  fs.mkdirSync(path.join(home, '.career-cockpit'), { recursive: true });
  fs.writeFileSync(path.join(home, '.career-cockpit', 'config.json'), JSON.stringify(cfg, null, 2));
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
}
const readBody = (req) => new Promise((resolve) => { let b = ''; req.setEncoding('utf8'); req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); });

// ---------------------------------------------------------------- Apps Script in a vm

export function loadAppsScript() {
  const src = fs.readFileSync(path.join(ROOT, 'sheet', 'Code.gs'), 'utf8');
  const grid = [];
  const props = {};
  let created = false;
  // Sheets keeps a leading apostrophe out of the value: it only marks the cell as text.
  const written = [];
  const store = (x) => { written.push(x); return typeof x === 'string' && x.startsWith("'") ? x.slice(1) : x; };
  const sheet = {
    getLastRow: () => grid.length,
    appendRow: (row) => { grid.push(row.map(store)); },
    setFrozenRows() {},
    getRange: (r, c, nr, nc) => ({
      getValues: () => grid.slice(r - 1, r - 1 + nr).map((row) => Array.from({ length: nc }, (_, j) => row[c - 1 + j] ?? '')),
      setValues: (vals) => vals.forEach((v, i) => {
        grid[r - 1 + i] = grid[r - 1 + i] || [];
        v.forEach((x, j) => { grid[r - 1 + i][c - 1 + j] = store(x); });
      }),
      setDataValidation() {},
    }),
  };
  const ctx = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: () => (created ? sheet : null),
        insertSheet: () => { created = true; return sheet; },
      }),
      newDataValidation: () => ({ requireValueInList() { return this; }, build: () => ({}) }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (text) => ({ text, setMimeType() { return this; } }), MimeType: { JSON: 'application/json' } },
    Utilities: { getUuid: () => crypto.randomUUID() },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'Code.gs' });
  return { ctx, grid, written, key: () => ctx.getKey_() };
}

export async function fakeSheet() {
  const gs = loadAppsScript();
  const echoes = new Map();
  let failNext = 0;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (failNext > 0) { failNext--; res.writeHead(500); res.end('busy'); return; }
    if (u.pathname === '/exec') {
      const parameter = Object.fromEntries(u.searchParams);
      const out = req.method === 'POST'
        ? gs.ctx.doPost({ postData: { contents: await readBody(req) }, parameter })
        : gs.ctx.doGet({ parameter });
      const id = crypto.randomUUID();
      echoes.set(id, out.text);
      res.writeHead(302, { Location: `/echo?id=${id}` });
      res.end();
      return;
    }
    if (u.pathname === '/echo' && req.method === 'GET' && echoes.has(u.searchParams.get('id'))) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(echoes.get(u.searchParams.get('id')));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const base = await listen(server);
  return {
    url: `${base}/exec`,
    key: gs.key(),
    gs,
    items: () => gs.ctx.listItems_(''),
    failNext: (n) => { failNext = n; },
    setCell: (id, field, value) => {
      const col = gs.ctx.KEYS.indexOf(field);
      const row = gs.grid.find((r, i) => i > 0 && r[0] === id);
      row[col] = value;
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---------------------------------------------------------------- GitHub

export async function fakeGitHub({ repo = 'demo/career-inbox', token = 'test-token' } = {}) {
  const issues = new Map();
  let nextNumber = 1;
  let failNext = 0;
  const calls = [];
  const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    calls.push(`${req.method} ${u.pathname}`);
    if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { message: 'Bad credentials' });
    if (failNext > 0) { failNext--; return send(res, 502, { message: 'bad gateway' }); }
    const prefix = `/repos/${repo}/issues`;
    if (!u.pathname.startsWith(prefix)) return send(res, 404, { message: 'Not Found' });
    const rest = u.pathname.slice(prefix.length).split('/').filter(Boolean);
    const body = ['POST', 'PATCH'].includes(req.method) ? JSON.parse((await readBody(req)) || '{}') : null;
    if (!rest.length && req.method === 'GET') {
      const page = Number(u.searchParams.get('page') || 1);
      const per = Number(u.searchParams.get('per_page') || 30);
      const open = [...issues.values()].filter((i) => i.state === 'open').sort((a, b) => b.number - a.number);
      return send(res, 200, open.slice((page - 1) * per, page * per).map((i) => ({ ...i, comments: i.thread.length, thread: undefined })));
    }
    if (!rest.length && req.method === 'POST') {
      const issue = { number: nextNumber++, title: body.title, body: body.body, state: 'open', created_at: new Date().toISOString(), thread: [] };
      issues.set(issue.number, issue);
      return send(res, 201, { number: issue.number });
    }
    const issue = issues.get(Number(rest[0]));
    if (!issue) return send(res, 404, { message: 'Not Found' });
    if (rest[1] === 'comments' && req.method === 'GET') return send(res, 200, issue.thread);
    if (rest[1] === 'comments' && req.method === 'POST') { issue.thread.push({ id: issue.thread.length + 1, body: body.body }); return send(res, 201, {}); }
    if (!rest[1] && req.method === 'PATCH') { Object.assign(issue, { state: body.state, state_reason: body.state_reason }); return send(res, 200, {}); }
    return send(res, 404, { message: 'Not Found' });
  });
  const api = await listen(server);
  return {
    api,
    repo,
    token,
    issues,
    calls,
    failNext: (n) => { failNext = n; },
    open: (bodyText, extra = {}) => {
      const issue = { number: nextNumber++, title: '[capture] test', body: bodyText, state: 'open', created_at: '2026-11-14T08:00:00Z', thread: [], ...extra };
      issues.set(issue.number, issue);
      return issue.number;
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---------------------------------------------------------------- career-ops stand-in

const DOCTOR_OK = `
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
console.log(JSON.stringify({ onboardingNeeded: false, data_root: here, project_root: here, missing: [], unpersonalized: [], warnings: ['Playwright MCP not detected'], autoCopied: [], plugins: [], playwright_mcp: false, active_cli: 'claude', cli_source: 'test' }, null, 2));
`;
const DOCTOR_UNSAFE = `
console.log(JSON.stringify({ onboardingNeeded: true, data_root: null, project_root: process.cwd(), dataRootError: { code: 'unsafe-root', source: 'env', root: '/plugin/copy' } }));
process.exit(1);
`;
// Same contract as career-ops' agent-inbox.mjs: the file is relative to the working
// directory unless CAREER_OPS_INBOX is set; "list" with no file says "No pending items."
// and exits 0. The em dash separator is career-ops' own format.
const AGENT_INBOX = `
import fs from 'node:fs';
import path from 'node:path';
const PATH = process.env.CAREER_OPS_INBOX || 'data/agent-inbox.md';
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'add') {
  const text = rest.join(' ').replace(/\\s*\\n\\s*/g, ' ').trim();
  if (!fs.existsSync(PATH)) { fs.mkdirSync(path.dirname(PATH), { recursive: true }); fs.writeFileSync(PATH, '# Agent Inbox\\n\\n'); }
  fs.appendFileSync(PATH, '- [ ] 2026-11-15 01:31 \\u2014 ' + text + '\\n');
  console.log('Queued: ' + text);
} else if (cmd === 'list') {
  const items = fs.existsSync(PATH) ? fs.readFileSync(PATH, 'utf8').split('\\n').filter((l) => l.startsWith('- [ ]')) : [];
  console.log(items.length ? items.map((l, i) => ' ' + (i + 1) + '. ' + l.slice(2)).join('\\n') : 'No pending items.');
}
`;
const AGENT_INBOX_SILENT = `console.log('No pending items.');`;

export function fakeCareerOps({ doctor = 'ok', inbox = 'normal' } = {}) {
  const dir = tmp('careerops');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'applications.md'), '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n');
  fs.writeFileSync(path.join(dir, 'cv.md'), '# Demo CV\n\nOperations analyst, Hamburg.\n');
  fs.writeFileSync(path.join(dir, 'doctor.mjs'), doctor === 'ok' ? DOCTOR_OK : DOCTOR_UNSAFE);
  fs.writeFileSync(path.join(dir, 'agent-inbox.mjs'), inbox === 'normal' ? AGENT_INBOX : AGENT_INBOX_SILENT);
  return dir;
}
