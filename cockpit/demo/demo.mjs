// A small made-up job search, for trying the cockpit and as the test fixture.
//
// writeDemo(folder, today) writes a career-ops data root in career-ops' own formats (tracker,
// reports with a Machine Summary, status ledger, follow-up pins, a states file) plus the
// cockpit's own files in data/cockpit/. Every date is relative to `today`.
//
// The story: a robotics and perception software engineer in Munich, about four years in, two
// months into a search across Germany, Austria and Switzerland. Jonas Reuter, Head of
// Perception at Fernlicht Robotics, posted that he is hiring; the post was shared from the
// phone, became a job row and a person with a three-step plan, and he speaks at a meetup in
// Munich. All names are made up.
import fs from 'node:fs';
import path from 'node:path';
import { COLUMNS as CAPTURE_COLUMNS } from '../../capture/lib/captures.mjs';
import { writeTable } from '../../capture/lib/tsv.mjs';
import { TABLES } from '../../capture/lib/records.mjs';
import { addDays } from '../lib/dates.mjs';
import { parseStatusLog, parseTracker } from '../lib/careerops-read.mjs';
import { JOB_LINKS } from '../lib/careerops-write.mjs';
import { STATES_YAML, JOBS, LEDGER, PEOPLE, EVENTS, LINKS, PLANS, REPORTS, FILLER, JONAS_POST, SENDS_PER_DAY, BRIEFS, DRAFTS, CAPTURES, COMPANIES_SEEN, LEAD_PLANS } from './demo-data.mjs';
import { FILES, SNAPSHOT_FILE, writeBrief } from '../lib/store.mjs';
import { reconcileApplications } from '../lib/sends.mjs';
import { parseListOfMaps } from '../lib/yaml-lite.mjs';

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, 'utf8'); };
const pad3 = (n) => String(n).padStart(3, '0');
const slugOf = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Write the demo into `folder` (created if missing). Refuses when the folder already holds a
 * tracker with rows, unless `force`. Returns { folder, dataRoot, rows, people, events, sends }.
 */
