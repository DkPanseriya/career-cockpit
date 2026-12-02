// Today: everything in four zones. Do now runs in the order it pays off, under plain headings,
// with a side column for the next two weeks and how far the search has got.
import { closePop, dayCell, el, empty, initials, popover, scoreChip } from './dom.js';
import { icon } from './icons.js';
import { S, hooks, saveMem, snoozed } from './state.js';
// A snooze changes counts in the rail too: redraw the whole page.
const hooksRender = () => hooks.render();
import { ACT, runAct, runBulk } from './actions.js';
import { addDays, daysBetween, plural, prettyDates, shortDate } from './text.js';
import { openPane, openForm } from './pane.js';
import { openAppliedForm } from './forms.js';
import { sendsPanel } from './strip.js';
import { toProcess } from './leads.js';
import { PROCESS_HINT } from './lead-text.js';

export const GROUP_LABEL = {
  answers: 'Answers', deadlines: 'Deadlines', apply: 'Apply', second: 'Worth a second look', steps: 'Next steps',
  followups: 'Follow-ups', first: 'First messages', decide: 'Decisions', stale: 'Drafts nobody sent',
};
const GROUP_HINT = {
  answers: 'They wrote back. The next move is yours.', deadlines: 'Registration closes soon.',
  apply: 'Evaluated at the bar or above, not sent yet.', steps: 'The next step of a plan.',
  followups: 'The follow-up date has come.', first: 'Drafted, nothing sent yet.', decide: 'Close it out, or keep waiting.',
  second: 'Decide: apply with a reason, or pass.', stale: 'Written a month ago and never sent.',
};
// What puts a row in each group, opened from its hint line.
const GROUP_WHY = {
  answers: 'An application at Responded, Assessment, Interview or Offer, and a person who replied whose next move is yours. Reply, prepare, or set the next date before anything else.',
  deadlines: 'Events you are watching whose registration (or, without a deadline, the start) is within 14 days, scored 6 or more out of 10 or not scored yet. Lower-scored events stay under Events.',
  apply: 'Evaluated at 4.0 or more and not applied yet, highest score first.',
  second: 'Evaluated from 3.5 up to 3.9: close to the bar. Apply when you can say why it is worth it, or pass so it stops asking.',
  steps: 'People you have started with whose next plan step is yours. Open one to copy the text, or mark the step done here.',
  followups: 'An application whose follow-up date has come (the later of career-ops\' date and the one Cockpit keeps), or a person whose follow-up date has come.',
  first: 'A first message is drafted or a plan is ready, and nothing has gone out. Mark sent once it has.',
  decide: 'Applied 60 days ago with no answer, contacted a month ago with nothing since, or two follow-ups without a reply. Nothing closes by itself: you decide.',
  stale: 'Drafted 30 or more days ago and never sent. Park closes it with a dated note (never sent, so nothing counts as contacted); Keep asks again in a month.',
};
const LIMIT = 6;
// How the summary line names each group: [one, many].
const GROUP_WORDS = {
  answers: ['answer', 'answers'], deadlines: ['deadline', 'deadlines'], apply: ['role to apply to', 'roles to apply to'],
  steps: ['plan step', 'plan steps'], followups: ['follow-up', 'follow-ups'], first: ['first message', 'first messages'], decide: ['decision', 'decisions'],
  second: ['second look', 'second looks'], stale: ['old draft', 'old drafts'],
};
const EMPTY = {
  do: (d) => `Nothing waiting on you. Answers, plan steps, deadlines and roles evaluated at ${d.threshold} or above land here.`,
  wait: () => 'Nothing waiting on others. Applications you sent and people you contacted show here until they answer.',
  back: () => 'The backlog is empty. Roles below the bar, people with nothing drafted and events to watch land here.',
  arch: () => 'Nothing archived yet. Closed applications, ended conversations and past events land here.',
};

