// Reading a career-ops install without running anything in it, so a read never writes
// (career-ops' own `tracker.mjs query` creates data/applications.db; see docs/REHEARSAL.md).
// Formats observed in career-ops v1.40.0:
//   data/applications.md   a markdown table; columns found by header name, never position
//   templates/states.yml   `states:` list of { id, label, aliases, dashboard_group, terminal }
//   data/status-log.tsv    no header; tracker# date from to source note; undo = "- -"
//   data/follow-ups.md     pin lines "- next #4 2026-11-22 (set 2026-11-15)"
//   data/agent-inbox.md    checklist lines "- [ ] date time — text"
import fs from 'node:fs';
import path from 'node:path';
import { inboxFile, inboxLines } from '../../capture/lib/careerops.mjs';
import { plainUrl } from '../../capture/lib/link.mjs';
import { isDay } from './dates.mjs';
import { isInside } from './store.mjs';
import { parseListOfMaps } from './yaml-lite.mjs';

const readText = (file) => {
  try { return fs.readFileSync(file, 'utf8').replace(/^﻿/, ''); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};

// ------------------------------------------------------------------ tracker

/** career-ops looks for data/applications.md first, then applications.md in the data root. */
export function trackerFile(dataRoot) {
  const inData = path.join(dataRoot, 'data', 'applications.md');
  if (fs.existsSync(inData)) return inData;
  const atRoot = path.join(dataRoot, 'applications.md');
  return fs.existsSync(atRoot) ? atRoot : inData;
}

/** Cells of one table line. A `\|` inside a cell is a literal bar. */
function splitRow(line) {
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return body.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}
const isSeparator = (line) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line.trim());

/** "4.2/5" -> 4.2, "4.2" -> 4.2, "N/A" or "" -> null. */
export function parseScore(cell) {
  const m = String(cell || '').match(/(\d+(?:\.\d+)?)\s*(?:\/\s*5)?/);
  if (!m || /^n\/?a$/i.test(String(cell).trim())) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** The target of the first markdown link in a cell ("[1](../reports/001-x.md)"), or ''. */
export const linkTarget = (cell) => (String(cell || '').match(/\]\(([^)\s]+)\)/) || [])[1] || '';

/**
 * Parse tracker markdown. Returns { headers, rows }: `headers` lower-cased in file order,
 * each row { num, date, company, role, score, scoreText, status, pdf, report, reportPath,
 * notes, via, url, location, cells } where `cells` holds every column by its lower-cased
 * header (Via and any column the user added included).
 */
export function parseTracker(text, file = '') {
  const lines = String(text || '').split(/\r?\n/);
  let headers = null;
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim().startsWith('|')) { if (headers && rows.length) break; continue; }
    if (!headers) {
      if (i + 1 < lines.length && isSeparator(lines[i + 1])) { headers = splitRow(line).map((h) => h.toLowerCase()); i++; }
      continue;
    }
    if (isSeparator(line)) continue;
    const vals = splitRow(line);
    const cells = Object.fromEntries(headers.map((h, j) => [h, vals[j] ?? '']));
    const get = (...names) => { for (const n of names) if (cells[n] !== undefined) return cells[n]; return ''; };
    const num = Number.parseInt(get('#', 'num', 'no'), 10);
    if (!Number.isInteger(num)) continue;
    const report = get('report');
    const target = linkTarget(report);
    rows.push({
      num,
      date: get('date'),
      company: get('company'),
      role: get('role'),
      score: parseScore(get('score')),
      scoreText: get('score'),
      status: get('status'),
      pdf: get('pdf'),
      report,
      reportPath: target && file ? path.resolve(path.dirname(file), target) : '',
      notes: get('notes'),
      via: get('via'),
      url: plainUrl(get('url', 'job url', 'link')),
      location: get('location'),
      cells,
    });
  }
  return { headers: headers || [], rows };
}

export const REPORT_MAX_BYTES = 2_000_000;

/**
 * The text of a report a tracker row links to, only when the file lies inside
 * <dataRoot>/reports/ (the link is text anyone could have written). Returns null when the
 * row has no report or the file is missing; throws with code 'outside' when the link leaves
 * reports/. A report over REPORT_MAX_BYTES is cut there.
 */
