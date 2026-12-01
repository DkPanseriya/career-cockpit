// Text helpers with no DOM, so Node can test them. Everything the page shows comes from files
// strangers may have written (job descriptions, hiring posts, notes): it is escaped first,
// and only then are a few markdown forms turned into tags.

const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ENT[c]);
const unescape = (s) => String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[n]));

/** The URL when it is an http: or https: address, else ''. */
export function safeUrl(u) {
  const s = String(u ?? '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try { const x = new URL(s); return x.protocol === 'http:' || x.protocol === 'https:' ? s : ''; } catch { return ''; }
}

// Inline forms on text that is ALREADY escaped: `code`, [text](http link), **bold**.
function inline(escaped) {
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  let s = escaped.replace(/`([^`]+)`/g, (m, c) => hold(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    const ok = safeUrl(unescape(url));
    return ok ? hold(`<a href="${escapeHtml(ok)}" target="_blank" rel="noopener noreferrer">${label}</a>`) : m;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[Number(i)]);
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const isRule = (line) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line.trim());

/**
 * Markdown to HTML for reading: headings, lists, bold, code (inline and fenced), tables and
 * http(s) links. Every other character arrives escaped, so raw HTML in the source shows as text.
 */
export function renderMarkdown(md) {
  const lines = String(md ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) out.push(`<p>${inline(escapeHtml(para.join(' ')))}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(escapeHtml(i))}</li>`).join('')}</${list.tag}>`); list = null; };
  const flush = () => { flushPara(); flushList(); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      flush();
      const body = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i]);
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) { flush(); const n = Math.min(h[1].length, 4); out.push(`<h${n}>${inline(escapeHtml(h[2]))}</h${n}>`); continue; }
    if (line.trim().startsWith('|') && i + 1 < lines.length && isRule(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]));
      i--;
      const td = (c, tag) => `<${tag}>${inline(escapeHtml(c.replace(/\\\|/g, '|')))}</${tag}>`;
      out.push(`<table><thead><tr>${head.map((c) => td(c, 'th')).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, j) => td(r[j] || '', 'td')).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const li = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      const tag = li[2] ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(li[3]);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += ` ${line.trim()}`; continue; }
    flushList();
    para.push(line.trim().replace(/^>\s?/, ''));
  }
  flush();
  return out.join('\n');
}

// ---------------------------------------------------------------- days

const noon = (d) => Date.parse(`${d}T12:00:00Z`);
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(noon(s));
/** Whole days from a to b. */
export const daysBetween = (a, b) => Math.round((noon(b) - noon(a)) / 86_400_000);
export const addDays = (d, n) => new Date(noon(d) + n * 86_400_000).toISOString().slice(0, 10);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "15 Nov", or "15 Nov 2025" in another year than `today`. */
export function shortDate(iso, today = '') {
  if (!isDay(iso)) return String(iso || '');
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MON[m - 1]}${today && today.slice(0, 4) !== String(y) ? ` ${y}` : ''}`;
}

/**
 * How a day reads next to today: { text, tone } with tone 'over', 'soon' or ''.
 * Only a day something is due on (a Do now item) can be overdue. With { due: false } a past
 * day reads "6d ago" and nothing is coloured; `prefix` names what happened ("applied 6d ago").
 */
export function relDay(iso, today, { due = true, prefix = '' } = {}) {
  if (!isDay(iso) || !isDay(today)) return { text: '', tone: '' };
  const n = daysBetween(today, iso);
  const pre = prefix ? `${prefix} ` : '';
  if (!due) {
    if (n < 0) return { text: `${pre}${-n}d ago`, tone: '' };
    if (n === 0) return { text: `${pre}today`, tone: '' };
    return { text: `${pre}${n === 1 ? 'tomorrow' : n <= 7 ? `in ${n}d` : shortDate(iso, today)}`, tone: '' };
  }
  // Red while it is recent; after two weeks it fades: still overdue, no longer shouting.
  if (n < 0) return { text: `${-n}d overdue`, tone: n < -14 ? 'over old' : 'over' };
  if (n === 0) return { text: 'today', tone: 'today' }; // the signal colour: due, not late
  if (n === 1) return { text: 'tomorrow', tone: 'soon' };
  if (n <= 7) return { text: `in ${n}d`, tone: 'soon' };
  return { text: shortDate(iso, today), tone: '' };
}

/** Every YYYY-MM-DD inside a sentence written as "21 Nov", for reading. */
export const prettyDates = (text, today = '') => String(text ?? '').replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (m) => (isDay(m) ? shortDate(m, today) : m));

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Score chip class: jobs on 1 to 5, events on 1 to 10. */
export function scoreTier(score, scale = 5) {
  const n = Number(score);
  if (score === null || score === undefined || score === '' || !Number.isFinite(n)) return 's0';
  const v = scale === 10 ? n / 2 : n;
  return v >= 4.5 ? 's5' : v >= 4 ? 's4' : v >= 3.5 ? 's3' : 's2';
}
