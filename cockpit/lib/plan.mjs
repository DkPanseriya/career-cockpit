// An Action plan: the numbered steps for reaching one person, kept as markdown, and the
// marks the user puts on them (done, skipped, mine, on them, a day). Pure functions.
//
// Plan grammar (one file per plan, plans/<name>.md):
//
//   ## Action plan
//   ### 1. Connection note to Jonas
//   - When: now                      a day or a condition: "day 3, if accepted", "29 Nov"
//   - Who: Jonas Reuter, Head of Operations
//   - Link: https://...
//   - Files: cv.pdf; letter.pdf
//   one optional line of guidance
//   ```
//   text to paste
//   ```
//
// A step is identified by the slug of its title, so renumbering keeps its marks.
import { daysBetween, isDay, laterOf } from './dates.mjs';

export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Steps of the `## Action plan` section, in file order: { n, key, title, when, who, link, files[], copy[], note }. */
export function parseActionPlan(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^## Action plan\s*$/i.test(l));
  if (start < 0) return [];
  const steps = [];
  let step = null;
  let fence = null;
  let guide = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (fence !== null) {
      if (/^```/.test(l)) { step.copy.push({ text: fence.join('\n'), label: guide.join(' ') }); guide = []; fence = null; } else fence.push(l);
      continue;
    }
    if (/^##? /.test(l)) break; // the next section of the file
    const h = /^###\s+(\d+)\.\s+(.+?)\s*$/.exec(l);
    if (h) {
      if (step) step.note = [step.note, ...guide].filter(Boolean).join(' ');
      guide = [];
      step = { n: Number(h[1]), key: slug(h[2]), title: h[2], when: '', who: '', link: '', files: [], copy: [], note: '' };
      steps.push(step);
      continue;
    }
    if (!step) continue;
    if (/^```/.test(l)) { fence = []; continue; }
    const f = /^\s*-\s+(When|Who|Link|Files?):\s*(.+?)\s*$/i.exec(l);
    if (f) {
      const k = f[1].toLowerCase();
      if (k.startsWith('file')) step.files.push(...f[2].split(';').map((x) => x.trim()).filter(Boolean));
      else step[k] = f[2];
    } else if (l.trim()) {
      // Guidance before the first fence is the step's note; between fences it labels the next one.
      if (step.copy.length) guide.push(l.trim()); else step.note = [step.note, l.trim()].filter(Boolean).join(' ');
    }
  }
  if (step && guide.length) step.note = [step.note, ...guide].filter(Boolean).join(' ');
  return steps;
}

// ------------------------------------------------------------------ whose move a step is

// A When line that opens with one of these is the user's to do now.
const MINE_NOW = /^\s*(now|today|asap|done|with step|after step)\b/i;
// Otherwise a step that waits on the other side, or on the clock after they act, is theirs.
const WAITS_WHEN = /accept|repl|answer|respond|\boffers?\b|\bcall\b|\bif\b|\bmeet|\bafter (a|an|the|he|she|they|someone|it)\b|\bdays?\b[^.]*\bafter\b|\bday \d+/i;
const WAITS_TITLE = /\b(if|once|when|after) (he|she|they|someone|it)\b|\b(if|once) (accepted|interested)\b/i;

export const stepIsMine = (when, title = '') =>
  MINE_NOW.test(String(when || '')) || !(WAITS_WHEN.test(String(when || '')) || WAITS_TITLE.test(String(title || '')));

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const pad = (n) => String(n).padStart(2, '0');

/**
 * The day a When line names, or ''. The first date in the line counts: "2026-11-29",
 * "29 Nov", "Nov 29". A day without a year is the one within half a year of today. A line
 * that opens with now, today, asap or done names no day to wait for.
 */
