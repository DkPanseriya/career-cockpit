// pull and done: moving items between the queues and captures.tsv.
import { applyRemote, markWritten, readCaptures, recordOutcome, remotesOf, updateCaptures } from './captures.mjs';

/** Write one row's outcome to every queue entry it came from. Returns the errors (empty = all written). */
export async function writeBackRow(dataDir, row, queues) {
  const errors = [];
  const o = { kind: row.kind, verdict: row.verdict, next_step: row.next_step, result: row.result };
  for (const [name, remoteId] of remotesOf(row)) {
    const q = queues[name];
    if (!q) { errors.push(`${name}: this queue is not connected any more, so ${row.id} cannot be marked there`); continue; }
    try { await q.writeBack(remoteId, o, row); } catch (e) { errors.push(`${name}: ${e.message}`); }
  }
  if (!errors.length) markWritten(dataDir, row.id);
  return errors;
}

/** Retry every outcome that has not reached its queue yet. */
export async function writeBackPending(dataDir, queues) {
  const out = { written: [], errors: [] };
  for (const row of readCaptures(dataDir).filter((r) => r.status === 'processed' && r.written_back === 'pending')) {
    const errors = await writeBackRow(dataDir, row, queues);
    if (errors.length) out.errors.push(...errors.map((e) => `${row.id} ${e}`)); else out.written.push(row.id);
  }
  return out;
}

/**
 * Copy open items from every connected queue into captures.tsv. Each item is its own
 * locked write, so a run stopped halfway keeps what it copied and the next run adds the rest.
 * `afterItem` is a test hook, called after each item is written.
 */
export async function pull(dataDir, queues, { afterItem } = {}) {
  const report = { added: [], reopened: [], merged: [], updated: [], written: [], errors: [] };
  const first = await writeBackPending(dataDir, queues);
  report.written.push(...first.written);
  report.errors.push(...first.errors);
  for (const q of Object.values(queues)) {
    let items;
    try { items = await q.list(); } catch (e) { report.errors.push(`${q.name}: ${e.message}`); continue; }
    items.sort((a, b) => String(a.saved_at).localeCompare(String(b.saved_at)));
    for (const it of items) {
      const r = updateCaptures(dataDir, (rows) => {
        const res = applyRemote(rows, q.name, it);
        return { what: res.what, id: res.row.id };
      });
      if (report[r.what]) report[r.what].push(r.id);
      if (afterItem) await afterItem(r);
    }
  }
  // A link shared twice gets the outcome already given for it.
  const again = await writeBackPending(dataDir, queues);
  report.written.push(...again.written);
  for (const e of again.errors) if (!report.errors.includes(e)) report.errors.push(e);
  report.written = [...new Set(report.written)];
  return report;
}

/** Record the outcome locally, then write it back. The local record stands even if the queue cannot be reached. */
export async function done(dataDir, id, outcome, queues) {
  const row = recordOutcome(dataDir, id, outcome);
  const errors = row.written_back === 'pending' ? await writeBackRow(dataDir, row, queues) : [];
  return { row: { ...row, written_back: row.written_back === 'pending' && !errors.length ? 'yes' : row.written_back }, errors };
}
