// The instrument strip along the top: today's sends against the target (a gauge that fills),
// the streak, four weeks of days, this week by kind, career-ops' inbox and health. The same
// instruments, larger, open Today's side column (sendsPanel).
import { $, clear, el, svg } from './dom.js';
import { icon } from './icons.js';
import { S } from './state.js';
import { plural, shortDate } from './text.js';
import { plusOne, stepCount, targetReached } from './reward.js';

let shown = null; // { day, today }: what the strip last drew, so only a rise is animated
let rise = null;  // { from, to } of the last draw that rose, for the larger gauge drawn after it

/** A ring that fills toward the target, one tick per send. `size` in px; `from` is where the animation starts. */
function gauge(n, target, from, size = 52, id = '') {
  const c = size / 2;
  const R = size * 0.404;
  const C = 2 * Math.PI * R;
  const frac = (v) => Math.min(1, v / target);
  const value = svg('circle', { cx: c, cy: c, r: R.toFixed(2), class: 'g-val', 'stroke-dasharray': C.toFixed(2), transform: `rotate(-90 ${c} ${c})` });
  const ticks = Array.from({ length: target }, (_, i) => {
    const a = (i / target) * 2 * Math.PI - Math.PI / 2;
    const r1 = R + size * 0.096;
    const r2 = R + size * 0.144;
    return svg('line', { x1: (c + r1 * Math.cos(a)).toFixed(2), y1: (c + r1 * Math.sin(a)).toFixed(2), x2: (c + r2 * Math.cos(a)).toFixed(2), y2: (c + r2 * Math.sin(a)).toFixed(2), class: i < n ? 'g-tick on' : 'g-tick' });
  });
  const ring = svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, 'aria-hidden': 'true', focusable: 'false' },
    svg('circle', { cx: c, cy: c, r: R.toFixed(2), class: 'g-track' }), value, ...ticks);
  // Start from what was shown, then move to the new value two frames later: the CSS transition runs.
  value.style.strokeDashoffset = (C * (1 - frac(from))).toFixed(2);
  if (from !== n) requestAnimationFrame(() => requestAnimationFrame(() => { value.style.strokeDashoffset = (C * (1 - frac(n))).toFixed(2); }));
  const count = el('b', { class: 'g-n' }, String(from));
  const box = el('div', { class: `gauge ${size > 60 ? 'lg' : ''} ${n >= target ? 'full' : ''}`, id: id || null }, ring, count);
  if (from !== n) stepCount(count, from, n);
  return box;
}

function bars(w, today, from, height = 30) {
  const max = Math.max(w.target, ...w.days.map((x) => x.n));
  const h = (v) => `${Math.max(2, Math.round((v / max) * height))}px`;
  const wrap = el('div', { class: 'bars', role: 'img', 'aria-label': `Sends per day, last four weeks. ${w.days.filter((x) => x.n >= w.counts).length} of 28 days counted.` });
  wrap.style.height = `${height + 2}px`;
  const line = el('i', { class: 'target', 'aria-hidden': 'true' });
  line.style.bottom = `${Math.round((w.target / max) * height)}px`;
  wrap.append(line);
  for (const x of w.days) {
    const now = x.date === today;
    const b = el('i', { title: `${shortDate(x.date, today)}: ${x.n}`, class: `${now ? 'now' : ''} ${x.n >= w.target ? 'full' : x.n >= w.counts ? 'counts' : ''}` });
    b.style.height = h(now ? from : x.n);
    if (now && from !== x.n) requestAnimationFrame(() => requestAnimationFrame(() => { b.style.height = h(x.n); }));
    wrap.append(b);
  }
  return wrap;
}

/**
 * This week against last week up to the same weekday (a Tuesday against a whole week would
 * always read as behind): "+3 on last week so far", "2 behind last week so far", "level with last week".
 */
export function weekDelta(w) {
  const diff = w.week - (w.lastWeekToDate ?? w.lastWeek);
  return diff > 0 ? `this week, +${diff} on last week so far` : diff < 0 ? `this week, ${-diff} behind last week so far` : 'this week, level with last week';
}
/** All-time totals: everything sent, the replies that came back, the interviews reached. */
export function allTime(d) {
  const t = d.streak.totals || {};
  const sent = (t.applications || 0) + (t.messages || 0) + (t.followups || 0);
  const answered = d.funnel?.stages?.find((s) => s.id === 'answered')?.n || 0;
  const replied = d.peopleFunnel?.find((s) => s.id === 'replied')?.n || 0;
  const interviews = d.funnel?.stages?.find((s) => s.id === 'interview')?.n || 0;
  return [['sent in all', sent], ['replies', answered + replied], ['interviews', interviews]];
}
const weekMinis = (wk) => [['applications', wk.applications], ['messages', wk.messages], ['follow-ups', wk.followups]]
  .map(([k, n]) => el('div', { class: 'mini' }, el('b', {}, String(n)), el('span', {}, k)));

