// The cockpit's web server: the page in public/ and a small JSON API over lib/.
//
// It has no login, so it answers this machine only:
//   - it binds 127.0.0.1;
//   - a request whose Host is not a loopback name with our port is refused (DNS rebinding);
//   - a write (POST, PATCH) is refused when its Origin is present and not ours, when the
//     browser says it is cross-site, or when it is not Content-Type: application/json
//     (a plain cross-site form post sends none of that);
//   - bodies are capped; every file read is confined to its folder.
// Every write goes through lib/: career-ops' files through its own scripts, ours through
// the locked, atomic writers. Nothing here writes a file itself.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from './lib/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = path.join(HERE, 'public');
export const DEFAULT_PORT = 5180;
export const BODY_LIMIT = 64 * 1024;
const HEALTH_TTL_MS = 60_000;
const RELOCATE_MS = 10_000;

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; "
  + "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};
const ID = /^[A-Za-z0-9]{1,24}$/;
const PERSON_FIELDS = ['name', 'role', 'company', 'link', 'why', 'next_step', 'next_date', 'status', 'brief'];
const EVENT_FIELDS = ['name', 'type', 'date', 'end_date', 'city', 'venue', 'fee', 'entry', 'deadline', 'link', 'verified', 'gives', 'score', 'score_why', 'status'];
const CONFLICT = new Set(['ambiguous', 'tracker-changed', 'row-changed', 'status-changed', 'nothing-to-undo', 'undo-stale', 'undo-unknown-prior', 'invalid-current-state']);

/** An error with an HTTP status, for the router. */
const fail = (status, message) => Object.assign(new Error(message), { status });

function statusOf(e) {
  if (e.status) return e.status;
  if (e.code === 'not-found' || e.code === 'no-tracker' || e.code === 'empty-tracker') return 404;
  if (CONFLICT.has(e.code)) return 409;
  if (e.code === 'lock-timeout') return 503;
  if (e.code === 'outside') return 403;
  if (e.exit !== undefined || /^(write-failure|read-failure|states-error|unknown)$/.test(e.code || '')) return 502;
  return 400; // the lib's own checks: a bad state, date, reason or field
}

const pick = (body, keys) => Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, typeof body[k] === 'string' ? body[k] : String(body[k] ?? '')]));
const httpLink = (s) => { try { const u = new URL(String(s)); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } };
function checkLink(fields) {
  if (fields.link && !httpLink(fields.link)) throw fail(400, 'A link must start with http:// or https://');
  return fields;
}

/**
 * The server. `folder` is the career-ops folder (may be empty: the page then shows the setup
 * screen). `today` returns the day to work with (tests pin it). Returns { server, listen, close }.
 */
