// The cockpit's back end in one import. Every function takes { dataRoot, projectRoot } (from
// career-ops' doctor.mjs, see capture/lib/careerops.mjs locateCareerOps) or rows already read.
import path from 'node:path';
import { readStatusLog, readFollowUps, readReport, readStates, readTracker, inboxPending } from './careerops-read.mjs';
import { readMachineSummary } from './machine-summary.mjs';
import { localToday } from './dates.mjs';
import { readEvents } from './events.mjs';
import { peopleWithTracks } from './people.mjs';
import { appliedDays, readSends, sendsSummary, syncApplications } from './sends.mjs';
import { readRows } from './store.mjs';
import { boardModel, jobsFrom, todayModel } from './today.mjs';
import { reachedFunnel, stageSince } from './insight.mjs';
import { followUpDay, readAppNotes } from './appnotes.mjs';
import { peopleReached } from './round2.mjs';

export * from './careerops-read.mjs';
export * from './careerops-write.mjs';
export * from './dates.mjs';
export * from './detail.mjs';
export * from './events.mjs';
export * from './appnotes.mjs';
export * from './undo.mjs';
export * from './round2.mjs';
export * from './search.mjs';
export * from './insight.mjs';
export * from './machine-summary.mjs';
export * from './people.mjs';
export * from './plan.mjs';
export * from './sends.mjs';
export * from './store.mjs';
export * from './today.mjs';
export { locateCareerOps } from '../../capture/lib/careerops.mjs';

/**
 * Everything the page shows, in one read. With `sync: true` (the default) the sends log is
 * first brought up to date with the tracker; that writes only data/cockpit/sends.tsv and
 * tracker-snapshot.json, never a career-ops file. Pass `sync: false` for a read with no write.
 * Returns { today, states, statesWarning, tracker, jobs, people, events, links, sends, streak,
 *           todayView, board, funnel, inboxPending, synced }.
 */
export function loadCockpit({ dataRoot, projectRoot }, { today = localToday(), sync = true, threshold } = {}) {
  const st = readStates({ projectRoot, dataRoot });
  const tracker = readTracker({ dataRoot });
  const ledger = readStatusLog({ dataRoot });
  const synced = sync && tracker.exists ? syncApplications(dataRoot, { rows: tracker.rows, ledger, states: st.states, today }) : null;
  const sends = readSends(dataRoot);
  const summaries = new Map();
  // Only reports inside <dataRoot>/reports/ are read: the link is text anyone could have written.
  for (const r of tracker.rows) if (r.reportPath) { try { const md = readReport({ dataRoot }, r.reportPath); if (md !== null) summaries.set(r.num, readMachineSummary(md)); } catch { /* unreadable or outside reports/ */ } }
  const links = readRows(dataRoot, 'links');
  const since = stageSince(tracker.rows, ledger, st.states);
  // The follow-up day is the later of career-ops' pin and the cockpit's own (app-notes.tsv).
  const pins = readFollowUps({ dataRoot });
  const ours = readAppNotes(dataRoot, tracker.rows);
  const followUps = new Map(tracker.rows.map((r) => [r.num, { date: followUpDay(pins.get(r.num)?.date, ours.get(r.num)?.next_date) }]));
  const jobs = jobsFrom(tracker.rows, { appliedOn: appliedDays(sends), followUps, summaries, since, links })
    .map((j) => ({ ...j, appNotes: ours.get(j.num)?.mismatch ? '' : ours.get(j.num)?.notes || '', appNotesMismatch: !!ours.get(j.num)?.mismatch }));
  const people = peopleWithTracks({ dataRoot }, { sends, today });
  const events = readEvents({ dataRoot });
  return {
    today,
    states: st.states,
    statesWarning: st.warning,
    tracker: { file: tracker.file, exists: tracker.exists, headers: tracker.headers, rows: tracker.rows },
    jobs, people, events,
    links,
    sends,
    streak: sendsSummary(sends, today),
    todayView: todayModel({ jobs, people, events, states: st.states, today, threshold }),
    board: boardModel({ jobs, states: st.states }),
    funnel: reachedFunnel(tracker.rows, ledger, st.states),
    peopleFunnel: peopleReached(people),
    inboxPending: inboxPending({ dataRoot }),
    synced,
    dataDir: path.join(dataRoot, 'data', 'cockpit'),
  };
}
