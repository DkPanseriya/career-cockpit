// One search over applications, people, events and saved leads, read at search time: no index and no
// model, so a result is never out of date. Every word of the query must be in a record; a
// word found nowhere is treated as a misspelling and the nearest words the files do contain
// are tried instead ("Fernlict" finds Fernlicht). Reads stay confined: reports only inside
// reports/, plans, drafts and briefs only inside data/cockpit/.
import fs from 'node:fs';
import { readReport, readTracker } from './careerops-read.mjs';
import { readEvents } from './events.mjs';
import { LEAD_STAGES, leadTitle, readCaptureRows } from './leads.mjs';
import { readPeople } from './people.mjs';
import { readBriefText, readDraftText, readPlanText } from './store.mjs';

export const SEARCH_GROUPS = [['job', 'Applications'], ['person', 'People'], ['event', 'Events'], ['lead', 'Leads']];

const SPECIAL = { ß: 's', ı: 'i', ø: 'o', ł: 'l', æ: 'a', œ: 'o', đ: 'd', þ: 't', ð: 'd' };
const foldChar = (c) => {
  const low = c.toLowerCase();
  if (SPECIAL[low]) return SPECIAL[low];
  const base = low.normalize('NFD')[0];
  return base.length === 1 ? base : c;
};
/** Lower case without accents, one character for one, so an index here is an index in the original. */
export const fold = (s) => String(s ?? '').replace(/[^\x00-\x7f]/g, foldChar).toLowerCase();
const words = (q) => fold(q).split(/[^a-z0-9]+/).filter(Boolean);
const isWordChar = (c) => /[a-z0-9]/.test(c || '');

/** Every place `w` occurs. Two letters or fewer must be a whole word: "ai" is not in "email". */
function positions(text, w, max = Infinity) {
  const out = [];
  for (let i = text.indexOf(w); i >= 0 && out.length < max; i = text.indexOf(w, i + 1)) {
    if (w.length > 2 || (!isWordChar(text[i - 1]) && !isWordChar(text[i + w.length]))) out.push(i);
  }
  return out;
}
const has = (text, w) => positions(text, w, 1).length > 0;

// Spelling: sounds alike first (w and v, ph and f, German ue/oe/ae), then typing distance.
const sound = (w) => w.replace(/w/g, 'v').replace(/ph/g, 'f').replace(/([aou])e/g, '$1');
function distance(a, b, cap) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev2 = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

/** The words in the records closest to one found nowhere. Words under four letters are never guessed at. */
export function closestWords(word, vocabulary) {
  if (word.length < 4) return [];
  const cap = word.length >= 8 ? 2 : 1;
  const s = sound(word);
  let best = cap + 1;
  let hits = [];
  for (const [v, n] of vocabulary) {
    const d = distance(s, sound(v), cap);
    if (d > cap || d > best) continue;
    if (d < best) { best = d; hits = []; }
    hits.push([v, n]);
  }
  return hits.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v]) => v);
}

/** Records ready to search: { kind, ref, title, sub, text } plus their folded text. */
export const indexRecords = (records) => records.map((r) => ({ ...r, folded: fold(`${r.title || ''}\n${r.sub || ''}\n${r.text || ''}`), titleFolded: fold(r.title) }));

function vocabularyOf(records) {
  const seen = new Map();
  for (const r of records) for (const m of r.folded.matchAll(/[a-z][a-z0-9]{3,}/g)) seen.set(m[0], (seen.get(m[0]) || 0) + 1);
  return seen;
}

