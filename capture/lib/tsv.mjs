// Plain tab-separated files with a header row, written atomically under a lock folder.
//
// A cell keeps its line breaks and tabs as \n and \t, so a pasted post survives.
// Every write goes to a temporary file first and is then renamed over the old one, so
// a reader never sees half a file. A lock folder (`<file>.lock/`) keeps two writers
// (the agent and a second terminal, later the dashboard) from overwriting each other.
import fs from 'node:fs';
import path from 'node:path';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const escapeCell = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t');
export const unescapeCell = (s) => String(s ?? '').replace(/\\(n|t|\\)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : '\\'));

/** Rows as objects keyed by `columns`, matched by header name (a column added later reads as ''). */
export function readTable(file, columns) {
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const lines = txt.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.length);
  const head = (lines.shift() || '').split('\t');
  return lines.map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(columns.map((c) => {
      const i = head.indexOf(c);
      return [c, i >= 0 ? unescapeCell(cells[i]) : ''];
    }));
  });
}

export function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      // Windows refuses a rename while another program (an editor, a sync client) holds the file.
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        try { fs.unlinkSync(tmp); } catch { /* already gone */ }
        throw e;
      }
      pause(100);
    }
  }
}

export function writeTable(file, columns, rows) {
  const body = [columns.join('\t'), ...rows.map((r) => columns.map((c) => escapeCell(r[c])).join('\t'))].join('\n');
  writeFileAtomic(file, `${body}\n`);
}

const STALE_MS = 60_000;

/** Run `fn` while holding `<file>.lock/`. A lock older than a minute is left over from a crash and is taken over. */
export function withLock(file, fn, { timeoutMs = 15_000 } = {}) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const start = Date.now();
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > STALE_MS) { fs.rmSync(lock, { recursive: true, force: true }); continue; }
      } catch { continue; }
      if (Date.now() - start > timeoutMs) throw new Error(`${path.basename(file)} is busy (lock ${lock}). If no other capture command is running, delete that folder.`);
      pause(50);
    }
  }
  try {
    try { fs.writeFileSync(path.join(lock, 'owner'), `${process.pid}\n`); } catch { /* informational only */ }
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

/** The header row of a table file, or [] when there is none. */
export function headerOf(file) {
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const first = txt.replace(/^﻿/, '').split(/\r?\n/, 1)[0] || '';
  return first ? first.split('\t') : [];
}

/**
 * Read, change and write one table under its lock. `fn(rows)` changes rows in place and returns any result; the file is rewritten only when something changed.
 * Two programs share these files (capture and the cockpit), and either may be the older one.
 * So a column the file has and `columns` does not is kept, after the known ones, and a known
 * column the file lacks reads as '' and is added to the header on the next write.
 */
export function updateTable(file, columns, fn) {
  return withLock(file, () => {
    const extra = headerOf(file).filter((c) => c && !columns.includes(c));
    const all = [...columns, ...extra];
    const rows = readTable(file, all);
    const before = JSON.stringify(rows);
    const result = fn(rows);
    if (JSON.stringify(rows) !== before) writeTable(file, all, rows);
    return result;
  });
}
