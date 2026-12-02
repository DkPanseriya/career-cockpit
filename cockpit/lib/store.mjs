// The cockpit's own files, all in <data_root>/data/cockpit/ (ignored by git in career-ops,
// included in its backup, outside every path its updater writes; docs/REHEARSAL.md § 6-7).
// people.tsv and events.tsv are shared with capture, whose lib/records.mjs defines their
// columns once. Every write goes through capture's locked, atomic updateTable or withLock;
// lock folders end in ".lock" so career-ops' backup leaves them out. Contract: DATA.md.
import fs from 'node:fs';
import path from 'node:path';
import { ensureIds, TABLES } from '../../capture/lib/records.mjs';
import { readTable, updateTable, withLock, writeFileAtomic } from '../../capture/lib/tsv.mjs';

export const cockpitDir = (dataRoot) => path.join(dataRoot, 'data', 'cockpit');

export const FILES = {
  people: { file: TABLES.people.file, columns: TABLES.people.columns },
  events: { file: TABLES.events.file, columns: TABLES.events.columns },
  companies: { file: TABLES.companies.file, columns: TABLES.companies.columns },
  // A saved item's own plan, next date and close (lib/leads.mjs), keyed by capture item.
  leads: { file: 'leads.tsv', columns: ['item', 'plan', 'next_date', 'status', 'notes', 'updated'] },
  steps: { file: 'steps.tsv', columns: ['plan', 'step', 'done_at', 'state', 'due'] },
  sends: { file: 'sends.tsv', columns: ['id', 'date', 'type', 'kind', 'key', 'label', 'source'] },
  links: { file: 'links.tsv', columns: ['from', 'to', 'note', 'added'] },
  // Our own notes and follow-up dates on applications (career-ops has no script to log a
  // follow-up, and its follow-ups file is its own). Keyed by tracker row, with company and
  // role beside it so a renumbered tracker is noticed instead of misread.
  appnotes: { file: 'app-notes.tsv', columns: ['job', 'company', 'role', 'next_date', 'notes', 'updated'] },
};
export const SNAPSHOT_FILE = 'tracker-snapshot.json';
export const PLANS_DIR = 'plans';

export const fileOf = (dataRoot, name) => path.join(cockpitDir(dataRoot), FILES[name].file);

/** Rows of one of our tables. people and events rows always carry an id (see records.mjs fallbackId). */
export function readRows(dataRoot, name) {
  const rows = readTable(fileOf(dataRoot, name), FILES[name].columns);
  if (name === 'people' || name === 'events') ensureIds(name, rows);
  return rows;
}

/** Change one of our tables under its lock; ids are stored for rows that had none. */
export function updateRows(dataRoot, name, fn) {
  return updateTable(fileOf(dataRoot, name), FILES[name].columns, (rows) => {
    if (name === 'people' || name === 'events') ensureIds(name, rows);
    return fn(rows);
  });
}

// ------------------------------------------------------------------ dated notes

