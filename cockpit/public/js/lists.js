// Lists you can work in (People, Events): a search box, facet chips with value counts and a
// Reset, sort by a column head, Compact or Roomy, and selection with a bar of bulk actions.
// Facets, search, sort and density are remembered in this browser; the selection is not.
import { closePop, el, popover } from './dom.js';
import { icon } from './icons.js';
import { S, applyLook, listState, saveMem } from './state.js';
import { runBulk } from './actions.js';

const selections = new Map(); // list name -> Set of row keys
let anchor = new Map();       // list name -> the key last clicked, for shift ranges
export const selected = (name) => { if (!selections.has(name)) selections.set(name, new Set()); return selections.get(name); };

const asList = (v) => (Array.isArray(v) ? v : v === '' || v === null || v === undefined ? [] : [v]);

/** Rows that pass the search box and every facet. */
export function filterRows(name, rows, { facets, text }) {
  const st = listState(name);
  const words = String(st.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (words.length) { const t = text(r).toLowerCase(); if (!words.every((w) => t.includes(w))) return false; }
    for (const f of facets) {
      const want = st.facets[f.key];
      if (want?.length && !asList(f.of(r)).some((v) => want.includes(v))) return false;
    }
    return true;
  });
}

/** Sort by the chosen column; `cols` = [{ key, get }]. Unsorted keeps the given order. */
export function sortRows(name, rows, cols) {
  const { key, dir } = listState(name).sort || {};
  const c = cols.find((x) => x.key === key && x.get);
  if (!c) return rows;
  const val = (r) => { const v = c.get(r); return v === null || v === undefined || v === '' ? null : v; };
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
  });
}

/** A column head that sorts on click (ascending, descending, off). */
export function sortHead(name, col, redraw) {
  const st = listState(name);
  const on = st.sort?.key === col.key;
  const label = on ? `${col.label} ${st.sort.dir > 0 ? '↑' : '↓'}` : col.label;
  if (!col.get) return el('th', { scope: 'col', class: col.cls || null }, col.label);
  return el('th', { scope: 'col', class: `sortable ${on ? 'on' : ''} ${col.cls || ''}`, 'aria-sort': on ? (st.sort.dir > 0 ? 'ascending' : 'descending') : 'none' },
    el('button', { type: 'button', onclick: () => {
      st.sort = !on ? { key: col.key, dir: 1 } : st.sort.dir > 0 ? { key: col.key, dir: -1 } : { key: '', dir: 1 };
      saveMem(); redraw();
    } }, label));
}

function facetPicker(btn, name, f, rows, redraw) {
  const st = listState(name);
  const counts = new Map();
  for (const r of rows) for (const v of asList(f.of(r))) counts.set(v, (counts.get(v) || 0) + 1);
  const values = [...counts.keys()].sort((a, b) => (f.order ? f.order.indexOf(a) - f.order.indexOf(b) : String(a).localeCompare(String(b))));
  const toggle = (v) => {
    const cur = new Set(st.facets[f.key] || []);
    if (cur.has(v)) cur.delete(v); else cur.add(v);
    st.facets[f.key] = [...cur];
    saveMem(); closePop(); redraw();
  };
  popover(btn, el('div', { class: 'facetpop' }, el('h3', {}, f.label),
    el('ul', { class: 'fvals' }, values.map((v) => el('li', {}, el('button', {
      type: 'button', class: (st.facets[f.key] || []).includes(v) ? 'on' : '', 'aria-pressed': String((st.facets[f.key] || []).includes(v)), onclick: () => toggle(v),
    }, el('span', { class: 'fcheck', 'aria-hidden': 'true' }), el('span', { class: 'one' }, v || 'none'), el('span', { class: 'ct' }, String(counts.get(v))))))),
    (st.facets[f.key] || []).length ? el('button', { class: 'linkish', type: 'button', onclick: () => { st.facets[f.key] = []; saveMem(); closePop(); redraw(); } }, `Any ${f.label.toLowerCase()}`) : null));
}

