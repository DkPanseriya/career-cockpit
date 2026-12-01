// A small, tolerant reader for the two YAML shapes the cockpit needs, so it ships with no
// dependency:
//   1. a top-level mapping of scalars and simple lists (a report's Machine Summary block)
//   2. a top-level key holding a list of flat mappings (career-ops' templates/states.yml)
// Anything deeper (a nested mapping, a list of mappings under a summary key) is skipped
// rather than guessed at: its key reads as null. Comments and blank lines are ignored.

/** One scalar: quoted strings unquoted, null/true/false/numbers typed, the rest kept as text. */
export function scalar(raw) {
  let s = String(raw ?? '').trim();
  if (!s.startsWith('"') && !s.startsWith("'")) s = s.replace(/\s+#.*$/, '').trim();
  if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null;
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1).replace(/\\(["\\nt])/g, (_, c) => ({ n: '\n', t: '\t' }[c] || c));
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('[') && s.endsWith(']')) return flowList(s);
  if (s === '{}') return {};
  return s;
}

/** `[a, "b, c", 'd']` as an array; commas inside quotes stay. */
export function flowList(s) {
  const inner = s.trim().replace(/^\[/, '').replace(/\]$/, '');
  const out = [];
  let cur = '';
  let q = '';
  for (const ch of inner) {
    if (q) { cur += ch; if (ch === q) q = ''; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === ',') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => scalar(x)).filter((x) => x !== null);
}

const indentOf = (l) => l.length - l.trimStart().length;
const meaningful = (l) => l.trim() && !l.trim().startsWith('#');
const keyLine = /^([A-Za-z_][\w.-]*)\s*:(?:\s+(.*))?$/;

/** Shape 1: top-level `key: value`, `key: [a, b]`, and `key:` followed by `- item` lines. */
export function parseFlatYaml(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!meaningful(line) || indentOf(line) > 0) continue;
    const m = keyLine.exec(line.trim());
    if (!m) continue;
    const [, key, rest] = m;
    if (rest !== undefined && rest.trim() !== '' && !/^[|>][-+]?$/.test(rest.trim())) { out[key] = scalar(rest); continue; }
    // A block under the key: a list of scalars, a literal text block, or something deeper.
    const block = [];
    while (i + 1 < lines.length && (!lines[i + 1].trim() || indentOf(lines[i + 1]) > 0 || /^-\s/.test(lines[i + 1]))) {
      i++;
      if (meaningful(lines[i])) block.push(lines[i]);
    }
    if (rest && /^[|>]/.test(rest.trim())) { out[key] = block.map((l) => l.trim()).join(rest.trim().startsWith('>') ? ' ' : '\n'); continue; }
    if (!block.length) { out[key] = null; continue; }
    const items = block.filter((l) => /^\s*-\s/.test(l) || /^\s*-$/.test(l));
    const flatList = items.length === block.length && items.every((l) => !keyLine.test(l.trim().replace(/^-\s*/, '')));
    out[key] = flatList ? items.map((l) => scalar(l.trim().replace(/^-\s*/, ''))).filter((x) => x !== null) : null;
  }
  return out;
}

/** Shape 2: the list of flat mappings under `listKey` (e.g. `states:`), each item a plain object. */
export function parseListOfMaps(text, listKey) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => indentOf(l) === 0 && new RegExp(`^${listKey}\\s*:\\s*$`).test(l.trim()));
  if (start < 0) return null;
  const items = [];
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!meaningful(line)) continue;
    if (indentOf(line) === 0 && !/^-\s/.test(line)) break; // the next top-level key
    let body = line.trim();
    if (body.startsWith('- ') || body === '-') {
      cur = {};
      items.push(cur);
      body = body.slice(1).trim();
      if (!body) continue;
    }
    if (!cur) continue;
    const m = keyLine.exec(body);
    if (m) cur[m[1]] = m[2] === undefined ? null : scalar(m[2]);
  }
  return items;
}