/** The zone tabs: labels with counts, only the Do now count in the signal colour. */
export function zoneTabs(zones, current, onpick, counts) {
  return el('div', { class: 'views', role: 'tablist', 'aria-label': 'Zones' }, zones.map((z) => {
    const n = counts[z.id] || 0;
    return el('button', {
      class: `zt z-${z.id} ${current === z.id ? 'on' : ''} ${n ? '' : 'zero'}`, role: 'tab', 'aria-selected': String(current === z.id),
      onclick: () => onpick(z.id),
    }, z.label, el('span', { class: 'ct' }, String(n)));
  }));
}

/** Names of the records linked to a job (people first), from the loaded state. */
export function linkedNames(refs = []) {
  const d = S.data;
  const out = [];
  for (const r of refs) {
    const kind = r.slice(0, r.indexOf(':'));
    const id = r.slice(r.indexOf(':') + 1);
    if (kind === 'person') { const p = d.people.find((x) => x.id === id); if (p) out.push({ kind, id, name: p.name }); }
    if (kind === 'event') { const e = d.events.find((x) => x.id === id); if (e) out.push({ kind, id, name: e.name }); }
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'person' ? -1 : 1));
}

const meta = (name, text, cls = '') => (text ? el('span', { class: `m ${cls}`.trim() }, icon(name), el('span', { class: 'one' }, text)) : null);

function metaFor(i, today) {
  if (i.kind === 'job') {
    const days = i.stageSince ? daysBetween(i.stageSince, today) : null;
    const link = linkedNames(i.linked)[0];
    return [
      meta('pin', i.location),
      meta('clock', days === null ? '' : days <= 0 ? `${i.status} since today` : `${i.status} ${days}d`),
      i.via ? meta('via', `via ${i.via}`) : null,
      link ? meta(link.kind, link.name, 'lk') : null,
    ];
  }
  if (i.kind === 'lead') return [meta('lead', i.status)];
  if (i.kind === 'person') return [meta('job', i.role), meta('clock', i.status)];
  return [meta('pin', i.city), meta('event', [i.type, i.date ? shortDate(i.date, today) : ''].filter(Boolean).join(', '))];
}

function titleFor(i) {
  if (i.kind === 'job' && i.company) return [el('b', {}, i.company), el('span', { class: 'r' }, i.role)];
  if (i.kind === 'person' && i.name) return [el('b', {}, i.name), i.company ? el('span', { class: 'r' }, i.company) : null];
  return [el('b', {}, i.title)];
}

/** One Today row: kind, verb, who and why, the facts around it, score, the day it is about. */
export function taskRow(i, today) {
  const scale = i.kind === 'event' ? 10 : 5;
  const on = S.pane && S.pane.kind === i.kind && String(S.pane.id) === String(i.ref);
  const mark = i.kind === 'person' && i.name
    ? el('span', { class: 'kico av', title: 'Person' }, initials(i.name))
    : el('span', { class: 'kico', title: { job: 'Application', event: 'Event', lead: 'Saved lead' }[i.kind] }, icon(i.kind));
  const key = `${i.kind}:${i.ref}`;
  const acts = i.zone === 'do' && i.acts?.length ? el('span', { class: 'tacts' },
    i.acts.map((a) => { const [label, pri, tip] = ACT[a] || [a, false, '']; return el('button', { class: `ib sm ${pri ? 'pri' : ''}`, type: 'button', title: tip, dataset: { act: a }, onclick: (e) => { e.stopPropagation(); e.currentTarget.disabled = true; runAct(i, a); } }, label); }),
    el('button', { class: 'snz', type: 'button', title: 'Snooze: hide from Today for a while', 'aria-label': `Snooze ${i.title}`, onclick: (e) => { e.stopPropagation(); snoozeMenu(e.currentTarget, key); } }, icon('clock'), el('span', { class: 'snz-l' }, 'Snooze'))) : el('span', { class: 'tacts' });
  return el('div', {
    class: `task z-${i.zone} ${on ? 'on' : ''}`, tabindex: '0', dataset: { key }, onclick: () => openPane(i.kind, i.ref),
    onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); openPane(i.kind, i.ref); } },
    'aria-label': `${i.verb || i.status || ''} ${i.title}`.trim(),
  },
  mark,
  el('span', { class: 'verb' }, i.verb || i.status || ''),
  el('span', { class: 'what' }, el('span', { class: 't one' }, titleFor(i)), el('span', { class: 's' }, prettyDates(i.why, today))),
  i.kind === 'person' || i.kind === 'lead' ? el('span', { class: 'sc-gap' }) : scoreChip(i.score, scale),
  i.day ? dayCell(i.day, today, { due: i.zone === 'do' && !i.since, prefix: i.since || '' }) : el('span', { class: 'due mute' }, ''),
  el('span', { class: 'r2' }, el('span', { class: 'meta' }, metaFor(i, today)), acts));
}

