// The moments a send earns: the count steps up, and once a day, the target. Plain words, short
// motion, nothing when the user asked for less motion beyond the change itself.
import { $, calm, el, toast } from './dom.js';
import { S } from './state.js';

/** Step a number shown in `node` from `from` to `to` over about 300 ms. */
export function stepCount(node, from, to) {
  if (calm() || S.effects === 'off' || from === to || !node) { if (node) node.textContent = String(to); return; }
  const start = performance.now();
  const dur = 300;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - (1 - t) ** 3;
    node.textContent = String(Math.round(from + (to - from) * eased));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** A "+n" that rises from the gauge and fades. */
export function plusOne(anchor, n) {
  if (calm() || S.effects !== 'full' || !anchor || n <= 0) return;
  const p = el('span', { class: 'plus', 'aria-hidden': 'true' }, `+${n}`);
  anchor.append(p);
  p.addEventListener('animationend', () => p.remove());
}

const fired = new Set();
/**
 * The target was reached today: say so once (per day, per browser), beside the gauge. It never
 * takes the toast, which may be holding an Undo.
 */
export function targetReached(day, count, target) {
  const key = `cockpit.target.${day}`;
  let seen = fired.has(day);
  try { seen = seen || localStorage.getItem(key) === '1'; } catch { /* storage refused: memory only */ }
  if (seen) return false;
  fired.add(day);
  try { localStorage.setItem(key, '1'); } catch { /* fine */ }
  moment('Target reached.', ` ${count} sent today, of ${target}. Today counts for the streak.`);
  return true;
}


/**
 * A moment worth seeing, shown at the top of the page under the strip (never in the toast,
 * which may hold an Undo). Effects: full = the note and the gauge's pulse; quiet = the note
 * alone, still, and shorter; off = nothing. Reduced motion keeps the note and drops the motion.
 */
export function moment(title, text) {
  if (S.effects === 'off') return;
  const quiet = S.effects === 'quiet';
  if (!calm() && !quiet) $('#gauge')?.classList.add('burst');
  $('#moment')?.remove();
  const m = el('div', { class: `moment ${quiet ? 'quiet' : ''}`, id: 'moment', role: 'status' }, el('span', { class: 'tmark', 'aria-hidden': 'true' }), el('span', {}, el('b', {}, title), text));
  $('#view')?.prepend(m);
  setTimeout(() => m.classList.add('out'), quiet ? 3000 : 5200);
  setTimeout(() => m.remove(), quiet ? 3400 : 5600);
}

const TALKING = ['Replied', 'Conversation', 'Meeting'];
const sentAll = (d) => { const t = d.streak?.totals || {}; return (t.applications || 0) + (t.messages || 0) + (t.followups || 0); };
/** What came back between two reads: a reply, an interview, an offer, a round number of sends. */
export function goodNews(prev, next) {
  const was = new Map(prev.people.map((p) => [p.id, p.status]));
  for (const p of next.people) {
    if (TALKING.includes(p.status) && was.has(p.id) && !TALKING.includes(was.get(p.id))) return ['A reply.', ` ${p.name} at ${p.company || 'their company'} wrote back. Your move.`];
  }
  const jobWas = new Map(prev.jobs.map((j) => [j.num, j.status]));
  for (const j of next.jobs) {
    const before = jobWas.get(j.num);
    if (j.status === 'Offer' && before && before !== 'Offer') return ['An offer.', ` ${j.company}, ${j.role}.`];
    if (j.status === 'Interview' && before && !['Interview', 'Offer', 'Hired'].includes(before)) return ['An interview.', ` ${j.company}, ${j.role}.`];
  }
  const a = sentAll(prev);
  const b = sentAll(next);
  if (Math.floor(b / 50) > Math.floor(a / 50)) return [`${Math.floor(b / 50) * 50} sends.`, ' Every one of them left your hands.'];
  return null;
}
