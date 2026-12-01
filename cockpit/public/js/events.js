// Events: a list or a month calendar. Views by zone (Register, Going, Watching, Past) and by
// time (Best upside, Next 30 days, Later, No fixed date, Archived); search, facets, sort,
// selection with archive, restore and status changes.
import { dayCell, el, empty, scoreChip } from './dom.js';
import { S, itemFor, listState, saveMem } from './state.js';
import { openPane, openForm } from './pane.js';
import { openEventForm } from './forms.js';
import { viewBar, ZONE_ORDER, zoneName } from './people.js';
import { MONTHS, addDays, daysBetween, shortDate } from './text.js';
import { icon } from './icons.js';
import { filterRows, listToolbar, selectCell, selectionBar, selected, sortHead, sortRows } from './lists.js';

// Status and kind classes come from fixed lists, never from file text.
const ST_CLASS = { Registered: 'st-registered', Going: 'st-going', Attended: 'st-attended', Skipped: 'st-skipped', Archived: 'st-archived' };
const stClass = (s) => ST_CLASS[s] || '';
const TYPES = ['hackathon', 'meetup', 'conference', 'job fair', 'expo', 'programme', 'competition', 'other'];
const typeClass = (t) => (TYPES.includes(t) ? `ty-${TYPES.indexOf(t)}` : 'ty-7');
const weekday = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
function when(e, today) {
  if (!e.date) return el('span', { class: 'mute' }, 'No fixed date');
  const n = daysBetween(today, e.date);
  const end = e.end_date && e.end_date !== e.date ? ` to ${shortDate(e.end_date, today)}` : '';
  const rel = n > 0 ? `in ${n} days` : n === 0 ? 'today' : `${-n} days ago`;
  return el('div', { class: 'cell2' }, el('div', {}, `${weekday(e.date)} ${shortDate(e.date, today)}`),
    el('div', { class: 's' }, end ? `${end.trim()}, ${rel}` : rel));
}

const ENDED = ['Attended', 'Skipped', 'Archived'];
const over = (e, today) => ENDED.includes(e.status) || ((e.end_date || e.date) && (e.end_date || e.date) < today);
export const EVENT_VIEWS = [
  { k: 'register', z: 'do', n: 'Register', tip: 'Registration closes within two weeks and it scored 6 or more, or is not scored yet' },
  { k: 'going', z: 'wait', n: 'Going', tip: 'Registered or going, not over yet' },
  { k: 'watching', z: 'back', n: 'Watching', tip: 'Not decided yet' },
  { k: 'past', z: 'arch', n: 'Past and archived', tip: 'Over, attended, skipped or archived' },
];
// Views by time and upside, beside the zones.
const TIME_VIEWS = [
  { k: 'best', n: 'Best upside', tip: 'Scored 7 or more, not over, highest first', test: (e, t) => Number(e.score) >= 7 && !over(e, t) },
  { k: 'soon', n: 'Next 30 days', tip: 'Starts within 30 days', test: (e, t) => !over(e, t) && !!e.date && e.date >= t && e.date <= addDays(t, 30) },
  { k: 'later', n: 'Later', tip: 'Starts more than 30 days out', test: (e, t) => !over(e, t) && !!e.date && e.date > addDays(t, 30) },
  { k: 'nodate', n: 'No fixed date', tip: 'No start date recorded', test: (e) => !e.date && !ENDED.includes(e.status) },
  { k: 'archived', n: 'Archived', tip: 'Archived by you', test: (e) => e.status === 'Archived' },
];
const BY_ZONE = { do: 'register', wait: 'going', back: 'watching', arch: 'past' };
const EMPTY_VIEW = {
  register: 'No registration closes soon for an event worth it.', going: 'Nothing registered yet.',
  watching: 'Nothing to watch.', past: 'No past events yet.', best: 'No event scored 7 or more ahead.', soon: 'Nothing in the next 30 days.',
  later: 'Nothing further out.', nodate: 'Every event has a date.', archived: 'Nothing archived.',
};
const eventView = (e) => BY_ZONE[itemFor('event', e.id)?.zone] || 'watching';
const band = (e) => { const n = Number.parseFloat(e.score); return !Number.isFinite(n) ? 'Not scored' : n >= 7 ? '7 to 10' : n >= 5 ? '5 to 6' : '1 to 4'; };
const FACETS = [
  { key: 'type', label: 'Type', of: (e) => e.type || 'other', order: TYPES },
  { key: 'entry', label: 'Entry', of: (e) => e.entry || 'not stated' },
  { key: 'band', label: 'Score', of: band, order: ['7 to 10', '5 to 6', '1 to 4', 'Not scored'] },
  { key: 'city', label: 'City', of: (e) => e.city || '' },
  { key: 'status', label: 'Status', of: (e) => e.status, order: ['Watching', 'Registered', 'Going', 'Attended', 'Skipped', 'Archived'] },
];
const BULK = [
  { action: 'archive', label: 'Archive' },
  { action: 'restore', label: 'Restore to Watching' },
  { action: 'status:Registered', label: 'Set status Registered' },
  { action: 'status:Skipped', label: 'Set status Skipped' },
];

