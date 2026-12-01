// The keyboard: j and k move through the rows of the list on screen (and the open pane follows),
// Enter opens, Ctrl K or / searches, ? shows the keys, Esc closes the search first, then a
// popover, then the pane. Nothing fires while a field has focus. Selection (x) comes with the
// lists that have it; none does yet.
import { $, closePop, el, popover } from './dom.js';
import { S } from './state.js';
import { closePane, openPane } from './pane.js';
import { closeSearch, openSearch, searchOpen } from './search.js';

const KEYS = [
  ['j / k', 'Next and previous row; an open pane follows'],
  ['Enter', 'Open the row'],
  ['Ctrl K or /', 'Search everything'],
  ['Esc', 'Close the search, then the pane'],
  ['x', 'Select the row (People, Events)'],
  ['?', 'This list'],
];

export function keyList(anchor) {
  popover(anchor, el('div', { class: 'keylist' }, el('h3', {}, 'Keys'),
    el('dl', {}, KEYS.flatMap(([k, what]) => [el('dt', {}, k.split(' ').map((p) => (['/', 'or'].includes(p) ? ` ${p} ` : el('kbd', {}, p)))), el('dd', {}, what)])),
    el('p', { class: 'mute small' }, 'Keys do nothing while you type in a field.')));
}

const typing = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

// The rows of the list on screen, in order: Today's rows, table rows, board cards.
const rows = () => [...document.querySelectorAll('#view .task[data-key], #view tr.r[data-key], #view .pcard[data-key]')].filter((r) => r.offsetParent !== null);

function move(step) {
  const list = rows();
  if (!list.length) return;
  const key = S.pane ? `${S.pane.kind}:${S.pane.id}` : '';
  let at = list.indexOf(document.activeElement);
  if (at < 0) at = list.findIndex((r) => r.dataset.key === key);
  const next = list[at < 0 ? (step > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + step))];
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest' });
  if (S.pane && S.pane.kind !== 'form') {
    const [kind, id] = [next.dataset.key.slice(0, next.dataset.key.indexOf(':')), next.dataset.key.slice(next.dataset.key.indexOf(':') + 1)];
    openPane(kind, kind === 'job' ? Number(id) : id);
    next.focus({ preventScroll: true });
  }
}

export function installKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (searchOpen()) { closeSearch(); e.preventDefault(); return; }
      if (!closePop()) closePane();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (searchOpen()) return;
    if (e.key === '/') { e.preventDefault(); openSearch(); return; }
    if (e.key === '?') { e.preventDefault(); keyList($('#keysBtn') || document.body); return; }
    if (e.key === 'j') { e.preventDefault(); move(1); return; }
    if (e.key === 'k') { e.preventDefault(); move(-1); return; }
    if (e.key === 'x') {
      // Select the focused row where the list has selection (People, Events).
      const row = document.activeElement?.closest?.('#view tr.r[data-key]');
      const box = row?.querySelector('.selbox');
      if (box) { e.preventDefault(); const key = row.dataset.key; box.click(); requestAnimationFrame(() => document.querySelector(`#view tr.r[data-key="${CSS.escape(key)}"]`)?.focus()); }
    }
  });
}