/** Hide a row from Today until tomorrow or for a week, in this browser only. */
function snoozeMenu(btn, key) {
  const pick = (days) => { S.later[key] = addDays(S.data.today, days); saveMem(); closePop(); hooksRender(); };
  popover(btn, el('div', { class: 'snzpop' }, el('h3', {}, 'Snooze'), el('p', { class: 'mute small' }, 'Hidden from Today in this browser. Nothing changes in your files.'),
    el('div', { class: 'row' }, el('button', { class: 'ib', type: 'button', onclick: () => pick(1) }, 'Until tomorrow'), el('button', { class: 'ib', type: 'button', onclick: () => pick(7) }, 'For 7 days'))));
}
let rerender = () => {};

// Several rows of one kind in a group: one control for all of them, asked first in the page.
const BULK = [
  { kind2: 'stale-app', action: 'close-out', label: (n) => `Close out all ${n}` },
  { kind2: 'quiet', action: 'dead', label: (n) => `Mark all ${n} dead` },
  { kind2: 'stale', action: 'park', label: (n) => `Park all ${n}` },
];
function bulkControls(items) {
  return BULK.map((b) => {
    const these = items.filter((i) => i.kind2 === b.kind2);
    if (these.length < 2) return null;
    const label = b.label(these.length);
    const box = el('span', { class: 'bulk' });
    const ask = () => box.replaceChildren(el('span', { class: 'bulk-q' }, `${label}? Each gets its own dated note; one Undo puts all ${these.length} back.`),
      el('button', { class: 'ib sm pri', type: 'button', dataset: { bulk: b.action }, onclick: () => runBulk(these, b.action, label) }, `Yes, ${label.charAt(0).toLowerCase()}${label.slice(1)}`),
      el('button', { class: 'ib sm', type: 'button', onclick: () => box.replaceChildren(open) }, 'Cancel'));
    const open = el('button', { class: 'ib sm', type: 'button', onclick: ask }, label);
    box.append(open);
    return box;
  });
}

function summaryLine(d, doItems, counts) {
  if (!doItems.length) return `Nothing is your move right now. ${counts.wait} waiting on others.`;
  const parts = d.doOrder.map((g) => [g, doItems.filter((i) => i.group === g).length]).filter(([, n]) => n)
    .map(([g, n]) => `${n} ${GROUP_WORDS[g][n === 1 ? 0 : 1]}`);
  return `${plural(doItems.length, 'thing is', 'things are')} your move: ${parts.join(', ')}. ${counts.wait} waiting on others.`;
}

// ---------------------------------------------------------------- side column

function agendaWhat(i) {
  if (i.kind === 'job') return 'Follow up';
  if (i.kind === 'event') return i.verb === 'Register' ? 'Registration closes' : ['Registered', 'Going'].includes(i.status) ? 'You are going' : 'Event';
  return i.zone === 'do' ? i.verb : 'Next with them';
}

