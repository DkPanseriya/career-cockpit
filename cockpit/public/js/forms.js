// Small forms in the pane: an application made outside career-ops, a person, an event.
import { el, field, toast } from './dom.js';
import { S, write } from './state.js';
import { closePane, openPane } from './pane.js';

const input = (name, props = {}) => el('input', { name, type: 'text', autocomplete: 'off', ...props });
const values = (form) => Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v).trim()]));

function form(fields, submitLabel, onsubmit) {
  const f = el('form', { class: 'pform', onsubmit: async (e) => { e.preventDefault(); const b = e.submitter || f.querySelector('[type=submit]'); b.disabled = true; try { await onsubmit(values(f)); } finally { b.disabled = false; } } },
    fields, el('div', { class: 'row' }, el('button', { class: 'ib pri', type: 'submit' }, submitLabel), el('button', { class: 'ib', type: 'button', onclick: closePane }, 'Cancel')));
  return f;
}

/** "I applied": career-ops' import-tracker.mjs adds the row as Applied, and it counts as a send. */
export function openAppliedForm() {
  return {
    title: 'I applied', sub: 'An application you sent outside career-ops. career-ops adds it to its tracker as Applied.',
    body: [form([
      field('Company', input('company', { required: true, maxlength: 200 })),
      field('Role', input('role', { required: true, maxlength: 200 })),
      field('Date', input('date', { type: 'date', value: S.data.today, required: true })),
      field('Location', input('location', { maxlength: 200 })),
      field('Link to the posting', input('link', { type: 'url', placeholder: 'https://', maxlength: 2000 })),
      field('Note', input('note', { maxlength: 500 })),
    ], 'Add application', async (v) => {
      const res = await write('POST', '/api/applied', v);
      if (!res) return;
      toast(res.added ? `Added as row #${res.num}. ${S.data.streak.today} of ${S.data.streak.target} sent today.` : `Already in the tracker as row #${res.num}`, { good: !!res.added });
      openPane('job', res.num);
    }),
    el('p', { class: 'formnote' }, el('b', {}, 'It counts as a send. '),
      `Today: ${S.data.streak.today} of ${S.data.streak.target}. The row goes in as Applied, and career-ops sets its follow-up date.`)],
  };
}

export function openPersonForm() {
  return {
    title: 'Add person', sub: 'Someone worth a message. Nothing is sent from here.',
    body: [form([
      field('Name', input('name', { required: true, maxlength: 200 })),
      field('Role', input('role', { maxlength: 200 })),
      field('Company', input('company', { maxlength: 200 })),
      field('Profile or post', input('link', { type: 'url', placeholder: 'https://', maxlength: 2000 })),
      field('Why this person', input('why', { maxlength: 300 })),
      field('Next step', input('next_step', { maxlength: 300 })),
    ], 'Add person', async (v) => {
      const res = await write('POST', '/api/people', v);
      if (!res) return;
      toast(res.what === 'added' ? 'Added' : 'Already there; empty fields filled');
      S.peopleView = '';
      openPane('person', res.person.id);
    })],
  };
}

export function openEventForm() {
  const types = S.data.eventTypes;
  const entries = S.data.entryValues;
  const choose = (name, list) => el('select', { name }, el('option', { value: '' }, '·'), list.map((x) => el('option', { value: x }, x)));
  return {
    title: 'Add event', sub: 'Check the facts at the organiser\'s page before you rely on them.',
    body: [form([
      field('Name', input('name', { required: true, maxlength: 200 })),
      field('Type', choose('type', types)),
      field('Starts', input('date', { type: 'date' })),
      field('City', input('city', { maxlength: 100 })),
      field('Registration closes', input('deadline', { type: 'date' })),
      field('Fee', input('fee', { placeholder: 'free, EUR 90', maxlength: 60 })),
      field('Entry', choose('entry', entries)),
      field('Organiser page', input('link', { type: 'url', placeholder: 'https://', maxlength: 2000 })),
    ], 'Add event', async (v) => {
      const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x));
      body.verified = 'unverified: added by hand';
      const res = await write('POST', '/api/events', body);
      if (!res) return;
      toast(res.what === 'added' ? 'Added' : 'Already there; empty fields filled');
      openPane('event', res.event.id);
    })],
  };
}
