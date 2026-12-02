// Every change to career-ops goes through career-ops' own scripts; the cockpit never edits
// their files. Contracts observed in career-ops v1.40.0 (docs/REHEARSAL.md):
//   set-status.mjs --row N <state> --json [--dry-run] | --row N --undo --json
//       success: one JSON object over several lines, exit 0 ("changed": false for a no-op)
//       failure: one JSON line {"error","code"} on stdout, exit 1 usage, 2 not found,
//                3 ambiguous or changed under us, 4 lock timeout
//       a move to Applied also pins a follow-up seven days out in data/follow-ups.md,
//       and an undo leaves that pin in place
//   import-tracker.mjs <csv> --confirm
//       human text only; exit 0 on success (and on a re-run, which adds nothing); exit 1
//       and nothing written when a row carries a link and the tracker has no URL column.
//       The CSV's file name is written into the new row's Notes ("imported from <name>").
//   agent-inbox.mjs add <text>   capture's queueInCareerOps, which proves the line landed
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alreadyQueued, locateCareerOps, queueInCareerOps } from '../../capture/lib/careerops.mjs';
import { updateTable } from '../../capture/lib/tsv.mjs';
import { careerOpsVersion, findState, readStates, readTracker } from './careerops-read.mjs';
import { localToday } from './dates.mjs';
import { cockpitDir } from './store.mjs';

const SCRIPT_TIMEOUT_MS = 90_000;

