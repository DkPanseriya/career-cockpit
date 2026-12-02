// DOM helpers. Elements are built with createElement and textContent; the one place HTML is
// set from a string is markdown that text.js escaped first (the `html` prop).
import { relDay, scoreTier } from './text.js';

export const $ = (sel, root = document) => root.querySelector(sel);

/**
 * el('button', { class: 'ib', onclick: fn, title: '...' }, 'Text', child).
 * Props: class, text, html (escaped markdown only), dataset, on<event> handlers, any attribute.
 * Children: strings (as text), nodes, arrays, or false/null (skipped).
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'value') node.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'hidden') node[k] = !!v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  add(node, children);
  return node;
}
function add(node, kids) {
  for (const c of kids) {
    if (c === null || c === undefined || c === false || c === '') continue;
    if (Array.isArray(c)) add(node, c);
    else node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const clear = (node) => { node.replaceChildren(); return node; };

const SVG_NS = 'http://www.w3.org/2000/svg';
/** svg('path', { d: '...' }): an SVG element; attributes only, never markup. */
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== undefined && v !== null && v !== false) node.setAttribute(k, String(v));
  for (const c of children.flat()) if (c) node.append(c);
  return node;
}

/** True when the user asked for less motion: JS-driven motion checks this, CSS has its own rule. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Initials for a person's mark: "Jonas Reuter" -> "JR". */
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

/** A score readout. Jobs score 1 to 5, events 1 to 10; the tier sets its weight, not a rainbow. */
export function scoreChip(score, scale = 5) {
  const t = scoreTier(score, scale);
  const n = Number(score);
  const text = t === 's0' ? '·' : scale === 10 ? String(Math.round(n * 10) / 10) : n.toFixed(1);
  return el('span', { class: `sc ${t}`, title: t === 's0' ? 'Not scored' : `Score ${text} of ${scale}`, 'aria-label': t === 's0' ? 'Not scored' : `Score ${text} of ${scale}` }, text);
}

/** A neutral pill; `tone` 'bad' only for something blocked or overdue. */
export const pill = (text, tone = '') => (text ? el('span', { class: `pill ${tone}` }, text) : null);

export const KIND_LABEL = { job: 'Application', person: 'Person', event: 'Event', lead: 'Lead' };
export const kindTag = (kind) => el('span', { class: `kind k-${kind}` }, KIND_LABEL[kind] || kind);

/** A day as it reads next to today. Overdue is marked only where the day is due (opts.due, default true). */
export function dayCell(iso, today, opts = {}) {
  if (!iso) return el('span', { class: 'mute' }, '·');
  const r = relDay(iso, today, opts);
  return el('span', { class: `due ${r.tone}`, title: iso }, r.text || iso);
}

/** A link that opens only http(s) targets, in a new tab, with no opener or referrer. */
export function extLink(url, text) {
  if (!/^https?:\/\//i.test(String(url || ''))) return null;
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text || url);
}

export function select(options, current, onchange, label, focusKey) {
  const s = el('select', { 'aria-label': label, dataset: focusKey ? { focus: focusKey } : null, onchange: (e) => onchange(e.target.value) });
  const list = options.includes(current) || !current ? options : [current, ...options];
  for (const o of list) s.append(el('option', { value: o, selected: o === current }, o));
  return s;
}

export function empty(line) { return el('p', { class: 'empty' }, line); }

// ---------------------------------------------------------------- toast

let toastTimer = null;
/** A short message at the bottom; `undo` = { label, fn } adds a button. */
export function toast(msg, { err = false, undo = null, ms, good = false } = {}) {
  const t = $('#toast');
  clear(t);
  if (good) t.append(el('span', { class: 'tmark', 'aria-hidden': 'true' }));
  t.append(el('span', {}, msg));
  if (undo) t.append(el('button', { class: 'linkish', onclick: () => { t.classList.remove('on'); undo.fn(); } }, undo.label || 'Undo'));
  t.classList.toggle('err', err);
  t.classList.toggle('good', good);
  t.classList.toggle('act', !!undo);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms || (undo ? 8000 : err ? 6000 : 3200));
}

// ---------------------------------------------------------------- API

export async function api(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(path, init); } catch { throw new Error('The cockpit server is not answering. Is it still running?'); }
  let j = null;
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) throw new Error(j?.error || `${path}: ${r.status}`);
  return j;
}

/** Copy text; falls back to a selected textarea when the clipboard API is refused. */
export async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; } catch { /* fall through */ }
  const t = el('textarea', { class: 'offscreen' });
  t.value = s;
  document.body.append(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* reported below */ }
  t.remove();
  return ok;
}

// ---------------------------------------------------------------- popover

let openPop = null;
/** A small floating panel under `anchor`; closes on Esc, outside click, or closePop(). */
export function popover(anchor, content) {
  closePop();
  const p = el('div', { class: 'pop', role: 'dialog' }, content);
  document.body.append(p);
  const r = anchor.getBoundingClientRect();
  const w = Math.min(340, innerWidth - 16);
  p.style.width = `${w}px`;
  p.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  const h = p.getBoundingClientRect().height;
  // Below the anchor, or above it when it would run off the bottom of the window.
  p.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  openPop = { p, anchor };
  setTimeout(() => document.addEventListener('mousedown', outside), 0);
  p.querySelector('input, textarea, button, select')?.focus();
  return p;
}
function outside(e) { if (openPop && !openPop.p.contains(e.target) && !openPop.anchor.contains(e.target)) closePop(); }
export function closePop() {
  if (!openPop) return false;
  document.removeEventListener('mousedown', outside);
  openPop.p.remove();
  const a = openPop.anchor;
  openPop = null;
  a?.focus?.();
  return true;
}

/** A labelled field for small forms. */
export function field(label, input) {
  return el('label', { class: 'fld' }, el('span', {}, label), input);
}