function comingUp(d) {
  const end = addDays(d.today, 14);
  const all = d.todayView.zones.flatMap((z) => z.items)
    .filter((i) => i.day && i.day > d.today && i.day <= end && !i.since && i.zone !== 'arch')
    .sort((a, b) => a.day.localeCompare(b.day));
  const items = all.slice(0, 8);
  const box = el('section', { class: 'side-box' }, el('h2', {}, 'Next two weeks'));
  if (!items.length) { box.append(el('p', { class: 'mute' }, 'Nothing dated in the next two weeks.')); return box; }
  box.append(el('ol', { class: 'agenda' }, items.map((i) => {
    const dt = new Date(`${i.day}T12:00:00`);
    const who = i.kind === 'job' ? i.company || i.title : i.kind === 'person' ? i.name || i.title : i.title;
    return el('li', {}, el('button', { class: 'ag', type: 'button', onclick: () => openPane(i.kind, i.ref), dataset: { key: `${i.kind}:${i.ref}` } },
      el('span', { class: 'ag-d' }, el('b', {}, String(dt.getDate())), el('span', {}, dt.toLocaleDateString('en-GB', { weekday: 'short' }))),
      el('span', { class: 'ag-w' }, el('span', { class: 'one ag-t' }, who), el('span', { class: 'one mute' }, agendaWhat(i))),
      el('span', { class: 'ag-in mute' }, `in ${daysBetween(d.today, i.day)}d`)));
  })));
  if (all.length > items.length) box.append(el('p', { class: 'mute small ag-more' }, `And ${all.length - items.length} more by ${shortDate(all.at(-1).day, d.today)}, in Waiting.`));
  return box;
}

/**
 * The whole search on one scale: applications (applied, answered, interview, offer) beside
 * people (written to, replied, talking, met). career-ops' own pages count applications; the
 * people side and the two together are what only Cockpit has.
 */
function reached(d) {
  const jobs = d.funnel?.stages || [];
  const people = d.peopleFunnel || [];
  if (!jobs.length && !people.length) return null;
  const top = Math.max(1, ...jobs.map((x) => x.n), ...people.map((x) => x.n));
  const lane = (title, stages, cls) => el('div', { class: `lane ${cls}` }, el('h3', {}, title), el('ol', { class: 'funnel' }, stages.map((st) => {
    const bar = el('i', { 'aria-hidden': 'true' });
    bar.style.width = `${Math.max(st.n ? 3 : 0, Math.round((st.n / top) * 100))}%`;
    return el('li', {}, el('span', { class: 'fl' }, st.label), el('span', { class: 'fb' }, bar), el('b', { class: 'fn' }, String(st.n)));
  })));
  return el('section', { class: 'side-box' }, el('h2', {}, 'The search so far'),
    lane('Applications', jobs, 'l-jobs'),
    lane('People', people, 'l-people'),
    el('p', { class: 'mute small' }, `Applications: of ${d.funnel?.total || 0} roles in the tracker, counted at every stage a role reached. People: of ${d.people.length} people, counted at every stage a conversation reached. One scale for both, also when it ended later.`));
}

function boardGlance(d) {
  const open = d.board.columns.filter((c) => !c.terminal);
  return el('section', { class: 'side-box' }, el('h2', {}, 'On the board'),
    el('div', { class: 'glance' }, open.map((c) => el('a', { href: '#board', class: 'gl' }, el('b', {}, String(c.cards.length)), el('span', {}, c.label)))));
}

