// The detail pane: a layer that floats over the right side. One record at a time (an
// application, a person, an event) or a small form. Esc closes it and focus goes back.
import { $, api, clear, el, extLink, kindTag, pill, scoreChip, select } from './dom.js';
import { S, saveMem } from './state.js';
import { daysBetween, renderMarkdown, shortDate } from './text.js';
import { moveJob } from './actions.js';
import { personPane } from './person-pane.js';
import { eventPane } from './event-pane.js';
import { leadPane } from './lead-pane.js';

let opener = null;
let token = 0;

/**
 * Build the pane: { title, sub, chip, actions: [nodes], body: [nodes] } or, with tabs,
 * { ..., quick: [nodes], full: [nodes], tabNames: [quick label, full label] }: Quick first,
 * Full one tab away; the tab chosen is remembered per kind of record.
 */
export function frame({ title, sub, chip, actions = [], body = [], quick, full, tabNames = ['Quick', 'Full'] }) {
  const kind = S.pane?.kind || '';
  let tabs = null;
  if (quick) {
    // A search hit opens where the words are: the Full tab, this once.
    const tab = forceFull || S.paneTabs[kind] === 'full' ? 'full' : 'quick';
    forceFull = false;
    body = tab === 'full' ? full : quick;
    tabs = el('div', { class: 'ptabs', role: 'tablist', 'aria-label': 'View' }, [['quick', tabNames[0]], ['full', tabNames[1]]].map(([k, label]) => el('button', {
      type: 'button', role: 'tab', class: tab === k ? 'on' : '', 'aria-selected': String(tab === k), dataset: { focus: `tab:${k}` },
      onclick: () => { S.paneTabs[kind] = k; saveMem(); load(); },
    }, label)));
  }
  const p = $('#pane');
  const same = p.classList.contains('open') && p.dataset.key === paneKey();
  const keep = same ? $('#paneBody')?.scrollTop || 0 : 0;
  // After a write the pane is rebuilt: note the control in use, to give focus back to it.
  const active = document.activeElement;
  const hadFocus = same && !!active && p.contains(active);
  const focusKey = hadFocus ? active.dataset?.focus || '' : '';
  clear(p);
  p.dataset.key = paneKey();
  p.append(
    el('div', { class: 'ph' },
      el('div', { class: 'top' },
        chip || null,
        el('div', { class: 'ht' }, el('h3', { id: 'paneTitle', tabindex: '-1' }, title), sub ? el('div', { class: 'co' }, sub) : null),
        el('button', { class: 'close', onclick: closePane, 'aria-label': 'Close', title: 'Close (Esc)' }, 'Close')),
      actions.filter(Boolean).length ? el('div', { class: 'pa' }, actions) : null,
      tabs),
    el('div', { class: 'pb', id: 'paneBody' }, body));
  p.setAttribute('aria-labelledby', 'paneTitle');
  if (!p.classList.contains('open')) { p.classList.add('open'); $('#paneTitle').focus({ preventScroll: true }); }
  $('#paneBody').scrollTop = keep;
  if (hadFocus) {
    const back = focusKey ? p.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`) : null;
    (back && !back.disabled ? back : $('#paneTitle')).focus({ preventScroll: true });
  }
}
const paneKey = () => (S.pane ? `${S.pane.kind}:${S.pane.id}` : '');

export function section(title, ...kids) {
  return el('section', { class: 'psec' }, el('h4', {}, title), ...kids);
}

/** Records linked to this one, each opening its own pane. */
export function linkedList(items) {
  if (!items?.length) return null;
  return el('ul', { class: 'related' }, items.map((i) => el('li', {},
    el('button', { class: 'relbtn', onclick: () => openPane(i.kind, i.id) }, kindTag(i.kind), el('span', { class: 'one' }, i.title), pill(i.status)),
    i.note ? el('div', { class: 'mute relnote' }, i.note) : null)));
}

// Mark the open record's row in whatever view is showing (rows carry data-key="kind:id").
function markRows() {
  const k = paneKey();
  document.querySelectorAll('#view [data-key]').forEach((x) => x.classList.toggle('on', x.dataset.key === k));
}

// From about 1400 px the pane docks beside the list instead of covering it.
// The board keeps its width: there the pane floats at every size, or two columns are all that is left.
export const DOCK_AT = 1400;
const dock = (on) => document.body.classList.toggle('docked', on && innerWidth >= DOCK_AT && S.sec !== 'board');
export const redock = () => dock(!!S.pane);
addEventListener('resize', redock);

export function openPane(kind, id) {
  if (!$('#pane').classList.contains('open')) opener = document.activeElement;
  S.pane = { kind, id };
  dock(true);
  markRows();
  load();
}

/** A small form in the pane: builder(close) returns { title, sub, body }. */
export function openForm(name, builder) {
  if (!$('#pane').classList.contains('open')) opener = document.activeElement;
  S.pane = { kind: 'form', id: name };
  dock(true);
  markRows();
  frame(builder());
}

export function closePane() {
  if (!S.pane) return;
  const was = paneKey();
  S.pane = null;
  dock(false);
  const p = $('#pane');
  p.classList.remove('open');
  clear(p);
  delete p.dataset.key;
  markRows();
  // Back to where the user was: the element that opened the pane, or its row after a redraw.
  const back = opener && document.contains(opener) ? opener : document.querySelector(`#view [data-key="${CSS.escape(was)}"]`);
  back?.focus?.();
  opener = null;
}

export function refreshPane({ onlyIfChanged = false } = {}) {
  if (S.pane && S.pane.kind !== 'form') load({ onlyIfChanged });
}

let lastSig = '';
/** Words to mark in the next pane drawn (a search hit), and scroll to the first. */
let highlight = [];
export function highlightNext(terms) { highlight = (terms || []).filter((w) => w.length > 2); forceFull = highlight.length > 0; }
let forceFull = false;
function markTerms(root, terms) {
  if (!root || !terms.length) return;
  const fold = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    if (n.parentElement?.closest('mark, button, select, input, textarea')) continue;
    const text = fold(n.nodeValue);
    if (text.length !== n.nodeValue.length) continue; // folding changed lengths: leave this node unmarked
    const hits = terms.flatMap((w) => { const at = []; for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + w.length)) at.push([i, i + w.length]); return at; }).sort((a, b) => b[0] - a[0]);
    let last = Infinity;
    for (const [a, b] of hits) { if (b > last) continue; const r = document.createRange(); r.setStart(n, a); r.setEnd(n, b); r.surroundContents(document.createElement('mark')); last = a; }
  }
  // The first hit in the report when there is one, else the first anywhere.
  const first = root.querySelector('.prose mark') || root.querySelector('mark');
  first?.scrollIntoView({ block: 'center' });
}