// The stretch of one line that shows the most query words, with where each hit sits.
function snippet(r, alts) {
  const whole = `${r.title || ''}\n${r.sub || ''}\n${r.text || ''}`;
  const head = `${r.title || ''}\n${r.sub || ''}\n`.length;
  const spots = alts.flatMap((alt, i) => alt.flatMap((w) => positions(r.folded, w, 40).map((at) => [at, i]))).sort((a, b) => a[0] - b[0]);
  const body = spots.filter(([p]) => p >= head);
  const pool = body.length ? body : spots;
  let best = pool[0]?.[0] ?? 0;
  let most = 0;
  for (const [at] of pool) {
    const end = r.folded.indexOf('\n', at);
    const stop = Math.min(at + 180, end < 0 ? Infinity : end);
    const n = new Set(pool.filter(([p]) => p >= at && p < stop).map(([, i]) => i)).size;
    if (n > most) { most = n; best = at; }
  }
  const lineStart = whole.lastIndexOf('\n', best) + 1;
  const lineEnd = whole.indexOf('\n', best);
  let from = Math.max(lineStart, best - 60);
  if (from > lineStart) { const sp = whole.indexOf(' ', from); if (sp > 0 && sp < best) from = sp + 1; }
  const to = Math.min(lineEnd < 0 ? whole.length : lineEnd, from + 180);
  const text = whole.slice(from, to).replace(/\*\*|`|\|/g, ' ').replace(/^[#>\-\s]+/, '').replace(/\s+/g, ' ').trim();
  const low = fold(text);
  const marks = alts.flatMap((alt) => alt.flatMap((w) => positions(low, w, 8).map((at) => [at, at + w.length]))).sort((a, b) => a[0] - b[0]);
  return { text, marks };
}

/**
 * Search prepared records. Returns { terms, corrected: { typed: [nearest] }, total,
 * groups: [{ id, label, total, items: [{ kind, ref, title, sub, status, score, snippet, marks }] }] }.
 */
export function searchRecords(records, q, { perGroup = 8 } = {}) {
  const typed = [...new Set(words(q))];
  const corrected = {};
  let vocab = null;
  const alts = typed.map((w) => {
    if (records.some((r) => has(r.folded, w))) return [w];
    vocab ||= vocabularyOf(records);
    const near = closestWords(w, vocab);
    if (near.length) corrected[w] = near;
    return near.length ? near : [w];
  });
  if (!alts.length) return { terms: [], corrected, total: 0, groups: [] };
  const groups = [];
  for (const [id, label] of SEARCH_GROUPS) {
    const hits = records.filter((r) => r.kind === id && alts.every((alt) => alt.some((w) => has(r.folded, w))))
      .map((r) => ({ r, inTitle: alts.filter((alt) => alt.some((w) => has(r.titleFolded, w))).length, n: alts.reduce((k, alt) => k + alt.reduce((m, w) => m + positions(r.folded, w, 50).length, 0), 0) }))
      .sort((a, b) => b.inTitle - a.inTitle || b.n - a.n);
    if (!hits.length) continue;
    groups.push({
      id, label, total: hits.length,
      items: hits.slice(0, perGroup).map(({ r }) => { const s = snippet(r, alts); return { kind: r.kind, ref: r.ref, title: r.title, sub: r.sub, status: r.status, score: r.score, snippet: s.text, marks: s.marks }; }),
    });
  }
  return { terms: alts.flat(), corrected, total: groups.reduce((n, g) => n + g.total, 0), groups };
}

const safe = (fn) => { try { return fn() || ''; } catch { return ''; } };
// Report text, kept while the file's size and time are unchanged: a search per keystroke must not
// read a thousand reports each time. The read itself still goes through readReport (confined).
const reportCache = new Map();
function reportText(dataRoot, p) {
  let sig = '';
  try { const st = fs.statSync(p); sig = `${st.size}:${st.mtimeMs}`; } catch { return ''; }
  const held = reportCache.get(p);
  if (held && held.sig === sig) return held.text;
  const text = safe(() => readReport({ dataRoot }, p));
  reportCache.set(p, { sig, text });
  return text;
}

/** Every searchable record of an install, read now. */
export function searchableRecords({ dataRoot }) {
  const out = [];
  for (const r of readTracker({ dataRoot }).rows) {
    const report = r.reportPath ? reportText(dataRoot, r.reportPath) : '';
    out.push({ kind: 'job', ref: r.num, title: `${r.company}: ${r.role}`, sub: [r.status, r.location, r.via && r.via !== '—' ? `via ${r.via}` : ''].filter(Boolean).join(' · '), status: r.status, score: r.score, text: [r.notes, report].join('\n') });
  }
  for (const p of readPeople({ dataRoot })) {
    const files = [p.plan ? safe(() => readPlanText(dataRoot, p.plan)) : '', safe(() => readDraftText(dataRoot, p.draft)), safe(() => readBriefText(dataRoot, p.brief))];
    out.push({ kind: 'person', ref: p.id, title: [p.name, p.company].filter(Boolean).join(', '), sub: [p.role, p.status].filter(Boolean).join(' · '), status: p.status, score: null, text: [p.why, p.next_step, p.link, p.notes, ...files].join('\n') });
  }
  for (const e of readEvents({ dataRoot })) {
    out.push({ kind: 'event', ref: e.id, title: e.name, sub: [e.type, e.city, e.date].filter(Boolean).join(' · '), status: e.status, score: e.score === '' ? null : Number(e.score), text: [e.venue, e.fee, e.entry, e.gives, e.score_why, e.notes, e.link].join('\n') });
  }
  for (const c of readCaptureRows({ dataRoot })) {
    const status = { new: LEAD_STAGES.new, sent_back: LEAD_STAGES.sent_back }[c.status] || 'Processed';
    out.push({ kind: 'lead', ref: c.id, title: leadTitle(c), sub: [c.kind, (c.saved_at || '').slice(0, 10), c.source].filter(Boolean).join(' · '), status, score: null, text: [c.note, c.text, c.verdict, c.next_step, c.result, c.link].join('\n') });
  }
  return indexRecords(out);
}

/** The search over an install, for the server and the command line. */
export const searchInstall = (ctx, q, opts) => searchRecords(searchableRecords(ctx), q, opts);
