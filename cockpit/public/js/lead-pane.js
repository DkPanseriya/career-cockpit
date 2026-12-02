// A saved item in the pane: the link, what you saved, the verdict, what came of it (each
// person, event and job opens its own pane, where its actions live), and the lead's own
// follow-up: a plan with tickable steps, a next date, a note, close and reopen.
import { el, extLink, field, pill, select, toast } from './dom.js';
import { S, write } from './state.js';
import { addDays, shortDate } from './text.js';
import { linkedList, section } from './pane.js';
import { call } from './actions.js';
import { stepRow } from './person-pane.js';
import { PROCESS_HINT } from './lead-text.js';

const stack = (...kids) => kids.filter(Boolean);

function cameOf(l) {
  const items = [
    ...l.people.map((p) => ({ kind: 'person', id: p.id, title: [p.name, p.role].filter(Boolean).join(', ') || p.id, status: p.status, note: p.live ? [p.next, p.due ? `by ${shortDate(p.due, S.data.today)}` : ''].filter(Boolean).join(', ') : '' })),
    ...l.events.map((e) => ({ kind: 'event', id: e.id, title: e.name, status: e.status, note: [e.type, e.city, e.date ? shortDate(e.date, S.data.today) : '', e.deadline && e.live ? `registration closes ${shortDate(e.deadline, S.data.today)}` : ''].filter(Boolean).join(', ') })),
    ...l.jobs.map((j) => ({ kind: 'job', id: j.num, title: `${j.company}: ${j.role}`, status: j.status, note: `Found by ${j.via}` })),
  ];
  const noRows = !items.length && !l.companies.length && !l.handoff && !l.files.length;
  return section('What came of it',
    items.length ? linkedList(items) : null,
    l.handoff ? el('p', { class: 'dim' }, `The job link was ${l.handoff}. Ask career-ops to work through its inbox; the report and a tracker row follow.`) : null,
    l.companies.length ? el('ul', { class: 'plain' }, l.companies.map((c) => el('li', {}, el('b', {}, c.name), c.line ? ` ${c.line}` : '', c.link ? [' ', extLink(c.link, 'Page')] : null))) : null,
    l.files.length ? el('div', { class: 'sfiles' }, el('span', { class: 'mute' }, 'Files: '), l.files.map((f) => el('span', { class: 'sfile', title: `${f.label} for ${f.owner}` }, `${f.path} (${f.label.toLowerCase()}, ${f.owner})`))) : null,
    noRows ? el('p', { class: 'mute' }, l.stage === 'new' || l.stage === 'sent_back' ? `Nothing yet. Processing it writes people, events, a company or a job from it: ${PROCESS_HINT}.` : 'Nothing was kept from it.') : null);
}

function followUp(d) {
  const l = d.lead;
  const id = encodeURIComponent(l.id);
  const own = l.own || {};
  const patch = (body, msg) => call('PATCH', `/api/lead/${id}`, body, msg);
  if (l.stage === 'new' || l.stage === 'sent_back') return null;
  if (l.closed) {
    return section('Follow-up', el('p', { class: 'dim' }, `${l.why}. Handled whatever its rows say.`),
      el('button', { class: 'ib', type: 'button', dataset: { focus: 'reopen' }, onclick: () => call('POST', `/api/lead/${id}/reopen`, {}, 'Reopened.') }, 'Reopen'));
  }
  const note = el('textarea', { rows: 2, placeholder: 'What happened', maxlength: 2000, dataset: { focus: 'lnote' } });
  const reason = select(d.closeReasons, d.closeReasons[0], () => {}, 'Reason');
  reason.dataset.focus = 'lreason';
  const steps = d.steps || [];
  const keep = el('input', { type: 'checkbox', dataset: { focus: 'lkeep' } });
  const also = l.alsoCloses || [];
  return section('Follow-up',
    own.shared ? el('p', { class: 'mute' }, 'Its plan is on a person above: tick the steps there.') : null,
    steps.length ? el('ol', { class: 'qsteps' }, steps.map((s) => stepRow(l.id, s, '/api/lead'))) : own.shared ? null
      : el('p', { class: 'mute' }, 'No plan of its own. For a programme, a deadline or a company with no person yet, ask Claude Code for one with: cockpit lead plan set.'),
    el('div', { class: 'parow' }, el('span', { class: 'rl' }, 'Next date'),
      el('label', { class: 'lab' }, 'Follow up on', el('input', { type: 'date', value: own.nextDate || '', dataset: { focus: 'lnext' }, onchange: (e) => patch({ next_date: e.target.value }, e.target.value ? 'Next date set.' : 'Next date cleared.') })),
      el('button', { class: 'ib sm', type: 'button', dataset: { focus: 'lweek' }, onclick: () => patch({ next_date: addDays(S.data.today, 7) }, 'Next date in a week.') }, 'In a week')),
    el('form', {
      class: 'noteform',
      onsubmit: async (e) => {
        e.preventDefault();
        const text = note.value.trim();
        if (!text) return;
        if (await write('PATCH', `/api/lead/${id}`, { note: text })) toast('Note added');
      },
    }, field('Add a note', note), el('button', { class: 'ib', type: 'submit', dataset: { focus: 'laddnote' } }, 'Add note')),
    el('div', { class: 'parow' }, el('span', { class: 'rl' }, 'Close it'), reason,
      el('button', { class: 'ib', type: 'button', dataset: { focus: 'lclose' }, onclick: () => call('POST', `/api/lead/${id}/close`, { reason: reason.value, keep_rows: keep.checked }, `Closed: ${reason.value}.`) }, 'Close with this reason')),
    also.length ? el('p', { class: 'mute small' }, `Also closes ${also.map((x) => x.name).join(' and ')}. `, el('label', {}, keep, ' Keep them open')) : null,
    own.notes ? el('ul', { class: 'tl' }, own.notes.split(' | ').reverse().map((n) => {
      const m = /^(\d{4}-\d{2}-\d{2}):\s*(.*)$/.exec(n);
      return el('li', {}, el('span', { class: 'num mute' }, m ? shortDate(m[1], S.data.today) : ''), el('span', {}, m ? m[2] : n));
    })) : null);
}

export function leadPane(d) {
  const l = d.lead;
  const today = S.data.today;
  return {
    title: l.title, sub: [l.kind, `saved ${shortDate(l.saved, today)}`, l.source ? `from ${l.source}` : ''].filter(Boolean).join(', '),
    chip: pill(l.stageLabel),
    actions: [extLink(l.link, 'Open the saved link')],
    body: stack(
      l.stage === 'new' || l.stage === 'sent_back' ? el('p', { class: 'flagline' }, `${l.stage === 'new' ? 'Not looked at yet' : 'Sent back'}: ${PROCESS_HINT}.`) : null,
      l.note ? section('Your note', el('p', {}, l.note)) : null,
      l.text ? section('What you saved', el('pre', { class: 'plain' }, l.text)) : null,
      l.verdict ? section('Verdict', el('p', {}, l.verdict), l.nextStep ? el('p', { class: 'dim' }, el('span', { class: 'mute' }, 'Next: '), l.nextStep) : null, l.result ? el('p', { class: 'mute small' }, l.result) : null) : null,
      cameOf(l),
      followUp(d)),
  };
}