export function whenDay(when, today) {
  const s = String(when || '');
  if (/^\s*(done|now|today|asap)\b/i.test(s)) return '';
  const hits = [];
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s);
  if (m) hits.push({ at: m.index, y: +m[1], mo: +m[2], d: +m[3] });
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON}(?:\\s+(\\d{4}))?`, 'i').exec(s);
  if (m) hits.push({ at: m.index, y: m[3] ? +m[3] : 0, mo: MONTHS[m[2].toLowerCase()], d: +m[1] });
  m = new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'i').exec(s);
  if (m) hits.push({ at: m.index, y: m[3] ? +m[3] : 0, mo: MONTHS[m[1].toLowerCase()], d: +m[2] });
  const h = hits.sort((a, b) => a.at - b.at)[0];
  if (!h || !h.mo) return '';
  let y = h.y || +today.slice(0, 4);
  if (!h.y) {
    const gap = daysBetween(today, `${y}-${pad(h.mo)}-${pad(h.d)}`);
    if (gap < -183) y += 1; else if (gap > 183) y -= 1;
  }
  const iso = `${y}-${pad(h.mo)}-${pad(h.d)}`;
  return isDay(iso) ? iso : '';
}

// ------------------------------------------------------------------ marks

export const STEP_STATES = ['', 'skipped', 'mine', 'theirs'];

const asMark = (v) => (v && typeof v === 'object' ? { done_at: v.done_at || '', state: v.state || '', due: v.due || '' } : { done_at: String(v || ''), state: '', due: '' });
const isDone = (m) => !!m && !!m.done_at && m.state !== 'skipped';
const isSkipped = (m) => !!m && m.state === 'skipped';

/**
 * The mark a change leaves on a step, or null when nothing remains. change = { done?, state?, due? }.
 * Ticking clears a skip and a day but keeps "mine" or "on them", so an untick puts the step
 * back as it was; skipping clears the tick and the day; a done or skipped step takes no day.
 * Throws on a bad value.
 */
export function applyStepMark(current, change, today) {
  const m = asMark(current);
  if (change.done !== undefined) {
    if (change.done) Object.assign(m, { done_at: today, state: m.state === 'skipped' ? '' : m.state, due: '' }); else m.done_at = '';
  }
  if (change.state !== undefined) {
    if (!STEP_STATES.includes(change.state)) throw new Error(`state must be one of: ${STEP_STATES.filter(Boolean).join(', ')}, or empty`);
    m.state = change.state;
    m.done_at = '';
    if (change.state === 'skipped') m.due = '';
  }
  if (change.due !== undefined) {
    if (change.due !== '' && !isDay(change.due)) throw new Error('due must be YYYY-MM-DD or empty');
    if (change.due && (isDone(m) || isSkipped(m))) throw new Error('a step that is done or skipped has no due date');
    m.due = change.due;
  }
  return m.done_at || m.state || m.due ? m : null;
}

// A step that exists for the case of silence ("if no reply", "if he has not answered",
// "without a reply") stops being needed once the person answered.
const NO_REPLY = /\b(?:no|not|without|never)\b[^.;]{0,30}\b(?:repl|answer|respon)|\b\w+n't\b[^.;]{0,30}\b(?:repl|answer|respon)|\bunanswered\b/i;
export const isNoReplyStep = (s) => NO_REPLY.test(`${s.when || ''} ${s.title || ''}`);

/** N from a relative "day N" or "N days after ..." in a When line ("day 7, if no reply"), or 0. */
export const dayOffset = (when) => { const s = String(when || ''); const m = /\bday\s+(\d{1,3})\b/i.exec(s) || /\b(\d{1,3})\s+days?\s+after\b/i.exec(s); return m ? Number(m[1]) : 0; };

const optional = (s) => /\boptional\b/i.test(`${s.title} ${s.when || ''}`);

/**
 * Where a plan stands. `marks` = Map(step key -> mark). Done and skipped steps are passed;
 * the next step is the first open one after the last passed step. An optional step is passed
 * over while a required one is open, unless the user took it up (marked it or gave it a day).
 * Whose move the next step is: the user's mark if any, else its When line.
 * With `replied`, a step that is only for silence (isNoReplyStep) counts as passed, with no mark written.
 * Returns { total, done, skipped, next: { n, key, title, when, state, due, planned, mine } | null, log }.
 */
export function planProgress(steps = [], marks = new Map(), today, { replied = false } = {}) {
  if (!steps.length) return null;
  const mark = (s) => (marks.has(s.key) ? asMark(marks.get(s.key)) : null);
  const moot = (s) => replied && !isDone(mark(s)) && isNoReplyStep(s);
  const passed = (s) => isDone(mark(s)) || isSkipped(mark(s)) || moot(s);
  const takenUp = (s) => { const m = mark(s); return !!m && (m.state === 'mine' || m.state === 'theirs' || !!m.due); };
  let last = -1;
  steps.forEach((s, i) => { if (passed(s)) last = i; });
  const open = steps.slice(last + 1).filter((s) => !passed(s));
  const s = open.find((x) => !optional(x) || takenUp(x)) || open[0];
  const sm = s ? mark(s) : null;
  return {
    total: steps.length,
    done: steps.filter((x) => isDone(mark(x))).length,
    skipped: steps.filter((x) => isSkipped(mark(x)) || moot(x)).length,
    next: s ? {
      n: s.n, key: s.key, title: s.title, when: s.when || '', state: sm?.state || '', due: sm?.due || '',
      planned: whenDay(s.when, today),
      mine: sm?.state === 'mine' ? true : sm?.state === 'theirs' ? false : stepIsMine(s.when, s.title),
    } : null,
    log: steps.filter((x) => isDone(mark(x))).map((x) => ({ date: String(mark(x).done_at).slice(0, 10), label: `Step ${x.n}: ${x.title}` })),
  };
}

/**
 * The day a live person is about. A day the user set on the next step wins. Otherwise, on the
 * user's own step, the coming day its When line names, else the follow-up date; on a step that
 * waits on them, the later of the two (a default follow-up date must not call a nudge planned
 * for later overdue). A plan day already past is history and never makes the person overdue.
 */
export function leadDay(progress, nextDate, today) {
  const nx = progress?.next || null;
  if (nx?.due) return nx.due;
  const planned = nx?.planned && nx.planned >= today ? nx.planned : '';
  if (nx?.mine) return planned || nextDate || '';
  return laterOf(planned, nextDate);
}

export const IN_PROCESS = 'In process';
export const TALKING = ['Replied', 'Conversation', 'Meeting'];

/**
 * Whose turn it is with a live person: 'mine', 'theirs' or 'later' (the user's step, on a day
 * still to come). In process follows the next step and the follow-up date; someone who
 * answered is the user's to reply to, unless the next step is marked as waiting on them or a
 * later day is set.
 */
export function moveOf(status, progress, nextDate, today) {
  const nx = progress?.next || null;
  const day = leadDay(progress, nextDate, today);
  const future = !!nx?.due && nx.due > today;
  const reached = !!nx?.due && nx.due <= today;
  if (status === IN_PROCESS) {
    if (future) return nx.mine ? 'later' : 'theirs';
    if (nx?.mine && !nx.due && nx.planned && nx.planned > today) return 'later';
    if (day && day <= today) return 'mine';
    return nx?.mine ? 'mine' : 'theirs';
  }
  if (TALKING.includes(status)) {
    const planned = !nx?.due && !!day && day > today;
    if (future || planned) return nx?.state === 'theirs' ? 'theirs' : 'later';
    if (nx?.state === 'theirs' && !reached) return 'theirs';
    return 'mine';
  }
  return '';
}

/**
 * Each step of a plan with its mark, as a page shows it: the step's own fields plus
 * { done, doneAt, skipped, state, due, mine, next }. `mine` is the user's mark if any, else
 * the When line; `next` marks the step planProgress chose.
 */
export function planSteps(steps = [], marks = new Map(), today, { replied = false } = {}) {
  const nextKey = planProgress(steps, marks, today, { replied })?.next?.key || '';
  return steps.map((s) => {
    const m = marks.has(s.key) ? asMark(marks.get(s.key)) : { done_at: '', state: '', due: '' };
    return {
      ...s,
      done: isDone(m), doneAt: isDone(m) ? String(m.done_at).slice(0, 10) : '', skipped: isSkipped(m),
      moot: replied && !isDone(m) && !isSkipped(m) && isNoReplyStep(s),
      state: m.state === 'skipped' ? '' : m.state, due: m.due,
      mine: m.state === 'mine' ? true : m.state === 'theirs' ? false : stepIsMine(s.when, s.title),
      next: s.key === nextKey,
    };
  });
}