/** Run one career-ops script with the data root it needs. Returns { code, stdout, stderr }. */
export function runCareerOpsScript({ projectRoot, dataRoot }, script, args) {
  const file = path.join(projectRoot, script);
  if (!fs.existsSync(file)) throw new Error(`No ${script} in ${projectRoot}. This career-ops version may be too old (tested with v1.40.0).`);
  const env = { ...process.env };
  // A split install (code apart from data) is told where the data lives; a plain clone needs nothing.
  if (path.resolve(dataRoot) !== path.resolve(projectRoot)) env.CAREER_OPS_ROOT = dataRoot;
  const r = spawnSync(process.execPath, [file, ...args], {
    cwd: dataRoot, env, encoding: 'utf8', timeout: SCRIPT_TIMEOUT_MS, windowsHide: true,
  });
  if (r.error) throw new Error(`Could not run career-ops' ${script}: ${r.error.message}`);
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** The JSON object a script printed (pretty-printed over lines, or one line), or null. */
export function jsonFrom(stdout) {
  const s = String(stdout || '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

const MESSAGES = {
  'invalid-state': 'career-ops does not know that state.',
  'states-error': 'career-ops could not read its own list of states (templates/states.yml).',
  'not-found': 'There is no tracker row with that number. The tracker may have changed; reload.',
  'no-tracker': 'career-ops has no tracker yet. It is created with the first evaluation.',
  'empty-tracker': 'The tracker has no rows yet.',
  'read-failure': 'career-ops could not read its tracker.',
  'write-failure': 'career-ops could not write its tracker. Is the file open in another program?',
  ambiguous: 'More than one tracker row matches. Use the row number.',
  'tracker-changed': 'The tracker changed while this was being done. Reload and try again.',
  'row-changed': 'This row changed in the meantime. Reload and try again.',
  'status-changed': 'The status of this row changed in the meantime. Reload and try again.',
  'nothing-to-undo': 'career-ops has no logged status change for this row, so there is nothing to undo.',
  'undo-stale': 'The last logged change no longer matches the row, so career-ops will not undo it.',
  'undo-unknown-prior': 'The status before the last change is not a known state, so career-ops will not undo it.',
  'undo-not-logged': 'The status was restored but career-ops could not log the undo.',
  'invalid-current-state': 'The row\'s current status is not a known state. Fix it in the tracker first.',
};
const EXIT_MEANING = { 1: 'refused the request', 2: 'did not find it', 3: 'found it ambiguous or changed', 4: 'timed out waiting for the tracker lock' };

/** A thrown Error with { code, exit, detail } from a failed set-status run. */
function statusError(r, what) {
  const j = jsonFrom(r.stdout);
  const code = j?.code || (r.code === 4 ? 'lock-timeout' : 'unknown');
  const plain = MESSAGES[code] || (r.code === 4 ? 'The tracker is busy (another career-ops command holds its lock). Try again in a moment.' : '');
  const detail = j?.error || String(r.stderr || r.stdout).trim().slice(0, 400);
  const err = new Error(`${what}: ${plain || `career-ops ${EXIT_MEANING[r.code] || `exited ${r.code}`}`}${detail ? ` (${detail})` : ''}`);
  Object.assign(err, { code, exit: r.code, detail });
  return err;
}

function withFollowUp(j) {
  const seeded = j.followupSeeded && j.followupSeeded.seeded;
  return { ...j, followUp: seeded ? { row: j.num, date: j.followupSeeded.nextDate || '' } : null };
}

/**
 * Set a tracker row's status through set-status.mjs. `state` may be a label, id or alias; it is
 * checked against the install's states first. Returns career-ops' JSON plus `followUp`
 * ({ row, date } when a move to Applied pinned a follow-up, else null). Throws with a plain
 * message and `.code` on failure.
 */
export function setJobStatus({ projectRoot, dataRoot, row, state, note, on, dryRun = false }) {
  if (!Number.isInteger(Number(row)) || Number(row) < 1) throw new Error('row must be a tracker row number');
  const { states } = readStates({ projectRoot, dataRoot });
  const target = findState(states, state);
  if (!target) throw Object.assign(new Error(`"${state}" is not a job state. Use one of: ${states.map((s) => s.label).join(', ')}`), { code: 'invalid-state' });
  const args = ['--row', String(Number(row)), target.label, '--json'];
  if (note) args.push(`--note=${String(note).replace(/[\r\n\t]+/g, ' ')}`);
  if (on) args.push('--on', on);
  if (dryRun) args.push('--dry-run');
  const r = runCareerOpsScript({ projectRoot, dataRoot }, 'set-status.mjs', args);
  const j = jsonFrom(r.stdout);
  if (r.code !== 0 || !j || j.error) throw statusError(r, `Could not set #${row} to ${target.label}`);
  return withFollowUp(j);
}

/** Take back the row's last logged status change (set-status.mjs --undo). The follow-up pin a move to Applied left stays. */
export function undoJobStatus({ projectRoot, dataRoot, row, dryRun = false }) {
  const args = ['--row', String(Number(row)), '--undo', '--json'];
  if (dryRun) args.push('--dry-run');
  const r = runCareerOpsScript({ projectRoot, dataRoot }, 'set-status.mjs', args);
  const j = jsonFrom(r.stdout);
  if (r.code !== 0 || !j || j.error) throw statusError(r, `Could not undo the last change of #${row}`);
  return j;
}

// ------------------------------------------------------------------ new applied row

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();
const csvCell = (v) => { const s = String(v ?? '').replace(/[\r\n]+/g, ' '); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
// The temporary CSV's name is written into the user's Notes column by import-tracker.mjs.
export const IMPORT_FILE_NAME = 'career-cockpit.csv';
export const JOB_LINKS = { file: 'job-links.tsv', columns: ['job', 'link', 'added'] };

function findRow(rows, company, role) {
  const hits = rows.filter((r) => norm(r.company) === norm(company) && norm(r.role) === norm(role));
  return hits.sort((a, b) => b.num - a.num)[0] || null;
}

function keepLink(dataRoot, num, link) {
  if (!link) return;
  updateTable(path.join(cockpitDir(dataRoot), JOB_LINKS.file), JOB_LINKS.columns, (rows) => {
    if (!rows.some((r) => r.job === String(num) && r.link === link)) rows.push({ job: String(num), link, added: localToday() });
  });
}

/**
 * Record an application made outside career-ops as a new tracker row (status Applied, score
 * N/A) through import-tracker.mjs. Idempotent: a row with the same company and role is
 * returned, not added again. The link goes into the CSV only when the tracker has a URL
 * column; otherwise career-ops would refuse the import, so it is kept in data/cockpit/job-links.tsv.
 * Returns { num, row, added, linkIn: 'tracker' | 'cockpit' | '' }.
 */
export function addAppliedJob({ projectRoot, dataRoot, company, role, date, location = '', note = '', link = '' }) {
  if (!String(company || '').trim() || !String(role || '').trim()) throw new Error('company and role are both needed');
  const day = date || localToday();
  const before = readTracker({ dataRoot });
  const hasUrl = before.headers.some((h) => ['url', 'job url', 'link'].includes(h));
  const existing = findRow(before.rows, company, role);
  if (existing) {
    if (link && !hasUrl) keepLink(dataRoot, existing.num, link);
    return { num: existing.num, row: existing, added: false, linkIn: link ? (hasUrl ? 'tracker' : 'cockpit') : '' };
  }
  const cols = ['company', 'role', 'status', 'date applied', 'location', 'notes', ...(hasUrl && link ? ['url'] : [])];
  const vals = [company, role, 'Applied', day, location, note, ...(hasUrl && link ? [link] : [])];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-import-'));
  const csv = path.join(dir, IMPORT_FILE_NAME);
  try {
    fs.writeFileSync(csv, `${cols.map(csvCell).join(',')}\n${vals.map(csvCell).join(',')}\n`, 'utf8');
    const r = runCareerOpsScript({ projectRoot, dataRoot }, 'import-tracker.mjs', [csv, '--confirm']);
    const said = `${r.stdout} ${r.stderr}`.trim().replace(/\s+/g, ' ').slice(0, 400);
    if (r.code !== 0) throw Object.assign(new Error(`career-ops did not add the row (import-tracker.mjs exit ${r.code}): ${said}`), { exit: r.code });
    const row = findRow(readTracker({ dataRoot }).rows, company, role);
    if (!row) throw new Error(`import-tracker.mjs exited 0 but no row for ${company} / ${role} is in the tracker. It said: ${said}`);
    if (link && !hasUrl) keepLink(dataRoot, row.num, link);
    return { num: row.num, row, added: true, linkIn: link ? (hasUrl ? 'tracker' : 'cockpit') : '' };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Links kept for tracker rows that have no URL column: Map(row number -> [link]). */
export function readJobLinks({ dataRoot }) {
  const out = new Map();
  let txt = '';
  try { txt = fs.readFileSync(path.join(cockpitDir(dataRoot), JOB_LINKS.file), 'utf8'); } catch { return out; }
  for (const line of txt.split(/\r?\n/).slice(1)) {
    const [job, link] = line.split('\t');
    if (!job || !link) continue;
    out.set(Number(job), [...(out.get(Number(job)) || []), link]);
  }
  return out;
}

/** Queue a request for career-ops' next session ("evaluate <link>"), once. Returns { queued, pending, file }. */
export function queueForCareerOps({ projectRoot, dataRoot, text, link = '' }) {
  if (link && alreadyQueued(dataRoot, link)) return { queued: false, already: true };
  const r = queueInCareerOps({ projectRoot, dataRoot, text, mustContain: link || String(text).slice(0, 40) });
  return { queued: true, ...r };
}

// ------------------------------------------------------------------ health

/**
 * One object for the page's health line: { ok, version, doctor, states, write } where each
 * part is { ok, why }. The write check is a dry-run status call on the first tracker row (to
 * its own status), which proves set-status.mjs runs and finds the tracker, and writes nothing.
 */
export function careerOpsHealth({ folder, projectRoot, dataRoot }) {
  const out = { ok: false, version: '', doctor: { ok: false, why: '' }, states: { ok: false, why: '' }, write: { ok: false, why: '' } };
  try {
    const found = locateCareerOps(folder || projectRoot);
    projectRoot = found.projectRoot; dataRoot = found.dataRoot;
    out.doctor = { ok: true, why: `data in ${dataRoot}` };
  } catch (e) {
    out.doctor = { ok: false, why: e.message };
    if (!projectRoot || !dataRoot) return out;
  }
  out.version = careerOpsVersion({ projectRoot });
  const st = readStates({ projectRoot, dataRoot });
  out.states = { ok: !st.warning, why: st.warning || `${st.states.length} states from templates/states.yml` };
  const first = readTracker({ dataRoot }).rows[0];
  if (!first) out.write = { ok: true, warn: true, why: 'The tracker has no rows yet, so the status-write check is skipped. It runs once there is a first application.' };
  else {
    try {
      setJobStatus({ projectRoot, dataRoot, row: first.num, state: first.status, dryRun: true });
      out.write = { ok: true, why: `set-status.mjs answered a dry run for #${first.num}` };
    } catch (e) { out.write = { ok: false, why: e.message }; }
  }
  out.ok = out.doctor.ok && out.write.ok;
  return out;
}
