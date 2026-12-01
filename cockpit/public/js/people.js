// People: a view bar in the four zones and a table. Nothing here sends anything: the pane's
// buttons record what the user did.
import { dayCell, el, empty, initials } from './dom.js';
import { icon } from './icons.js';
import { daysBetween, prettyDates, relDay, shortDate } from './text.js';
import { filterRows, listToolbar, selectCell, selectionBar, selected, sortHead, sortRows } from './lists.js';
import { S, itemFor, listState, saveMem } from './state.js';
import { openPane, openForm } from './pane.js';
import { openPersonForm } from './forms.js';

export const PEOPLE_VIEWS = [
  { k: 'reply', z: 'do', n: 'Reply', tip: 'They answered; the next move is yours' },
  { k: 'step', z: 'do', n: 'Next step', tip: 'The next step of the plan is yours' },
  { k: 'first', z: 'do', n: 'First message', tip: 'Drafted, nothing sent yet' },
  { k: 'follow', z: 'do', n: 'Follow up', tip: 'The follow-up date has come' },
  { k: 'decide', z: 'do', n: 'Decide', tip: 'Quiet for a month, two follow-ups without a reply, or nothing planned' },
  { k: 'onthem', z: 'wait', n: 'On them', tip: 'Waiting on their answer' },
  { k: 'scheduled', z: 'wait', n: 'Scheduled', tip: 'Your next move is on a later day' },
  { k: 'backlog', z: 'back', n: 'Backlog', tip: 'Found, nothing drafted yet' },
  { k: 'closed', z: 'arch', n: 'Closed', tip: 'Dormant, closed or skipped' },
];
export const ZONE_ORDER = ['do', 'wait', 'back', 'arch'];
export const zoneName = (z) => (S.data.zones.find((x) => x.id === z)?.label || z);
const BY_VERB = { Reply: 'reply', 'Next step': 'step', 'First message': 'first', 'Follow up': 'follow', Decide: 'decide' };
const MOVE = { mine: 'Yours', theirs: 'Theirs', later: 'Yours, later' };
// The road a conversation travels; a person's mark shows how far along it they are.
const ROAD = ['Identified', 'Drafted', 'In process', 'Replied', 'Conversation', 'Meeting'];

/** A short track of six marks, filled up to the person's stage; ended people show their status alone. */
export function stageTrack(status) {
  const at = ROAD.indexOf(status);
  return el('span', { class: `track ${at < 0 ? 'ended' : ''}`, title: status },
    at < 0 ? null : el('span', { class: 'marks', 'aria-hidden': 'true' }, ROAD.map((_, i) => el('i', { class: i <= at ? 'on' : '' }))),
    el('span', { class: 'tl-l' }, status));
}
const EMPTY_VIEW = {
  reply: 'Nobody is waiting on an answer from you.', step: 'No plan step of yours is open.', first: 'No drafted first message is waiting.',
  follow: 'No follow-up is due.', decide: 'Nothing needs a decision.', onthem: 'Nobody you are waiting on.', scheduled: 'Nothing scheduled for later.',
  backlog: 'Nobody in the backlog.', closed: 'Nobody closed yet.',
};

export function personView(p) {
  const i = itemFor('person', p.id);
  if (!i) return 'backlog';
  if (i.zone === 'do') return BY_VERB[i.verb] || 'decide';
  if (i.zone === 'wait') return p.track?.move === 'later' ? 'scheduled' : 'onthem';
  return i.zone === 'arch' ? 'closed' : 'backlog';
}

/** A view bar grouped by zone, after an "All" view when `total` is given; only Do now counts are coloured. */
export function viewBar(views, current, counts, onpick, total) {
  const zones = S.data.zones;
  const all = total === undefined ? null : el('div', { class: 'vz z-all' }, el('span', { class: 'zl' }, 'Everyone and everything'),
    el('div', { class: 'vzt' }, el('button', { class: current === 'all' ? 'on' : '', 'aria-pressed': String(current === 'all'), onclick: () => onpick('all') }, 'All', el('span', { class: 'ct' }, String(total)))));
  return el('div', { class: 'views' }, all, zones.map((z) => {
    const vs = views.filter((v) => v.z === z.id);
    if (!vs.length) return null;
    return el('div', { class: `vz z-${z.id}` }, el('span', { class: 'zl' }, z.label),
      el('div', { class: 'vzt' }, vs.map((v) => {
        const n = counts[v.k] || 0;
        return el('button', { class: `${current === v.k ? 'on' : ''} ${n ? '' : 'zero'}`, title: v.tip, 'aria-pressed': String(current === v.k), onclick: () => onpick(v.k) },
          v.n, n ? el('span', { class: 'ct' }, String(n)) : null);
      })));
  }));
}


