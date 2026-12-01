// The board: one column per job state from career-ops' states file, open states first, the
// closed ones after a divider. It scrolls sideways; each column scrolls on its own. Dragging a
// card (mouse or pen) changes the status through career-ops. Keyboard: open a card (Enter)
// and use the status control in the pane.
import { el, empty, initials, scoreChip } from './dom.js';
import { icon } from './icons.js';
import { S, saveMem } from './state.js';
import { renderPeopleBoard } from './board-people.js';
import { addDays, daysBetween, plural, relDay } from './text.js';
import { openPane, openForm } from './pane.js';
import { openAppliedForm } from './forms.js';
import { enableDrag, takeMoved } from './drag.js';
import { linkedNames } from './today.js';

function stageAge(c, today) {
  if (!c.stageSince) return '';
  const n = daysBetween(c.stageSince, today);
  return n <= 0 ? 'since today' : n === 1 ? '1 day' : `${n} days`;
}

function nextLine(c, today) {
  if (c.followUp) {
    const r = relDay(c.followUp, today);
    return el('div', { class: `pnext ${r.tone}` }, icon('arrow'), el('span', { class: 'one' }, `Follow up ${r.text}`));
  }
  if (c.nextAction && !['Rejected', 'Discarded', 'SKIP', 'Hired'].includes(c.status)) {
    return el('div', { class: 'pnext' }, icon('arrow'), el('span', { class: 'one', title: c.nextAction }, c.nextAction));
  }
  return null;
}

// States that end well: an offer waits on the user, a hire is the goal. They stay before the divider.
const WON = ['offer', 'hired'];
let moved = null; // { num, sent } of the card just dropped, to settle it after the board is drawn again

function card(c, col, today) {
  const on = S.pane?.kind === 'job' && Number(S.pane.id) === c.num;
  const linked = linkedNames(c.linked);
  const people = linked.filter((x) => x.kind === 'person');
  const events = linked.filter((x) => x.kind === 'event');
  const closed = col.terminal && !WON.includes(col.id);
  const settle = moved && moved.key === `job:${c.num}` ? `settle ${moved.sent ? 'sent' : ''}` : '';
  return el('div', {
    class: `pcard ${on ? 'on' : ''} ${closed ? 'shut' : ''} ${settle}`, tabindex: '0', role: 'button',
    'aria-label': `${c.company}, ${c.role}, ${c.status}. Open`,
    dataset: { num: String(c.num), key: `job:${c.num}`, status: c.status },
    onclick: () => openPane('job', c.num),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPane('job', c.num); } },
  },
  el('div', { class: 'ph1' }, el('span', { class: 'pco one', title: c.company }, c.company), scoreChip(c.score)),
  el('div', { class: 'prole', title: c.role }, c.role),
  el('div', { class: 'pmeta' },
    c.location ? el('span', { class: 'm' }, icon('pin'), el('span', { class: 'one' }, c.location)) : null,
    c.stageSince ? el('span', { class: 'm', title: `In ${c.status} since ${c.stageSince}` }, icon('clock'), stageAge(c, today)) : null),
  closed ? null : nextLine(c, today),
  people.length || events.length || c.via ? el('div', { class: 'plink' },
    people.map((p) => el('span', { class: 'av sm', title: p.name }, initials(p.name))),
    people.length ? el('span', { class: 'one pl-n' }, people.map((p) => p.name.split(' ')[0]).join(', ')) : null,
    events.length ? el('span', { class: 'ev-mark', title: events.map((e) => e.name).join(', ') }, icon('event')) : null,
    c.via ? el('span', { class: 'via one', title: `via ${c.via}` }, `via ${c.via}`) : null) : null);
}

const LIMIT = 40;
const opened = new Set(); // columns showing all their cards

function column(col, today, cards, redraw) {
  const all = cards.length;
  const shown = opened.has(col.id) ? cards : cards.slice(0, LIMIT);
  const sec = el('section', {
    class: `pcol ${col.terminal && !WON.includes(col.id) ? 'end' : ''} ${WON.includes(col.id) ? 'won' : ''} ${all ? '' : 'none'}`, 'aria-label': `${col.label}, ${all}`,
    dataset: { state: col.label, target: col.id !== 'unknown' ? '1' : '' },
  }, el('h2', { title: col.label }, el('span', { class: 'cn one' }, col.label), el('span', { class: 'ct' }, String(all))));
  sec.append(el('div', { class: 'cards' },
    shown.length ? shown.map((c) => card(c, col, today)) : el('p', { class: 'cempty' }, col.terminal && !WON.includes(col.id) ? 'None' : 'Drop a card here'),
    all > LIMIT ? el('button', { type: 'button', class: 'linkish colmore', onclick: () => { if (opened.has(col.id)) opened.delete(col.id); else opened.add(col.id); redraw(); } }, opened.has(col.id) ? 'Show fewer' : `Show all ${all}`) : null));
  return sec;
}

