// A person in the pane: the plan with tickable steps, the draft, the story, and buttons that
// record what the user did. Nothing here sends a message.
import { copyText, el, extLink, field, select, toast } from './dom.js';
import { S, saveMem, write } from './state.js';
import { renderMarkdown, shortDate } from './text.js';
import { hooks } from './state.js';
import { alsoAt, linkedList, section } from './pane.js';
import { api } from './dom.js';
import { icon } from './icons.js';
import { call, done as undoToast } from './actions.js';

// The step just ticked, so only its check is drawn in (not every done step on each redraw).
let justTicked = '';

const NOT_STARTED = ['Identified', 'Drafted'];
const LIVE = ['In process', 'Replied', 'Conversation', 'Meeting'];

function copyBox(text) {
  return el('div', { class: 'qcopy' }, el('pre', {}, text),
    el('button', { class: 'ib', type: 'button', onclick: async () => toast((await copyText(text)) ? 'Copied' : 'Could not copy. Select the text instead.', { err: false }) }, 'Copy'));
}

/** The files a step names: readable ones open here, the rest say where they stand. */
function stepFiles(files) {
  return el('div', { class: 'sfiles' }, el('span', { class: 'mute' }, 'Files: '), files.map((f) => {
    if (f.outside) return el('span', { class: 'sfile missing', title: 'Not inside the cockpit folder: the page does not open it' }, f.name, ' (outside)');
    if (!f.exists) return el('span', { class: 'sfile missing', title: 'Not found in the cockpit folder' }, f.name, ' (missing)');
    if (!f.readable) return el('span', { class: 'sfile', title: 'In the cockpit folder; not a text file the page shows' }, f.name);
    const box = el('div', { class: 'sfile-text' });
    return el('span', { class: 'sfilew' }, el('button', { type: 'button', class: 'linkish sfile', onclick: async () => {
      if (box.childNodes.length) { box.replaceChildren(); return; }
      try { const r = await api('GET', `/api/file?path=${encodeURIComponent(f.path)}`); box.replaceChildren(el('pre', { class: 'plain' }, r.text)); } catch (e) { box.replaceChildren(el('p', { class: 'warnline' }, e.message)); }
    } }, f.name), box);
  }));
}