export function renderToday(view) {
  rerender = () => { view.replaceChildren(); renderToday(view); };
  const d = S.data;
  const tv = d.todayView;
  const zone = tv.zones.find((z) => z.id === S.zone) || tv.zones[0];
  const doItems = tv.zones[0].items.filter((i) => !snoozed(`${i.kind}:${i.ref}`, d.today));
  const counts = Object.fromEntries(tv.zones.map((z) => [z.id, z.items.filter((i) => !snoozed(`${i.kind}:${i.ref}`, d.today)).length]));
  const hidden = tv.zones.flatMap((z) => z.items).filter((i) => snoozed(`${i.kind}:${i.ref}`, d.today));
  const date = new Date(`${d.today}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  view.append(el('header', { class: 'page' },
    el('div', { class: 'ptitle' }, el('h1', {}, 'Today'), el('span', { class: 'date' }, date), el('p', { class: 'sub lead' }, summaryLine(d, doItems, counts))),
    el('div', { class: 'hacts' }, el('button', { class: 'ib pri', onclick: () => openForm('applied', openAppliedForm) }, icon('plus'), 'I applied'))));
  view.append(zoneTabs(tv.zones, zone.id, (z) => { S.zone = z; saveMem(); view.replaceChildren(); renderToday(view); }, counts));
  const main = el('div', { class: 'tmain' });
  view.append(el('div', { class: 'tgrid' }, main, el('aside', { class: 'tside', 'aria-label': 'At a glance' }, sendsPanel(), comingUp(d), reached(d), boardGlance(d))));
  const visible = zone.items.filter((i) => !snoozed(`${i.kind}:${i.ref}`, d.today));
  const snoozeLine = hidden.length ? el('p', { class: 'snoozed' }, icon('clock'), el('span', {}, `${plural(hidden.length, 'row')} snoozed, out of sight until later. `),
    el('button', { class: 'linkish', type: 'button', onclick: () => { for (const i of hidden) delete S.later[`${i.kind}:${i.ref}`]; saveMem(); hooksRender(); } }, 'Bring them back')) : null;
  // Saved items nobody processed yet are not rows (their people and events are already here once
  // they are processed): one line, with how to process them.
  const waiting = zone.id === 'do' ? toProcess(d) : 0;
  const processLine = waiting ? el('p', { class: 'snoozed processline' }, icon('lead'), el('span', {}, `${plural(waiting, 'saved lead')} to process: ${PROCESS_HINT}. `), el('a', { href: '#leads' }, 'Open Leads')) : null;
  if (processLine) main.append(processLine);
  if (!visible.length) { main.append(processLine ? el('span') : empty(EMPTY[zone.id](d)), snoozeLine); return; }
  if (zone.id !== 'do') { main.append(el('div', { class: 'tasks' }, visible.map((i) => taskRow(i, d.today))), snoozeLine); return; }
  for (const g of d.doOrder) {
    const items = visible.filter((i) => i.group === g);
    if (!items.length) continue;
    // Old drafts fold into one line: they must not bury the live work.
    const fold = g === 'stale' && !S.showAll[g];
    const shown = S.showAll[g] ? items : fold ? [] : items.slice(0, LIMIT);
    const why = !!S.why[g];
    const more = items.length > LIMIT || g === 'stale'
      ? el('button', { class: 'linkish', type: 'button', onclick: () => { S.showAll[g] = !S.showAll[g]; rerender(); } }, S.showAll[g] ? (g === 'stale' ? 'Hide them' : 'Show fewer') : `Show all ${items.length}`) : null;
    const bulk = bulkControls(items).filter(Boolean);
    main.append(el('section', { class: `tg ${fold ? 'folded' : ''}`, dataset: { group: g } },
      el('h2', {}, el('span', { class: 'gl-n' }, GROUP_LABEL[g] || g), el('span', { class: 'ct' }, String(items.length)),
        el('button', { class: `hint ${why ? 'on' : ''}`, type: 'button', 'aria-expanded': String(why), title: 'What puts a row here', onclick: () => { S.why[g] = !why; rerender(); } }, GROUP_HINT[g] || '', el('span', { class: 'hq', 'aria-hidden': 'true' }, why ? 'less' : 'why'))),
      why ? el('p', { class: 'whyp' }, GROUP_WHY[g] || '') : null,
      shown.length ? el('div', { class: 'tasks' }, shown.map((i) => taskRow(i, d.today))) : null,
      more || bulk.length ? el('div', { class: 'tfoot' }, more, ...bulk) : null));
  }
  if (snoozeLine) main.append(snoozeLine);
}