const cleanNote = (s) => String(s || '').replace(/[|\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Append "YYYY-MM-DD: text" to a notes cell (parts joined by " | "). Same line twice is kept once. */
export function addDatedNote(notes, day, text) {
  const line = `${day}: ${cleanNote(text)}`;
  const parts = String(notes || '').split(' | ').filter(Boolean);
  if (parts.includes(line)) return parts.join(' | ');
  return [...parts, line].join(' | ');
}

/** The dated parts of a notes cell: [{ date, text }]. Undated parts are left out. */
export function datedNotes(notes) {
  return String(notes || '').split(/\s*\|\s*/).map((p) => /^(\d{4}-\d{2}-\d{2}):\s*(.+)$/.exec(p)).filter(Boolean)
    .map((m) => ({ date: m[1], text: m[2].trim() }));
}

// ------------------------------------------------------------------ plan files

const PLAN_NAME = /^plans\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.md$/;

/** A plan path as stored in people.tsv ("plans/P1.md"), checked so it never leaves plans/. */
export function checkPlanPath(rel) {
  const p = String(rel || '').trim().replace(/\\/g, '/');
  if (!PLAN_NAME.test(p) || p.includes('..')) throw new Error(`"${rel}" is not a plan file name (plans/<name>.md)`);
  return p;
}

export const planPathFor = (personId) => checkPlanPath(`${PLANS_DIR}/${personId}.md`);

export function readPlanText(dataRoot, rel) {
  try { return fs.readFileSync(path.join(cockpitDir(dataRoot), checkPlanPath(rel)), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

/** Write a plan file atomically under its lock. */
export function writePlanText(dataRoot, rel, markdown) {
  const file = path.join(cockpitDir(dataRoot), checkPlanPath(rel));
  withLock(file, () => writeFileAtomic(file, String(markdown).replace(/\r\n/g, '\n')));
  return file;
}

// ------------------------------------------------------------------ confined reads

/**
 * True when `file` lies inside `dir`, both as written and after symlinks are followed (when
 * the file exists). Case-insensitive on Windows. Used for every path that comes from a file
 * or a request: a report the tracker names, a draft people.tsv names, a static file.
 */
export function isInside(dir, file) {
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const within = (d, f) => { const a = norm(path.resolve(d)); const b = norm(path.resolve(f)); return b.startsWith(a.endsWith(path.sep) ? a : a + path.sep); };
  if (!within(dir, file)) return false;
  let realDir;
  let realFile;
  try { realDir = fs.realpathSync(dir); } catch { return true; } // nothing there to escape through
  try { realFile = fs.realpathSync(file); } catch { return true; } // missing file: the lexical check holds
  return within(realDir, realFile);
}

/**
 * The file a draft path names ("drafts/P1-ada.md", relative to data/cockpit/). Throws with
 * code 'outside' when it is empty, absolute, or leaves data/cockpit/.
 */
export function draftFile(dataRoot, rel) {
  const r = String(rel || '').trim().replace(/\\/g, '/');
  const dir = cockpitDir(dataRoot);
  const file = path.resolve(dir, r);
  if (!r || path.isAbsolute(r) || /^[a-z]:/i.test(r) || !isInside(dir, file)) throw Object.assign(new Error(`The draft "${rel}" is not inside data/cockpit/ (write it as drafts/<file>.md)`), { code: 'outside' });
  return file;
}

/**
 * The text of a draft people.tsv names ("drafts/P1-ada.md", relative to data/cockpit/), or ''
 * when there is none. Throws with code 'outside' when the path leaves data/cockpit/.
 */
export function readDraftText(dataRoot, rel) {
  if (!String(rel || '').trim()) return '';
  const file = draftFile(dataRoot, rel);
  try { return fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EISDIR') return '';
    throw e;
  }
}

// ------------------------------------------------------------------ company briefs

const BRIEF_NAME = /^briefs\/[a-z0-9][a-z0-9-]{0,80}\.md$/;
export const briefPathFor = (company) => `briefs/${String(company || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'company'}.md`;

/** A brief path as people.tsv stores it ("briefs/<company-slug>.md"), checked; throws with code 'outside'. */
export function checkBriefPath(rel) {
  const r = String(rel || '').trim().replace(/\\/g, '/');
  if (!BRIEF_NAME.test(r)) throw Object.assign(new Error(`"${rel}" is not a brief file (briefs/<company-slug>.md)`), { code: 'outside' });
  return r;
}
/** The text of a brief, or '' when there is none. Confined to data/cockpit/briefs/. */
export function readBriefText(dataRoot, rel) {
  if (!String(rel || '').trim()) return '';
  const r = checkBriefPath(rel);
  const file = path.join(cockpitDir(dataRoot), r);
  if (!isInside(cockpitDir(dataRoot), file)) throw Object.assign(new Error(`The brief "${rel}" is not inside data/cockpit/`), { code: 'outside' });
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return ''; throw e; }
}
/** Write a company's brief (briefs/<company-slug>.md), atomically. Returns the stored path. */
export function writeBrief(dataRoot, company, markdown) {
  const rel = briefPathFor(company);
  const file = path.join(cockpitDir(dataRoot), rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, String(markdown));
  return rel;
}

// ------------------------------------------------------------------ links

const REF = /^(job:\d+|person:[A-Za-z0-9]+|event:[A-Za-z0-9]+)$/;

/** Tie a person or event to a tracker row (or to each other): from "person:P1" or "event:E2", to "job:7". */
export function addLink(dataRoot, from, to, note = '', today) {
  if (!REF.test(from) || !REF.test(to) || from.startsWith('job:')) throw new Error('a link goes from person:<id> or event:<id> to job:<row>, person:<id> or event:<id>');
  return updateRows(dataRoot, 'links', (rows) => {
    if (rows.some((r) => r.from === from && r.to === to)) return false;
    rows.push({ from, to, note: cleanNote(note), added: today || new Date().toISOString().slice(0, 10) });
    return true;
  });
}

export function removeLink(dataRoot, from, to) {
  return updateRows(dataRoot, 'links', (rows) => {
    const i = rows.findIndex((r) => r.from === from && r.to === to);
    if (i >= 0) rows.splice(i, 1);
    return i >= 0;
  });
}

/** Everything linked to one ref, either direction: [{ ref, note }]. */
export function linksOf(links, ref) {
  return links.flatMap((l) => (l.from === ref ? [{ ref: l.to, note: l.note }] : l.to === ref ? [{ ref: l.from, note: l.note }] : []));
}

// ------------------------------------------------------------------ snapshot

export function readSnapshot(dataRoot) {
  try { return JSON.parse(fs.readFileSync(path.join(cockpitDir(dataRoot), SNAPSHOT_FILE), 'utf8')); } catch { return null; }
}

export function writeSnapshot(dataRoot, snapshot) {
  const file = path.join(cockpitDir(dataRoot), SNAPSHOT_FILE);
  writeFileAtomic(file, `${JSON.stringify(snapshot)}\n`);
}
