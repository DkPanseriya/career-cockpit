// What the page knows, and the one way it changes: a write, then a fresh read of everything.
import { api, toast } from './dom.js';

export const S = {
  data: null,        // GET /api/state
  health: null,      // GET /api/health
  sec: 'today',      // today | leads | board | people | events
  zone: 'do',        // Today's zone tab
  peopleView: '',    // a key of PEOPLE_VIEWS
  leadsView: '',     // a key of LEAD_VIEWS (leads.js)
  eventsView: '',
  eventsMode: 'list',
  month: '',         // YYYY-MM on the calendar
  pane: null,        // { kind: job|person|event|form, id }
  paneTab: 'draft',  // the person pane's file: draft | brief
  later: {},         // Today rows snoozed in this browser: { "job:5": "YYYY-MM-DD" (hidden until that day) }
  showAll: {},       // Today groups opened past their first rows
  why: {},           // Today groups whose explanation is open
  theme: 'auto',     // auto | light | dark (the rail's switch)
  density: 'roomy',  // roomy | compact
  effects: 'full',   // full | quiet | off: the moments a send or a good answer earns
  lists: {},         // per list: { q, facets: { key: [values] }, sort: { key, dir } }
  paneTabs: {},      // per kind of record: 'quick' | 'full'
  boardMode: 'jobs', // jobs | people
  board: { q: '', company: '', sort: 'score', reverse: false, days: 0 },
};

// Per browser and nothing more: the views, the calendar month, the pane's file and the
// snoozes survive a reload. Storage may be refused (a private window): then it is memory only.
const MEM_KEY = 'cockpit.ui.v1';
const KEPT = ['sec', 'zone', 'peopleView', 'leadsView', 'eventsView', 'eventsMode', 'month', 'paneTab', 'later', 'theme', 'density', 'effects', 'lists', 'paneTabs', 'boardMode', 'board'];
export function restoreMem() {
  let m = null;
  try { m = JSON.parse(localStorage.getItem(MEM_KEY) || 'null'); } catch { m = null; }
  if (!m || typeof m !== 'object') return;
  for (const k of KEPT) if (m[k] !== undefined && m[k] !== null && typeof m[k] === typeof S[k]) S[k] = m[k];
}
export function saveMem() {
  try { localStorage.setItem(MEM_KEY, JSON.stringify(Object.fromEntries(KEPT.map((k) => [k, S[k]])))); } catch { /* storage off: fine */ }
}
/** Snoozed until a day after `today`: hidden from Today. Past snoozes are dropped. */
export function snoozed(key, today) {
  const until = S.later[key];
  if (!until) return false;
  if (until <= today) { delete S.later[key]; return false; }
  return true;
}

// app.js fills these in, so views can ask for a redraw without importing app.js.
export const hooks = { render: () => {}, refreshPane: () => {}, compare: () => {} };

// A cheap signature of what the page shows, so a re-read that changed nothing redraws nothing.
const signature = (d) => JSON.stringify(d, (k, v) => (k === 'health' ? undefined : v));
let lastSig = '';

/** Read everything. Returns true when the data differs from the last read. */
export async function reload() {
  const prev = S.data;
  S.data = await api('GET', '/api/state');
  if (prev && !prev.setup && !S.data.setup) hooks.compare(prev, S.data);
  const sig = signature(S.data);
  const changed = sig !== lastSig;
  lastSig = sig;
  return changed;
}

/**
 * Run one write, then read everything again and redraw. Returns the write's answer, or null
 * when it failed (the message is shown; nothing is redrawn as if it had worked).
 */
export async function write(method, path, body, { quiet = false } = {}) {
  let res;
  try { res = await api(method, path, body); } catch (e) {
    if (!quiet) toast(e.message, { err: true });
    return null;
  }
  await refresh();
  return res;
}

export async function refresh({ pane = true, ifChanged = false } = {}) {
  let changed;
  try { changed = await reload(); } catch (e) { toast(`Could not read the data again: ${e.message}`, { err: true }); return; }
  if (ifChanged && !changed) return;
  hooks.render();
  if (pane) hooks.refreshPane({ onlyIfChanged: ifChanged });
}

/** Do now items of one kind (the rail badge of a section). */
export const doCount = (kind) => (S.data?.todayView?.zones?.[0]?.items || []).filter((i) => (!kind || i.kind === kind) && !snoozed(`${i.kind}:${i.ref}`, S.data.today)).length;

/** The Today item for a record: its zone, verb and why. */
export function itemFor(kind, ref) {
  for (const z of S.data?.todayView?.zones || []) {
    const i = z.items.find((x) => x.kind === kind && String(x.ref) === String(ref));
    if (i) return i;
  }
  return null;
}

/** Theme and density on <html> (theme-boot.js sets them before paint; this keeps them in step). */
export function applyLook() {
  const h = document.documentElement;
  if (S.theme === 'light' || S.theme === 'dark') h.setAttribute('data-theme', S.theme); else h.removeAttribute('data-theme');
  if (S.density === 'compact') h.setAttribute('data-density', 'compact'); else h.removeAttribute('data-density');
}
/** The settings of one list (People, Events), created on first use. */
export function listState(name) {
  S.lists[name] ||= { q: '', facets: {}, sort: { key: '', dir: 1 } };
  return S.lists[name];
}