export function readReport({ dataRoot }, reportPath) {
  if (!reportPath) return null;
  const dir = path.join(dataRoot, 'reports');
  if (!isInside(dir, reportPath)) throw Object.assign(new Error(`The report link "${reportPath}" points outside ${dir}`), { code: 'outside' });
  let text;
  try { text = fs.readFileSync(reportPath, 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return null; throw e; }
  return text.length > REPORT_MAX_BYTES ? text.slice(0, REPORT_MAX_BYTES) : text;
}

/** { file, exists, headers, rows } of the install's tracker. */
export function readTracker({ dataRoot }) {
  const file = trackerFile(dataRoot);
  const text = readText(file);
  if (text === null) return { file, exists: false, headers: [], rows: [] };
  return { file, exists: true, ...parseTracker(text, file) };
}

// ------------------------------------------------------------------ states

// Used only when templates/states.yml cannot be read; the result then carries a warning.
export const FALLBACK_STATES = [
  ['evaluated', 'Evaluated'], ['applied', 'Applied'], ['responded', 'Responded'], ['assessment', 'Assessment'],
  ['interview', 'Interview'], ['offer', 'Offer', true], ['rejected', 'Rejected', true], ['discarded', 'Discarded', true],
  ['skip', 'SKIP', true], ['hired', 'Hired', true],
].map(([id, label, terminal]) => ({ id, label, aliases: [], dashboard_group: id, terminal: !!terminal }));

/**
 * The job states, in file order: { states: [{ id, label, aliases, dashboard_group, terminal }],
 * source, warning }. `warning` is '' when the install's file was read.
 */
export function readStates({ projectRoot, dataRoot }) {
  const tried = [projectRoot, dataRoot].filter(Boolean).map((r) => path.join(r, 'templates', 'states.yml'));
  for (const file of [...new Set(tried)]) {
    const text = readText(file);
    if (text === null) continue;
    const items = (parseListOfMaps(text, 'states') || []).filter((s) => s.id && s.label);
    if (!items.length) return { states: FALLBACK_STATES, source: 'fallback', warning: `${file} has no readable states list; using the ten states of career-ops 1.40.0.` };
    return {
      states: items.map((s) => ({
        id: String(s.id), label: String(s.label),
        aliases: Array.isArray(s.aliases) ? s.aliases.map(String) : [],
        dashboard_group: s.dashboard_group ? String(s.dashboard_group) : String(s.id),
        terminal: s.terminal === true,
      })),
      source: file,
      warning: '',
    };
  }
  return { states: FALLBACK_STATES, source: 'fallback', warning: `No templates/states.yml found in ${tried.join(' or ') || 'the install'}; using the ten states of career-ops 1.40.0.` };
}

/** The state a label, id or alias names (case-insensitive), or null. */
export function findState(states, input) {
  const k = String(input || '').trim().toLowerCase();
  if (!k) return null;
  return states.find((s) => s.label.toLowerCase() === k || s.id.toLowerCase() === k || s.aliases.some((a) => a.toLowerCase() === k)) || null;
}

// ------------------------------------------------------------------ status ledger

/**
 * data/status-log.tsv as entries { row, date, from, to, source, note, undo }. An undo line has
 * from = to = "-"; its note says which change it took back ("undo Evaluated → Applied").
 */
export function readStatusLog({ dataRoot }) {
  return parseStatusLog(readText(path.join(dataRoot, 'data', 'status-log.tsv')) || '');
}

export function parseStatusLog(text) {
  return String(text || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t')).filter((c) => /^\d+$/.test(c[0] || ''))
    .map(([row, date, from, to, source, ...note]) => ({
      row: Number(row), date: date || '', from: from || '', to: to || '', source: source || '', note: note.join('\t'),
      undo: from === '-' && to === '-',
    }));
}

/**
 * The changes still standing after undo lines are applied: an undo takes back the latest
 * standing change of its row. Returns entries in file order.
 */
export function standingChanges(ledger) {
  const out = [];
  for (const e of ledger) {
    if (!e.undo) { out.push(e); continue; }
    for (let i = out.length - 1; i >= 0; i--) if (out[i].row === e.row) { out.splice(i, 1); break; }
  }
  return out;
}

// ------------------------------------------------------------------ follow-ups

/**
 * Pin lines of data/follow-ups.md as Map(row -> { date, setDate, note }). Same reading as
 * career-ops' follow-up cadence (followup-cadence.mjs): the last pin of a row wins, a pin
 * without "(set ...)" was set on its own date, an impossible date is ignored, and a trailing
 * note after a dash (em, en or hyphen) is kept. Table rows are not pins.
 */
export function readFollowUps({ dataRoot }) {
  const text = readText(path.join(dataRoot, 'data', 'follow-ups.md')) || '';
  const pins = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*-\s+next\s+#(\d+)\s+(\d{4}-\d{2}-\d{2})(?:\s+\(set\s+(\d{4}-\d{2}-\d{2})\))?\s*(?:[—–-]\s*(.*))?$/.exec(line);
    if (!m || !isDay(m[2])) continue;
    pins.set(Number(m[1]), { date: m[2], setDate: m[3] && isDay(m[3]) ? m[3] : m[2], note: (m[4] || '').trim() });
  }
  return pins;
}

// ------------------------------------------------------------------ inbox

/** How many lines of career-ops' agent inbox are still open. */
export function inboxPending({ dataRoot }) {
  return inboxLines(inboxFile(dataRoot)).filter((l) => !l.done).length;
}

/** career-ops' version from VERSION or package.json, or '' (a read, nothing runs). */
export function careerOpsVersion({ projectRoot }) {
  const v = (readText(path.join(projectRoot, 'VERSION')) || '').trim().split(/\s+/)[0];
  if (/^\d+\.\d+/.test(v)) return v;
  try { return JSON.parse(readText(path.join(projectRoot, 'package.json')) || '{}').version || ''; } catch { return ''; }
}
