// Leads: every item the user saved (captures.tsv, written by capture), with what came of it.
//
// Capture is only the way in. A lead joins the saved item to the rows it produced: people,
// events and companies-seen rows whose `item` is the capture id, the briefs and drafts those
// people name, and the career-ops tracker row when a job link was handed over. The cockpit
// reads captures.tsv and never writes it.
//
// The stage is derived on every read and never stored:
//   new         the item was not looked at yet                     (Not looked at)
//   sent_back   the user sent it back for another pass             (Sent back)
//   open        processed, and something it produced is still live (Open)
//   handled     processed, and everything it produced has ended    (Handled)
//   nothing     processed, and nothing was kept                    (Nothing kept)
// A lead the user closed in leads.tsv (Done, Deadline passed, ...) is Handled whatever its rows say.
// Live: a person not Dormant, Closed or Skipped; an event not over, archived or skipped; a
// tracker job that is not in a terminal state; a job link handed to career-ops that has no
// tracker row yet (it is waiting in career-ops' inbox).
import path from 'node:path';
import { COLUMNS } from '../../capture/lib/captures.mjs';
import { allLinks, normaliseLink } from '../../capture/lib/link.mjs';
import { readTable } from '../../capture/lib/tsv.mjs';
import { findState } from './careerops-read.mjs';
import { addDays, daysBetween, isDay } from './dates.mjs';
import { eventDay, eventStanding, readEvents, updateEvent } from './events.mjs';
import { closePerson, ENDED, readPeople, readPlan, readStepMarks } from './people.mjs';
import { applyStepMark, dayOffset, leadDay, parseActionPlan, planProgress, whenDay } from './plan.mjs';
import { addDatedNote, checkPlanPath, cockpitDir, linksOf, planPathFor, readRows, updateRows, writePlanText } from './store.mjs';

export const LEAD_STAGES = {
  new: 'Not looked at', sent_back: 'Sent back', open: 'Open', handled: 'Handled', nothing: 'Nothing kept',
};
export const LEADS_FILE = 'captures.tsv';
export const HANDOFF_DAYS = 7;
export const PROCESS_HINT = "say 'process my inbox' in Claude Code";

/** The saved items as written by capture (empty when there is no file). */
export function readCaptureRows({ dataRoot }) {
  return readTable(path.join(cockpitDir(dataRoot), LEADS_FILE), COLUMNS);
}

const day = (iso) => String(iso || '').slice(0, 10);
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const sameLink = (a, b) => !!a && !!b && normaliseLink(a) === normaliseLink(b);

/** The title of a lead not processed yet: the start of its saved text, else the link's host and path. */
export function leadTitle(c) {
  return clip(oneLine(c.text) || String(c.link || '').replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '') || c.id, 90);
}

/**
 * The subject of a processed lead, from what came of it (the kind says which to prefer): a person
 * is "<name>, <company>" (and N more), an event its name, a company its name, a job "<company>: <role>".
 * Falls back to the saved text.
 */
export function leadSubject(c, { people = [], events = [], companies = [], jobs = [] }) {
  const who = () => {
    const p = people[0];
    if (!p) return '';
    const base = [p.name, p.company].filter(Boolean).join(', ');
    return base && people.length > 1 ? `${base} and ${people.length - 1} more` : base;
  };
  const parts = {
    person: who, event: () => events[0]?.name || '', company: () => companies[0]?.name || '',
    job: () => (jobs[0] ? `${jobs[0].company}: ${jobs[0].role}` : ''),
  };
  const order = [c.kind, 'person', 'event', 'company', 'job'].filter((k) => parts[k]);
  for (const k of order) { const t = parts[k](); if (t) return clip(t, 90); }
  return leadTitle(c);
}

/** The stage of a capture row, given what it produced (`live` and `kept` are counts). */
export function leadStage(status, { live = 0, kept = 0, closed = false } = {}) {
  if (status === 'new') return 'new';
  if (status === 'sent_back') return 'sent_back';
  if (closed) return 'handled';
  if (live > 0) return 'open';
  return kept > 0 ? 'handled' : 'nothing';
}

// The views the page offers, one per lead, in the zones of every section.
export const LEAD_VIEWS = ['process', 'next', 'onthem', 'handled', 'nothing'];