async function load({ onlyIfChanged = false } = {}) {
  const me = ++token;
  const { kind, id } = S.pane;
  const url = { job: `/api/job/${id}`, person: `/api/person/${encodeURIComponent(id)}`, event: `/api/event/${encodeURIComponent(id)}`, lead: `/api/lead/${encodeURIComponent(id)}` }[kind];
  let d;
  try { d = await api('GET', url); } catch (e) {
    if (me !== token) return;
    frame({ title: 'Could not open this', body: [el('p', { class: 'warnline' }, e.message)] });
    return;
  }
  if (me !== token || !S.pane || `${S.pane.kind}:${S.pane.id}` !== `${kind}:${id}`) return;
  // A timed re-read rebuilds the pane only when its record changed: a half-typed note survives.
  const sig = `${kind}:${id}:${JSON.stringify(d)}`;
  if (onlyIfChanged && sig === lastSig) return;
  lastSig = sig;
  frame(kind === 'job' ? jobPane(d) : kind === 'person' ? personPane(d) : kind === 'lead' ? leadPane(d) : eventPane(d));
  if (highlight.length) { const t = highlight; highlight = []; markTerms($('#paneBody'), t); }
}

// ---------------------------------------------------------------- job pane

const arr = (x) => (Array.isArray(x) ? x : x ? [String(x)] : []);

