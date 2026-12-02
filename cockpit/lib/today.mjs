// Today and the board: pure functions over jobs, people and events that were already read.
//
// Four zones, in this order everywhere: Do now (the user's move), Waiting (theirs), Backlog
// (nobody has triaged it), Archive (done or closed). Inside Do now, items run in the order
// they pay off: answers, deadlines, apply, next steps, follow-ups, first messages, decisions.
import { daysBetween } from './dates.mjs';
import { eventDay, eventScore, eventStanding } from './events.mjs';
import { findState } from './careerops-read.mjs';
import { ENDED, NOT_STARTED, staleDraft } from './people.mjs';
import { IN_PROCESS, TALKING } from './plan.mjs';
import { linksOf } from './store.mjs';

export const APPLY_THRESHOLD = 4.0;
// Evaluated from SECOND_LOOK_MIN up to the apply bar is worth a second look: the user's call
// (apply with a reason, or pass), not backlog. Below SECOND_LOOK_MIN it waits in the backlog.
export const SECOND_LOOK_MIN = 3.5;
export const SECOND_LOOK_MAX = APPLY_THRESHOLD;
export const CLOSE_OUT_DAYS = 60;
export const ZONES = [
  { id: 'do', label: 'Do now' }, { id: 'wait', label: 'Waiting' }, { id: 'back', label: 'Backlog' }, { id: 'arch', label: 'Archive' },
];
export const DO_ORDER = ['answers', 'deadlines', 'apply', 'second', 'steps', 'followups', 'first', 'decide', 'stale'];
export const VERBS = ['Reply', 'Apply', 'Next step', 'First message', 'Follow up', 'Decide', 'Register'];
// Job states whose next move is the user's: they answered.
export const ANSWER_STATES = ['responded', 'assessment', 'interview', 'offer'];
// The one or two actions that finish a Do now row without opening it (the page labels them).
export const ANSWER_ACTS = { responded: ['to-interview', 'no'], assessment: ['to-interview', 'no'], interview: ['to-offer', 'no'], offer: ['accept', 'decline'] };
// What each answer asks of the user. All stay in the Answers group at the top of Do now.
export const ANSWER_VERBS = {
  responded: ['Reply', 'they answered, the next move is yours'],
  assessment: ['Next step', 'do the test'],
  interview: ['Next step', 'prepare the next round'],
  offer: ['Decide', 'accept, negotiate or decline'],
};

/**
 * Jobs as Today and the board want them, from tracker rows. `appliedOn` = Map(row -> day)
 * from the sends log, `followUps` = readFollowUps(), `summaries` = Map(row -> Machine Summary),
 * `since` = Map(row -> day it entered its status) (insight.mjs stageSince), `links` = the
 * cockpit's links.tsv rows. `location` is the tracker's Location column, else the report's.
 */
export function jobsFrom(rows, { appliedOn = new Map(), followUps = new Map(), summaries = new Map(), since = new Map(), links = [] } = {}) {
  return rows.map((r) => {
    const summary = summaries.get(r.num) || null;
    const via = r.via && r.via !== '—' ? r.via : '';
    return {
      num: r.num, company: r.company, role: r.role, status: r.status, score: r.score, date: r.date,
      notes: r.notes, via, reportPath: r.reportPath,
      location: r.location || (summary?.found ? String(summary.posting_location || '') : ''),
      appliedOn: appliedOn.get(r.num) || '',
      followUp: followUps.get(r.num)?.date || '',
      stageSince: since.get(r.num) || r.date || '',
      nextAction: summary?.found ? String(summary.next_action || '') : '',
      linked: linksOf(links, `job:${r.num}`).map((l) => l.ref),
      summary,
    };
  });
}

const item = (kind, ref, zone, group, verb, day, why, extra = {}) => ({ kind, ref, zone, group, verb, day: day || '', why, ...extra });

