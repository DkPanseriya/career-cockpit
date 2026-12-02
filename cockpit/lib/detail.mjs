// One record with everything a page or a skill shows about it: an application, a person, an
// event. Shared by the web server and the command line. Each throws with code 'not-found'.
import path from 'node:path';
import { findState, readFollowUps, readReport, readStates, readTracker } from './careerops-read.mjs';
import { readJobLinks } from './careerops-write.mjs';
import { eventStanding, ENTRY_VALUES, EVENT_STATUSES, EVENT_TYPES, isVerified, readEvents } from './events.mjs';
import { readMachineSummary, reportWithoutSummary } from './machine-summary.mjs';
import { CLOSE_REASONS, peopleWithTracks, PEOPLE_STATUSES, readPeople, readStepMarks } from './people.mjs';
import { planSteps } from './plan.mjs';
import { readSends } from './sends.mjs';
import { linksOf, readBriefText, readDraftText, readPlanText, readRows } from './store.mjs';
import { followUpDay, readAppNotes } from './appnotes.mjs';
import { alsoAtCompany, stepFile } from './round2.mjs';

const notFound = (what) => Object.assign(new Error(`No ${what}`), { code: 'not-found' });
const httpLink = (s) => { try { const u = new URL(String(s)); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } };

/** What a record is linked to, resolved to a title: [{ kind, id, title, status, note }]. */
export function linkedTo({ dataRoot }, ref, { people, events, rows }) {
  return linksOf(readRows(dataRoot, 'links'), ref).map(({ ref: r, note }) => {
    const kind = r.slice(0, r.indexOf(':'));
    const id = r.slice(r.indexOf(':') + 1);
    if (kind === 'job') { const j = rows.find((x) => x.num === Number(id)); return { kind, id: Number(id), title: j ? `${j.company}: ${j.role}` : `Row ${id}, not in the tracker`, status: j?.status || '', note }; }
    if (kind === 'person') { const p = people.find((x) => x.id === id); return { kind, id, title: p ? [p.name, p.company].filter(Boolean).join(', ') : id, status: p?.status || '', note }; }
    const e = events.find((x) => x.id === id);
    return { kind: 'event', id, title: e ? e.name : id, status: e?.status || '', note };
  });
}

/** A tracker row with its report (read only inside reports/), Machine Summary, posting links and follow-up. */
export function jobDetail(ctx, num) {
  const rows = readTracker(ctx).rows;
  const row = rows.find((r) => r.num === num);
  if (!row) throw notFound(`tracker row ${num}`);
  let report = null;
  let reportError = '';
  try { report = readReport(ctx, row.reportPath); } catch (e) { reportError = e.message; }
  const { states } = readStates(ctx);
  const posting = [row.url, ...(readJobLinks(ctx).get(num) || [])].filter((u) => u && httpLink(u));
  const { reportPath, ...plain } = row;
  return {
    row: { ...plain, report: reportPath ? path.relative(ctx.dataRoot, reportPath) : '' },
    summary: report ? readMachineSummary(report) : null,
    // The pane shows the summary's facts above the report, so its rendered copy leaves the block out.
    report, reportShown: report ? reportWithoutSummary(report) : null, reportError, posting: [...new Set(posting)],
    // career-ops leaves its follow-up pin after an undo; like Today, show it only while the row is Applied.
    followUp: (() => {
      if (findState(states, row.status)?.id !== 'applied') return null;
      const pin = readFollowUps(ctx).get(num) || null;
      const ours = readAppNotes(ctx.dataRoot, rows).get(num);
      const date = followUpDay(pin?.date, ours?.next_date);
      return date ? { ...(pin || {}), date, ours: !!ours?.next_date && date === ours.next_date } : null;
    })(),
    appNotes: (() => { const n = readAppNotes(ctx.dataRoot, rows).get(num); return n ? { notes: n.notes, next_date: n.next_date, mismatch: n.mismatch, company: n.company, role: n.role } : null; })(),
    linked: linkedTo(ctx, `job:${num}`, { people: readPeople(ctx), events: readEvents(ctx), rows }),
    also: alsoAtCompany(ctx, row.company, `job:${num}`),
    states: states.map((s) => s.label),
  };
}

/** A person with their track, plan steps and marks, plan and draft text, story (newest first) and links. */
export function personDetail(ctx, id, today) {
  const people = peopleWithTracks(ctx, { sends: readSends(ctx.dataRoot), today });
  const p = people.find((x) => x.id === id);
  if (!p) throw notFound(`person ${id}`);
  const marks = readStepMarks(ctx).get(p.plan) || new Map();
  let planText = '';
  try { planText = p.plan ? readPlanText(ctx.dataRoot, p.plan) : ''; } catch { /* a bad plan path reads as none */ }
  const draft = { path: p.draft || '', text: '', error: '' };
  try { draft.text = readDraftText(ctx.dataRoot, p.draft); } catch (e) { draft.error = e.message; }
  const brief = { path: p.brief || '', text: '', error: '' };
  try { brief.text = readBriefText(ctx.dataRoot, p.brief); } catch (e) { brief.error = e.message; }
  const { steps, track, ...row } = p;
  return {
    person: row, track: { ...track, timeline: undefined }, steps: planSteps(steps, marks, today, { replied: ['Replied', 'Conversation', 'Meeting'].includes(p.status) }).map((s) => ({ ...s, fileInfo: (s.files || []).map((f) => stepFile(ctx.dataRoot, f)) })), planText, draft, brief,
    also: alsoAtCompany(ctx, row.company, `person:${id}`),
    story: [...track.timeline].reverse(),
    linked: linkedTo(ctx, `person:${id}`, { people, events: readEvents(ctx), rows: readTracker(ctx).rows }),
    statuses: PEOPLE_STATUSES, closeReasons: CLOSE_REASONS.map((r) => r.label),
  };
}

/** An event with where its facts come from, how it stands today, and its links. */
export function eventDetail(ctx, id, today) {
  const events = readEvents(ctx);
  const e = events.find((x) => x.id === id);
  if (!e) throw notFound(`event ${id}`);
  return {
    event: e, verified: isVerified(e), standing: eventStanding(e, today),
    linked: linkedTo(ctx, `event:${id}`, { people: readPeople(ctx), events, rows: readTracker(ctx).rows }),
    statuses: EVENT_STATUSES, types: EVENT_TYPES, entries: ENTRY_VALUES,
  };
}