/**
 * Leads from the saved items and what the rest of the install holds.
 * Input: { captures (rows), people (with .track), events, companies (companies-seen rows),
 * jobs (jobsFrom), trackerRows (parsed tracker, with url), jobLinks (Map row -> [link]),
 * links (links.tsv rows), states, todayView, today,
 * own: Map(item -> { row (leads.tsv), steps, marks }) for the leads that have a plan or a next date of their own }.
 * Returns the leads newest first, each:
 *   { id, saved, source, link, text, note, title, status, stage, stageLabel, kind, verdict, nextStep, result,
 *     sentTo, zone, view, verb, why,
 *     people: [{ id, name, role, company, status, due, move, next, live, zone }],
 *     events: [{ id, name, type, city, date, deadline, status, standing, live, zone }],
 *     companies: [{ name, link, line }], jobs: [{ num, company, role, status, score, via, live }],
 *     handoff: '' | text (a job link handed over with no tracker row to show yet),
 *     files: [{ path, label, owner }], next: null | { kind, ref, day, text, mine } }
 */
export function leadsFrom({ captures = [], people = [], events = [], companies = [], jobs = [], trackerRows = [], jobLinks = new Map(), links = [], states = [], todayView = null, today, own = new Map() }) {
  const doItems = new Map((todayView?.zones?.find((z) => z.id === 'do')?.items || []).map((i) => [`${i.kind}:${i.ref}`, i]));
  const itemOf = (kind, ref) => doItems.get(`${kind}:${ref}`) || null;
  const jobByNum = new Map(jobs.map((j) => [j.num, j]));
  const terminal = (status) => !!findState(states, status)?.terminal;
  const rowUrls = new Map();
  for (const r of trackerRows) rowUrls.set(r.num, [r.url, ...(jobLinks.get(r.num) || [])].filter(Boolean));
  for (const [num, urls] of jobLinks) if (!rowUrls.has(num)) rowUrls.set(num, urls);

  return captures.map((c) => {
    const mine = (r) => !!c.id && r.item === c.id;
    const ppl = people.filter(mine).map((p) => {
      const t = p.track || {};
      const live = !ENDED.includes(p.status);
      const it = itemOf('person', p.id);
      const who = [p.name, p.company].filter(Boolean).join(', ') || p.id;
      return {
        id: p.id, name: p.name || '', role: p.role || '', company: p.company || '', status: p.status, live, plan: p.plan || '',
        zone: it ? 'do' : live ? 'wait' : 'arch', due: live ? (t.due || p.next_date || '') : '',
        move: it ? 'mine' : t.move || '', verb: it?.verb || '',
        next: live ? (it?.why || t.plan?.next?.title || p.next_step || p.status) : p.status,
        label: who, brief: p.brief || '', draft: p.draft || '',
      };
    });
    const evs = events.filter(mine).map((e) => {
      const standing = eventStanding(e, today);
      const live = standing !== 'past';
      const it = itemOf('event', e.id);
      return {
        id: e.id, name: e.name, type: e.type || '', city: e.city || '', date: e.date || '', deadline: e.deadline || '', status: e.status, standing, live,
        zone: it ? 'do' : live ? 'wait' : 'arch', verb: it?.verb || '',
      };
    });
    const cos = companies.filter(mine).map((x) => ({ name: x.name, link: x.link || '', line: x.line || '' }));

    // The career-ops row: its URL is the capture's link, or the result names it ("as #5"), or
    // a person this item produced is linked to it in links.tsv. Each is stated, none guessed.
    const found = new Map();
    const add = (num, via) => {
      const j = jobByNum.get(num);
      if (!j || found.has(num)) return;
      found.set(num, { num, company: j.company, role: j.role, status: j.status, score: j.score, via, live: !terminal(j.status) });
    };
    // By the link actually handed to career-ops first, then the item's own link, then the links its text names.
    const tiers = [[[c.sent_link], 'the link handed to career-ops'], [[c.link], 'its link'], [allLinks(c.text), 'a link in its text']];
    for (const [cands, via] of tiers) {
      for (const cand of cands.filter(Boolean)) for (const [num, urls] of rowUrls) if (urls.some((u) => sameLink(u, cand))) add(num, via);
      if (found.size) break;
    }
    for (const m of String(c.result || '').matchAll(/(?:\bas\s+#|\brow\s+#?|\btracker\s+#)(\d+)/gi)) add(Number(m[1]), 'the result names it');
    for (const p of ppl) for (const l of linksOf(links, `person:${p.id}`)) if (l.ref.startsWith('job:')) add(Number(l.ref.slice(4)), `linked to ${p.name || p.id}`);
    const jobsOf = [...found.values()];
    // Handed over but no row to show: it waits in career-ops' inbox for its evaluation.
    const handoff = c.sent_to && !jobsOf.length ? "sent to career-ops' inbox" : '';
    // Nobody evaluated it for a week: the user decides (evaluate it there, or close the lead).
    const handedOn = (/\d{4}-\d{2}-\d{2}/.exec(c.sent_to || '') || [])[0] || day(c.updated_at);
    const handoffAge = handoff && handedOn ? daysBetween(handedOn, today) : 0;
    const handoffStale = !!handoff && handoffAge >= HANDOFF_DAYS;

    const files = [];
    const seen = new Set();
    for (const p of ppl) {
      for (const [rel, label] of [[p.brief, 'Company brief'], [p.draft, 'Draft']]) {
        if (rel && !seen.has(rel)) { seen.add(rel); files.push({ path: rel, label, owner: p.name || p.id }); }
      }
    }

    // The lead's own plan and next date (leads.tsv). A plan a person of this lead carries is theirs,
    // so it is not counted twice.
    const o = own.get(c.id);
    const closed = o?.row?.status === 'closed';
    const mine0 = ownInfo(o, ppl, today);
    const ownLive = !closed && !!mine0?.item;

    const live = ppl.filter((p) => p.live).length + evs.filter((e) => e.live).length + jobsOf.filter((j) => j.live).length + (handoff ? 1 : 0) + (ownLive ? 1 : 0);
    const kept = ppl.length + evs.length + cos.length + jobsOf.length + (handoff ? 1 : 0) + (mine0 ? 1 : 0);
    const stage = leadStage(c.status, { live, kept, closed });

    // The next move: the earliest day among what is the user's own move, else among everything live.
    const cands = [
      ...ppl.filter((p) => p.live).map((p) => ({ kind: 'person', ref: p.id, day: p.due, text: `${p.name || p.id}: ${p.next}`, mine: p.zone === 'do', verb: p.verb })),
      ...evs.filter((e) => e.live).map((e) => ({
        kind: 'event', ref: e.id, day: eventDay(e, today),
        text: e.zone === 'do' ? `${e.name}: registration closes ${e.deadline || e.date}` : `${e.name}: ${e.status === 'Watching' ? 'watching' : e.status.toLowerCase()}, ${e.date || 'no date'}`, mine: e.zone === 'do', verb: e.verb,
      })),
      ...jobsOf.filter((j) => j.live).map((j) => {
        const it = itemOf('job', j.num);
        return { kind: 'job', ref: j.num, day: jobByNum.get(j.num)?.followUp || '', text: `${j.company}: ${it?.why || j.status}`, mine: !!it, verb: it?.verb || '' };
      }),
      ...(handoffStale && !closed ? [{ kind: 'lead', ref: c.id, day: handedOn, text: `Handed to career-ops ${handoffAge} days ago, not evaluated yet: evaluate it, or close the lead`, mine: true, verb: 'Decide' }] : []),
      ...(ownLive ? [{ kind: 'lead', ref: c.id, day: mine0.item.day, text: mine0.item.why, mine: mine0.item.zone === 'do', verb: mine0.item.verb }] : []),
    ];
    const pool = cands.some((x) => x.mine) ? cands.filter((x) => x.mine) : cands;
    const byDay = (a, b) => String(a.day || '9999').localeCompare(String(b.day || '9999'));
    const first = [...pool].sort(byDay)[0] || null;
    const next = first ? { kind: first.kind, ref: first.ref, day: first.day || '', text: first.text, mine: first.mine } : null;

    let zone;
    let view;
    let verb = '';
    let why = '';
    if (stage === 'new' || stage === 'sent_back') {
      zone = 'do'; view = 'process'; verb = 'Process';
      why = stage === 'new' ? `Not looked at yet: ${PROCESS_HINT}` : `Sent back: ${PROCESS_HINT}`;
    } else if (stage === 'open') {
      if (next?.mine) { zone = 'do'; view = 'next'; verb = first.verb || 'Next step'; why = next.text; } else {
        zone = 'wait'; view = 'onthem';
        why = next ? next.text : handoff ? "Waiting in career-ops' inbox: run its evaluation there" : 'Waiting on them';
      }
    } else {
      zone = 'arch'; view = stage === 'nothing' ? 'nothing' : 'handled';
      why = stage === 'nothing' ? 'Nothing was kept from it' : closed ? `Closed${closeReason(o.row.notes) ? `: ${closeReason(o.row.notes)}` : ''}` : 'Everything it produced has ended';
    }

    return {
      id: c.id, saved: day(c.saved_at), source: c.source || '', link: c.link || '', text: c.text || '', note: c.note || '',
      title: c.status === 'new' || c.status === 'sent_back' ? leadTitle(c) : leadSubject(c, { people: ppl, events: evs, companies: cos, jobs: jobsOf }), status: c.status || 'new', stage, stageLabel: LEAD_STAGES[stage], kind: c.kind || '', verdict: c.verdict || '',
      nextStep: c.next_step || '', result: c.result || '', sentTo: c.sent_to || '', sentLink: c.sent_link || '',
      todayItem: closed ? null : mine0?.item || (handoffStale ? { zone: 'do', group: 'decide', verb: 'Decide', day: handedOn, since: 'handed over', why: `Handed to career-ops ${handoffAge} days ago, not evaluated yet: evaluate it, or close the lead`, acts: ['lead-close-handoff'], kind2: 'handoff-stale' } : null),
      zone, view, verb, why, closed, own: mine0 ? { ...mine0, closed, item: closed ? null : mine0.item } : closed ? { closed, notes: o.row.notes || '', plan: o.row.plan || '', nextDate: o.row.next_date || '', item: null } : null,
      // What closing the lead also ends (live people, events still only watched), shown before the close.
      alsoCloses: closed ? [] : [...ppl.filter((p) => p.live).map((p) => ({ kind: 'person', id: p.id, name: p.name || p.id })), ...evs.filter((e) => e.live && e.status === 'Watching').map((e) => ({ kind: 'event', id: e.id, name: e.name }))],
      people: ppl.map(({ label, brief, draft, ...p }) => p), events: evs, companies: cos, jobs: jobsOf, handoff, files, next,
    };
  }).sort((a, b) => String(b.saved).localeCompare(String(a.saved)) || (Number(String(b.id).slice(1)) || 0) - (Number(String(a.id).slice(1)) || 0));
}

const firstDone = (marks) => [...(marks || new Map()).values()].filter((m) => m.done_at && m.state !== 'skipped').map((m) => String(m.done_at).slice(0, 10)).sort()[0] || '';

const closeReason = (notes) => { const m = /(?:^|\| )\d{4}-\d{2}-\d{2}: closed: ([^|]+)/.exec([...String(notes || '').split(' | ')].reverse().join(' | ')); return m ? m[1].trim() : ''; };

/**
 * The lead's own plan and follow-up date as Today wants them, or null when it has neither.
 * { plan, nextDate, notes, shared, progress, move, day, item } where item is the Today row
 * ({ zone, group, verb, day, why, stepKey, acts }) or null when nothing is open.
 * The plan counts only while no person of the lead carries it (shared).
 */
function ownInfo(o, ppl, today) {
  if (!o || (!o.row.plan && !o.row.next_date)) return null;
  const { row } = o;
  const shared = !!row.plan && ppl.some((p) => p.plan === row.plan);
  const progress = shared ? null : planProgress(o.steps || [], o.marks || new Map(), today);
  const nx = progress?.next || null;
  const nextDate = row.next_date || '';
  let dayOfIt = nx ? leadDay(progress, nextDate, today) : nextDate;
  let move = '';
  let byNote = '';
  if (nx) {
    const rel = !nx.due && !nx.planned ? dayOffset(nx.when) : 0;
    if (rel) {
      // "day 7, if no reply": N days after the first done step of this plan; while none is done it is not due.
      const base = firstDone(o.marks);
      dayOfIt = base ? addDays(base, rel) : '';
      move = base && dayOfIt <= today ? 'mine' : nx.mine ? 'later' : 'theirs';
      if (base && dayOfIt < today) byNote = ` (was due ${dayOfIt})`;
    } else if (!nx.due && nx.planned && nx.mine && /\bby\b/i.test(nx.when)) {
      // "by 15 Jan 2027": the user's own step is Do now from a week before, and overdue once the day has passed.
      dayOfIt = nx.planned;
      move = nx.planned <= addDays(today, 7) ? 'mine' : 'later';
      byNote = nx.planned < today ? ` (was due ${nx.planned})` : ` (by ${nx.planned})`;
    } else move = nx.mine ? (dayOfIt && dayOfIt > today ? 'later' : 'mine') : 'theirs';
  } else if (nextDate) move = nextDate <= today ? 'mine' : 'later';
  let item = null;
  // The last dated step is the deadline. Passed while steps are still open, and no newer date set by the user:
  // the lead asks for a decision instead of listing a step nobody can do any more.
  const dates = (o.steps || []).map((s) => whenDay(s.when, today)).filter(Boolean).sort();
  const deadline = dates[dates.length - 1] || '';
  if (!shared && nx && deadline && deadline < today && !(nextDate && nextDate > today)) {
    return {
      plan: row.plan || '', nextDate, notes: row.notes || '', shared, move: 'mine', day: deadline, deadline,
      item: { zone: 'do', group: 'decide', verb: 'Decide', day: deadline, why: `Deadline ${deadline} passed: close it or set a new date`, acts: ['lead-close-deadline', 'lead-later'], kind2: 'deadline-passed' },
      progress: { total: progress.total, done: progress.done, skipped: progress.skipped, next: { n: nx.n, key: nx.key, title: nx.title, when: nx.when, mine: nx.mine } },
    };
  }
  if (move) {
    const mineNow = move === 'mine';
    if (nx) {
      item = { zone: mineNow ? 'do' : 'wait', group: mineNow ? 'steps' : '', verb: mineNow ? 'Next step' : '', day: dayOfIt, why: `Step ${nx.n} of ${progress.total}: ${nx.title}${byNote}`, stepKey: nx.key, acts: mineNow ? ['lead-step-done'] : [] };
    } else {
      item = { zone: mineNow ? 'do' : 'wait', group: mineNow ? 'followups' : '', verb: mineNow ? 'Follow up' : '', day: nextDate, why: mineNow ? `Follow-up date ${nextDate} has come` : `Follow up on ${nextDate}`, acts: mineNow ? ['lead-followed'] : [] };
    }
  }
  return {
    plan: row.plan || '', nextDate, notes: row.notes || '', shared, move, day: dayOfIt || '', item,
    progress: progress ? { total: progress.total, done: progress.done, skipped: progress.skipped, next: progress.next ? { n: progress.next.n, key: progress.next.key, title: progress.next.title, when: progress.next.when, mine: progress.next.mine } : null } : null,
  };
}

// ------------------------------------------------------------------ the lead's own file: leads.tsv
// item, plan, next_date, status (open | closed | empty), notes (dated), updated. Written only by the
// cockpit (page and command line). A lead's plan is plans/<item>.md and its step marks are in steps.tsv,
// exactly like a person's.

export const LEAD_CLOSE_REASONS = ['Done', 'Not a fit', 'Deadline passed', 'Programme closed', 'Became an application', 'Other'];

const notFound = (what) => Object.assign(new Error(`No ${what}`), { code: 'not-found' });
const ITEM = /^c\d+$/;

/** The leads.tsv rows as Map(item -> row). */
export function readLeadRows({ dataRoot }) {
  return new Map(readRows(dataRoot, 'leads').map((r) => [r.item, r]));
}

/** For loadCockpit: Map(item -> { row, steps, marks }) of every row in leads.tsv. */
export function leadOwnStates({ dataRoot }) {
  const marks = readStepMarks({ dataRoot });
  const out = new Map();
  for (const [item, row] of readLeadRows({ dataRoot })) {
    let steps = [];
    if (row.plan) { try { steps = readPlan({ dataRoot }, row.plan); } catch { steps = []; } }
    out.set(item, { row, steps, marks: marks.get(row.plan) || new Map() });
  }
  return out;
}

function leadChange(dataRoot, item, fn) {
  if (!ITEM.test(String(item))) throw new Error(`"${item}" is not a saved item (like c3)`);
  if (!readCaptureRows({ dataRoot }).some((c) => c.id === item)) throw notFound(`lead ${item}`);
  return updateRows(dataRoot, 'leads', (rows) => {
    let row = rows.find((r) => r.item === item);
    if (!row) { row = { item, plan: '', next_date: '', status: '', notes: '', updated: '' }; rows.push(row); }
    fn(row);
    return { ...row };
  });
}

/** Set a lead's next date and/or add a dated note. A closed lead stays closed: use reopenLead. */
export function updateLead({ dataRoot }, item, { next_date, note } = {}, today) {
  if (next_date !== undefined && next_date !== '' && !isDay(next_date)) throw new Error('next_date must be YYYY-MM-DD');
  if (next_date === undefined && !String(note || '').trim()) throw new Error('Nothing to change: give a next date or a note');
  return leadChange(dataRoot, item, (row) => {
    if (next_date !== undefined) { row.next_date = next_date; if (next_date) row.notes = addDatedNote(row.notes, today, `next date ${next_date}`); }
    if (String(note || '').trim()) row.notes = addDatedNote(row.notes, today, note);
    if (!row.status) row.status = 'open';
    row.updated = today;
  });
}

// The reason a person gets when their lead closes. Deadline passed and Programme closed read as
// the deadline having passed; Other has no better word than "Not a fit".
export const PERSON_REASON = { Done: 'Talked, ended well', 'Became an application': 'Became an application', 'Not a fit': 'Not a fit', 'Deadline passed': 'Deadline passed', 'Programme closed': 'Deadline passed', Other: 'Not a fit' };

/**
 * Close a lead. Unless keepRows, also ends what is still live under it: people are closed with the
 * mapped reason (PERSON_REASON), events still only Watching become Skipped (a Registered or Going
 * event stays: the user is attending). Returns the leads.tsv row plus alsoClosed { people, events } (ids).
 */
export function closeLead(ctx, item, reason, today, { keepRows = false } = {}) {
  if (!LEAD_CLOSE_REASONS.includes(reason)) throw new Error(`reason must be one of: ${LEAD_CLOSE_REASONS.join(', ')}`);
  const { dataRoot } = ctx;
  if (!/^c\d+$/.test(String(item)) || !readCaptureRows({ dataRoot }).some((c) => c.id === item)) throw notFound(`lead ${item}`);
  const also = { people: [], events: [] };
  if (!keepRows) {
    for (const p of readPeople(ctx).filter((x) => x.item === item && !ENDED.includes(x.status))) { closePerson(ctx, p.id, PERSON_REASON[reason], today); also.people.push(p.id); }
    for (const e of readEvents(ctx).filter((x) => x.item === item && x.status === 'Watching' && eventStanding(x, today) !== 'past')) { updateEvent(ctx, e.id, { status: 'Skipped' }, today); also.events.push(e.id); }
  }
  const row = leadChange(dataRoot, item, (r) => {
    r.status = 'closed';
    r.next_date = '';
    r.notes = addDatedNote(r.notes, today, `closed: ${reason}${also.people.length + also.events.length ? ` (also ended ${[...also.people, ...also.events].join(', ')})` : ''}`);
    r.updated = today;
  });
  return { ...row, alsoClosed: also };
}

export function reopenLead({ dataRoot }, item, today) {
  return leadChange(dataRoot, item, (row) => {
    row.status = 'open';
    row.notes = addDatedNote(row.notes, today, 'reopened');
    row.updated = today;
  });
}

/** Store a lead's Action plan as plans/<item>.md (refuses a file with no step). Returns { plan, steps }. */
export function saveLeadPlan({ dataRoot }, item, markdown, today) {
  const steps = parseActionPlan(markdown);
  if (!steps.length) throw new Error('The plan has no steps. It needs a "## Action plan" heading and steps written "### 1. <title>" (see DATA.md, plans/<name>.md).');
  const rel = planPathFor(item);
  leadChange(dataRoot, item, (row) => { row.plan = rel; if (!row.status) row.status = 'open'; row.updated = today; });
  writePlanText(dataRoot, rel, markdown);
  return { plan: rel, steps };
}

/**
 * Mark one step of a lead's own plan: change = { done?, state?, due? }. Only the step marks change:
 * a lead has no status to move. Returns { mark }.
 */
export function markLeadStep({ dataRoot }, { item, step, ...chg }, today) {
  const row = readLeadRows({ dataRoot }).get(item);
  if (!row?.plan) throw Object.assign(new Error(`${item} has no plan of its own`), { code: 'not-found' });
  const rel = checkPlanPath(row.plan);
  if (!readPlan({ dataRoot }, rel).some((s) => s.key === step)) throw notFound(`step "${step}" in ${rel}`);
  const mark = updateRows(dataRoot, 'steps', (rows) => {
    const i = rows.findIndex((r) => r.plan === rel && r.step === step);
    const m = applyStepMark(i >= 0 ? rows[i] : null, chg, today);
    if (i >= 0) rows.splice(i, 1);
    if (m) rows.push({ plan: rel, step, ...m });
    return m;
  });
  return { mark };
}

/** How many leads wait for Claude Code to process them (not looked at, or sent back). */
export const leadsToProcess = (leads) => leads.filter((l) => l.stage === 'new' || l.stage === 'sent_back').length;