/** The toolbar above a list: search, facet chips, Reset, density. */
export function listToolbar(name, rows, { facets, placeholder, redraw, shown }) {
  const st = listState(name);
  const active = facets.some((f) => (st.facets[f.key] || []).length) || st.q;
  let t = null;
  const box = el('input', {
    type: 'search', class: 'lsearch', placeholder, 'aria-label': placeholder, value: st.q || '', dataset: { focus: `lq:${name}` },
    oninput: (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; saveMem(); redraw({ keepFocus: `lq:${name}` }); }, 180); },
  });
  return el('div', { class: 'ltools' },
    el('label', { class: 'lsearchw' }, icon('search'), box),
    facets.map((f) => {
      const on = st.facets[f.key] || [];
      return el('button', { type: 'button', class: `chip ${on.length ? 'on' : ''}`, onclick: (e) => facetPicker(e.currentTarget, name, f, rows, redraw) },
        el('span', { class: 'chip-k' }, f.label), on.length ? el('span', { class: 'chip-v one' }, on.join(', ')) : null, el('span', { class: 'caret', 'aria-hidden': 'true' }));
    }),
    active ? el('button', { type: 'button', class: 'linkish', onclick: () => { st.facets = {}; st.q = ''; saveMem(); redraw(); } }, 'Reset') : null,
    el('span', { class: 'spacer' }),
    el('span', { class: 'mute small' }, `${shown} of ${rows.length}`),
    el('div', { class: 'seg sm', role: 'group', 'aria-label': 'Density' },
      ['roomy', 'compact'].map((d) => el('button', { type: 'button', class: S.density === d ? 'on' : '', 'aria-pressed': String(S.density === d), onclick: () => { S.density = d; applyLook(); saveMem(); redraw(); } }, d === 'roomy' ? 'Roomy' : 'Compact'))));
}

/** The checkbox cell of a row. Shift-click selects the range from the last row clicked. */
export function selectCell(name, key, orderedKeys, redraw) {
  const set = selected(name);
  const on = set.has(key);
  return el('td', { class: 'selc', onclick: (e) => e.stopPropagation() }, el('button', {
    type: 'button', class: `selbox ${on ? 'on' : ''}`, role: 'checkbox', 'aria-checked': String(on), 'aria-label': 'Select', dataset: { selkey: key },
    onclick: (e) => {
      const last = anchor.get(name);
      if (e.shiftKey && last && orderedKeys.includes(last)) {
        const [a, b] = [orderedKeys.indexOf(last), orderedKeys.indexOf(key)].sort((x, y) => x - y);
        for (const k of orderedKeys.slice(a, b + 1)) set.add(k);
      } else if (on) set.delete(key); else set.add(key);
      anchor.set(name, key);
      redraw();
    },
  }, icon('check')));
}

/** The bar that appears with a selection: count, select all matching, the actions, Clear. */
export function selectionBar(name, matchingKeys, actions, redraw) {
  const set = selected(name);
  for (const k of [...set]) if (!matchingKeys.includes(k)) set.delete(k);
  if (!set.size) return null;
  const pick = el('select', { 'aria-label': 'Action for the selected rows' }, actions.map((a) => el('option', { value: a.action }, a.label)));
  const bar = el('div', { class: 'selbar', role: 'region', 'aria-label': 'Selection' });
  const items = () => [...set].map((k) => ({ kind: k.slice(0, k.indexOf(':')), ref: k.slice(k.indexOf(':') + 1) }));
  const draw = (asking) => {
    bar.replaceChildren(
      el('b', {}, `${set.size} selected`),
      set.size < matchingKeys.length ? el('button', { type: 'button', class: 'linkish', onclick: () => { for (const k of matchingKeys) set.add(k); redraw(); } }, `Select all ${matchingKeys.length} matching`) : null,
      el('span', { class: 'spacer' }),
      ...(asking ? [
        el('span', { class: 'bulk-q' }, `${asking.label} for ${set.size}? One Undo puts all ${set.size} back.`),
        el('button', { type: 'button', class: 'ib sm pri', onclick: async () => { const r = await runBulk(items(), asking.action, asking.label); if (r) set.clear(); redraw(); } }, `Yes, ${set.size}`),
        el('button', { type: 'button', class: 'ib sm', onclick: () => draw(null) }, 'Cancel'),
      ] : [
        pick,
        el('button', { type: 'button', class: 'ib sm pri', onclick: () => draw(actions.find((a) => a.action === pick.value)) }, 'Apply'),
        el('button', { type: 'button', class: 'linkish', onclick: () => { set.clear(); redraw(); } }, 'Clear'),
      ]));
  };
  draw(null);
  return bar;
}
