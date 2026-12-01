// The people board: Ready, Sent, Talking, Wins, Dormant. Dragging a card records what the
// user did (server: lib/round2.mjs movePerson): Ready to Sent is Mark sent, Dormant back to
// Sent a follow-up, to Talking a reply, to Wins a meeting, to Dormant closed with no reply.
// Every drop answers with Undo. Keyboard: open the card and use the pane's controls.
import { el, empty, initials } from './dom.js';
import { S, itemFor, saveMem } from './state.js';
import { addDays, prettyDates, relDay } from './text.js';
import { openPane } from './pane.js';
import { enableDrag, takeMoved } from './drag.js';
import { call } from './actions.js';
import { planLine } from './people.js';

export const PEOPLE_COLUMNS = [
  { id: 'ready', label: 'Ready', statuses: ['Identified', 'Drafted'], hint: 'Found or drafted, nothing sent' },
  { id: 'sent', label: 'Sent', statuses: ['In process'], hint: 'Written to, waiting or following up' },
  { id: 'talking', label: 'Talking', statuses: ['Replied', 'Conversation'], hint: 'They answered' },
  { id: 'wins', label: 'Wins', statuses: ['Meeting'], hint: 'A call or a meeting' },
  { id: 'dormant', label: 'Dormant', statuses: ['Dormant', 'Closed', 'Skipped'], hint: 'No reply, closed or skipped' },
];
const colOf = (status) => PEOPLE_COLUMNS.find((c) => c.statuses.includes(status))?.id || 'ready';
const SAY = {
  sent: (p, from) => (from === 'dormant' ? `${p.name}: back in touch, a follow-up counted.` : `${p.name}: sent. Follow-up in three days.`),
  talking: (p) => `${p.name}: replied.`, wins: (p) => `${p.name}: meeting.`, dormant: (p) => `${p.name}: closed, no reply.`, ready: (p) => `${p.name}: back to Drafted.`,
};

function card(p, today, moved) {
  const item = itemFor('person', p.id);
  const day = p.track?.due || p.next_date;
  const r = day ? relDay(day, today, { due: item?.zone === 'do' }) : null;
  const plan = planLine(p, today);
  return el('div', {
    class: `pcard pp ${S.pane?.kind === 'person' && S.pane.id === p.id ? 'on' : ''} ${moved?.key === `person:${p.id}` ? `settle ${moved.sent ? 'sent' : ''}` : ''}`,
    tabindex: '0', dataset: { key: `person:${p.id}`, status: colOf(p.status), pid: p.id },
    'aria-label': `${p.name}, ${p.company}, ${p.status}. Open`,
    onclick: () => openPane('person', p.id),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPane('person', p.id); } },
  },
  el('div', { class: 'ph1' }, el('span', { class: 'av sm' }, initials(p.name)), el('span', { class: 'pco one' }, p.name), el('span', { class: 'pill' }, p.status)),
  el('div', { class: 'prole' }, [p.role, p.company].filter(Boolean).join(', ')),
  plan || item?.why ? el('div', { class: `pnext ${item?.zone === 'do' ? 'mine' : ''}` }, el('span', { class: 'one', title: plan || item?.why }, plan || prettyDates(item.why, today))) : null,
  r ? el('div', { class: 'pmeta' }, el('span', { class: `due ${r.tone}` }, r.text)) : null);
}

export function renderPeopleBoard(view, redraw, toolbar) {
  const d = S.data;
  const moved = takeMoved();
  const b = S.board;
  const words = String(b.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const since = Number(b.days) ? addDays(d.today, -Number(b.days)) : '';
  const keep = (p) => (!b.company || p.company === b.company) && (!since || (p.added && p.added >= since))
    && (!words.length || words.every((w) => [p.name, p.role, p.company, p.why, p.notes].join(' ').toLowerCase().includes(w)));
  const sortKey = ['date', 'company', 'name'].includes(b.sort) ? b.sort : 'date';
  const cmp = { date: (x, y) => String(y.added || '').localeCompare(String(x.added || '')), company: (x, y) => (x.company || '').localeCompare(y.company || ''), name: (x, y) => (x.name || '').localeCompare(y.name || '') }[sortKey];
  const companies = [...new Set(d.people.map((p) => p.company).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  view.append(toolbar(companies, redraw, { people: true }));
  if (!d.people.length) { view.append(empty('No people yet.')); return; }
  const board = el('div', { class: 'board' }, PEOPLE_COLUMNS.map((c) => {
    const cards = d.people.filter((p) => colOf(p.status) === c.id && keep(p)).sort(cmp);
    if (b.reverse) cards.reverse();
    return el('section', { class: `pcol ${c.id === 'dormant' ? 'end' : ''} ${c.id === 'wins' ? 'won' : ''}`, 'aria-label': `${c.label}, ${cards.length}`, dataset: { state: c.id, target: '1' } },
      el('h2', { title: c.hint }, el('span', { class: 'cn one' }, c.label), el('span', { class: 'ct' }, String(cards.length))),
      el('div', { class: 'cards' }, cards.length ? cards.map((p) => card(p, d.today, moved)) : el('p', { class: 'cempty' }, c.hint)));
  }));
  const wrap = el('div', { class: 'boardwrap', tabindex: '-1' }, board);
  view.append(wrap);
  enableDrag(wrap, (cardEl, target) => {
    const p = d.people.find((x) => x.id === cardEl.dataset.pid);
    const to = target.dataset.state;
    call('POST', `/api/person/${encodeURIComponent(p.id)}/move`, { to }, SAY[to](p, cardEl.dataset.status), { sent: to === 'sent' });
  });
}