/** "Step 3 of 6, 2 done, 1 skipped, yours, in 3d": where a person's plan stands. */
export function planLine(p, today) {
  const g = p.track?.plan;
  if (!g) return '';
  if (!g.next) return `All ${g.total} steps done`;
  const parts = [`Step ${g.next.n} of ${g.total}`];
  if (g.done) parts.push(`${g.done} done`);
  if (g.skipped) parts.push(`${g.skipped} skipped`);
  parts.push(g.next.mine ? 'yours' : 'on them');
  const day = g.next.due || p.track?.due;
  if (day) parts.push(relDay(day, today, { due: false }).text);
  return parts.join(', ');
}

const FACETS = (d) => [
  { key: 'status', label: 'Status', of: (r) => r.p.status, order: ['Identified', 'Drafted', 'In process', 'Replied', 'Conversation', 'Meeting', 'Dormant', 'Closed', 'Skipped'] },
  { key: 'move', label: 'Whose move', of: (r) => (r.item?.zone === 'do' ? 'Yours' : MOVE[r.p.track?.move] || 'None') },
  { key: 'company', label: 'Company', of: (r) => r.p.company || '' },
  { key: 'plan', label: 'Plan', of: (r) => (r.p.plan ? 'Has a plan' : 'No plan') },
];
const BULK = [
  { action: 'status:Skipped', label: 'Set status Skipped' },
  { action: 'status:Dormant', label: 'Set status Dormant' },
  { action: 'status:Drafted', label: 'Set status Drafted' },
  { action: 'dead', label: 'Close: no reply' },
  { action: 'later', label: 'Next date in a week' },
];

