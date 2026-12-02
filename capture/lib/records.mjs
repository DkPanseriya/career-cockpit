// The plain files the capture skill fills, next to captures.tsv in the data folder:
//   people.tsv          a person or hiring post worth a message
//   events.tsv          an event, with its facts checked at the organiser's page
//   companies-seen.tsv  a company worth watching
// `capture row <table> --field value ...` adds a row, or fills the empty fields of the
// row already there for the same link (or name), so a rerun never adds a second row.
// With --replace the given fields overwrite that row's values (a sent-back item redone).
//
// The cockpit reads and writes the same files. Its columns come after capture's first ten,
// so a file written by an older capture still reads (the new columns read as empty) and
// neither program drops the other's columns (updateTable keeps unknown ones).
// The full contract is cockpit/DATA.md.
import crypto from 'node:crypto';
import path from 'node:path';
import { normaliseLink } from './link.mjs';
import { updateTable } from './tsv.mjs';

const lower = (s) => String(s || '').trim().toLowerCase();

/** The entry restrictions an event may carry (cockpit/DATA.md). */
export const ENTRY_VALUES = ['open', 'registration', 'application', 'invite only', 'students only', 'sold out'];

export const TABLES = {
  people: {
    file: 'people.tsv',
    columns: ['name', 'role', 'company', 'link', 'why', 'next_step', 'next_date', 'draft', 'item', 'added',
      'id', 'status', 'notes', 'plan', 'updated', 'brief'],
    idPrefix: 'P',
    key: (r) => normaliseLink(r.link) || (r.name ? `${lower(r.name)}|${lower(r.company)}` : ''),
  },
  events: {
    file: 'events.tsv',
    columns: ['name', 'date', 'city', 'fee', 'entry', 'deadline', 'link', 'verified', 'item', 'added',
      'id', 'type', 'end_date', 'venue', 'gives', 'score', 'score_why', 'status', 'notes', 'updated'],
    idPrefix: 'E',
    key: (r) => normaliseLink(r.link) || (r.name ? `${lower(r.name)}|${r.date || ''}` : ''),
  },
  companies: {
    file: 'companies-seen.tsv',
    columns: ['name', 'link', 'line', 'item', 'added'],
    key: (r) => lower(r.name),
  },
};

/**
 * The id a row without one reads as: derived from its key, so it is the same on every read
 * and the same once a write stores it. Rows added since ids exist get P1, P2 ... instead.
 */
export function fallbackId(table, row) {
  const t = TABLES[table];
  const key = t.key(row) || JSON.stringify(row);
  return `${t.idPrefix.toLowerCase()}${crypto.createHash('sha1').update(key).digest('hex').slice(0, 6)}`;
}

/**
 * Give every row of an id-carrying table an id. Changes rows in place. Two rows that share a
 * key (two people named on one post share its link) must not share a derived id: the second
 * one's id also takes in its name. The first keeps the id it always read as.
 * Readers and writers both go through here, so a row reads as the same id before and after a write.
 */
export function ensureIds(table, rows) {
  const t = TABLES[table];
  if (!t?.idPrefix) return rows;
  const taken = new Set(rows.map((r) => r.id).filter(Boolean));
  for (const r of rows) {
    if (r.id) continue;
    let id = fallbackId(table, r);
    for (let n = 0; taken.has(id); n++) {
      const h = crypto.createHash('sha1').update(`${t.key(r)}|${lower(r.name)}|${n}`).digest('hex').slice(0, 6);
      id = `${t.idPrefix.toLowerCase()}${h}`;
    }
    taken.add(id);
    r.id = id;
  }
  return rows;
}

export function addRecord(dataDir, table, fields, { replace = false } = {}) {
  const t = TABLES[table];
  if (!t) throw new Error(`Unknown table "${table}". Use one of: ${Object.keys(TABLES).join(', ')}`);
  const unknown = Object.keys(fields).filter((k) => !t.columns.includes(k));
  if (unknown.length) throw new Error(`${table} has no field ${unknown.join(', ')}. Fields: ${t.columns.join(', ')}`);
  const clean = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v ?? '').replace(/\s*\n\s*/g, ' ').trim()]));
  if (clean.link) clean.link = normaliseLink(clean.link);
  if (table === 'events' && clean.entry) {
    clean.entry = clean.entry.toLowerCase();
    if (!ENTRY_VALUES.includes(clean.entry)) throw new Error(`entry must be one of ${ENTRY_VALUES.join(', ')}`);
  }
  delete clean.id; // ids are given here, never chosen by the caller
  const key = t.key(clean);
  if (!key) throw new Error(`${table} needs a link or a name`);
  const file = path.join(dataDir, t.file);
  return updateTable(file, t.columns, (rows) => {
    if (t.idPrefix) ensureIds(table, rows);
    let row = rows.find((r) => t.key(r) === key);
    // Two people named on one post share its link, which is their key: the same link with
    // another name is another person. A row with no name (either side) still merges.
    if (row && table === 'people' && clean.name) {
      const same = rows.filter((r) => t.key(r) === key);
      row = same.find((r) => lower(r.name) === lower(clean.name)) || same.find((r) => !String(r.name || '').trim()) || null;
    }
    if (row) {
      for (const [k, v] of Object.entries(clean)) if (v && (replace || !row[k])) row[k] = v;
      return { what: replace ? 'updated' : 'kept', file, row: { ...row } };
    }
    const fresh = Object.fromEntries(t.columns.map((c) => [c, clean[c] || '']));
    fresh.added = fresh.added || new Date().toISOString().slice(0, 10);
    if (t.idPrefix) {
      const re = new RegExp(`^${t.idPrefix}(\\d+)$`);
      fresh.id = `${t.idPrefix}${rows.reduce((m, r) => Math.max(m, Number((re.exec(r.id || '') || [])[1]) || 0), 0) + 1}`;
    }
    rows.push(fresh);
    return { what: 'added', file, row: fresh };
  });
}