function jobItem(j, states, today, threshold) {
  const st = findState(states, j.status);
  const id = st?.id || '';
  const base = { title: `${j.company}: ${j.role}`, score: j.score, status: j.status, company: j.company, role: j.role, location: j.location || '', via: j.via || '', stageSince: j.stageSince || '', linked: j.linked || [] };
  if (ANSWER_STATES.includes(id)) {
    const [verb, why] = ANSWER_VERBS[id] || ANSWER_VERBS.responded;
    return item('job', j.num, 'do', 'answers', verb, j.followUp || '', `${st.label}: ${why}`, { ...base, acts: ANSWER_ACTS[id] || [] });
  }
  if (st?.terminal) return item('job', j.num, 'arch', '', '', '', `${j.status}`, base);
  if (id === 'evaluated') {
    if (j.score !== null && j.score >= threshold) return item('job', j.num, 'do', 'apply', 'Apply', '', `Evaluated at ${j.score} of 5, at or above ${threshold}, not applied yet`, { ...base, acts: ['applied', 'pass'] });
    if (j.score !== null && j.score >= SECOND_LOOK_MIN && j.score < Math.min(threshold, SECOND_LOOK_MAX)) return item('job', j.num, 'do', 'second', 'Decide', '', `Evaluated at ${j.score} of 5: apply with a reason, or pass`, { ...base, acts: ['applied', 'pass'] });
    return item('job', j.num, 'back', '', '', '', j.score === null ? 'Evaluated, no score' : `Evaluated at ${j.score} of 5, below ${threshold}`, base);
  }
  if (id === 'applied') {
    const since = j.appliedOn || j.date;
    const idle = since ? daysBetween(since, today) : 0;
    const later = !!j.followUp && j.followUp > today;
    if (idle >= CLOSE_OUT_DAYS && !later) return item('job', j.num, 'do', 'decide', 'Decide', since, `Applied ${idle} days ago, no answer: close it out or keep waiting`, { ...base, since: 'applied', acts: ['close-out', 'keep-waiting'], kind2: 'stale-app' });
    if (j.followUp && j.followUp <= today) return item('job', j.num, 'do', 'followups', 'Follow up', j.followUp, `Follow-up date ${j.followUp} has come`, { ...base, acts: ['app-followed', 'no'] });
    // Without a follow-up date the day is when it was applied: in the past by definition, never overdue.
    return item('job', j.num, 'wait', '', '', j.followUp || since, j.followUp ? `Applied ${since}, follow up on ${j.followUp}` : `Applied ${since}, waiting for an answer`, { ...base, since: j.followUp ? '' : 'applied' });
  }
  return item('job', j.num, 'back', '', '', '', st ? `${j.status}` : `"${j.status}" is not a state career-ops knows`, base);
}

function personItem(p, today) {
  const t = p.track || {};
  const base = { title: [p.name, p.company].filter(Boolean).join(', '), status: p.status, name: p.name || '', company: p.company || '', role: p.role || '' };
  const nx = t.plan?.next;
  if (ENDED.includes(p.status)) return item('person', p.id, 'arch', '', '', '', p.status, base);
  if (TALKING.includes(p.status)) {
    if (t.move === 'mine') return item('person', p.id, 'do', 'answers', 'Reply', t.due, `${p.status}: the next move is yours`, { ...base, acts: ['replied'] });
    return item('person', p.id, 'wait', '', '', t.due, t.move === 'later' ? `${p.status}, next on ${t.due}` : `${p.status}, waiting on them`, base);
  }
  if (p.status === IN_PROCESS) {
    if (t.quiet) return item('person', p.id, 'do', 'decide', 'Decide', t.lastTouch, `Contacted ${daysBetween(t.lastTouch || p.added, today)} days ago, no reply: dead, or still waiting?`, { ...base, since: 'contacted', acts: ['dead', 'wait'], kind2: 'quiet' });
    if (t.flag?.kind === 'leftout') return item('person', p.id, 'do', 'decide', 'Decide', t.due, `${t.flag.text}: close it, or one more follow-up`, { ...base, acts: ['close-noreply', 'one-more'], kind2: 'leftout' });
    if (t.flag?.kind === 'nodate') return item('person', p.id, 'do', 'decide', 'Decide', '', `${t.flag.text}: set a date or close it`, { ...base, acts: ['later', 'close-noreply'], kind2: 'nodate' });
    if (t.move === 'mine') {
      if (nx?.mine) return item('person', p.id, 'do', 'steps', 'Next step', t.due, `Step ${nx.n} of ${t.plan.total}: ${nx.title}`, { ...base, acts: ['step-done'], stepKey: nx.key });
      return item('person', p.id, 'do', 'followups', 'Follow up', t.due, `Follow-up date ${t.due} has come`, { ...base, acts: ['person-followed', 'close-noreply'] });
    }
    return item('person', p.id, 'wait', '', '', t.due, nx ? `Step ${nx.n}: ${nx.title}` : 'Waiting on them', base);
  }
  // A draft nobody sent for a month: the user parks it or keeps it.
  if (staleDraft(p, today)) return item('person', p.id, 'do', 'stale', 'Decide', '', `Drafted ${daysBetween(p.next_date || p.added, today)} days ago, never sent: park it or keep it`, { ...base, acts: ['park', 'keep'], kind2: 'stale' });
  // Not started: a draft or a plan means the first message is ready to go.
  if (NOT_STARTED.includes(p.status) && (p.status === 'Drafted' || p.plan || p.draft)) {
    const first = nx ? `Step ${nx.n}: ${nx.title}` : 'The first message is drafted';
    return item('person', p.id, 'do', 'first', 'First message', p.next_date || '', first, { ...base, acts: ['sent'] });
  }
  return item('person', p.id, 'back', '', '', '', 'Found, nothing drafted yet', base);
}

// A lead's own plan step or follow-up date (lib/leads.mjs ownInfo): only leads whose people do not
// carry the same plan, so nothing is listed twice.
function leadItem(l) {
  const it = l.todayItem;
  return item('lead', l.id, it.zone, it.group, it.verb, it.day, it.why, { title: l.title, status: l.stageLabel, acts: it.acts, stepKey: it.stepKey, kind2: it.kind2, since: it.since || '' });
}

