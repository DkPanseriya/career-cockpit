// The page: rail, the strip along the top, the four sections, the setup screen, keys.
import { $, api, clear, closePop, el, field, popover, toast } from './dom.js';
import { S, applyLook, doCount, hooks, refresh, reload, restoreMem, saveMem, write } from './state.js';
import { goodNews, moment } from './reward.js';
import { plural } from './text.js';
import { brandMark, icon } from './icons.js';
import { renderStrip as drawStrip } from './strip.js';
import { renderToday } from './today.js';
import { renderBoard } from './board.js';
import { renderPeople } from './people.js';
import { renderLeads, leadsDo } from './leads.js';
import { renderEvents } from './events.js';
import { redock, refreshPane } from './pane.js';
import { installKeys, keyList } from './keys.js';
import { openSearch, searchOpen } from './search.js';

const SECTIONS = [
  { id: 'today', label: 'Today', kind: '', icon: 'today' },
  // Leads come right after Today: they are the inbound end of everything below (the posts and links
  // behind the people, events and jobs), and what to process is a Today-sized question.
  { id: 'leads', label: 'Leads', kind: 'lead', icon: 'lead' },
  { id: 'board', label: 'Board', kind: 'job', icon: 'board' },
  { id: 'people', label: 'People', kind: 'person', icon: 'people' },
  { id: 'events', label: 'Events', kind: 'event', icon: 'events' },
];

function go(sec) {
  if (!SECTIONS.some((s) => s.id === sec)) sec = 'today';
  S.sec = sec;
  redock();
  saveMem();
  if (location.hash.slice(1) !== sec) history.replaceState(null, '', `#${sec}`);
  render();
  $('#view').focus({ preventScroll: true });
}

function renderRail() {
  const rail = clear($('#rail'));
  rail.append(el('div', { class: 'brand' }, brandMark(), el('span', {}, 'Cockpit')));
  const nav = el('div', { class: 'navs' });
  for (const s of SECTIONS) {
    const n = S.data && !S.data.setup ? (s.id === 'leads' ? leadsDo() : doCount(s.kind)) : 0;
    nav.append(el('button', {
      class: `nav ${S.sec === s.id ? 'on' : ''}`, 'aria-current': S.sec === s.id ? 'page' : null, onclick: () => go(s.id),
    }, icon(s.icon), el('span', { class: 'nl' }, s.label), n ? el('span', { class: 'ct do', title: `${n} your move` }, String(n)) : null));
  }
  rail.append(nav);
  rail.append(el('div', { class: 'tools' },
    el('button', { class: 'nav tool', id: 'searchBtn', type: 'button', onclick: () => openSearch(), title: 'Search everything (Ctrl K or /)' }, icon('search'), el('span', { class: 'nl' }, 'Search'), el('kbd', { class: 'kb' }, 'Ctrl K')),
    el('button', { class: 'nav tool', id: 'keysBtn', type: 'button', onclick: (e) => keyList(e.currentTarget), title: 'Keys (?)' }, icon('keys'), el('span', { class: 'nl' }, 'Keys'), el('kbd', { class: 'kb' }, '?')),
    el('button', { class: 'nav tool', id: 'displayBtn', type: 'button', onclick: (e) => displayMenu(e.currentTarget), title: 'Theme, density and effects' }, icon('display'), el('span', { class: 'nl' }, 'Display'))));
  const co = S.data?.careerOps;
  if (co) rail.append(el('div', { class: 'foot', title: co.folder }, el('span', { class: 'fl' }, 'Reading'), el('span', { class: 'fv' }, `career-ops ${co.version || ''}`.trim())));
}

// ---------------------------------------------------------------- display

