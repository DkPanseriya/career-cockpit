// Stand-ins for career-ops' write scripts, honouring the command contract docs/REHEARSAL.md
// measured on career-ops v1.40.0: set-status.mjs (multi-line success JSON, one-line error
// JSON, exit 0/1/2, follow-up pin on Applied that undo leaves, ledger lines) and
// import-tracker.mjs (human text, refuses a link without a URL column, dedupes on re-run,
// file name in Notes). doctor.mjs and agent-inbox.mjs come from capture's own stand-ins.
import fs from 'node:fs';
import path from 'node:path';
import { fakeCareerOps, tmp } from '../../capture/test/fakes.mjs';
import { writeDemo } from '../demo/demo.mjs';

export { tmp };
export const TODAY = '2026-11-15';

const SET_STATUS = String.raw`
import fs from 'node:fs';
const args = process.argv.slice(2);
const json = args.includes('--json'), dry = args.includes('--dry-run'), undo = args.includes('--undo');
const row = Number(args[args.indexOf('--row') + 1]);
const state = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--row' && args[i - 1] !== '--on')[0];
const today = process.env.FAKE_TODAY || '2026-11-15';
const fail = (exit, code, error) => { if (json) console.log(JSON.stringify({ error, code })); console.error('set-status: ' + error); process.exit(exit); };
const yml = fs.readFileSync('templates/states.yml', 'utf8');
const states = [...yml.matchAll(/label: (.+)\n\s+aliases: \[(.*)\]/g)].map((m) => ({ label: m[1].trim(), aliases: m[2].split(',').map((a) => a.trim().replace(/"/g, '').toLowerCase()) }));
const T = 'data/applications.md';
const lines = fs.readFileSync(T, 'utf8').split('\n');
const hi = lines.findIndex((l) => l.startsWith('| #'));
const head = lines[hi].split('|').slice(1, -1).map((c) => c.trim().toLowerCase());
const si = head.indexOf('status');
const li = lines.findIndex((l, i) => i > hi + 1 && l.startsWith('|') && Number(l.split('|')[1]) === row);
if (li < 0) fail(2, 'not-found', 'No tracker row with #' + row);
const cells = lines[li].split('|');
const old = cells[si + 1].trim();
const company = cells[head.indexOf('company') + 1].trim(), role = cells[head.indexOf('role') + 1].trim();
const LOG = 'data/status-log.tsv';
let target, undone = null;
if (undo) {
  const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')) : [];
  const standing = [];
  for (const e of log) { if (e[2] === '-') { for (let i = standing.length - 1; i >= 0; i--) if (standing[i][0] === e[0]) { standing.splice(i, 1); break; } } else standing.push(e); }
  const last = standing.filter((e) => Number(e[0]) === row).pop();
  if (!last) fail(2, 'nothing-to-undo', '#' + row + ' has no logged status change to undo');
  target = last[2]; undone = { from: last[2], to: last[3], date: last[1] };
} else {
  const s = states.find((x) => x.label.toLowerCase() === String(state).toLowerCase() || x.aliases.includes(String(state).toLowerCase()));
  if (!s) fail(1, 'invalid-state', '"' + state + '" is not a canonical state. Valid states: ' + states.map((x) => x.label).join(' · '));
  target = s.label;
}
const changed = old !== target;
const seed = !undo && changed && target === 'Applied';
const next = new Date(Date.parse(today + 'T12:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
const out = { changed, num: row, company, role, oldStatus: old, newStatus: target, followupSeedCandidate: seed };
if (seed) out.followupSeeded = { seeded: true, nextDate: next };
if (dry) out.dryRun = true;
if (undone) out.undone = undone;
if (!dry && changed) {
  cells[si + 1] = ' ' + target + ' ';
  lines[li] = cells.join('|');
  fs.writeFileSync(T, lines.join('\n'));
  fs.appendFileSync(LOG, undo ? row + '\t' + today + '\t-\t-\tset-status\tundo ' + undone.from + ' → ' + undone.to + '\n' : row + '\t' + today + '\t' + old + '\t' + target + '\tset-status\t\n');
  if (seed) fs.appendFileSync('data/follow-ups.md', '- next #' + row + ' ' + next + ' (set ' + today + ')\n');
  out.statusLogged = true;
}
out.tracker = process.cwd() + '/data/applications.md';
console.log(JSON.stringify(out, null, 2));
`;

const IMPORT_TRACKER = String.raw`
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const csvPath = args.find((a) => !a.startsWith('--'));
const confirm = args.includes('--confirm');
const parse = (line) => { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
const [h, ...rows] = fs.readFileSync(csvPath, 'utf8').trim().split('\n').map(parse);
const recs = rows.map((r) => Object.fromEntries(h.map((k, i) => [k.trim().toLowerCase(), (r[i] || '').trim()])));
const T = 'data/applications.md';
const lines = fs.readFileSync(T, 'utf8').replace(/\n+$/, '').split('\n');
const hi = lines.findIndex((l) => l.startsWith('| #'));
const head = lines[hi].split('|').slice(1, -1).map((c) => c.trim().toLowerCase());
const data = lines.slice(hi + 2).filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
const col = (n) => head.indexOf(n);
if (confirm && recs.some((r) => r.url) && col('url') < 0) { console.error('Error: the tracker has no URL column, so --confirm would drop the posting links. Run "node merge-tracker.mjs --backfill-urls" once to add it, then import.'); process.exit(1); }
let max = data.reduce((m, r) => Math.max(m, Number(r[0]) || 0), 0);
const add = [];
for (const r of recs) {
  const dup = data.find((d) => d[col('company')].toLowerCase() === r.company.toLowerCase() && d[col('role')].toLowerCase() === r.role.toLowerCase());
  if (dup) { console.log('1 already in the tracker (#' + dup[0] + ')'); continue; }
  const notes = ['imported from ' + path.basename(csvPath), r.notes, col('location') < 0 ? r.location : ''].filter(Boolean).join('; ');
  const cell = { '#': String(++max), date: r['date applied'], company: r.company, via: '—', role: r.role, score: 'N/A', status: r.status, pdf: '❌', report: '—', notes, location: r.location || '', url: r.url ? '[' + new URL(r.url).host + '](' + r.url + ')' : '' };
  add.push('| ' + head.map((k) => cell[k] ?? '').join(' | ') + ' |');
}
if (!confirm) { console.log('Preview: ' + add.length + ' to add'); process.exit(0); }
if (add.length) { fs.writeFileSync(T, [...lines, ...add].join('\n') + '\n'); fs.writeFileSync(T + '.bak', lines.join('\n')); }
console.log('Added ' + add.length + ' row(s).');
`;

/**
 * A career-ops stand-in folder: doctor.mjs, agent-inbox.mjs (capture's), set-status.mjs and
 * import-tracker.mjs (above), with the demo search written into it unless `demo: false`.
 */
export function standIn({ demo = true, today = TODAY } = {}) {
  const dir = fakeCareerOps();
  if (demo) writeDemo(dir, today);
  else fs.mkdirSync(path.join(dir, 'templates'), { recursive: true });
  if (!demo) fs.copyFileSync(path.join(writeDemo(tmp('states'), today).folder, 'templates', 'states.yml'), path.join(dir, 'templates', 'states.yml'));
  fs.writeFileSync(path.join(dir, 'set-status.mjs'), SET_STATUS);
  fs.writeFileSync(path.join(dir, 'import-tracker.mjs'), IMPORT_TRACKER);
  return dir;
}

/** A demo folder alone (read tests), in a fresh temp folder. */
export function demoFolder(today = TODAY) {
  return writeDemo(tmp('demo'), today).folder;
}
