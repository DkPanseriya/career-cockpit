// Dragging a board card with the mouse or a pen: the card lifts and follows the pointer, the
// column under it lights up, the board scrolls at its edges, and on release the card settles
// into its new column while career-ops makes the change. A press that does not move 6 px is a
// click and opens the card. Touch keeps scrolling; the pane's status control is the other path.
import { calm } from './dom.js';
import { moveJob } from './actions.js';

const THRESHOLD = 6;
let lastMoved = null;
/** The card just dropped ({ num, sent }), once: the board settles it after it is drawn again. */
export function takeMoved() { const m = lastMoved; lastMoved = null; return m; }
const EDGE = 72;

/** `drop(cardEl, targetColumn)` makes the change; by default a job's status through career-ops. */
const dropJob = (cardEl, target) => moveJob(Number(cardEl.dataset.num), target.dataset.state);
export function enableDrag(wrap, drop = dropJob) {
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType === 'touch') return;
    const cardEl = e.target.closest('.pcard');
    if (!cardEl || !wrap.contains(cardEl)) return;
    start(wrap, cardEl, e, drop);
  });
}

function start(wrap, cardEl, down, drop) {
  const from = cardEl.dataset.status;
  const rect = cardEl.getBoundingClientRect();
  const dx = down.clientX - rect.left;
  const dy = down.clientY - rect.top;
  let ghost = null;
  let over = null;
  let last = { x: down.clientX, y: down.clientY };
  let raf = 0;

  const columnAt = (x, y) => document.elementFromPoint(x, y)?.closest('.pcol');
  const setOver = (col) => {
    const ok = col && col.dataset.target && col.dataset.state !== from ? col : null;
    if (ok === over) return;
    over?.classList.remove('over');
    over = ok;
    over?.classList.add('over');
  };
  const place = () => { ghost.style.transform = `translate(${last.x - dx}px, ${last.y - dy}px) rotate(${calm() ? 0 : 1.5}deg)`; };
  // Scroll the board while the pointer rests near its left or right edge.
  const edgeScroll = () => {
    const r = wrap.getBoundingClientRect();
    const v = last.x < r.left + EDGE ? -1 : last.x > r.right - EDGE ? 1 : 0;
    if (v) {
      const depth = v < 0 ? r.left + EDGE - last.x : last.x - (r.right - EDGE);
      wrap.scrollLeft += v * Math.min(18, 4 + depth / 4);
      setOver(columnAt(last.x, last.y));
    }
    raf = requestAnimationFrame(edgeScroll);
  };

  const move = (e) => {
    last = { x: e.clientX, y: e.clientY };
    if (!ghost) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < THRESHOLD) return;
      document.getSelection()?.removeAllRanges();
      ghost = cardEl.cloneNode(true);
      ghost.classList.add('ghost');
      ghost.removeAttribute('tabindex');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.width = `${rect.width}px`;
      document.body.append(ghost);
      cardEl.classList.add('lifted');
      document.body.classList.add('dragging');
      raf = requestAnimationFrame(edgeScroll);
    }
    e.preventDefault();
    place();
    setOver(columnAt(e.clientX, e.clientY));
  };

  const end = (_e, cancelled = false) => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    removeEventListener('keydown', esc, true);
    cancelAnimationFrame(raf);
    if (!ghost) return;
    // A drag is not a click: swallow the click that follows the release.
    addEventListener('click', swallow, true);
    setTimeout(() => removeEventListener('click', swallow, true), 0);
    ghost.remove();
    document.getSelection()?.removeAllRanges();
    cardEl.classList.remove('lifted');
    document.body.classList.remove('dragging');
    const target = cancelled ? null : over;
    over?.classList.remove('over');
    if (!target) return;
    // Show the move at once; a refused write reads the data again and puts it back.
    const list = target.querySelector('.cards');
    list.querySelector('.cempty')?.remove();
    list.prepend(cardEl);
    cardEl.classList.add('settle');
    cardEl.addEventListener('animationend', () => cardEl.classList.remove('settle'), { once: true });
    lastMoved = { key: cardEl.dataset.key, sent: ['Applied', 'sent'].includes(target.dataset.state) };
    drop(cardEl, target);
  };
  const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
  const up = (e) => end(e);
  const cancel = (e) => end(e, true);
  const esc = (e) => { if (e.key === 'Escape' && ghost) { e.stopPropagation(); end(e, true); } };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', cancel);
  addEventListener('keydown', esc, true);
}
