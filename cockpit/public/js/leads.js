// Leads: everything the user saved, and what came of it. A view bar in the four zones and a
// table. The people, events and jobs a lead produced keep their own panes and actions; the
// lead pane only links to them. Nothing here writes captures.tsv: Claude Code processes the
// saved items ("process my inbox").
import { dayCell, el, empty, pill } from './dom.js';
import { filterRows, listToolbar, sortHead, sortRows } from './lists.js';
import { S, listState, saveMem } from './state.js';
import { openPane } from './pane.js';
import { prettyDates, shortDate } from './text.js';
import { viewBar, zoneName, ZONE_ORDER } from './people.js';

export const LEAD_VIEWS = [
  { k: 'process', z: 'do', n: 'Process', tip: 'Saved and not looked at yet, or sent back: say "process my inbox" in Claude Code' },
  { k: 'next', z: 'do', n: 'Next step', tip: 'Something it produced needs your move' },
  { k: 'onthem', z: 'wait', n: 'On them', tip: 'Open, and nothing is your move right now' },
  { k: 'handled', z: 'arch', n: 'Handled', tip: 'Everything it produced has ended, or you closed it' },
  { k: 'nothing', z: 'arch', n: 'Nothing kept', tip: 'Looked at, and nothing came of it' },
];
const EMPTY_VIEW = {
  process: 'Nothing is waiting to be processed.', next: 'No saved item needs a move from you.', onthem: 'No saved item is waiting on someone.',
  handled: 'Nothing handled yet.', nothing: 'Everything saved so far produced something.',
};
const KIND = { job: 'Job', person: 'Person', event: 'Event', company: 'Company', other: 'Other' };
const host = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, '');

/** Leads waiting for Claude Code (not looked at, or sent back): the rail badge and Today's line. */
export const toProcess = (d = S.data) => (d?.leads || []).filter((l) => l.stage === 'new' || l.stage === 'sent_back').length;
/** Leads whose next move is the user's: the rail badge. */
export const leadsDo = (d = S.data) => (d?.leads || []).filter((l) => l.zone === 'do').length;