export function stepRow(pid, s, base = '/api/person') {
  const mark = (body, done) => async () => {
    if (done) justTicked = s.key;
    const res = await write('POST', `${base}/${encodeURIComponent(pid)}/step`, { step: s.key, ...body });
    const moved = res?.people?.some((p) => p.moved);
    if (res) undoToast(res, done && moved ? 'Started: moved to In process.' : done ? 'Step done.' : 'Step changed.', { sent: !!(done && moved) });
  };
  const open = !s.done && !s.skipped && !s.moot;
  const ctl = s.moot ? el('div', { class: 'qctl' }, el('span', { class: 'mute' }, 'Not needed: they answered')) : s.skipped
    ? el('div', { class: 'qctl' }, el('span', { class: 'mute' }, 'Skipped'), el('button', { class: 'linkish', dataset: { focus: `back:${s.key}` }, onclick: mark({ state: '', due: '' }) }, 'Bring back'))
    : open ? el('div', { class: 'qctl' },
      el('div', { class: 'seg sm', role: 'group', 'aria-label': 'Whose move' },
        el('button', { class: s.mine ? 'on' : '', 'aria-pressed': String(!!s.mine), dataset: { focus: `mine:${s.key}` }, onclick: mark({ state: 'mine' }) }, 'Mine'),
        el('button', { class: s.mine ? '' : 'on', 'aria-pressed': String(!s.mine), dataset: { focus: `theirs:${s.key}` }, onclick: mark({ state: 'theirs' }) }, 'On them')),
      el('label', { class: 'qdue' }, s.mine ? 'Do on' : 'Check on',
        el('input', { type: 'date', value: s.due || '', dataset: { focus: `due:${s.key}` }, onchange: (e) => mark({ due: e.target.value })() })),
      s.state || s.due ? el('button', { class: 'linkish', dataset: { focus: `reset:${s.key}` }, onclick: mark({ state: '', due: '' }) }, 'Reset') : null,
      el('button', { class: 'linkish', dataset: { focus: `skip:${s.key}` }, onclick: mark({ state: 'skipped' }) }, 'Skip'))
      : null;
  if (s.done && s.key === justTicked) setTimeout(() => { justTicked = ''; }, 0);
  return el('li', { class: `qstep ${s.done ? 'done' : ''} ${s.skipped || s.moot ? 'skipped' : ''} ${s.next ? 'next' : ''}` },
    el('button', {
      class: 'tick', 'aria-pressed': String(s.done), 'aria-label': s.done ? `Mark step ${s.n} not done` : `Mark step ${s.n} done`,
      title: s.done ? 'Mark not done' : 'Mark done', disabled: s.skipped || s.moot, dataset: { focus: `tick:${s.key}` }, onclick: mark({ done: !s.done }, !s.done),
    }, s.done ? icon('check', s.key === justTicked ? 'draw' : '') : null),
    el('div', { class: 'qbody' },
      el('div', { class: 'qtitle' }, el('span', { class: 'qt' }, `${s.n}. ${s.title}`), s.when && !s.done ? el('span', { class: 'mute' }, s.when) : null,
        s.done && s.doneAt ? el('span', { class: 'mute' }, `done ${shortDate(s.doneAt, S.data.today)}`) : null),
      s.who && open ? el('div', { class: 'mute' }, s.who) : null,
      s.note && open ? el('div', { class: 'dim' }, s.note) : null,
      s.link && open ? extLink(s.link, 'Open link') : null,
      open ? s.copy.map((c) => [c.label ? el('div', { class: 'dim qlabel' }, c.label) : null, copyBox(c.text)]) : null,
      s.fileInfo?.length ? stepFiles(s.fileInfo) : null,
      ctl));
}

// The person's files, one at a time: the drafted first message and the company brief.
function files(d) {
  const tabs = [['draft', 'Draft'], ['brief', 'Company brief']];
  const tab = tabs.some(([k]) => k === S.paneTab) ? S.paneTab : 'draft';
  const pick = (k) => { S.paneTab = k; saveMem(); hooks.refreshPane(); };
  const bar = el('div', { class: 'seg sm filetabs', role: 'tablist', 'aria-label': 'Files' }, tabs.map(([k, label]) => el('button', {
    type: 'button', role: 'tab', class: tab === k ? 'on' : '', 'aria-selected': String(tab === k), dataset: { focus: `file:${k}` }, onclick: () => pick(k),
  }, label, k === 'brief' && !d.brief?.path ? el('span', { class: 'mute' }, ' (none)') : null)));
  let body;
  if (tab === 'brief') {
    body = d.brief?.error ? el('p', { class: 'warnline' }, d.brief.error)
      : d.brief?.text ? el('div', {}, el('p', { class: 'mute small' }, d.brief.path), el('div', { class: 'prose brief', html: renderMarkdown(d.brief.text) }))
        : el('p', { class: 'mute' }, d.brief?.path ? `The brief ${d.brief.path} is empty or missing.` : 'No company brief yet. "Process my inbox" in Claude Code writes one from the company\'s own site and the post.');
  } else {
    body = d.draft.error ? el('p', { class: 'warnline' }, d.draft.error)
      : d.draft.text ? copyBox(d.draft.text) : el('p', { class: 'mute' }, d.draft.path ? `The draft file ${d.draft.path} is empty or missing.` : 'No draft. A drafted first message shows here.');
  }
  return el('section', { class: 'psec' }, el('div', { class: 'ftitle' }, el('h4', {}, 'Files'), bar), body);
}