/** Theme, density and effects, kept in this browser. Reduced motion in the system still wins. */
function displayMenu(btn) {
  const seg = (label, key, options) => el('div', { class: 'drow' }, el('span', { class: 'dl' }, label),
    el('div', { class: 'seg sm', role: 'group', 'aria-label': label }, options.map(([v, l]) => el('button', {
      type: 'button', class: S[key] === v ? 'on' : '', 'aria-pressed': String(S[key] === v), dataset: { set: `${key}:${v}` },
      onclick: () => { S[key] = v; applyLook(); saveMem(); closePop(); render(); displayMenu($('#displayBtn')); },
    }, l))));
  popover(btn, el('div', { class: 'display' }, el('h3', {}, 'Display'),
    seg('Theme', 'theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]),
    seg('Density', 'density', [['roomy', 'Roomy'], ['compact', 'Compact']]),
    seg('Effects', 'effects', [['full', 'Full'], ['quiet', 'Quiet'], ['off', 'Off']]),
    el('p', { class: 'mute small' }, 'Effects are the moments a send or a good answer earns. Quiet keeps them to a still line; Off shows none. Reduced motion in your system always wins.')));
}

// ---------------------------------------------------------------- strip

function healthLines(h) {
  if (!h) return [el('p', { class: 'mute' }, 'Checking career-ops. This runs its doctor and a dry-run status write.')];
  const line = (name, part) => el('div', { class: 'hline' }, el('span', { class: `dot ${part.warn ? 'warn' : part.ok ? 'ok' : 'bad'}`, 'aria-hidden': 'true' }), el('b', {}, name), el('span', { class: 'dim' }, part.why || ''));
  return [
    h.version ? el('p', { class: 'dim' }, `career-ops ${h.version}. Cockpit is tested with 1.41.0.`) : null,
    line('doctor.mjs', h.doctor), line('States', h.states), line('Status writes', h.write),
  ];
}
async function checkHealth(fresh = false) {
  try { S.health = await api('GET', `/api/health${fresh ? '?fresh=1' : ''}`); } catch (e) { S.health = { ok: false, doctor: { ok: false, why: e.message }, states: { ok: false, why: '' }, write: { ok: false, why: '' } }; }
  if (S.data?.setup) render(); else renderStrip();
}
function openHealth(btn) {
  const body = el('div', { class: 'health' }, el('h3', {}, 'career-ops health'), ...healthLines(S.health),
    el('div', { class: 'row' }, el('button', { class: 'ib', onclick: async (e) => { e.target.disabled = true; await checkHealth(true); closePop(); openHealth($('#healthBtn')); } }, 'Check again')));
  popover(btn, body);
}
function openInbox(btn) {
  const input = el('textarea', { rows: 3, placeholder: 'evaluate https://...', maxlength: 500 });
  const n = S.data?.inboxPending || 0;
  popover(btn, el('form', {
    class: 'inboxform',
    onsubmit: async (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const res = await write('POST', '/api/inbox', { text });
      if (res) { closePop(); toast(res.already ? 'Already in career-ops\' inbox' : 'Queued for career-ops\' next session'); }
    },
  }, el('h3', {}, 'career-ops\' inbox'),
  el('p', { class: 'dim' }, n ? `${plural(n, 'request')} waiting. career-ops works through them in its next session.` : 'Nothing waiting. A request here is read in career-ops\' next session.'),
  field('Request', input), el('div', { class: 'row' }, el('button', { class: 'ib pri', type: 'submit' }, 'Queue it'))));
}

function renderStrip() { drawStrip({ inbox: openInbox, health: openHealth }); }

// ---------------------------------------------------------------- setup

function renderSetup(view) {
  const s = S.data.setup;
  view.append(el('div', { class: 'setup' },
    el('div', { class: 'setup-main' },
      el('header', { class: 'page' }, el('div', {}, el('h1', {}, 'Connect career-ops'), el('div', { class: 'sub' }, 'Cockpit runs beside a career-ops install and needs to know where it is.'))),
      el('ol', { class: 'setup-steps' },
        el('li', {}, el('b', {}, 'Point it at the folder. '), s.how),
        el('li', {}, el('b', {}, 'Start it again, '), 'or press Check again once the folder is set.')),
      s.folder ? el('p', { class: 'dim' }, 'Folder tried: ', el('code', {}, s.folder)) : null,
      el('h2', {}, 'What career-ops said'),
      el('pre', { class: 'said' }, s.reason || 'Nothing.'),
      el('div', { class: 'row' }, el('button', { class: 'ib pri', onclick: () => location.reload() }, 'Check again'))),
    el('div', { class: 'setup-aside' },
      el('aside', { class: 'setup-side' }, el('h2', {}, 'Health'), ...healthLines(S.health),
        el('p', { class: 'mute' }, "Cockpit reads career-ops' files and changes them only through its own scripts.")),
      el('aside', { class: 'setup-side' }, el('h2', {}, 'Once it is connected'),
        el('ul', { class: 'setup-list' },
          el('li', {}, icon('today'), el('span', {}, el('b', {}, 'Today: '), 'what is your move, in the order it pays off, and the next two weeks.')),
          el('li', {}, icon('board'), el('span', {}, el('b', {}, 'Board: '), 'every application by career-ops’ states. Drag a card to change its status.')),
          el('li', {}, icon('people'), el('span', {}, el('b', {}, 'People: '), 'who to write to, whose move it is, and step plans you tick off.')),
          el('li', {}, icon('events'), el('span', {}, el('b', {}, 'Events: '), 'hackathons, meetups and fairs, scored, with their deadlines.')))))));
}

// ---------------------------------------------------------------- render

function render() {
  // A redraw keeps the user's place: the row (or control) that had focus gets it back.
  const active = document.activeElement;
  const view0 = $('#view');
  const keep = active && view0.contains(active) ? active.closest('[data-key]')?.dataset.key || '' : '';
  const scroll = view0.scrollTop;
  renderRail();
  renderStrip();
  const view = clear($('#view'));
  queueMicrotask(() => {
    if (!keep) return;
    const again = view.querySelector(`[data-key="${CSS.escape(keep)}"]`);
    if (again) { view.scrollTop = scroll; again.focus({ preventScroll: true }); }
  });
  view.className = 'view';
  if (!S.data) { view.append(el('p', { class: 'loading' }, 'Loading')); return; }
  if (S.data.setup) { renderSetup(view); return; }
  if (S.data.statesWarning) view.append(el('p', { class: 'warnline' }, S.data.statesWarning));
  ({ today: renderToday, leads: renderLeads, board: renderBoard, people: renderPeople, events: renderEvents })[S.sec](view);
}
// Never replace the DOM between a pointer-down and its click: a redraw then would swallow the
// click. A redraw asked for meanwhile waits until the click has been handled.
let pressing = false;
let pending = false;
const release = () => setTimeout(() => { pressing = false; if (pending) { pending = false; render(); } }, 0);
document.addEventListener('pointerdown', () => { pressing = true; }, true);
for (const t of ['pointerup', 'pointercancel', 'dragend']) document.addEventListener(t, release, true);
addEventListener('blur', release);
hooks.render = () => { if (pressing) { pending = true; return; } render(); };
hooks.refreshPane = (o) => refreshPane(o);
// Good news between two reads (a reply, an interview, an offer, every 50th send) gets its moment after the redraw.
hooks.compare = (prev, next) => { const g = goodNews(prev, next); if (g) setTimeout(() => moment(...g), 60); };

installKeys();
addEventListener('hashchange', () => go(location.hash.slice(1)));
// The files are read again on coming back to the window and every 30 seconds (a Claude Code
// session or career-ops may have written them). Not while the page is hidden, a field has
// focus, a popover, the search or a form is open, or a click is under way; the open pane is
// rebuilt only when its record changed, so a half-typed note survives.
const busy = () => document.hidden || pressing || searchOpen() || !!document.querySelector('.pop')
  || S.pane?.kind === 'form' || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
const reread = () => { if (S.data && !S.data.setup && !busy()) refresh({ pane: true, ifChanged: true }); };
addEventListener('focus', reread);
setInterval(reread, 30_000);

async function boot() {
  $('#view').setAttribute('tabindex', '-1');
  restoreMem();
  applyLook();
  // The address wins; else the section last open in this browser.
  if (SECTIONS.some((s) => s.id === location.hash.slice(1))) S.sec = location.hash.slice(1);
  else if (!SECTIONS.some((s) => s.id === S.sec)) S.sec = 'today';
  if (location.hash.slice(1) !== S.sec) history.replaceState(null, '', `#${S.sec}`);
  try { await reload(); } catch (e) {
    clear($('#view')).append(el('p', { class: 'warnline' }, `Could not load: ${e.message}`));
    return;
  }
  render();
  checkHealth();
}
boot();