export function renderPeople(view) {
  const d = S.data;
  const counts = {};
  const all = d.people.map((p) => ({ p, v: personView(p), item: itemFor('person', p.id), key: `person:${p.id}` }));
  for (const r of all) counts[r.v] = (counts[r.v] || 0) + 1;
  if (S.peopleView !== 'all' && !PEOPLE_VIEWS.some((v) => v.k === S.peopleView)) S.peopleView = 'all';
  const redraw = ({ keepFocus } = {}) => {
    view.replaceChildren(); renderPeople(view);
    if (keepFocus) { const i = view.querySelector(`[data-focus="${keepFocus}"]`); if (i) { i.focus(); i.setSelectionRange?.(i.value.length, i.value.length); } }
  };
  const yours = all.filter((r) => r.item?.zone === 'do').length;
  const talking = d.people.filter((p) => ['Replied', 'Conversation', 'Meeting'].includes(p.status)).length;
  view.append(el('header', { class: 'page' },
    el('div', { class: 'ptitle' }, el('h1', {}, 'People'), el('p', { class: 'sub' }, `${d.people.length} people, ${talking} talking with you, ${yours} waiting on your move. Nothing here sends anything; the buttons record what you did.`)),
    el('div', { class: 'hacts' }, el('button', { class: 'ib', onclick: () => openForm('person', openPersonForm) }, icon('plus'), 'Add person'))));
  if (!d.people.length) { view.append(empty('No people yet. Say "process my inbox" in Claude Code, or add one here.')); return; }
  view.append(viewBar(PEOPLE_VIEWS, S.peopleView, counts, (k) => { S.peopleView = k; saveMem(); redraw(); }, d.people.length));
  const facets = FACETS(d);
  const inView = all.filter((r) => S.peopleView === 'all' || r.v === S.peopleView);
  const filtered = filterRows('people', inView, { facets, text: (r) => [r.p.name, r.p.role, r.p.company, r.p.why, r.p.next_step, r.p.notes].join(' ') });
  const zoneAt = (r) => ZONE_ORDER.indexOf(r.item?.zone || 'back');
  const cols = [
    { key: 'sel', label: '', w: '40px' },
    { key: 'name', label: 'Name', w: '19%', get: (r) => (r.p.name || '').toLowerCase() },
    { key: 'company', label: 'Company', w: '15%', get: (r) => (r.p.company || '').toLowerCase(), cls: 'opt' },
    { key: 'stage', label: 'Stage', w: '14%', get: (r) => ['Identified', 'Drafted', 'In process', 'Replied', 'Conversation', 'Meeting', 'Dormant', 'Closed', 'Skipped'].indexOf(r.p.status) },
    { key: 'move', label: 'Whose move', w: '9%', get: (r) => (r.item?.zone === 'do' ? 0 : 1), cls: 'opt' },
    { key: 'day', label: 'Day', w: '9%', get: (r) => r.p.track?.due || r.p.next_date || null },
    { key: 'next', label: 'Next', w: '21%' },
    { key: 'app', label: 'Application', w: '13%', cls: 'opt' },
  ];
  const sortedOn = !!listState('people').sort?.key;
  const shown = sortedOn ? sortRows('people', filtered, cols)
    : [...filtered].sort((a, b) => (S.peopleView === 'all' ? zoneAt(a) - zoneAt(b) : 0) || String(a.p.track?.due || '9999').localeCompare(String(b.p.track?.due || '9999')));
  view.append(listToolbar('people', inView, { facets, placeholder: 'Search people', redraw, shown: shown.length }));
  const keys = shown.map((r) => r.key);
  const bar = selectionBar('people', keys, BULK, redraw);
  if (bar) view.append(bar);
  const body = el('div', { class: 'scroll' });
  view.append(body);
  if (!shown.length) { body.append(empty(filtered.length < inView.length || listState('people').q ? 'Nobody matches the search and filters. Reset them to see everyone.' : EMPTY_VIEW[S.peopleView] || 'Nobody here.')); return; }
  const open = (p) => openPane('person', p.id);
  const jobOf = (p) => {
    const ref = (d.links || []).find((l) => (l.from === `person:${p.id}` && l.to.startsWith('job:')) || (l.to === `person:${p.id}` && l.from.startsWith('job:')));
    if (!ref) return null;
    const num = Number((ref.from.startsWith('job:') ? ref.from : ref.to).slice(4));
    return d.jobs.find((j) => j.num === num) || null;
  };
  const grouped = S.peopleView === 'all' && !sortedOn;
  const sel = selected('people');
  body.append(el('table', { class: 't wide' },
    el('colgroup', {}, cols.map((c) => { const col = el('col', { class: c.cls || null }); col.style.width = c.w; return col; })),
    el('thead', {}, el('tr', {}, cols.map((c) => (c.key === 'sel' ? el('th', { scope: 'col', class: 'selc' }, el('span', { class: 'offscreen' }, 'Select')) : sortHead('people', c, redraw))))),
    el('tbody', {}, shown.flatMap((r, n) => {
      const { p, item } = r;
      const z = item?.zone || 'back';
      const head = grouped && (n === 0 || (shown[n - 1].item?.zone || 'back') !== z)
        ? el('tr', { class: `grp z-${z}` }, el('td', { colspan: String(cols.length) }, zoneName(z), el('span', { class: 'ct' }, String(shown.filter((x) => (x.item?.zone || 'back') === z).length))))
        : null;
      const job = jobOf(p);
      const last = p.track?.lastTouch;
      const move = item?.zone === 'do' ? 'Yours' : MOVE[p.track?.move] || '·';
      const plan = planLine(p, d.today);
      return [head, el('tr', {
        class: `r ${S.pane?.kind === 'person' && S.pane.id === p.id ? 'on' : ''} ${sel.has(r.key) ? 'sel' : ''}`, tabindex: '0', dataset: { key: r.key },
        onclick: () => open(p), onkeydown: (e) => { if (e.key === 'Enter') open(p); },
      },
      selectCell('people', r.key, keys, redraw),
      el('td', {}, el('div', { class: 'who' }, el('span', { class: 'av' }, initials(p.name)), el('div', { class: 'cell2' }, el('div', { class: 'strong' }, p.name || '(no name)'), el('div', { class: 's' }, p.role || '')))),
      el('td', { class: 'opt' }, el('div', { class: 'cell2' }, el('div', {}, p.company || '·'), el('div', { class: 's' }, last ? `last touch ${shortDate(last, d.today)}, ${daysBetween(last, d.today)}d ago` : 'not contacted yet'))),
      el('td', {}, stageTrack(p.status)),
      el('td', { class: 'opt' }, el('span', { class: `move ${item?.zone === 'do' ? 'mine' : ''}` }, move)),
      el('td', {}, dayCell(p.track?.due || p.next_date, d.today, { due: item?.zone === 'do' })),
      el('td', {}, el('div', { class: 'cell2' }, el('div', { class: 'one', title: prettyDates(item?.why || '', d.today) }, prettyDates(item?.why || p.next_step || '·', d.today)), plan ? el('div', { class: 's one', title: plan }, plan) : p.next_step && item?.why !== p.next_step ? el('div', { class: 's one', title: p.next_step }, p.next_step) : null)),
      el('td', { class: 'opt' }, job ? el('div', { class: 'cell2' }, el('div', { class: 'one' }, job.role), el('div', { class: 's one' }, job.status)) : el('span', { class: 'mute' }, '·')))];
    })),
  ));
}