/** Strengths and gaps side by side, each a short list with its own mark. */
function fitLists(s) {
  const plus = arr(s?.top_strengths);
  const minus = [...arr(s?.hard_stops).map((x) => `Hard stop: ${x}`), ...arr(s?.soft_gaps)];
  if (!plus.length && !minus.length) return null;
  const ul = (xs, cls) => el('ul', { class: `fit ${cls}` }, xs.map((x) => el('li', {}, x)));
  return el('div', { class: 'fitgrid' },
    el('div', {}, el('h4', {}, 'Strengths'), plus.length ? ul(plus, 'pos') : el('p', { class: 'mute' }, 'None named.')),
    el('div', {}, el('h4', {}, 'Gaps'), minus.length ? ul(minus, 'neg') : el('p', { class: 'mute' }, 'None named.')));
}

function jobPane(d) {
  const r = d.row;
  const s = d.summary?.found ? d.summary : null;
  const today = S.data.today;
  const since = S.data.jobs.find((j) => j.num === r.num)?.stageSince;
  const pay = s?.advertised_comp && !/^(null|not posted)$/i.test(String(s.advertised_comp)) ? String(s.advertised_comp) : '';
  const facts = [
    ['In stage', since ? `${r.status} since ${shortDate(since, today)}, ${daysBetween(since, today)} days` : r.status],
    d.followUp ? ['Follow-up', `${shortDate(d.followUp.date, today)}${d.followUp.ours ? ' (set in Cockpit)' : ''}`] : ['', ''],
    ["Report's next action", s?.next_action],
    ['Location', s?.posting_location || r.location], ['Pay', pay],
    ['Report verdict', [s?.final_decision, s?.risk_level ? `${String(s.risk_level).toLowerCase()} risk` : ''].filter(Boolean).join(', ')],
    ['Via', r.via && r.via !== '—' ? r.via : ''], ['Row', `#${r.num}, added ${r.date ? shortDate(r.date, today) : 'with no date'}`],
  ].filter(([, v]) => v);
  const status = select(d.states, r.status, (v) => moveJob(r.num, v), 'Status', 'status');
  return {
    title: r.company, sub: r.role, chip: scoreChip(r.score),
    actions: [el('label', { class: 'lab' }, 'Status', status), ...d.posting.map((u, i) => extLink(u, i ? `Posting ${i + 1}` : 'Open posting'))],
    quick: [
      facts.length ? el('dl', { class: 'facts' }, facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])) : null,
      fitLists(s),
      !s && r.report ? el('p', { class: 'mute' }, 'The report has no Machine Summary block.') : null,
      r.notes ? section('Notes', el('p', { class: 'dim' }, r.notes)) : null,
      d.appNotes?.mismatch ? el('p', { class: 'flagline' }, `Cockpit has notes for row #${r.num} written for ${d.appNotes.company}: ${d.appNotes.role}. The tracker row changed, so they are not shown here.`) : null,
      d.appNotes && !d.appNotes.mismatch && d.appNotes.notes ? section('Your notes in Cockpit', el('ul', { class: 'tl' }, d.appNotes.notes.split(' | ').reverse().map((n) => {
        const m = /^(\d{4}-\d{2}-\d{2}):\s*(.*)$/.exec(n);
        return el('li', {}, el('span', { class: 'num mute' }, m ? shortDate(m[1], S.data.today) : ''), el('span', {}, m ? m[2] : n));
      }))) : null,
      d.linked.length ? section('Linked', linkedList(d.linked)) : null,
      alsoAt(d.also),
      d.report ? el('p', { class: 'mute small' }, 'The whole report is under Report.') : el('p', { class: 'mute' }, 'No report. career-ops writes one when it evaluates the role.'),
    ],
    full: [section('Report',
      d.reportError ? el('p', { class: 'warnline' }, d.reportError) : null,
      d.report ? el('div', { class: 'prose', html: renderMarkdown(d.reportShown ?? d.report) })
        : el('p', { class: 'mute' }, 'No report. career-ops writes one when it evaluates the role.'))],
    tabNames: ['Summary', 'Report'],
  };
}

/** Also at this company: other applications, the people and events by the company's plain name. */
export function alsoAt(also) {
  if (!also) return null;
  const items = [...also.jobs, ...also.people, ...also.events];
  return section(`Also at ${also.company || 'this company'}`, items.length ? linkedList(items)
    : el('p', { class: 'mute' }, 'Nothing else here at this company: no other application, person or event names it.'));
}