function modeToggle(view) {
  const b = (k, label) => el('button', { class: S.eventsMode === k ? 'on' : '', 'aria-pressed': String(S.eventsMode === k), onclick: () => { S.eventsMode = k; saveMem(); view.replaceChildren(); renderEvents(view); } }, label);
  return el('div', { class: 'seg', role: 'group', 'aria-label': 'List or calendar' }, b('list', 'List'), b('cal', 'Calendar'));
}

function table(rows, today, { due = false, grouped = false, redraw }) {
  const open = (e) => openPane('event', e.id);
  const cols = [
    { key: 'sel', label: '', w: '40px' },
    { key: 'score', label: 'Score', w: '68px', get: (e) => (Number.isFinite(Number.parseFloat(e.score)) ? -Number.parseFloat(e.score) : null) },
    { key: 'name', label: 'Event', w: '23%', get: (e) => e.name.toLowerCase() },
    { key: 'date', label: 'When', w: '13%', get: (e) => e.date || null },
    { key: 'city', label: 'Where', w: '13%', get: (e) => (e.city || '').toLowerCase() },
    { key: 'fee', label: 'Fee and entry', w: '12%', cls: 'opt' },
    { key: 'closes', label: 'Closes', w: '10%', get: (e) => e.deadline || null },
    { key: 'status', label: 'Status', w: '10%', get: (e) => e.status },
    { key: 'gives', label: 'Gives', w: '15%', cls: 'opt' },
  ];
  const sorted = sortRows('events', rows, cols);
  const keys = sorted.map((e) => `event:${e.id}`);
  const sel = selected('events');
  return [selectionBar('events', keys, BULK, redraw), el('table', { class: 't wide' },
    el('colgroup', {}, cols.map((c) => { const col = el('col', { class: c.cls || null }); col.style.width = c.w; return col; })),
    el('thead', {}, el('tr', {}, cols.map((c) => (c.key === 'sel' ? el('th', { scope: 'col', class: 'selc' }, el('span', { class: 'offscreen' }, 'Select')) : sortHead('events', c, redraw))))),
    el('tbody', {}, sorted.flatMap((e, n) => [grouped && !listState('events').sort?.key && (n === 0 || sorted[n - 1].zone !== e.zone)
      ? el('tr', { class: `grp z-${e.zone}` }, el('td', { colspan: String(cols.length) }, zoneName(e.zone), el('span', { class: 'ct' }, String(rows.filter((x) => x.zone === e.zone).length))))
      : null, el('tr', {
      class: `r ${S.pane?.kind === 'event' && S.pane.id === e.id ? 'on' : ''} ${sel.has(`event:${e.id}`) ? 'sel' : ''}`, tabindex: '0', dataset: { key: `event:${e.id}` },
      onclick: () => open(e), onkeydown: (k) => { if (k.key === 'Enter') open(e); },
    },
    selectCell('events', `event:${e.id}`, keys, redraw),
    el('td', {}, scoreChip(e.score, 10)),
    el('td', {}, el('div', { class: 'cell2' }, el('div', { class: 'strong', title: e.name }, e.name), el('div', { class: 's' }, el('i', { class: `tydot ${typeClass(e.type)}`, 'aria-hidden': 'true' }), [e.type, /^unverified/i.test(e.verified || '') ? 'not checked yet' : ''].filter(Boolean).join(', ') || '·'))),
    el('td', {}, when(e, today)),
    el('td', {}, el('div', { class: 'cell2' }, el('div', {}, e.city || '·'), el('div', { class: 's', title: e.venue || '' }, e.venue || ''))),
    el('td', { class: 'opt' }, el('div', { class: 'cell2' }, el('div', {}, e.fee || '·'), el('div', { class: 's' }, e.entry || ''))),
    el('td', {}, e.deadline ? dayCell(e.deadline, today, { due: due || e.zone === 'do' }) : el('span', { class: 'mute' }, '·')),
    el('td', {}, el('span', { class: `pill ${stClass(e.status)}` }, e.status)),
    el('td', { class: 'opt' }, el('div', { class: 'clamp2 dim', title: e.gives || '' }, e.gives || '·')))]))),
  ];
}