export function renderLeads(view) {
  const d = S.data;
  const leads = d.leads || [];
  const counts = {};
  for (const l of leads) counts[l.view] = (counts[l.view] || 0) + 1;
  if (S.leadsView !== 'all' && !LEAD_VIEWS.some((v) => v.k === S.leadsView)) S.leadsView = 'all';
  const redraw = ({ keepFocus } = {}) => {
    view.replaceChildren(); renderLeads(view);
    if (keepFocus) { const i = view.querySelector(`[data-focus="${keepFocus}"]`); if (i) { i.focus(); i.setSelectionRange?.(i.value.length, i.value.length); } }
  };
  const open = leads.filter((l) => l.stage === 'open').length;
  const waiting = toProcess(d);
  view.append(el('header', { class: 'page' },
    el('div', { class: 'ptitle' }, el('h1', {}, 'Leads'),
      el('p', { class: 'sub' }, `${leads.length} saved, ${open} still open, ${waiting} waiting to be processed. Saving happens on your phone or in Claude Code; here you follow each one up.`))));
  if (!leads.length) { view.append(empty('Nothing saved yet. Share a post or a link from your phone, then say "process my inbox" in Claude Code.')); return; }
  view.append(viewBar(LEAD_VIEWS, S.leadsView, counts, (k) => { S.leadsView = k; saveMem(); redraw(); }, leads.length));
  const rows = leads.map((l) => ({ l, key: `lead:${l.id}` }));
  const inView = rows.filter((r) => S.leadsView === 'all' || r.l.view === S.leadsView);
  const facets = [
    { key: 'stage', label: 'Stage', of: (r) => r.l.stageLabel, order: ['Not looked at', 'Sent back', 'Open', 'Handled', 'Nothing kept'] },
    { key: 'kind', label: 'Kind', of: (r) => KIND[r.l.kind] || 'Not set' },
    { key: 'source', label: 'From', of: (r) => r.l.source || 'unknown' },
  ];
  const filtered = filterRows('leads', inView, { facets, text: (r) => [r.l.title, r.l.text, r.l.note, r.l.verdict, r.l.link, r.l.why, r.l.people.map((p) => p.name).join(' ')].join(' ') });
  const cols = [
    { key: 'saved', label: 'Saved', w: '9%', get: (r) => r.l.saved },
    { key: 'kind', label: 'Kind', w: '8%', get: (r) => r.l.kind, cls: 'opt' },
    { key: 'what', label: 'Lead', w: '26%', get: (r) => r.l.title.toLowerCase() },
    { key: 'verdict', label: 'Verdict', w: '23%', cls: 'opt' },
    { key: 'stage', label: 'Stage', w: '10%', get: (r) => ['new', 'sent_back', 'open', 'handled', 'nothing'].indexOf(r.l.stage) },
    { key: 'next', label: 'Next step', w: '24%' },
  ];
  const sortedOn = !!listState('leads').sort?.key;
  const zoneAt = (r) => ZONE_ORDER.indexOf(r.l.zone);
  const shown = sortedOn ? sortRows('leads', filtered, cols) : [...filtered].sort((a, b) => (S.leadsView === 'all' ? zoneAt(a) - zoneAt(b) : 0) || String(a.l.next?.day || '9999').localeCompare(String(b.l.next?.day || '9999')) || b.l.saved.localeCompare(a.l.saved));
  view.append(listToolbar('leads', inView, { facets, placeholder: 'Search saved leads', redraw, shown: shown.length }));
  const body = el('div', { class: 'scroll' });
  view.append(body);
  if (!shown.length) { body.append(empty(filtered.length < inView.length || listState('leads').q ? 'Nothing matches the search and filters. Reset them to see every lead.' : EMPTY_VIEW[S.leadsView] || 'Nothing here.')); return; }
  const grouped = S.leadsView === 'all' && !sortedOn;
  body.append(el('table', { class: 't wide' },
    el('colgroup', {}, cols.map((c) => { const col = el('col', { class: c.cls || null }); col.style.width = c.w; return col; })),
    el('thead', {}, el('tr', {}, cols.map((c) => sortHead('leads', c, redraw)))),
    el('tbody', {}, shown.flatMap((r, n) => {
      const { l } = r;
      const head = grouped && (n === 0 || shown[n - 1].l.zone !== l.zone)
        ? el('tr', { class: `grp z-${l.zone}` }, el('td', { colspan: String(cols.length) }, zoneName(l.zone), el('span', { class: 'ct' }, String(shown.filter((x) => x.l.zone === l.zone).length))))
        : null;
      const next = l.next;
      const fresh = l.stage === 'new' || l.stage === 'sent_back';
      return [head, el('tr', {
        class: `r ${S.pane?.kind === 'lead' && S.pane.id === l.id ? 'on' : ''}`, tabindex: '0', dataset: { key: r.key },
        onclick: () => openPane('lead', l.id), onkeydown: (e) => { if (e.key === 'Enter') openPane('lead', l.id); },
      },
      el('td', {}, el('span', { class: 'mute' }, shortDate(l.saved, d.today))),
      el('td', { class: 'opt' }, l.kind ? KIND[l.kind] || l.kind : el('span', { class: 'mute' }, '·')),
      el('td', {}, el('div', { class: 'cell2' }, el('div', { class: 'strong one', title: l.title }, l.title), l.note ? el('div', { class: 's one', title: l.note }, `Your note: ${l.note}`) : null, el('div', { class: 's one' }, host(l.link) || l.source))),
      el('td', { class: 'opt' }, l.verdict ? el('div', { class: 'one', title: l.verdict }, l.verdict) : el('span', { class: 'mute' }, fresh ? 'Not looked at' : '·')),
      el('td', {}, pill(l.stageLabel)),
      el('td', {}, el('div', { class: 'cell2' },
        el('div', { class: 'one', title: prettyDates(l.why, d.today) }, prettyDates(fresh || !next ? l.why : next.text, d.today)),
        next?.day ? el('div', { class: 's' }, dayCell(next.day, d.today, { due: l.zone === 'do' })) : null)))];
    })),
  ));
}
