// captures.tsv: every saved item, one row each, in your data folder.
//
// Item model (the same in every queue): saved at, source, link, text, your note,
// status (new, processed, sent back), kind, verdict, next step, result.
// The local file adds where the item came from (queue, remote_id, also), whether the
// outcome has reached that queue yet (written_back), and whether a job link was handed
// to career-ops (sent_to).
//
// Rules that keep an interrupted run safe:
//   - pull never changes anything in a queue; it only copies, one item per locked write,
//     and recognises an item it already has by queue + remote id. A second pull adds nothing.
//   - done writes the outcome here first (written_back = pending), then to the queue, then
//     marks it written. A failed or interrupted write-back is retried by the next pull.
import path from 'node:path';
import { normaliseLink } from './link.mjs';
import { readTable, updateTable } from './tsv.mjs';

export const COLUMNS = ['id', 'saved_at', 'source', 'link', 'text', 'note', 'status', 'kind', 'verdict', 'next_step', 'result',
  'queue', 'remote_id', 'also', 'written_back', 'sent_to', 'updated_at', 'sent_link'];
export const KINDS = ['job', 'person', 'event', 'company', 'other'];
export const STATUSES = ['new', 'processed', 'sent_back'];

export const capturesFile = (dataDir) => path.join(dataDir, 'captures.tsv');
export const readCaptures = (dataDir) => readTable(capturesFile(dataDir), COLUMNS);
export const updateCaptures = (dataDir, fn) => updateTable(capturesFile(dataDir), COLUMNS, fn);

const now = () => new Date().toISOString();
const nextId = (rows) => `c${rows.reduce((max, r) => Math.max(max, Number(String(r.id).slice(1)) || 0), 0) + 1}`;
export const remotesOf = (row) => [
  ...(row.queue && row.queue !== 'local' ? [[row.queue, row.remote_id]] : []),
  ...String(row.also || '').split(' ').filter(Boolean).map((p) => [p.slice(0, p.indexOf(':')), p.slice(p.indexOf(':') + 1)]),
];
const keyOf = (queue, id) => `${queue}:${id}`;
const addNote = (old, n) => (!n || String(old || '').includes(n) ? old : old ? `${old} | ${n}` : n);

/**
 * Fold one open queue item into the rows. Returns what happened:
 * added | known | reopened | merged | updated
 */
export function applyRemote(rows, queue, it) {
  const key = keyOf(queue, it.remote_id);
  const mine = rows.find((r) => keyOf(r.queue, r.remote_id) === key || String(r.also || '').split(' ').includes(key));
  if (mine) {
    // Open in the queue although its outcome reached the queue: you sent it back.
    if (mine.status === 'processed' && mine.written_back === 'yes' && it.sentBack) {
      Object.assign(mine, { status: 'sent_back', note: it.reply || mine.note, written_back: '', updated_at: now() });
      return { what: 'reopened', row: mine };
    }
    if (mine.status === 'sent_back' && it.reply && it.reply !== mine.note) {
      Object.assign(mine, { note: it.reply, updated_at: now() });
      return { what: 'updated', row: mine };
    }
    return { what: 'known', row: mine };
  }
  const link = it.link ? normaliseLink(it.link) : '';
  const twin = link ? rows.find((r) => r.link && normaliseLink(r.link) === link) : null;
  if (twin) {
    // The same link shared twice is one item; its queue entry is closed with the same outcome.
    twin.also = [twin.also, key].filter(Boolean).join(' ');
    const note = [it.note, it.reply].filter(Boolean).join(' | ');
    const fresh = note && !String(twin.note || '').includes(note);
    twin.note = addNote(twin.note, note);
    if (twin.status === 'processed') {
      if (fresh) Object.assign(twin, { status: 'sent_back', written_back: '' });
      else twin.written_back = 'pending';
    }
    twin.updated_at = now();
    return { what: 'merged', row: twin };
  }
  const row = {
    id: nextId(rows),
    saved_at: it.saved_at || now(),
    source: it.source || queue,
    link,
    text: it.text || '',
    note: [it.note, it.reply].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' | '),
    status: 'new',
    kind: '', verdict: '', next_step: '', result: '',
    queue, remote_id: String(it.remote_id), also: '', written_back: '', sent_to: '', updated_at: now(),
  };
  rows.push(row);
  return { what: 'added', row };
}

/** Add an item typed or pasted at the desk (no queue). The same link twice stays one row. */
export function addLocal(dataDir, { link = '', text = '', note = '' }) {
  return updateCaptures(dataDir, (rows) => {
    const r = applyRemote(rows, 'local', { remote_id: `l${Date.now().toString(36)}`, source: 'chat', link, text, note });
    if (r.what === 'added') r.row.remote_id = '';
    return r;
  });
}

/** Record the outcome locally. Returns the row, marked for write-back if it came from a queue. */
export function recordOutcome(dataDir, id, o) {
  if (!KINDS.includes(o.kind)) throw new Error(`--kind must be one of: ${KINDS.join(', ')}`);
  if (!String(o.verdict || '').trim()) throw new Error('--verdict is required: one or two plain sentences');
  if (!String(o.next_step || '').trim()) throw new Error('--next is required: the next step for you');
  return updateCaptures(dataDir, (rows) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error(`No item ${id}. Run "capture list" to see the ids.`);
    Object.assign(row, {
      status: 'processed', kind: o.kind, verdict: o.verdict.trim(), next_step: o.next_step.trim(),
      result: String(o.result || '').trim(), written_back: remotesOf(row).length ? 'pending' : '', updated_at: now(),
    });
    return { ...row };
  });
}

export function markWritten(dataDir, id) {
  updateCaptures(dataDir, (rows) => {
    const row = rows.find((r) => r.id === id);
    if (row && row.written_back === 'pending') row.written_back = 'yes';
  });
}

export function markSent(dataDir, id, to, link = '') {
  updateCaptures(dataDir, (rows) => {
    const row = rows.find((r) => r.id === id);
    if (row) Object.assign(row, { sent_to: to, sent_link: link || row.sent_link || '', updated_at: now() });
  });
}

/** Open items in working order: new first (oldest first), then sent back. */
export function openItems(rows) {
  const rank = { new: 0, sent_back: 1 };
  return rows.filter((r) => r.status in rank)
    .sort((a, b) => rank[a.status] - rank[b.status] || String(a.saved_at).localeCompare(String(b.saved_at)));
}