export function createCockpitServer({ folder = '', host = '127.0.0.1', port = DEFAULT_PORT, today = () => L.localToday() } = {}) {
  const at = { ctx: null, error: '', triedAt: 0, health: null, healthAt: 0, port: 0, undo: new Map(), undoN: 0 };

  function context() {
    if (at.ctx) return at.ctx;
    if (!folder) { at.error = 'No career-ops folder is set.'; return null; }
    if (at.triedAt && Date.now() - at.triedAt < RELOCATE_MS) return null;
    at.triedAt = Date.now();
    try { at.ctx = { ...L.locateCareerOps(folder), folder: path.resolve(folder) }; at.error = ''; } catch (e) { at.error = e.message; }
    return at.ctx;
  }
  const need = () => { const c = context(); if (!c) throw fail(503, `career-ops is not set up: ${at.error}`); return c; };

  function health(force = false) {
    if (!force && at.health && Date.now() - at.healthAt < HEALTH_TTL_MS) return at.health;
    const c = context();
    at.health = L.careerOpsHealth(c ? { folder: c.folder, projectRoot: c.projectRoot, dataRoot: c.dataRoot } : { folder });
    if (!folder) at.health.doctor.why = 'No career-ops folder is set.';
    at.healthAt = Date.now();
    return at.health;
  }

  // ---------------------------------------------------------------- reads

  function state() {
    const c = context();
    if (!c) {
      return {
        setup: {
          folder: folder ? path.resolve(folder) : '',
          reason: at.error,
          how: 'Start with --career-ops <folder>, set CAREER_OPS_DIR, or run "capture config careerOps <folder>". The folder is the one with doctor.mjs in it.',
        },
      };
    }
    const d = today();
    const s = L.loadCockpit(c, { today: d });
    const { sends, synced, ...rest } = s;
    return {
      ...rest,
      setup: null,
      careerOps: { folder: c.folder, dataRoot: c.dataRoot, projectRoot: c.projectRoot, version: L.careerOpsVersion(c) },
      tracker: { exists: s.tracker.exists, headers: s.tracker.headers, rows: s.tracker.rows.length },
      sendsCount: sends.length,
      zones: L.ZONES, verbs: L.VERBS, doOrder: L.DO_ORDER, threshold: L.APPLY_THRESHOLD,
      peopleStatuses: L.PEOPLE_STATUSES, closeReasons: L.CLOSE_REASONS.map((r) => r.label),
      eventStatuses: L.EVENT_STATUSES, eventTypes: L.EVENT_TYPES, entryValues: L.ENTRY_VALUES,
      health: at.health,
    };
  }

  // ---------------------------------------------------------------- routes

  const num = (m) => { const n = Number(m[1]); if (!Number.isInteger(n) || n < 1) throw fail(400, 'A tracker row is a whole number'); return n; };
  const id = (m) => { if (!ID.test(m[1])) throw fail(400, 'Not an id'); return m[1]; };
  const text = (v, what, max = 2000) => { const s = String(v ?? '').trim(); if (!s) throw fail(400, `${what} is empty`); if (s.length > max) throw fail(400, `${what} is longer than ${max} characters`); return s; };
  const personPlan = (c, pid) => {
    const p = L.readPeople(c).find((x) => x.id === pid);
    if (!p) throw fail(404, `No person ${pid}`);
    if (!p.plan) throw fail(400, 'This person has no plan');
    return p.plan;
  };

  // ---------------------------------------------------------------- undo
  // Every write the page offers an Undo for returns a token. What it holds: the cockpit rows
  // as they were and the sends the write added (lib/undo.mjs), and the tracker rows whose
  // status career-ops changed, which career-ops' own set-status.mjs --undo puts back.
  // Kept in memory for the last UNDO_KEEP writes; the toast offers it for a few seconds.
  const UNDO_KEEP = 50;
  function remember(entries, jobs = []) {
    const token = `u${++at.undoN}`;
    at.undo.set(token, { entries, jobs });
    while (at.undo.size > UNDO_KEEP) at.undo.delete(at.undo.keys().next().value);
    return token;
  }
  function undoable(c, touch, fn, jobs = []) {
    const { result, entry } = L.recordUndo(c.dataRoot, touch, fn);
    return { result, undo: remember([entry], jobs) };
  }
  const trackerRow = (c, n) => {
    const r = L.readTracker(c).rows.find((x) => x.num === n);
    if (!r) throw fail(404, `No tracker row ${n}`);
    return r;
  };
  const idleDays = (c, r) => {
    const since = L.appliedDays(L.readSends(c.dataRoot)).get(r.num) || r.date;
    return since ? L.daysBetween(since, today()) : 0;
  };
  // An application action: a career-ops status change (optional) and a note of our own.
  function jobAction(c, n, what) {
    const r = trackerRow(c, n);
    const d = today();
    const touch = [['appnotes', L.appNoteKey(r)]];
    if (what === 'followed-up') return undoable(c, touch, () => L.appFollowedUp(c, r, d));
    if (what === 'keep-waiting') return undoable(c, touch, () => L.appKeepWaiting(c, r, d));
    const plan = {
      no: { state: 'Rejected', note: 'got a no' },
      'close-out': { state: 'Discarded', note: `closed out, no reply in ${idleDays(c, r)} days` },
    }[what];
    if (!plan) throw fail(400, 'Unknown application action');
    const { result, entry } = L.recordUndo(c.dataRoot, touch, () => {
      const moved = L.setJobStatus({ ...c, row: n, state: plan.state });
      L.addAppNote(c, r, plan.note, d);
      return moved;
    });
    return { result, undo: remember([entry], result.changed ? [n] : []) };
  }
  const personTouch = (pid) => [['people', pid]];

  const routes = [
    ['GET', /^\/api\/state$/, () => state()],
    ['GET', /^\/api\/health$/, (m, b, q) => health(q.get('fresh') === '1')],
    ['GET', /^\/api\/job\/(\d+)$/, (m) => L.jobDetail(need(), num(m))],
    ['POST', /^\/api\/job\/(\d+)\/status$/, (m, b) => {
      const r = L.setJobStatus({ ...need(), row: num(m), state: text(b.status, 'status', 60) });
      return { ok: true, num: r.num, changed: r.changed, oldStatus: r.oldStatus, newStatus: r.newStatus, followUp: r.followUp, undo: r.changed ? remember([], [r.num]) : null };
    }],
    ['POST', /^\/api\/job\/(\d+)\/undo$/, (m) => {
      const r = L.undoJobStatus({ ...need(), row: num(m) });
      return { ok: true, num: r.num, changed: r.changed, undone: r.undone || null, newStatus: r.newStatus };
    }],
    ['POST', /^\/api\/applied$/, (m, b) => {
      const f = checkLink({ company: text(b.company, 'Company', 200), role: text(b.role, 'Role', 200), date: String(b.date || ''), location: String(b.location || ''), link: String(b.link || '').trim(), note: String(b.note || '') });
      if (f.date && !L.isDay(f.date)) throw fail(400, 'The date must be YYYY-MM-DD');
      const r = L.addAppliedJob({ ...need(), ...f, date: f.date || today() });
      return { ok: true, num: r.num, added: r.added, linkIn: r.linkIn };
    }],
    ['POST', /^\/api\/inbox$/, (m, b) => {
      const t = text(b.text, 'The request', 500).replace(/[\r\n\t]+/g, ' ');
      const link = (t.match(/https?:\/\/\S+/) || [])[0] || '';
      return { ok: true, ...L.queueForCareerOps({ ...need(), text: t, link }) };
    }],
    ['POST', /^\/api\/job\/(\d+)\/(followed-up|no|close-out|keep-waiting)$/, (m) => {
      const r = jobAction(need(), num(m), m[2]);
      return { ok: true, undo: r.undo, result: r.result };
    }],
    ['POST', /^\/api\/undo$/, (m, b) => {
      const c = need();
      if (!b.token) throw fail(400, 'Undo needs the token from the toast');
      const u = at.undo.get(String(b.token || ''));
      if (!u) throw fail(410, 'That change can no longer be undone here. Change it back by hand.');
      at.undo.delete(String(b.token));
      const jobs = [];
      for (const n of u.jobs) jobs.push(L.undoJobStatus({ ...c, row: n }).newStatus);
      const r = L.applyUndo(c.dataRoot, u.entries);
      return { ok: true, rows: r.rows, sends: r.sends, jobs };
    }],
    ['POST', /^\/api\/bulk$/, (m, b) => {
      const c = need();
      const refs = Array.isArray(b.refs) ? b.refs.map(String).slice(0, 200) : [];
      const action = String(b.action || '');
      if (!refs.length) throw fail(400, 'Nothing to do: refs is empty');
      // Every ref is checked before anything is written: a bad one refuses the whole batch.
      const fits = (ref) => {
        const kind = ref.slice(0, ref.indexOf(':'));
        const rid = ref.slice(ref.indexOf(':') + 1);
        if (kind === 'job') return ['close-out', 'keep-waiting'].includes(action) && /^\d+$/.test(rid) && L.readTracker(c).rows.some((r) => r.num === Number(rid));
        if (kind === 'person') return (L.DECISIONS.includes(action) || (action.startsWith('status:') && L.PEOPLE_STATUSES.includes(action.slice(7)))) && ID.test(rid) && L.readPeople(c).some((p) => p.id === rid);
        if (kind === 'event') return (['archive', 'restore'].includes(action) || (action.startsWith('status:') && L.EVENT_STATUSES.includes(action.slice(7)))) && ID.test(rid) && L.readEvents(c).some((e) => e.id === rid);
        return false;
      };
      const wrong = refs.filter((ref) => !fits(ref));
      if (wrong.length) throw fail(400, `${action} does not apply to ${wrong.join(', ')}`);
      const entries = [];
      const jobs = [];
      let done = 0;
      for (const ref of refs) {
        const [kind, rid] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
        if (kind === 'job' && ['close-out', 'keep-waiting'].includes(action)) {
          const r = jobAction(c, Number(rid), action);
          const u = at.undo.get(r.undo);
          at.undo.delete(r.undo);
          entries.push(...u.entries); jobs.push(...u.jobs); done++;
        } else if (kind === 'person' && L.DECISIONS.includes(action) && ID.test(rid)) {
          const { entry } = L.recordUndo(c.dataRoot, personTouch(rid), () => L.decidePerson(c, rid, action, today()));
          entries.push(entry); done++;
        } else if (kind === 'person' && action.startsWith('status:')) {
          const { entry } = L.recordUndo(c.dataRoot, personTouch(rid), () => L.updatePerson(c, rid, { status: action.slice(7) }, today()));
          entries.push(entry); done++;
        } else if (kind === 'event') {
          const to = action === 'archive' ? 'Archived' : action === 'restore' ? 'Watching' : action.slice(7);
          const { entry } = L.recordUndo(c.dataRoot, [['events', rid]], () => L.updateEvent(c, rid, { status: to }, today()));
          entries.push(entry); done++;
        } else throw fail(400, `${action} does not apply to ${ref}`);
      }
      return { ok: true, done, undo: remember(entries, jobs) };
    }],
    ['GET', /^\/api\/search$/, (m, b, q) => {
      const query = String(q.get('q') || '').slice(0, 200);
      if (query.trim().length < 2) return { terms: [], corrected: {}, total: 0, groups: [] };
      return L.searchInstall(need(), query);
    }],
    ['GET', /^\/api\/lead\/([^/]+)$/, (m) => L.leadDetail(need(), id(m), today())],
    // A saved item's own follow-up: next date, a note, close and reopen, and its plan's steps.
    // Each can be undone: the leads.tsv row, and for a tick the step marks, as they were.
    ['PATCH', /^\/api\/lead\/([^/]+)$/, (m, b) => {
      const c = need();
      const item = id(m);
      const f = {};
      if (b.next_date !== undefined) f.next_date = String(b.next_date);
      if (b.note !== undefined) f.note = text(b.note, 'The note');
      const r = undoable(c, [['leads', item]], () => L.updateLead(c, item, f, today()));
      return { ok: true, lead: r.result, undo: r.undo };
    }],
    ['POST', /^\/api\/lead\/([^/]+)\/close$/, (m, b) => {
      const c = need();
      const item = id(m);
      const keepRows = b.keep_rows === true;
      // Closing also ends the lead's live people and watched events: all of them are put back on undo.
      const rows = keepRows ? [] : [...L.readPeople(c).filter((p) => p.item === item).map((p) => ['people', p.id]), ...L.readEvents(c).filter((e) => e.item === item).map((e) => ['events', e.id])];
      const r = undoable(c, [['leads', item], ...rows], () => L.closeLead(c, item, String(b.reason || ''), today(), { keepRows }));
      return { ok: true, lead: r.result, undo: r.undo };
    }],
    ['POST', /^\/api\/lead\/([^/]+)\/reopen$/, (m) => { const c = need(); const item = id(m); const r = undoable(c, [['leads', item]], () => L.reopenLead(c, item, today())); return { ok: true, lead: r.result, undo: r.undo }; }],
    ['POST', /^\/api\/lead\/([^/]+)\/step$/, (m, b) => {
      const c = need();
      const item = id(m);
      const chg = {};
      if (b.done !== undefined) chg.done = b.done === true;
      if (b.state !== undefined) chg.state = String(b.state);
      if (b.due !== undefined) chg.due = String(b.due);
      const before = L.readRows(c.dataRoot, 'steps');
      const r = undoable(c, [['leads', item]], () => L.markLeadStep(c, { item, step: text(b.step, 'step', 200), ...chg }, today()));
      at.undo.get(r.undo).entries.push({ rows: [], sends: [], steps: before });
      return { ok: true, ...r.result, undo: r.undo };
    }],
    ['GET', /^\/api\/person\/([^/]+)$/, (m) => L.personDetail(need(), id(m), today())],
    ['POST', /^\/api\/person\/([^/]+)\/decide$/, (m, b) => {
      const c = need();
      const pid = id(m);
      const what = String(b.what || '');
      if (!L.DECISIONS.includes(what)) throw fail(400, `what must be one of ${L.DECISIONS.join(', ')}`);
      const r = undoable(c, personTouch(pid), () => L.decidePerson(c, pid, what, today()));
      return { ok: true, person: r.result, undo: r.undo };
    }],
    ['POST', /^\/api\/people$/, (m, b) => {
      const f = checkLink(pick(b, PERSON_FIELDS));
      text(f.name, 'Name', 200);
      if (f.next_date && !L.isDay(f.next_date)) throw fail(400, 'The date must be YYYY-MM-DD');
      const r = L.addPerson(need(), { ...f, added: today() });
      return { ok: true, what: r.what, person: r.row };
    }],
    ['PATCH', /^\/api\/person\/([^/]+)$/, (m, b) => { const c = need(); const pid = id(m); const r = undoable(c, personTouch(pid), () => L.updatePerson(c, pid, checkLink(pick(b, PERSON_FIELDS)), today())); return { ok: true, person: r.result, undo: r.undo }; }],
    ['POST', /^\/api\/person\/([^/]+)\/sent$/, (m) => { const c = need(); const pid = id(m); const r = undoable(c, personTouch(pid), () => L.markSent(c, pid, today())); return { ok: true, person: r.result, undo: r.undo }; }],
    ['POST', /^\/api\/person\/([^/]+)\/followed-up$/, (m) => { const c = need(); const pid = id(m); const r = undoable(c, personTouch(pid), () => L.followedUp(c, pid, today())); return { ok: true, person: r.result, undo: r.undo }; }],
    ['POST', /^\/api\/person\/([^/]+)\/close$/, (m, b) => { const c = need(); const pid = id(m); const r = undoable(c, personTouch(pid), () => L.closePerson(c, pid, String(b.reason || ''), today())); return { ok: true, person: r.result, undo: r.undo }; }],
    ['POST', /^\/api\/person\/([^/]+)\/note$/, (m, b) => ({ ok: true, person: L.addPersonNote(need(), id(m), text(b.text, 'The note'), today()) })],
    ['POST', /^\/api\/person\/([^/]+)\/step$/, (m, b) => {
      const c = need();
      const chg = {};
      if (b.done !== undefined) chg.done = b.done === true;
      if (b.state !== undefined) chg.state = String(b.state);
      if (b.due !== undefined) chg.due = String(b.due);
      // A tick can move everyone on the plan; their rows and the step marks are put back on undo.
      const plan = personPlan(c, id(m));
      const on = L.readPeople(c).filter((p) => p.plan === plan).map((p) => ['people', p.id]);
      const before = L.readRows(c.dataRoot, 'steps');
      const r = undoable(c, on, () => L.markStep(c, { plan, step: text(b.step, 'step', 200), ...chg }, today()));
      at.undo.get(r.undo).entries.push({ rows: [], sends: [], steps: before });
      return { ok: true, ...r.result, undo: r.undo };
    }],
    ['GET', /^\/api\/event\/([^/]+)$/, (m) => L.eventDetail(need(), id(m), today())],
    ['DELETE', /^\/api\/event\/([^/]+)$/, (m) => { const c = need(); const eid = id(m); const r = undoable(c, [['events', eid]], () => L.deleteEvent(c, eid)); return { ok: true, event: r.result, undo: r.undo }; }],
    ['POST', /^\/api\/person\/([^/]+)\/move$/, (m, b) => {
      const c = need();
      const pid = id(m);
      const r = undoable(c, personTouch(pid), () => L.movePerson(c, pid, String(b.to || ''), today()));
      return { ok: true, person: r.result, undo: r.undo };
    }],
    ['GET', /^\/api\/file$/, (m, b, q) => ({ path: String(q.get('path') || ''), text: L.readCockpitFile(need().dataRoot, String(q.get('path') || '')) })],
    ['POST', /^\/api\/events$/, (m, b) => {
      const f = checkLink(pick(b, EVENT_FIELDS));
      text(f.name, 'Name', 200);
      const r = L.addEvent(need(), { ...f, added: today() });
      return { ok: true, what: r.what, event: r.row };
    }],
    ['PATCH', /^\/api\/event\/([^/]+)$/, (m, b) => { const c = need(); const eid = id(m); const r = undoable(c, [['events', eid]], () => L.updateEvent(c, eid, checkLink(pick(b, EVENT_FIELDS)), today())); return { ok: true, event: r.result, undo: r.undo }; }],
  ];

  // ---------------------------------------------------------------- plumbing

  const loopbackHosts = () => new Set([`127.0.0.1:${at.port}`, `localhost:${at.port}`, `[::1]:${at.port}`]);

  function send(res, status, body, type = 'application/json; charset=utf-8') {
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': type, 'Content-Length': Buffer.byteLength(data), 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store',
    });
    res.end(data);
  }
  const refuse = (res, status, error) => send(res, status, { error });

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const len = Number(req.headers['content-length'] || 0);
      if (len > BODY_LIMIT) { reject(fail(413, `The request body is over ${BODY_LIMIT} bytes`)); return; }
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > BODY_LIMIT) { reject(fail(413, `The request body is over ${BODY_LIMIT} bytes`)); req.pause(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (size > BODY_LIMIT) return;
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw.trim()) { resolve({}); return; }
        try {
          const v = JSON.parse(raw);
          if (!v || typeof v !== 'object' || Array.isArray(v)) reject(fail(400, 'The body must be a JSON object'));
          else resolve(v);
        } catch { reject(fail(400, 'The body is not valid JSON')); }
      });
      req.on('error', reject);
    });
  }

  function serveStatic(res, pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return refuse(res, 400, 'Bad path'); }
    if (rel.includes('\0')) return refuse(res, 400, 'Bad path');
    if (rel === '/') rel = '/index.html';
    const file = path.resolve(PUBLIC_DIR, `.${rel}`);
    if (!L.isInside(PUBLIC_DIR, file)) return refuse(res, 403, 'Outside the page folder');
    let data;
    try { data = fs.readFileSync(file); } catch { return refuse(res, 404, 'Not found'); }
    return send(res, 200, data, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
  }

  async function handle(req, res) {
    if (!loopbackHosts().has(String(req.headers.host || '').toLowerCase())) return refuse(res, 421, 'This server answers only on this computer (127.0.0.1 or localhost with its port).');
    const method = req.method;
    if (!['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'].includes(method)) return refuse(res, 405, 'Method not allowed');
    const write = method === 'POST' || method === 'PATCH' || method === 'DELETE';
    if (write) {
      const origin = req.headers.origin;
      if (origin && !loopbackHosts().has(origin.replace(/^http:\/\//, '').toLowerCase())) return refuse(res, 403, 'Cross-site request refused');
      if (req.headers['sec-fetch-site'] === 'cross-site') return refuse(res, 403, 'Cross-site request refused');
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return refuse(res, 415, 'Send JSON with Content-Type: application/json');
    }
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (write) return refuse(res, 404, 'Not found');
      return serveStatic(res, url.pathname);
    }
    const route = routes.find(([m, re]) => (m === method || (method === 'HEAD' && m === 'GET')) && re.test(url.pathname));
    if (!route) return refuse(res, routes.some(([, re]) => re.test(url.pathname)) ? 405 : 404, 'No such endpoint');
    try {
      const body = write ? await readBody(req) : {};
      return send(res, 200, route[2](route[1].exec(url.pathname), body, url.searchParams));
    } catch (e) {
      const status = statusOf(e);
      if (status === 413) res.setHeader('Connection', 'close');
      return refuse(res, status, e.message);
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => { try { refuse(res, 500, e.message); } catch { /* already answered */ } });
  });
  return {
    server,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { at.port = server.address().port; resolve({ port: at.port, url: `http://127.0.0.1:${at.port}/` }); });
    }),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
