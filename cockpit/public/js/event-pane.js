// An event in the pane: the facts, where they come from, the score and its why, the status.
import { api, el, extLink, field, scoreChip, select, toast } from './dom.js';
import { S, refresh } from './state.js';
import { shortDate } from './text.js';
import { linkedList, section } from './pane.js';
import { call, done } from './actions.js';
import { closePane } from './pane.js';

export function eventPane(d) {
  const e = d.event;
  const id = encodeURIComponent(e.id);
  const today = S.data.today;
  const when = e.date ? `${shortDate(e.date, today)}${e.end_date && e.end_date !== e.date ? ` to ${shortDate(e.end_date, today)}` : ''}` : '';
  const facts = [
    ['When', when], ['City', e.city], ['Venue', e.venue], ['Fee', e.fee], ['Entry', e.entry],
    ['Registration closes', e.deadline ? shortDate(e.deadline, today) : ''], ['Gives', e.gives], ['Type', e.type],
  ].filter(([, v]) => v);
  const score = el('input', { type: 'number', min: '1', max: '10', step: '1', value: e.score || '', 'aria-label': 'Score from 1 to 10', class: 'scorein', dataset: { focus: 'score' } });
  const why = el('input', { type: 'text', value: e.score_why || '', placeholder: 'The upside, and what holds it back', maxlength: 300, dataset: { focus: 'why' } });
  const notes = String(e.notes || '').split(' | ').filter(Boolean);
  return {
    title: e.name, sub: [e.type, e.city].filter(Boolean).join(', '), chip: scoreChip(e.score, 10),
    actions: [
      el('label', { class: 'lab' }, 'Status', select(d.statuses, e.status, (v) => call('PATCH', `/api/event/${id}`, { status: v }, `Status: ${v}.`), 'Status', 'status')),
      extLink(e.link, 'Organiser page'),
    ],
    tabNames: ['Facts', 'Notes and links'],
    quick: [
      el('p', { class: d.verified ? 'dim' : 'flagline' }, d.verified ? 'Facts checked at the organiser\'s page.' : `Not checked at the organiser's page${/^unverified:\s*(.+)/i.test(e.verified || '') ? `: from ${e.verified.replace(/^unverified:\s*/i, '')}` : ''}. Check before you pay or plan around it.`),
      facts.length ? el('dl', { class: 'facts' }, facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])) : el('p', { class: 'mute' }, 'No facts recorded yet.'),
      section('Score',
        e.score_why ? el('p', { class: 'dim' }, e.score_why) : el('p', { class: 'mute' }, 'Not scored yet. One judged number from 1 to 10, with a line on why.'),
        el('form', {
          class: 'scoreform',
          onsubmit: async (ev) => {
            ev.preventDefault();
            await call('PATCH', `/api/event/${id}`, { score: score.value.trim(), score_why: why.value.trim() }, 'Score saved.');
          },
        }, field('Score', score), field('Why', why), el('button', { class: 'ib', type: 'submit', dataset: { focus: 'savescore' } }, 'Save score'))),
    ],
    full: [
      d.linked.length ? section('Linked', linkedList(d.linked)) : el('p', { class: 'mute' }, 'Linked to nothing yet.'),
      notes.length ? section('Notes', el('ul', { class: 'tl' }, notes.reverse().map((n) => {
        const m = /^(\d{4}-\d{2}-\d{2}):\s*(.*)$/.exec(n);
        return el('li', {}, el('span', { class: 'num mute' }, m ? shortDate(m[1], today) : ''), el('span', {}, m ? m[2] : n));
      }))) : el('p', { class: 'mute' }, 'No notes yet.'),
      deleteBox(e, id),
    ],
  };
}

/** Delete, asked first in the pane; Undo puts the row back. */
function deleteBox(e, id) {
  const box = el('div', { class: 'delbox' });
  const ask = () => box.replaceChildren(el('span', { class: 'bulk-q' }, `Delete ${e.name}? Archive keeps it out of sight instead; Undo is offered after.`),
    el('button', { type: 'button', class: 'ib sm danger', dataset: { focus: 'delyes' }, onclick: async () => {
      // Close the pane first: the re-read after the delete must not ask for a record that is gone.
      let res;
      try { res = await api('DELETE', `/api/event/${id}`, {}); } catch (err) { toast(err.message, { err: true }); return; }
      closePane();
      await refresh();
      done(res, `${e.name} deleted.`);
    } }, 'Yes, delete'),
    el('button', { type: 'button', class: 'ib sm', onclick: () => box.replaceChildren(open) }, 'Cancel'));
  const open = el('button', { type: 'button', class: 'ib sm', dataset: { focus: 'del' }, onclick: ask }, 'Delete event');
  box.append(open);
  return section('Remove', box);
}