/** The calendar's legend: one colour per kind of event, and the dashed "registration closes". */
function legend(rows) {
  const kinds = TYPES.filter((t) => rows.some((e) => (e.type || 'other') === t));
  return el('div', { class: 'callegend', 'aria-label': 'Legend' },
    kinds.map((t) => el('span', { class: 'lg' }, el('i', { class: `tydot ${typeClass(t)}`, 'aria-hidden': 'true' }), t)),
    el('span', { class: 'lg' }, el('i', { class: 'lgdl', 'aria-hidden': 'true' }), 'registration closes'),
    el('span', { class: 'lg' }, el('i', { class: 'lgreg', 'aria-hidden': 'true' }), 'registered or going'));
}

function calendar(rows, today, view) {
  const month = /^\d{4}-\d{2}$/.test(S.month) ? S.month : today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const shift = (n) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const goMonth = (mo) => { S.month = mo; saveMem(); view.replaceChildren(); renderEvents(view); };
  const live = rows.filter((e) => !['Archived', 'Skipped'].includes(e.status));
  const undated = live.filter((e) => !e.date && !e.deadline).length;
  const nav = el('div', { class: 'calnav' },
    el('button', { class: 'ib', onclick: () => goMonth(shift(-1)), 'aria-label': 'Previous month' }, 'Previous'),
    el('h2', {}, `${MONTHS[m - 1]} ${y}`),
    el('button', { class: 'ib', onclick: () => goMonth(shift(1)), 'aria-label': 'Next month' }, 'Next'),
    el('button', { class: 'ib', onclick: () => goMonth(today.slice(0, 7)) }, 'This month'),
    undated ? el('span', { class: 'mute' }, `${undated} without a date: see the list`) : null);
  const grid = el('div', { class: 'calgrid', role: 'grid' });
  for (const w of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) grid.append(el('div', { class: 'calhead', role: 'columnheader' }, w));
  const cells = Math.ceil((lead + days) / 7) * 7;
  for (let i = 0; i < cells; i++) {
    const day = i - lead + 1;
    if (day < 1 || day > days) { grid.append(el('div', { class: 'calcell out' })); continue; }
    const iso = `${month}-${String(day).padStart(2, '0')}`;
    const cell = el('div', { class: `calcell ${iso === today ? 'today' : ''} ${iso < today ? 'past' : ''}`, role: 'gridcell' }, el('div', { class: 'calday' }, String(day)));
    for (const e of live.filter((x) => x.deadline === iso)) cell.append(el('button', { class: 'evchip dl', title: `Registration closes: ${e.name}`, onclick: () => openPane('event', e.id) }, `Closes: ${e.name}`));
    for (const e of live.filter((x) => x.date && x.date <= iso && (x.end_date || x.date) >= iso)) cell.append(el('button', { class: `evchip ${stClass(e.status)} ${typeClass(e.type)}`, title: `${e.name}, ${e.type || 'event'}, ${e.city || ''}`, onclick: () => openPane('event', e.id) }, e.name));
    grid.append(cell);
  }
  return el('div', {}, nav, el('div', { class: 'calwrap' }, grid));
}