/** The board's toolbar: Applications or People, search, company, sort and its direction, a time range. */
function toolbar(companies, redraw, { people = false } = {}) {
  const b = S.board;
  const set = (k, v) => { b[k] = v; saveMem(); redraw(); };
  let t = null;
  const sorts = people ? [['date', 'Newest'], ['company', 'Company'], ['name', 'Name']] : [['score', 'Score'], ['date', 'Newest'], ['company', 'Company']];
  const sortNow = sorts.some(([k]) => k === b.sort) ? b.sort : sorts[0][0];
  return el('div', { class: 'ltools btools' },
    el('div', { class: 'seg', role: 'group', 'aria-label': 'Board' },
      [['jobs', 'Applications'], ['people', 'People']].map(([k, label]) => el('button', { type: 'button', class: S.boardMode === k ? 'on' : '', 'aria-pressed': String(S.boardMode === k), onclick: () => { S.boardMode = k; saveMem(); redraw(); } }, label))),
    el('label', { class: 'lsearchw' }, icon('search'), el('input', {
      type: 'search', class: 'lsearch', placeholder: people ? 'Search people' : 'Search applications', 'aria-label': 'Search the board', value: b.q || '', dataset: { focus: 'bq' },
      oninput: (e) => { clearTimeout(t); t = setTimeout(() => { b.q = e.target.value; saveMem(); redraw({ keepFocus: 'bq' }); }, 180); },
    })),
    el('label', { class: 'lab' }, 'Company', el('select', { 'aria-label': 'Company', onchange: (e) => set('company', e.target.value) },
      el('option', { value: '' }, 'All'), companies.map((c) => el('option', { value: c, selected: b.company === c }, c)))),
    el('label', { class: 'lab' }, 'Sort', el('select', { 'aria-label': 'Sort', onchange: (e) => set('sort', e.target.value) }, sorts.map(([k, l]) => el('option', { value: k, selected: sortNow === k }, l)))),
    el('button', { type: 'button', class: `ib sm ${b.reverse ? 'on' : ''}`, 'aria-pressed': String(!!b.reverse), title: 'Reverse the order', onclick: () => set('reverse', !b.reverse) }, b.reverse ? 'Reversed' : 'Reverse'),
    el('label', { class: 'lab' }, people ? 'Found' : 'Added', el('select', { 'aria-label': 'Time range', onchange: (e) => set('days', Number(e.target.value)) },
      [[0, 'Any time'], [7, 'Last 7 days'], [14, 'Last 14 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([n, l]) => el('option', { value: String(n), selected: Number(b.days) === n }, l)))),
    (b.q || b.company || b.days) ? el('button', { type: 'button', class: 'linkish', onclick: () => { Object.assign(b, { q: '', company: '', days: 0 }); saveMem(); redraw(); } }, 'Reset') : null);
}

export function renderBoard(view) {
  const d = S.data;
  view.classList.add('fill');
  moved = takeMoved();
  const redraw = ({ keepFocus } = {}) => {
    view.replaceChildren(); renderBoard(view);
    if (keepFocus) { const i = view.querySelector(`[data-focus="${keepFocus}"]`); if (i) { i.focus(); i.setSelectionRange?.(i.value.length, i.value.length); } }
  };
  const ahead = d.board.columns.filter((c) => !c.terminal || WON.includes(c.id));
  const shut = d.board.columns.filter((c) => c.terminal && !WON.includes(c.id));
  const n = (cols) => cols.reduce((k, c) => k + c.cards.length, 0);
  const live = n(d.board.columns.filter((c) => !c.terminal));
  const offers = n(d.board.columns.filter((c) => c.id === 'offer'));
  const people = S.boardMode === 'people';
  view.append(el('header', { class: 'page' },
    el('div', { class: 'ptitle' }, el('h1', {}, 'Board'), el('p', { class: 'sub' }, people
      ? 'People by where the conversation stands. Drag a card: to Sent records the message, back from Dormant a follow-up. Each has Undo.'
      : `${live} in progress${offers ? `, ${plural(offers, 'offer')} to answer` : ''}, ${n(shut)} closed. Drag a card to change its status; career-ops makes the change.`)),
    el('div', { class: 'hacts' }, el('button', { class: 'ib pri', onclick: () => openForm('applied', openAppliedForm) }, icon('plus'), 'I applied'))));
  if (people) { renderPeopleBoard(view, redraw, toolbar); return; }
  if (!d.jobs.length) {
    view.append(toolbar([], redraw), empty('No applications yet. career-ops adds a row with each evaluation, or record one with I applied.'));
    return;
  }
  const jobs = new Map(d.jobs.map((j) => [j.num, j]));
  const b = S.board;
  const words = String(b.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const since = Number(b.days) ? addDays(d.today, -Number(b.days)) : '';
  const keep = (c) => {
    const j = jobs.get(c.num) || {};
    if (b.company && c.company !== b.company) return false;
    if (since && !(j.date && j.date >= since)) return false;
    if (words.length) { const t = [c.company, c.role, c.location, c.via, j.notes].join(' ').toLowerCase(); if (!words.every((w) => t.includes(w))) return false; }
    return true;
  };
  const sortKey = ['score', 'date', 'company'].includes(b.sort) ? b.sort : 'score';
  const cmp = {
    score: (x, y) => (y.score ?? -1) - (x.score ?? -1),
    date: (x, y) => String(jobs.get(y.num)?.date || '').localeCompare(String(jobs.get(x.num)?.date || '')),
    company: (x, y) => x.company.localeCompare(y.company),
  }[sortKey];
  const cardsOf = (col) => { const cs = col.cards.filter(keep).sort(cmp); return b.reverse ? cs.reverse() : cs; };
  const companies = [...new Set(d.jobs.map((j) => j.company))].sort((x, y) => x.localeCompare(y));
  view.append(toolbar(companies, redraw));
  const board = el('div', { class: 'board' },
    ahead.map((c) => column(c, d.today, cardsOf(c), redraw)),
    shut.length ? el('div', { class: 'divider', 'aria-hidden': 'true' }, el('span', {}, 'Closed')) : null,
    shut.map((c) => column(c, d.today, cardsOf(c), redraw)));
  const wrap = el('div', { class: 'boardwrap', tabindex: '-1' }, board);
  view.append(wrap);
  enableDrag(wrap);
}
