// Read-only derivations and small writes the lists, the people board and the panes need:
// a company's plain name, what else sits at a company, how far the people side got, the
// people board's columns and moves, files a plan step names, and deleting an event.
import fs from 'node:fs';
import path from 'node:path';
import { readEvents } from './events.mjs';
import { closePerson, decidePerson, followedUp, markSent, readPeople, updatePerson } from './people.mjs';
import { cockpitDir, datedNotes, isInside, updateRows } from './store.mjs';
import { readTracker } from './careerops-read.mjs';

// ------------------------------------------------------------------ companies by plain name

const LEGAL = /\b(gmbh|ag|se|kg|kgaa|ug|mbh|ltd|limited|inc|incorporated|llc|plc|bv|nv|sa|sarl|sas|oy|ab|as|aps|co|corp|corporation|company|holding|group)\b\.?/g;
/** A company's plain name: lower case, no accents, legal suffixes and punctuation dropped. */
export function plainCompany(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * What else is at a company, by plain name (no companies database): other applications, the
 * people, and the events that name the company in their name or what they give.
 * `except` = "job:5" or "person:P1" (the record asking). Returns { company, jobs, people, events }.
 */
export function alsoAtCompany(ctx, company, except = '') {
  const key = plainCompany(company);
  if (!key) return { company: '', jobs: [], people: [], events: [] };
  const jobs = readTracker(ctx).rows.filter((r) => plainCompany(r.company) === key && `job:${r.num}` !== except)
    .map((r) => ({ kind: 'job', id: r.num, title: `${r.company}: ${r.role}`, status: r.status }));
  const people = readPeople(ctx).filter((p) => plainCompany(p.company) === key && `person:${p.id}` !== except)
    .map((p) => ({ kind: 'person', id: p.id, title: [p.name, p.role].filter(Boolean).join(', '), status: p.status }));
  const events = readEvents(ctx).filter((e) => plainCompany(`${e.name} ${e.gives}`).includes(key) && `event:${e.id}` !== except)
    .map((e) => ({ kind: 'event', id: e.id, title: e.name, status: e.status }));
  return { company, jobs, people, events };
}

// ------------------------------------------------------------------ the people side, reached

const ROAD = ['Identified', 'Drafted', 'In process', 'Replied', 'Conversation', 'Meeting'];
/**
 * How far the people side got: written to, replied, talking, met. A person counts at every
 * stage they reached, also when they ended later (a dated "status X", "sent", "replied" note
 * shows a stage passed). Returns [{ id, label, n }].
 */
export function peopleReached(people) {
  const stage = (p) => {
    let at = ROAD.indexOf(p.status);
    for (const n of datedNotes(p.notes)) {
      const t = n.text.toLowerCase();
      if (/^(sent|started|followed up)/.test(t)) at = Math.max(at, 2);
      if (/^replied/.test(t)) at = Math.max(at, 3);
      const m = /^status (.+)$/.exec(n.text);
      if (m) at = Math.max(at, ROAD.indexOf(m[1].trim()));
    }
    return at;
  };
  const at = people.map(stage);
  return [
    { id: 'written', label: 'Written to', n: at.filter((x) => x >= 2).length },
    { id: 'replied', label: 'Replied', n: at.filter((x) => x >= 3).length },
    { id: 'talking', label: 'Talking', n: at.filter((x) => x >= 4).length },
    { id: 'met', label: 'Met', n: at.filter((x) => x >= 5).length },
  ];
}

// ------------------------------------------------------------------ the people board

export const PEOPLE_COLUMNS = [
  { id: 'ready', label: 'Ready', statuses: ['Identified', 'Drafted'] },
  { id: 'sent', label: 'Sent', statuses: ['In process'] },
  { id: 'talking', label: 'Talking', statuses: ['Replied', 'Conversation'] },
  { id: 'wins', label: 'Wins', statuses: ['Meeting'] },
  { id: 'dormant', label: 'Dormant', statuses: ['Dormant', 'Closed', 'Skipped'] },
];
export const peopleColumnOf = (status) => PEOPLE_COLUMNS.find((c) => c.statuses.includes(status))?.id || 'ready';

/**
 * A person dragged to another column of the people board. To Sent: from Ready it is Mark sent
 * (In process, a first message counted); from Dormant it is a follow-up (back In process, one
 * follow-up counted). To Talking: Replied. To Wins: Meeting. To Dormant: closed, no reply.
 * To Ready: back to Drafted. Returns the row after.
 */
export function movePerson(ctx, id, to, today) {
  const p = readPeople(ctx).find((x) => x.id === id);
  if (!p) throw Object.assign(new Error(`No person ${id}`), { code: 'not-found' });
  const from = peopleColumnOf(p.status);
  if (!PEOPLE_COLUMNS.some((c) => c.id === to)) throw new Error(`to must be one of ${PEOPLE_COLUMNS.map((c) => c.id).join(', ')}`);
  if (from === to) return p;
  if (to === 'sent') {
    if (from === 'ready') return markSent(ctx, id, today);
    const after = followedUp(ctx, id, today);
    return after.status === 'In process' ? after : updatePerson(ctx, id, { status: 'In process' }, today);
  }
  if (to === 'talking') return updatePerson(ctx, id, { status: 'Replied' }, today);
  if (to === 'wins') return updatePerson(ctx, id, { status: 'Meeting' }, today);
  if (to === 'dormant') return closePerson(ctx, id, 'No reply', today);
  return updatePerson(ctx, id, { status: 'Drafted' }, today);
}
export { decidePerson };

// ------------------------------------------------------------------ files a plan step names

const TEXT_FILE = /\.(md|txt|markdown)$/i;
/**
 * A file a plan step names ("cv.pdf", "drafts/P1-note.md"), looked up inside data/cockpit/ only.
 * Returns { name, path, exists, readable } where readable means a text file the pane can show.
 */
export function stepFile(dataRoot, name) {
  const n = String(name || '').trim().replace(/\\/g, '/');
  const dir = cockpitDir(dataRoot);
  const file = path.resolve(dir, n);
  if (!n || path.isAbsolute(n) || /^[a-z]:/i.test(n) || !isInside(dir, file)) return { name: n, path: '', exists: false, readable: false, outside: true };
  let exists = false;
  try { exists = fs.statSync(file).isFile(); } catch { exists = false; }
  return { name: n, path: n, exists, readable: exists && TEXT_FILE.test(n) };
}
/** The text of a file inside data/cockpit/ (text files only, at most 200 kB). Throws 'outside' or 'not-found'. */
export function readCockpitFile(dataRoot, rel) {
  const f = stepFile(dataRoot, rel);
  if (f.outside) throw Object.assign(new Error(`"${rel}" is not inside the cockpit's folder`), { code: 'outside' });
  if (!f.exists) throw Object.assign(new Error(`No file ${rel}`), { code: 'not-found' });
  if (!f.readable) throw new Error(`${rel} is not a text file the page can show`);
  const file = path.resolve(cockpitDir(dataRoot), f.path);
  if (fs.statSync(file).size > 200_000) throw new Error(`${rel} is over 200 kB`);
  return fs.readFileSync(file, 'utf8');
}

// ------------------------------------------------------------------ events

/** Remove an event row. Returns the row removed (undo puts it back). */
export function deleteEvent({ dataRoot }, id) {
  return updateRows(dataRoot, 'events', (rows) => {
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw Object.assign(new Error(`No event ${id}`), { code: 'not-found' });
    return rows.splice(i, 1)[0];
  });
}