export function renderEvents(view) {
  const d = S.data;
  const redraw = ({ keepFocus } = {}) => {
    view.replaceChildren(); renderEvents(view);
    if (keepFocus) { const i = view.querySelector(`[data-focus="${keepFocus}"]`); if (i) { i.focus(); i.setSelectionRange?.(i.value.length, i.value.length); } }
  };
  const all = d.events.map((e) => ({ ...e, v: eventView(e), zone: itemFor('event', e.id)?.zone || 'back' }));
  const counts = {};
  for (const e of all) counts[e.v] = (counts[e.v] || 0) + 1;
  for (const t of TIME_VIEWS) counts[t.k] = all.filter((e) => t.test(e, d.today)).length;
  const known = [...EVENT_VIEWS.map((v) => v.k), ...TIME_VIEWS.map((v) => v.k), 'all'];
  if (!known.includes(S.eventsView)) S.eventsView = 'all';
  view.append(el('header', { class: 'page' },
    el('div', { class: 'ptitle' }, el('h1', {}, 'Events'), el('p', { class: 'sub' }, `Hackathons, meetups, fairs and programmes worth your time. ${counts.register || 0} to register for, ${counts.going || 0} you are going to, ${counts.best || 0} with the best upside.`)),
    el('div', { class: 'hacts' }, d.events.length ? modeToggle(view) : null, el('button', { class: 'ib', onclick: () => openForm('event', openEventForm) }, icon('plus'), 'Add event'))));
  if (!d.events.length) { view.append(empty('No events yet. Run /cockpit:events in Claude Code, or add one here.')); return; }
  if (S.eventsMode === 'cal') {
    const body = el('div', { class: 'scroll' }, calendar(d.events, d.today, view), legend(d.events.filter((e) => !['Archived', 'Skipped'].includes(e.status))));
    view.append(body);
    return;
  }
  const pick = (k) => { S.eventsView = k; saveMem(); redraw(); };
  view.append(viewBar(EVENT_VIEWS, S.eventsView, counts, pick, d.events.length));
  view.append(el('div', { class: 'views views2', role: 'group', 'aria-label': 'By time and upside' }, el('span', { class: 'zl' }, 'By time and upside'),
    el('div', { class: 'vzt' }, TIME_VIEWS.map((t) => el('button', { class: `${S.eventsView === t.k ? 'on' : ''} ${counts[t.k] ? '' : 'zero'}`, title: t.tip, 'aria-pressed': String(S.eventsView === t.k), onclick: () => pick(t.k) }, t.n, counts[t.k] ? el('span', { class: 'ct' }, String(counts[t.k])) : null)))));
  const tv = TIME_VIEWS.find((t) => t.k === S.eventsView);
  const inView = all.filter((e) => S.eventsView === 'all' || (tv ? tv.test(e, d.today) : e.v === S.eventsView));
  const filtered = filterRows('events', inView, { facets: FACETS, text: (e) => [e.name, e.type, e.city, e.venue, e.gives, e.score_why, e.notes].join(' ') });
  const day = (e) => String(e.deadline && e.deadline >= d.today ? e.deadline : e.date || '9999');
  const ordered = [...filtered].sort((a, b) => (S.eventsView === 'all' ? ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone) : 0)
    || (S.eventsView === 'best' ? (Number(b.score) || 0) - (Number(a.score) || 0) : 0)
    || (a.zone === 'arch' ? -1 : 1) * day(a).localeCompare(day(b)));
  view.append(listToolbar('events', inView, { facets: FACETS, placeholder: 'Search events', redraw, shown: ordered.length }));
  const body = el('div', { class: 'scroll' });
  view.append(body);
  if (!ordered.length) { body.append(empty(filtered.length < inView.length || listState('events').q ? 'No event matches the search and filters. Reset them to see all.' : EMPTY_VIEW[S.eventsView] || 'Nothing here.')); return; }
  body.append(...table(ordered, d.today, { due: S.eventsView === 'register', grouped: S.eventsView === 'all', redraw }).filter(Boolean));
}