/** Draw the strip. `on` = { inbox(btn), health(btn) } opens their popovers. */
export function renderStrip(on) {
  const strip = clear($('#strip'));
  const d = S.data;
  if (!d || d.setup) return;
  const w = d.streak;
  const rose = !!shown && shown.day === d.today && w.today > shown.today;
  const from = rose ? shown.today : w.today;
  rise = rose ? { from, to: w.today } : null;
  const g = gauge(w.today, w.target, from, 52, 'gauge');
  const left = Math.max(0, w.target - w.today);
  const h = S.health;
  strip.append(
    el('div', { class: 'cluster today', title: `Only what left your hands counts: applications, first messages, follow-ups. A day counts for the streak at ${w.counts}.` },
      g,
      el('div', { class: 'readout' },
        el('span', { class: 'big' }, el('b', {}, String(w.today)), el('span', { class: 'of' }, ` of ${w.target}`)),
        el('span', { class: 'lbl' }, left ? `sent today, ${left} to go` : 'sent today, target reached'))),
    el('div', { class: 'cluster streak', title: `A day counts at ${w.counts} sends; one day a week may rest.` },
      el('div', { class: 'readout' },
        el('span', { class: 'big' }, el('b', {}, String(w.streak)), el('span', { class: 'of' }, w.streak === 1 ? ' day' : ' days')),
        el('span', { class: 'lbl' }, w.restLeft ? 'streak, rest day left' : 'streak, rest day used'))),
    el('div', { class: 'cluster days' }, bars(w, d.today, from), el('span', { class: 'lbl' }, `4 weeks, ${w.week} this week`)),
    el('div', { class: 'cluster week', 'aria-label': 'This week and all time' },
      el('div', { class: 'mini' }, el('b', {}, String(w.week)), el('span', {}, weekDelta(w))),
      el('div', { class: 'mini' }, el('b', {}, String(allTime(d)[0][1])), el('span', {}, 'sent in all'))),
    el('span', { class: 'spacer' }),
    el('button', { class: 'chipbtn', id: 'inboxBtn', onclick: (e) => on.inbox(e.currentTarget), title: 'Requests waiting in career-ops\' inbox', 'aria-label': `${plural(d.inboxPending, 'request')} in career-ops' inbox` },
      icon('inbox'), el('b', {}, String(d.inboxPending)), el('span', { class: 'cl' }, 'in inbox')),
    el('button', { class: 'chipbtn', id: 'healthBtn', onclick: (e) => on.health(e.currentTarget), 'aria-label': `career-ops health: ${!h ? 'checking' : h.ok ? 'ok' : 'needs a look'}` },
      el('span', { class: `dot ${!h ? '' : h.ok ? 'ok' : 'bad'}`, 'aria-hidden': 'true' }), el('span', { class: 'cl' }, !h ? 'Checking' : h.ok ? 'career-ops ok' : 'career-ops needs a look')),
  );
  if (rose) plusOne(g, w.today - shown.today);
  if (rose && w.today >= w.target && shown.today < w.target) setTimeout(() => targetReached(d.today, w.today, w.target), 0);
  shown = { day: d.today, today: w.today };
}

/** Today's side column opens with the sends, large: the gauge, the streak, four weeks of days. */
export function sendsPanel() {
  const d = S.data;
  const w = d.streak;
  const from = rise ? rise.from : w.today;
  rise = null; // animate the rise once; a redraw of Today alone starts from the value
  const left = Math.max(0, w.target - w.today);
  const counted = w.days.filter((x) => x.n >= w.counts).length;
  const best = w.days.reduce((m, x) => Math.max(m, x.n), 0);
  return el('section', { class: 'side-box sends', 'aria-label': 'Sends today and this month' },
    el('h2', {}, 'Your sends'),
    el('div', { class: 'sends-top' },
      gauge(w.today, w.target, from, 112),
      el('div', { class: 'sends-read' },
        el('div', { class: 'sr' }, el('b', {}, String(w.today)), el('span', {}, ` of ${w.target} today`)),
        el('p', { class: 'sr-l' }, left ? `${plural(left, 'more send')} to the target. A day counts for the streak at ${w.counts}.` : 'Target reached. Today counts for the streak.'),
        el('div', { class: 'sr2' }, el('b', {}, String(w.streak)), el('span', {}, ' day streak'), el('span', { class: 'mute' }, w.restLeft ? ', rest day left' : ', rest day used')))),
    bars(w, d.today, from, 56),
    el('div', { class: 'sends-foot' }, el('span', {}, `Last four weeks: ${counted} of 28 days counted, best day ${best}.`), el('span', { class: 'lgd' }, el('i', { class: 'lg-now' }), 'today')),
    el('div', { class: 'sends-week' }, el('span', { class: 'sw-l' }, 'This week: ', el('b', {}, String(w.week)), `, ${weekDelta(w).replace(/^this week, /, '')}`), weekMinis(w.weekByType || { applications: 0, messages: 0, followups: 0 })),
    el('div', { class: 'sends-week alltime' }, el('span', { class: 'sw-l' }, 'All time'), allTime(d).map(([k, n]) => el('div', { class: 'mini' }, el('b', {}, String(n)), el('span', {}, k)))));
}