export function personPane(d) {
  const p = d.person;
  const t = d.track || {};
  const id = encodeURIComponent(p.id);
  const patch = (body) => call('PATCH', `/api/person/${id}`, body, body.status ? `Status: ${body.status}.` : 'Follow-up date set.');
  const reason = select(d.closeReasons, d.closeReasons[0], () => {}, 'Reason');
  const note = el('textarea', { rows: 2, placeholder: 'What happened', maxlength: 2000, dataset: { focus: 'note' } });
  const live = LIVE.includes(p.status);
  const primary = [
    NOT_STARTED.includes(p.status) ? el('button', { class: 'ib pri', dataset: { focus: 'sent' }, onclick: () => call('POST', `/api/person/${id}/sent`, {}, 'Recorded as sent. Follow-up in three days.', { sent: true }) }, 'Mark sent') : null,
    live ? el('button', { class: 'ib pri', dataset: { focus: 'followed' }, onclick: () => call('POST', `/api/person/${id}/followed-up`, {}, 'Follow-up recorded. Next date in a week.', { sent: true }) }, 'Followed up') : null,
    extLink(p.link, 'Profile or post'),
  ].filter(Boolean);
  const open = !['Dormant', 'Closed', 'Skipped'].includes(p.status);
  reason.dataset.focus = 'reason';
  const actions = [
    primary.length ? el('div', { class: 'parow' }, primary) : null,
    el('div', { class: 'parow' }, el('span', { class: 'rl' }, 'Status and date'),
      select(d.statuses, p.status, (v) => patch({ status: v }), 'Status', 'status'),
      el('label', { class: 'lab' }, 'Follow up on', el('input', { type: 'date', value: p.next_date || '', dataset: { focus: 'nextdate' }, onchange: (e) => patch({ next_date: e.target.value }) }))),
    open ? el('div', { class: 'parow' }, el('span', { class: 'rl' }, 'End it'), reason,
      el('button', { class: 'ib', dataset: { focus: 'close' }, onclick: () => call('POST', `/api/person/${id}/close`, { reason: reason.value }, `Closed: ${reason.value}.`) }, 'End with this reason')) : null,
  ];
  const flag = t.quiet ? `Contacted on ${t.lastTouch}, nothing since and nothing planned. Close it, or keep waiting.` : t.flag?.text || '';
  const steps = d.steps || [];
  return {
    title: p.name || '(no name)', sub: [p.role, p.company].filter(Boolean).join(', '),
    actions,
    quick: [
      flag ? el('p', { class: 'flagline' }, flag) : null,
      p.why ? el('p', { class: 'dim' }, p.why) : null,
      // With a plan, the next step is the plan's own: the next_step text was written when the person was
      // found and goes stale once steps are ticked or they reply. Without a plan, that text is all there is.
      steps.length
        ? (t.plan?.next ? el('p', {}, el('span', { class: 'mute' }, 'Next: '), `Step ${t.plan.next.n}: ${t.plan.next.title}`) : null)
        : p.next_step && open ? el('p', {}, el('span', { class: 'mute' }, 'Next: '), p.next_step) : null,
      section('Plan', steps.length
        ? el('ol', { class: 'qsteps' }, steps.map((s) => stepRow(p.id, s)))
        : d.planText ? el('pre', { class: 'plain' }, d.planText)
          : el('p', { class: 'mute' }, 'No plan yet. Ask Claude Code for one with /cockpit:lead, or work from the draft.')),
      files(d),
      d.linked.length ? section('Linked', linkedList(d.linked)) : null,
      alsoAt(d.also),
    ],
    tabNames: ['Plan', 'Story and notes'],
    full: [
      section('Story', d.story.length
        ? el('ul', { class: 'tl' }, d.story.map((e) => el('li', {}, el('span', { class: 'num mute' }, shortDate(e.date, S.data.today)), el('span', {}, e.label))))
        : el('p', { class: 'mute' }, 'Nothing happened yet.')),
      el('form', {
        class: 'noteform',
        onsubmit: async (e) => {
          e.preventDefault();
          const text = note.value.trim();
          if (!text) return;
          if (await write('POST', `/api/person/${id}/note`, { text })) toast('Note added');
        },
      }, field('Add a note', note), el('button', { class: 'ib', type: 'submit', dataset: { focus: 'addnote' } }, 'Add note')),
    ],
  };
}