export function writeDemo(folder, today, { force = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ''))) throw new Error('today must be YYYY-MM-DD');
  const root = path.resolve(folder);
  const tracker = path.join(root, 'data', 'applications.md');
  if (!force && fs.existsSync(tracker) && parseTracker(fs.readFileSync(tracker, 'utf8')).rows.length) {
    throw new Error(`${tracker} already has rows. The demo writes only into an empty folder; pass force to overwrite.`);
  }
  const D = (n) => addDays(today, -n);
  const F = (n) => addDays(today, n);
  const dayOf = (v) => (typeof v === 'number' ? D(v) : v.startsWith('+') ? F(Number(v.slice(1))) : v);

  // states.yml is career-ops' own file. In a real install it is already there and is never
  // touched; only an empty folder (the test fixture) gets a stand-in copy.
  const statesFile = path.join(root, 'templates', 'states.yml');
  if (!fs.existsSync(statesFile)) write(statesFile, STATES_YAML);

  // ---- tracker, with Via and a column the user added (Location)
  const head = '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes | Location |';
  const lines = JOBS.map((j) => {
    const rep = REPORTS[j.num] ? `[${j.num}](../reports/${pad3(j.num)}-${slugOf(j.company)}-${D(j.date)}.md)` : '—';
    return `| ${j.num} | ${D(j.date)} | ${j.company} | ${j.via || '—'} | ${j.role} | ${j.score === null ? 'N/A' : `${j.score.toFixed(1)}/5`} | ${j.status} | ${REPORTS[j.num] ? '✅' : '❌'} | ${rep} | ${j.notes} | ${j.location || ''} |`;
  });
  write(tracker, `# Applications Tracker\n\n${head}\n|---|------|---------|-----|------|-------|--------|-----|--------|-------|----------|\n${lines.join('\n')}\n`);

  // ---- reports
  // A rewrite on another day, or after an older demo with other company names, leaves report
  // files behind. With force, a report goes when its number is a demo row number AND its text
  // carries the demo's example.test address: that is a demo report, of this demo or an earlier
  // one. Nothing else in reports/ is touched.
  if (force) {
    const dir = path.join(root, 'reports');
    const nums = new Set(JOBS.map((j) => j.num));
    let files = [];
    try { files = fs.readdirSync(dir); } catch { /* no reports folder yet */ }
    for (const f of files) {
      const m = /^(\d{3,})-.+\.md$/.exec(f);
      if (!m || !nums.has(Number(m[1]))) continue;
      let text = '';
      try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
      if (/https?:\/\/[a-z0-9.-]*\.?example\.test\b/i.test(text)) fs.rmSync(path.join(dir, f), { force: true });
    }
  }
  for (const [num, rep] of Object.entries(REPORTS)) {
    const j = JOBS.find((x) => x.num === Number(num));
    write(path.join(root, 'reports', `${pad3(num)}-${slugOf(j.company)}-${D(j.date)}.md`), rep({ j, D, F, pad3 }));
  }

  // ---- status ledger (no header) and follow-up pins
  // Oldest first; a stable sort keeps an undo line after the change it takes back.
  const ledger = [...LEDGER].sort((a, b) => b[1] - a[1]).map(([row, n, from, to, note = '']) => `${row}\t${D(n)}\t${from}\t${to}\tset-status\t${note}`);
  write(path.join(root, 'data', 'status-log.tsv'), `${ledger.join('\n')}\n`);
  const pins = JOBS.filter((j) => j.pin).map((j) => `- next #${j.num} ${dayOf(j.pin[0])} (set ${dayOf(j.pin[1])})`);
  write(path.join(root, 'data', 'follow-ups.md'), `# Follow-ups\n\n| # | App | Date | Company | Contact | Channel | Notes |\n|---|---|---|---|---|---|---|\n| 1 | 1 | ${D(27)} | Nordkai Autonomy | Mira Albers | Email | asked about the timeline |\n\n${pins.join('\n')}\n`);
  write(path.join(root, 'data', 'agent-inbox.md'), `# Agent inbox\n\n- [ ] ${D(1)} 18:04 — evaluate https://jobs.example.test/thallweiss-systems/robotics-software-engineer-ros2\n- [x] ${D(5)} 09:12 — evaluate https://jobs.example.test/fernlicht-robotics/perception-engineer\n`);

  // ---- our own files
  const cockpit = path.join(root, 'data', 'cockpit');
  const people = PEOPLE.map((p, i) => ({
    ...p, id: `P${i + 1}`, added: D(p.added), next_date: p.next_date === undefined ? '' : dayOf(p.next_date),
    notes: p.notes.map(([n, t]) => `${D(n)}: ${t}`).join(' | '), plan: PLANS[`P${i + 1}`] ? `plans/P${i + 1}.md` : '', brief: p.brief || '', updated: today,
  }));
  writeTable(path.join(cockpit, FILES.people.file), FILES.people.columns, people);
  // A rewrite starts clean: plans and drafts left from a trial would belong to nobody.
  for (const d of ['plans', 'drafts', 'briefs']) fs.rmSync(path.join(cockpit, d), { recursive: true, force: true });
  for (const [company, brief] of Object.entries(BRIEFS)) writeBrief(root, company, brief({ D, F }));
  for (const [rel, text] of Object.entries(DRAFTS)) write(path.join(cockpit, rel), text);
  // Notes the cockpit keeps on applications start empty, like its other files.
  fs.rmSync(path.join(cockpit, FILES.appnotes.file), { force: true });
  for (const [id, plan] of Object.entries(PLANS)) write(path.join(cockpit, 'plans', `${id}.md`), plan.text({ D, F }));
  const steps = Object.entries(PLANS).flatMap(([id, plan]) => plan.marks.map((m) => ({
    plan: `plans/${id}.md`, step: m.step, done_at: m.done === undefined ? '' : D(m.done), state: m.state || '', due: m.due === undefined ? '' : dayOf(m.due),
  })));
  // A saved item's own plan (no person): plans/<item>.md, its marks, and its row in leads.tsv.
  for (const [item, lp] of Object.entries(LEAD_PLANS)) {
    write(path.join(cockpit, 'plans', `${item}.md`), lp.text({ D, F }));
    steps.push(...lp.marks.map((m) => ({ plan: `plans/${item}.md`, step: m.step, done_at: m.done === undefined ? '' : D(m.done), state: m.state || '', due: m.due === undefined ? '' : dayOf(m.due) })));
  }
  writeTable(path.join(cockpit, FILES.leads.file), FILES.leads.columns, Object.entries(LEAD_PLANS).map(([item, lp]) => ({ item, plan: `plans/${item}.md`, next_date: '', status: lp.row.status, notes: lp.row.notes.map(([n, t]) => `${D(n)}: ${t}`).join(' | '), updated: today })));
  writeTable(path.join(cockpit, FILES.steps.file), FILES.steps.columns, steps);
  const events = EVENTS.map((e, i) => ({
    ...e, id: `E${i + 1}`, date: dayOf(e.date), notes: (e.notes || []).map(([n, t]) => `${D(n)}: ${t}`).join(' | '), score: e.score === '' ? '' : String(e.score), end_date: e.end_date ? dayOf(e.end_date) : '', deadline: e.deadline ? dayOf(e.deadline) : '', added: D(e.added), updated: today,
  }));
  writeTable(path.join(cockpit, FILES.events.file), FILES.events.columns, events);
  writeTable(path.join(cockpit, FILES.links.file), FILES.links.columns, LINKS.map(([from, to, note]) => ({ from, to, note, added: D(4) })));
  // A rewrite starts with no kept posting links: one left from a trial would point at a row the demo does not have.
  fs.rmSync(path.join(cockpit, JOB_LINKS.file), { force: true });
  const iso = (n, h = '08:00:00') => `${D(n)}T${h}.000Z`;
  const more = CAPTURES.map((c, i) => ({ queue: 'folder', remote_id: `share-${String(i + 2).padStart(4, '0')}`, written_back: c.status === 'new' ? '' : 'yes', sent_to: '', also: '', ...c, saved_at: iso(c.day), updated_at: iso(c.day, '19:10:00') }));
  more.forEach((c) => { delete c.day; });
  writeTable(path.join(cockpit, TABLES.companies.file), TABLES.companies.columns, COMPANIES_SEEN.map((c) => ({ ...c, added: D(c.added) })));
  writeTable(path.join(cockpit, 'captures.tsv'), CAPTURE_COLUMNS, [{
    id: 'c1', saved_at: `${D(4)}T07:42:10.000Z`, source: 'phone', link: JONAS_POST,
    text: 'Fernlicht Robotics is hiring a Perception Engineer in Munich. Detection and tracking for our warehouse robots, camera first, radar next. Small team, real hardware. Message me if this is you.',
    note: 'Matches my stack, and he posted it himself', status: 'processed', kind: 'person', verdict: 'Strong match: Munich, camera perception on embedded hardware, hiring manager posting himself.',
    next_step: 'Connection note to Jonas, then apply', result: 'people.tsv P1; career-ops evaluated the job as #5', queue: 'folder', remote_id: 'share-0412', also: '',
    written_back: 'yes', sent_to: `career-ops inbox ${D(4)}`, updated_at: `${D(4)}T19:10:00.000Z`,
  }, ...more]);

  // ---- sends: applications exactly as the cockpit would count them, then messages and follow-ups
  const rows = parseTracker(fs.readFileSync(tracker, 'utf8'), tracker).rows;
  const states = parseListOfMaps(STATES_YAML, 'states').map((s) => ({ ...s, aliases: s.aliases || [], terminal: s.terminal === true }));
  const res = reconcileApplications({ rows, ledger: parseStatusLog(ledger.join('\n')), states, sends: [], snapshot: null, today });
  const sends = res.sends.map((s) => ({ ...s, source: 'demo' }));
  const add = (date, type, kind, key, label) => sends.push({ id: String(sends.length + 1), date, type, kind, key, label, source: 'demo' });
  for (const p of people) {
    for (const part of p.notes.split(' | ')) {
      const m = /^(\d{4}-\d{2}-\d{2}): (sent|started|followed up)/.exec(part);
      if (!m) continue;
      if (m[2] === 'followed up') add(m[1], 'followup', 'person', `person:${p.id}:${m[1]}`, `${p.name}, ${p.company}`);
      else if (!sends.some((s) => s.key === `person:${p.id}`)) add(m[1], 'message', 'person', `person:${p.id}`, `${p.name}, ${p.company}`);
    }
  }
  // A believable month (SENDS_PER_DAY): rest days, thin days, days at the target, 3 so far today.
  const perDay = (d) => sends.filter((s) => s.date === d).length;
  for (let n = 0; n < SENDS_PER_DAY.length; n++) {
    const d = D(n);
    const want = SENDS_PER_DAY[n];
    for (let k = 0; perDay(d) < want; k++) {
      const f = FILLER[(n * 3 + k) % FILLER.length];
      add(d, f.type, 'contact', `contact:${d}:${k}`, f.label);
    }
  }
  sends.sort((a, b) => a.date.localeCompare(b.date)).forEach((s, i) => { s.id = String(i + 1); });
  writeTable(path.join(cockpit, FILES.sends.file), FILES.sends.columns, sends);
  write(path.join(cockpit, SNAPSHOT_FILE), `${JSON.stringify(res.snapshot)}\n`);
  return { folder: root, dataRoot: root, projectRoot: root, rows: rows.length, people: people.length, events: events.length, sends: sends.length };
}