function eventItem(e, today) {
  const base = { title: e.name, status: e.status, score: eventScore(e), city: e.city || '', type: e.type || '', date: e.date || '' };
  const standing = eventStanding(e, today);
  // Still Watching with the registration deadline behind it and the event not over: a decision, with the deadline on the row.
  if (e.status === 'Watching' && e.deadline && e.deadline < today && standing !== 'past') {
    return item('event', e.id, 'do', 'decide', 'Decide', e.deadline, `Registration deadline ${e.deadline} passed: registered anyway, or skip it`, { ...base, acts: ['registered', 'not-this'], kind2: 'deadline-passed' });
  }
  if (standing === 'register') {
    const closes = e.deadline || e.date;
    const sc = eventScore(e);
    return item('event', e.id, 'do', 'deadlines', 'Register', closes, `Registration closes ${closes}${sc === null ? ', not scored yet' : `, scored ${sc} of 10`}`, { ...base, acts: ['registered', 'not-this'] });
  }
  if (standing === 'upcoming') return item('event', e.id, 'wait', '', '', e.date, `${e.status}, starts ${e.date}`, base);
  if (standing === 'past') return item('event', e.id, 'arch', '', '', e.date, e.status === 'Watching' ? 'Over' : e.status, base);
  return item('event', e.id, 'back', '', '', eventDay(e, today), eventScore(e) === null ? 'Watching, not scored' : `Watching, scored ${eventScore(e)} of 10`, base);
}

const byDay = (a, b) => String(a.day || '9999').localeCompare(String(b.day || '9999'));

/**
 * Everything in four zones. Input: { jobs (jobsFrom), people (with .track), events, states,
 * today, threshold }. Returns { today, zones: [{ id, label, items }], counts: { do, wait, back, arch } }.
 * Each item: { kind: job|person|event, ref, zone, group, verb, day, why, title, score, status, since? }.
 * `since` ('applied', 'contacted') says the day is when that happened, not a day anything is
 * due: it is never shown as overdue.
 */
export function todayModel({ jobs = [], people = [], events = [], leads = [], states, today, threshold = APPLY_THRESHOLD }) {
  const all = [
    ...leads.filter((l) => l.todayItem).map((l) => leadItem(l)),
    ...jobs.map((j) => jobItem(j, states, today, threshold)),
    ...people.map((p) => personItem(p, today)),
    ...events.map((e) => eventItem(e, today)),
  ];
  const zones = ZONES.map((z) => {
    let items = all.filter((i) => i.zone === z.id);
    if (z.id === 'do') {
      items = items.sort((a, b) => DO_ORDER.indexOf(a.group) - DO_ORDER.indexOf(b.group)
        || (a.group === 'apply' ? (b.score ?? 0) - (a.score ?? 0) : 0) || byDay(a, b));
    } else items = items.sort(byDay);
    return { ...z, items };
  });
  // Saved items nobody processed yet are not rows (their people and events show once processed): one line.
  const toProcess = leads.filter((l) => l.stage === 'new' || l.stage === 'sent_back').length;
  const processLine = toProcess ? `${toProcess} saved ${toProcess === 1 ? 'lead' : 'leads'} to process: say 'process my inbox' in Claude Code` : '';
  return { today, zones, counts: Object.fromEntries(zones.map((z) => [z.id, z.items.length])), toProcess, processLine };
}

/**
 * The board over career-ops' job states: open states in file order, then the terminal ones
 * (marked `terminal`, so the page can group them). Each card carries what a drag needs:
 * the row number and the states it may move to (every other state).
 * A row whose status is no known state goes in an "Unknown" column at the end.
 */
export function boardModel({ jobs = [], states }) {
  const ordered = [...states.filter((s) => !s.terminal), ...states.filter((s) => s.terminal)];
  const columns = ordered.map((s) => ({ id: s.id, label: s.label, terminal: s.terminal, cards: [] }));
  const unknown = { id: 'unknown', label: 'Unknown', terminal: false, cards: [] };
  for (const j of jobs) {
    const st = findState(states, j.status);
    // The follow-up shows only while the row is Applied: career-ops leaves its pin after an undo.
    const card = {
      num: j.num, company: j.company, role: j.role, score: j.score, status: j.status,
      location: j.location || '', via: j.via || '', stageSince: j.stageSince || '',
      followUp: st?.id === 'applied' ? j.followUp || '' : '', nextAction: j.nextAction || '', linked: j.linked || [],
      targets: ordered.filter((s) => s !== st).map((s) => s.label),
    };
    (st ? columns.find((c) => c.id === st.id) : unknown).cards.push(card);
  }
  for (const c of columns) c.cards.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.num - a.num);
  return { columns: unknown.cards.length ? [...columns, unknown] : columns };
}
