// Search: one box over applications (tracker and report text), people (row, notes, plan,
// draft and company brief) and events, from every view (Ctrl K or /). The server reads the
// files at search time (lib/search.mjs). Enter or a click opens the record; an opened
// report is marked where the words are and scrolled to the first.
import { $, api, el, scoreChip } from './dom.js';
import { icon } from './icons.js';
import { highlightNext, openPane } from './pane.js';

let box = null;      // the open search panel
let opener = null;
let seq = 0;
let results = null;  // the last answer
let sel = 0;         // the selected result

export const searchOpen = () => !!box;

/** The text with each [start, end) mark wrapped in <mark>, built as nodes. */
function marked(text, marks) {
  const out = [];
  let at = 0;
  for (const [a, b] of marks || []) {
    if (a < at) continue;
    if (a > at) out.push(document.createTextNode(text.slice(at, a)));
    out.push(el('mark', {}, text.slice(a, b)));
    at = b;
  }
  out.push(document.createTextNode(text.slice(at)));
  return out;
}

const flat = () => (results?.groups || []).flatMap((g) => g.items);

function choose(i) {
  const it = flat()[i];
  if (!it) return;
  const terms = results.terms || [];
  closeSearch({ keepFocus: true });
  highlightNext(terms);
  openPane(it.kind, it.ref);
}

function draw() {
  const list = $('#searchList', box);
  list.replaceChildren();
  const q = $('#searchInput', box).value.trim();
  if (q.length < 2) { list.append(el('p', { class: 'sx-note' }, 'Type two letters or more. Every word must be in the record: a name, a company, a word from a report, a plan or a brief.')); return; }
  if (!results) { list.append(el('p', { class: 'sx-note' }, 'Searching')); return; }
  if (results.error) { list.append(el('p', { class: 'sx-note warnline' }, `Search failed: ${results.error}`)); return; }
  const fixed = Object.entries(results.corrected || {}).map(([w, near]) => `Nothing is spelled "${w}", so these are for "${near.join('", "')}"`).join('. ');
  list.append(el('p', { class: 'sx-note' }, results.total ? `${results.total} ${results.total === 1 ? 'record' : 'records'}${fixed ? `. ${fixed}.` : ''}` : `Found nowhere in applications, reports, people, plans, briefs or events${fixed ? `. ${fixed}.` : '.'}`));
  let n = 0;
  for (const g of results.groups) {
    list.append(el('h3', { class: 'sx-g' }, g.label, el('span', { class: 'ct' }, String(g.total))));
    for (const it of g.items) {
      const i = n++;
      list.append(el('button', {
        class: `sx-r ${i === sel ? 'on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(i === sel), id: `sx-${i}`,
        onclick: () => choose(i), onmousemove: () => { if (sel !== i) { sel = i; draw(); } },
      },
      el('span', { class: 'sx-t' }, el('b', { class: 'one' }, it.title), it.score !== null && it.score !== undefined && it.kind !== 'person' ? scoreChip(it.score, it.kind === 'event' ? 10 : 5) : null, it.status ? el('span', { class: 'pill' }, it.status) : null),
      it.sub ? el('span', { class: 'sx-s one' }, it.sub) : null,
      it.snippet && it.snippet !== it.title ? el('span', { class: 'sx-snip' }, marked(it.snippet, it.marks)) : null));
    }
  }
  $('#searchInput', box).setAttribute('aria-activedescendant', flat().length ? `sx-${sel}` : '');
  list.querySelector('.sx-r.on')?.scrollIntoView({ block: 'nearest' });
}

async function run() {
  const q = $('#searchInput', box).value.trim();
  const me = ++seq;
  results = null;
  sel = 0;
  if (q.length < 2) { draw(); return; }
  draw();
  let r;
  try { r = await api('GET', `/api/search?q=${encodeURIComponent(q)}`); } catch (e) { r = { error: e.message }; }
  if (me !== seq || !box) return;
  results = r;
  draw();
}

export function openSearch() {
  if (box) { $('#searchInput', box).select(); return; }
  opener = document.activeElement;
  let timer = null;
  const input = el('input', {
    id: 'searchInput', type: 'search', placeholder: 'Search applications, reports, people, plans, briefs, events', autocomplete: 'off', spellcheck: 'false',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'searchList', 'aria-label': 'Search',
    oninput: () => { clearTimeout(timer); timer = setTimeout(run, 160); },
    onkeydown: (e) => {
      const n = flat().length;
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); sel = (sel + 1) % n; draw(); }
      else if (e.key === 'ArrowUp' && n) { e.preventDefault(); sel = (sel - 1 + n) % n; draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    },
  });
  box = el('div', { class: 'search', role: 'dialog', 'aria-label': 'Search', 'aria-modal': 'true' },
    el('div', { class: 'sx-in' }, icon('search'), input, el('kbd', {}, 'Esc')),
    el('div', { class: 'sx-list', id: 'searchList', role: 'listbox' }));
  const scrim = el('div', { class: 'scrim', onclick: () => closeSearch() });
  box.scrim = scrim;
  document.body.append(scrim, box);
  results = null;
  draw();
  input.focus();
}

/** Close the search; the next Esc closes the pane. Returns true when it was open. */
export function closeSearch({ keepFocus = false } = {}) {
  if (!box) return false;
  box.scrim.remove();
  box.remove();
  box = null;
  seq++;
  if (!keepFocus) opener?.focus?.();
  opener = null;
  return true;
}
