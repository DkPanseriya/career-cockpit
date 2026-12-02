// The command line over the cockpit's records, for Claude Code skills and for the user:
//   cockpit state, person, plan, step, event, link, inbox.
// Thin wrappers over lib/: every write goes through the same locked, atomic writers the web
// page uses, and career-ops' files only through its own scripts. `--json` prints JSON; a bad
// value exits 1 with a message that says what is allowed.
import fs from 'node:fs';
import path from 'node:path';
import * as L from '../lib/index.mjs';

export const RECORD_COMMANDS = ['state', 'person', 'plan', 'step', 'event', 'link', 'inbox', 'brief', 'search', 'lead'];

export const USAGE = `Records (add --json to any of them for JSON output):
  cockpit state                              Today: what is waiting, by zone, with counts
  cockpit person add --name <n> [--role --company --link --why --next-step --next-date --status --draft --brief --item <capture id>]
  cockpit person update <id> [same fields]
  cockpit person show <id>
  cockpit person note <id> "<text>"
  cockpit person sent <id>                   the first message went out (or a follow-up, once started)
  cockpit person followed-up <id>
  cockpit person close <id> --reason "<${L.CLOSE_REASONS.map((r) => r.label).join(' | ')}>"
  cockpit plan set <person id> --file <markdown file>
  cockpit brief set --company <name> --file <markdown file>   a company brief, saved as briefs/<company-slug>.md
  cockpit brief show --company <name>
  cockpit search "<words>"                 applications, reports, people, plans, briefs, events
  cockpit plan show <person id>
  cockpit step <person id | lead item> <n> --done | --undone | --skip | --mine | --on-them | --day YYYY-MM-DD | --clear
  cockpit lead show <item>                   a saved item (c3): what came of it, its own plan and follow-up
  cockpit lead plan set <item> --file <markdown>   the lead's own plan (a programme, a PhD deadline, a company), plans/<item>.md
  cockpit lead update <item> [--next-date YYYY-MM-DD] [--note "<text>"]
  cockpit lead close <item> --reason "<${L.LEAD_CLOSE_REASONS.join(' | ')}>" [--keep-rows]   also ends its live people (Closed) and watched events (Skipped), unless --keep-rows
  cockpit lead reopen <item>
  cockpit event add --name <n> [--date --end-date --city --venue --fee --entry --deadline --link --verified --type --gives --score --score-why --status]
  cockpit event update <id> [same fields]
  cockpit event show <id>
  cockpit event score <id> <1-10> --why "<one line>"
  cockpit event note <id> "<text>"           a dated note (a corrected fact, and why)
  cockpit link <from> <to> [--note "<why>"]   refs: person:P1, event:E1, job:5
  cockpit inbox "<request>"                  queue a request (e.g. "evaluate <link>") in career-ops' inbox`;

const BOOLEAN = new Set(['keep-rows', 'json', 'done', 'undone', 'skip', 'mine', 'on-them', 'clear', 'force']);
const PERSON_FIELDS = ['name', 'role', 'company', 'link', 'why', 'next-step', 'next-date', 'status', 'draft', 'brief', 'item'];
const EVENT_FIELDS = ['name', 'date', 'end-date', 'city', 'venue', 'fee', 'entry', 'deadline', 'link', 'verified', 'type', 'gives', 'score', 'score-why', 'status'];

export class UsageError extends Error {}
const bad = (msg) => { throw new UsageError(msg); };

/** { _: positional, flags: { name: value | true } }. `--x=y` and `--x y` both work. */
export function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (eq > 0) out.flags[name] = a.slice(eq + 1);
    else if (BOOLEAN.has(name)) out.flags[name] = true;
    else { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) bad(`--${name} needs a value`); out.flags[name] = v; i++; }
  }
  return out;
}

/** Fields from flags, kebab-case to the files' snake_case. Unknown flags are refused. */
function fieldsFrom(flags, allowed, extra = []) {
  const unknown = Object.keys(flags).filter((k) => !allowed.includes(k) && !['json', ...extra].includes(k));
  if (unknown.length) bad(`Unknown option ${unknown.map((u) => `--${u}`).join(', ')}. Use: ${allowed.map((a) => `--${a}`).join(' ')}`);
  return Object.fromEntries(allowed.filter((k) => flags[k] !== undefined).map((k) => [k.replace(/-/g, '_'), String(flags[k])]));
}
function checkLink(f) {
  if (f.link && !/^https?:\/\/\S+$/i.test(f.link)) bad('A link must start with http:// or https://');
  return f;
}
const need = (v, what) => { if (v === undefined || v === '' || v === true) bad(`${what} is missing`); return String(v); };
const personId = (v) => { const s = need(v, 'The person id'); if (!/^[A-Za-z0-9]{1,24}$/.test(s)) bad(`"${s}" is not a person id (like P3)`); return s; };
const eventId = (v) => { const s = need(v, 'The event id'); if (!/^[A-Za-z0-9]{1,24}$/.test(s)) bad(`"${s}" is not an event id (like E2)`); return s; };
const leadRow = (ctx, item) => L.readLeadRows(ctx).get(item);

function findPerson(ctx, id) {
  const p = L.readPeople(ctx).find((x) => x.id === id);
  if (!p) bad(`No person ${id}. "cockpit state --json" lists them.`);
  return p;
}

/** A short line per Today item, for a person reading the terminal. */
function stateText(s) {
  const lines = [`Today ${s.today}: ${s.todayView.zones.map((z) => `${z.label} ${z.items.length}`).join(', ')}. ${s.inboxPending} in career-ops' inbox.`];
  for (const z of s.todayView.zones.filter((x) => x.id !== 'arch')) {
    if (!z.items.length) continue;
    lines.push('', z.label);
    for (const i of z.items) lines.push(`  ${(i.verb || i.status || '').padEnd(13)} ${i.kind}:${i.ref}  ${i.title}${i.day ? `  (${i.day})` : ''}  ${i.why}`);
  }
  if (s.todayView.processLine) lines.push('', s.todayView.processLine);
  return lines.join('\n');
}

/**
 * Run one record command. `ctx` = { dataRoot, projectRoot }, `today` = YYYY-MM-DD.
 * Returns { json, text }: what to print. Throws UsageError for a bad value, Error otherwise.
 */
export function runRecord(cmd, argv, { ctx, today }) {
  const { _: pos, flags } = parseArgs(argv);
  if (cmd === 'state') {
    fieldsFrom(flags, []);
    const s = L.loadCockpit(ctx, { today });
    const json = {
      today: s.today, counts: s.todayView.counts,
      // Where things are, so a skill can read the user's own profile and CV (read only).
      careerOps: { dataRoot: ctx.dataRoot, projectRoot: ctx.projectRoot },
      dataDir: s.dataDir,
      profile: ['config/profile.yml', 'modes/_profile.md', 'cv.md'].map((f) => path.join(ctx.dataRoot, f)).filter((f) => fs.existsSync(f)),
      zones: s.todayView.zones.map((z) => ({ id: z.id, label: z.label, items: z.items })),
      inboxPending: s.inboxPending, streak: { today: s.streak.today, target: s.streak.target, days: s.streak.streak },
      jobs: s.jobs.map((j) => ({ num: j.num, company: j.company, role: j.role, status: j.status, score: j.score, date: j.date })),
      people: s.people.map((p) => ({ id: p.id, name: p.name, company: p.company, role: p.role, status: p.status, plan: p.plan, link: p.link })),
      events: s.events.map((e) => ({ id: e.id, name: e.name, date: e.date, city: e.city, status: e.status, score: e.score, link: e.link })),
    };
    return { json, text: stateText(s) };
  }

  if (cmd === 'person') {
    const sub = pos[0];
    if (sub === 'add') {
      const f = checkLink(fieldsFrom(flags, PERSON_FIELDS));
      need(f.name, '--name');
      const r = L.addPerson(ctx, { added: today, ...f });
      return { json: { what: r.what, person: r.row }, text: `${r.what === 'added' ? 'Added' : 'Already there; empty fields filled'}: ${r.row.id} ${r.row.name}` };
    }
    if (sub === 'update') {
      const id = personId(pos[1]);
      const f = checkLink(fieldsFrom(flags, PERSON_FIELDS));
      if (!Object.keys(f).length) bad(`Nothing to change. Use: ${PERSON_FIELDS.map((a) => `--${a}`).join(' ')}`);
      const p = L.updatePerson(ctx, findPerson(ctx, id).id, f, today);
      return { json: { person: p }, text: `Updated ${p.id} ${p.name}` };
    }
    if (sub === 'show') {
      const d = L.personDetail(ctx, personId(pos[1]), today);
      return { json: d, text: [[`${d.person.id} ${d.person.name}`, d.person.role, d.person.company].filter(Boolean).join(', '), `Status: ${d.person.status}${d.track.due ? `, next ${d.track.due}` : ''}`, ...d.steps.map((s) => `  ${s.done ? '[x]' : s.skipped ? '[-]' : '[ ]'} ${s.n}. ${s.title}${s.next ? '  <- next' : ''}`), ...d.story.slice(0, 8).map((e) => `  ${e.date} ${e.label}`)].join('\n') };
    }
    if (sub === 'note') {
      const id = personId(pos[1]);
      fieldsFrom(flags, [], ['text']);
      const text = need(flags.text ?? pos.slice(2).join(' '), 'The note text');
      const p = L.addPersonNote(ctx, findPerson(ctx, id).id, text, today);
      return { json: { person: p }, text: `Note added to ${p.id}` };
    }
    if (sub === 'sent' || sub === 'followed-up') {
      const id = personId(pos[1]);
      fieldsFrom(flags, []);
      findPerson(ctx, id);
      const p = sub === 'sent' ? L.markSent(ctx, id, today) : L.followedUp(ctx, id, today);
      return { json: { person: p }, text: `${p.id} ${p.name}: ${p.status}, next date ${p.next_date || 'none'}` };
    }
    if (sub === 'close') {
      const id = personId(pos[1]);
      fieldsFrom(flags, [], ['reason']);
      findPerson(ctx, id);
      const reason = need(flags.reason, '--reason');
      if (!L.CLOSE_REASONS.some((r) => r.label === reason)) bad(`--reason must be one of: ${L.CLOSE_REASONS.map((r) => r.label).join(', ')}`);
      const p = L.closePerson(ctx, id, reason, today);
      return { json: { person: p }, text: `${p.id} ${p.name}: ${p.status} (${reason})` };
    }
    bad('cockpit person add | update | show | note | sent | followed-up | close');
  }

  if (cmd === 'lead') {
    const sub = pos[0];
    const usage = 'cockpit lead show <item> | lead plan set <item> --file <markdown> | lead update <item> [--next-date D] [--note "<text>"] | lead close <item> --reason "<reason>" | lead reopen <item>';
    const itemArg = (v) => { const s = need(v, 'The item'); if (!/^c\d+$/.test(s)) bad(`"${s}" is not a saved item (like c3). "cockpit state --json" and the Leads section list them.`); return s; };
    const known = (item) => { if (!L.readCaptureRows(ctx).some((c) => c.id === item)) bad(`No saved item ${item}. "capture list" and the Leads section list them.`); return item; };
    if (sub === 'show') {
      const item = known(itemArg(pos[1]));
      fieldsFrom(flags, []);
      const d = L.leadDetail(ctx, item, today);
      const l = d.lead;
      const lines = [`${l.id} ${l.title}`, `Stage: ${l.stageLabel}${l.verdict ? `. ${l.verdict}` : ''}`,
        ...l.people.map((p) => `  person ${p.id} ${p.name}, ${p.status}`), ...l.events.map((e) => `  event ${e.id} ${e.name}, ${e.status}`),
        ...l.companies.map((x) => `  company ${x.name}`), ...l.jobs.map((j) => `  job #${j.num} ${j.company}: ${j.role}, ${j.status}`),
        ...(l.sentTo ? [`Handoff: ${l.sentTo}${l.sentLink ? ` (${l.sentLink})` : ''}${l.handoff ? `. ${l.handoff}, no tracker row yet` : ''}`] : []),
        ...(l.nextStep ? [`Next (from the saved item): ${l.nextStep}`] : []),
        ...(l.own ? [`Own plan: ${l.own.plan || 'none'}${l.own.progress?.next ? `, next step ${l.own.progress.next.n} "${l.own.progress.next.title}"${l.own.progress.next.when ? ` (${l.own.progress.next.when})` : ''}` : ''}, next day ${l.own.day || l.own.nextDate || 'none'}${l.closed ? ', closed' : ''}`] : []),
        ...d.steps.map((s) => `  ${s.done ? '[x]' : s.skipped ? '[-]' : '[ ]'} ${s.n}. ${s.title}${s.when ? ` (${s.when})` : ''}${s.next ? '  <- next' : ''}`)];
      return { json: d, text: lines.join('\n') };
    }
    if (sub === 'plan') {
      if (pos[1] !== 'set') bad('cockpit lead plan set <item> --file <markdown>');
      const item = known(itemArg(pos[2]));
      fieldsFrom(flags, [], ['file']);
      const file = need(flags.file, '--file');
      let md;
      try { md = fs.readFileSync(file, 'utf8'); } catch (e) { bad(`Could not read ${file}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`); }
      const r = L.saveLeadPlan(ctx, item, md, today);
      return { json: { plan: r.plan, steps: r.steps.map((s) => ({ n: s.n, key: s.key, title: s.title, when: s.when, mine: L.stepIsMine(s.when, s.title) })) }, text: `Plan ${r.plan} saved for ${item}, ${r.steps.length} steps: ${r.steps.map((s) => `${s.n}. ${s.title}`).join('; ')}` };
    }
    if (sub === 'update') {
      const item = known(itemArg(pos[1]));
      fieldsFrom(flags, ['next-date', 'note']);
      const f = {};
      if (flags['next-date'] !== undefined) f.next_date = String(flags['next-date']);
      if (flags.note !== undefined) f.note = String(flags.note);
      if (!Object.keys(f).length) bad('Nothing to change. Use: --next-date YYYY-MM-DD, --note "<text>"');
      const r = L.updateLead(ctx, item, f, today);
      return { json: { lead: r }, text: `Updated ${item}${r.next_date ? `, next date ${r.next_date}` : ''}` };
    }
    if (sub === 'close') {
      const item = known(itemArg(pos[1]));
      fieldsFrom(flags, [], ['reason', 'keep-rows']);
      const reason = need(flags.reason, '--reason');
      if (!L.LEAD_CLOSE_REASONS.includes(reason)) bad(`--reason must be one of: ${L.LEAD_CLOSE_REASONS.join(', ')}`);
      const r = L.closeLead(ctx, item, reason, today, { keepRows: flags['keep-rows'] === true });
      const also = [...r.alsoClosed.people, ...r.alsoClosed.events];
      return { json: { lead: r }, text: `${item} closed (${reason})${also.length ? `. Also ended: ${also.join(', ')}` : ''}` };
    }
    if (sub === 'reopen') {
      const item = known(itemArg(pos[1]));
      fieldsFrom(flags, []);
      return { json: { lead: L.reopenLead(ctx, item, today) }, text: `${item} reopened` };
    }
    bad(usage);
  }

  if (cmd === 'brief') {
    const sub = pos[0];
    const usage = 'cockpit brief set --company <name> --file <markdown> | brief show --company <name>';
    if (!['set', 'show'].includes(sub)) bad(usage);
    if (sub === 'set') {
      fieldsFrom(flags, [], ['company', 'file']);
      const company = need(flags.company, '--company');
      const file = need(flags.file, '--file');
      let md;
      try { md = fs.readFileSync(file, 'utf8'); } catch (e) { bad(`Could not read ${file}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`); }
      if (!md.trim()) bad('The brief is empty.');
      const rel = L.writeBrief(ctx.dataRoot, company, md);
      return { json: { brief: rel }, text: `Brief saved as ${rel}. Put it on a person with: cockpit person update <id> --brief ${rel}` };
    }
    fieldsFrom(flags, [], ['company']);
    const rel = L.briefPathFor(need(flags.company, '--company'));
    const text = L.readBriefText(ctx.dataRoot, rel);
    return { json: { brief: rel, text }, text: text || `No brief at ${rel}.` };
  }

  if (cmd === 'search') {
    fieldsFrom(flags, []);
    const q = pos.join(' ').trim();
    if (q.length < 2) bad('cockpit search "<words>" (two letters or more)');
    const r = L.searchInstall(ctx, q);
    const fixed = Object.entries(r.corrected).map(([w, n]) => `"${w}" read as "${n.join('", "')}"`).join('; ');
    const lines = r.groups.flatMap((g) => [`${g.label} (${g.total})`, ...g.items.map((i) => `  ${i.kind}:${i.ref}  ${i.title}${i.snippet && i.snippet !== i.title ? `  ... ${i.snippet}` : ''}`)]);
    return { json: r, text: [`${r.total} records${fixed ? `; ${fixed}` : ''}`, ...lines].join('\n') };
  }

  if (cmd === 'plan') {
    const sub = pos[0];
    if (!['set', 'show'].includes(sub)) bad('cockpit plan set <person id> --file <markdown> | plan show <person id>');
    const id = personId(pos[1]);
    if (sub === 'set') {
      fieldsFrom(flags, [], ['file']);
      const file = need(flags.file, '--file');
      let md;
      try { md = fs.readFileSync(file, 'utf8'); } catch (e) { bad(`Could not read ${file}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`); }
      const steps = L.parseActionPlan(md);
      if (!steps.length) bad('The plan has no steps. It needs a "## Action plan" heading and steps written "### 1. <title>" (see DATA.md, plans/<name>.md).');
      findPerson(ctx, id);
      const r = L.savePlan(ctx, id, md, today);
      return { json: { plan: r.plan, steps: r.steps.map((s) => ({ n: s.n, key: s.key, title: s.title, when: s.when, mine: L.stepIsMine(s.when, s.title) })) }, text: `Plan ${r.plan} saved, ${r.steps.length} steps: ${r.steps.map((s) => `${s.n}. ${s.title}`).join('; ')}` };
    }
    if (sub === 'show') {
      fieldsFrom(flags, []);
      const d = L.personDetail(ctx, id, today);
      return { json: { plan: d.person.plan, steps: d.steps, text: d.planText }, text: d.planText || `${id} has no plan.` };
    }
    bad('cockpit plan set <person id> --file <markdown> | plan show <person id>');
  }

  if (cmd === 'step') {
    const id = personId(pos[0]);
    const n = Number(need(pos[1], 'The step number'));
    fieldsFrom(flags, [], ['done', 'undone', 'skip', 'mine', 'on-them', 'day', 'clear']);
    // c<n> is a saved item: its own plan, with no person to move.
    const lead = /^c\d+$/.test(id);
    const p = lead ? { id, plan: leadRow(ctx, id)?.plan || '' } : findPerson(ctx, id);
    if (!p.plan) bad(lead ? `${id} has no plan of its own. Store one with "cockpit lead plan set ${id} --file <markdown>".` : `${id} has no plan. Store one with "cockpit plan set ${id} --file <markdown>".`);
    const steps = L.readPlan(ctx, p.plan);
    const step = steps.find((s) => s.n === n);
    if (!step) bad(`${id}'s plan has no step ${pos[1]}. Steps: ${steps.map((s) => s.n).join(', ')}`);
    const chosen = ['done', 'undone', 'skip', 'mine', 'on-them', 'clear'].filter((k) => flags[k]);
    if (chosen.length > 1) bad(`Use one of ${chosen.map((k) => `--${k}`).join(', ')} at a time`);
    const chg = { done: { done: true }, undone: { done: false }, skip: { state: 'skipped' }, mine: { state: 'mine' }, 'on-them': { state: 'theirs' }, clear: { state: '', due: '' } }[chosen[0]] || {};
    if (flags.day !== undefined) { if (!L.isDay(flags.day)) bad('--day must be YYYY-MM-DD'); chg.due = String(flags.day); }
    if (!Object.keys(chg).length) bad('Say what to do: --done, --undone, --skip, --mine, --on-them, --day YYYY-MM-DD or --clear');
    if (lead) {
      const r = L.markLeadStep(ctx, { item: id, step: step.key, ...chg }, today);
      return { json: { step: { n: step.n, key: step.key, title: step.title }, mark: r.mark }, text: `Step ${step.n} (${step.title}) of ${id} marked.` };
    }
    const r = L.markStep(ctx, { plan: p.plan, step: step.key, ...chg }, today);
    const moved = r.people.filter((x) => x.moved);
    return { json: { step: { n: step.n, key: step.key, title: step.title }, mark: r.mark, people: r.people }, text: `Step ${step.n} (${step.title}) marked.${moved.length ? ` Moved to ${moved.map((x) => `${x.id} ${x.status}`).join(', ')}.` : ''}` };
  }

  if (cmd === 'event') {
    const sub = pos[0];
    if (sub === 'add') {
      const f = checkLink(fieldsFrom(flags, EVENT_FIELDS));
      need(f.name, '--name');
      const r = L.addEvent(ctx, { added: today, ...f });
      return { json: { what: r.what, event: r.row }, text: `${r.what === 'added' ? 'Added' : 'Already there; empty fields filled'}: ${r.row.id} ${r.row.name}` };
    }
    if (!['update', 'score', 'show', 'note'].includes(sub)) bad('cockpit event add | update | show | score | note');
    const id = eventId(pos[1]);
    if (!L.readEvents(ctx).some((e) => e.id === id)) bad(`No event ${id}. "cockpit state --json" lists them.`);
    if (sub === 'update') {
      const f = checkLink(fieldsFrom(flags, EVENT_FIELDS));
      if (!Object.keys(f).length) bad(`Nothing to change. Use: ${EVENT_FIELDS.map((a) => `--${a}`).join(' ')}`);
      const e = L.updateEvent(ctx, id, f, today);
      return { json: { event: e }, text: `Updated ${e.id} ${e.name}` };
    }
    if (sub === 'score') {
      fieldsFrom(flags, [], ['why']);
      const score = need(pos[2], 'The score');
      const n = Number(score);
      if (!Number.isInteger(n) || n < 1 || n > 10) bad('The score is a whole number from 1 to 10');
      const why = need(flags.why, '--why');
      const e = L.updateEvent(ctx, id, { score: String(n), score_why: why }, today);
      return { json: { event: e }, text: `${e.id} ${e.name}: scored ${n}` };
    }
    if (sub === 'show') {
      fieldsFrom(flags, []);
      const d = L.eventDetail(ctx, id, today);
      return { json: d, text: `${d.event.id} ${d.event.name}: ${d.event.date || 'no date'}, ${d.event.city || ''}, ${d.event.status}${d.verified ? '' : ' (unverified)'}` };
    }
    fieldsFrom(flags, [], ['text']);
    const e = L.addEventNote(ctx, id, need(flags.text ?? pos.slice(2).join(' '), 'The note text'), today);
    return { json: { event: e }, text: `Note added to ${e.id}` };
  }

  if (cmd === 'link') {
    fieldsFrom(flags, [], ['note']);
    const from = need(pos[0], 'The first ref (person:P1 or event:E1)');
    const to = need(pos[1], 'The second ref (job:5, person:P1 or event:E1)');
    const added = L.addLink(ctx.dataRoot, from, to, flags.note || '', today);
    return { json: { added, from, to }, text: added ? `Linked ${from} to ${to}` : `${from} and ${to} were already linked` };
  }

  if (cmd === 'inbox') {
    fieldsFrom(flags, []);
    const text = need(pos.join(' ').trim(), 'The request').replace(/[\r\n\t]+/g, ' ');
    const link = (text.match(/https?:\/\/\S+/) || [])[0] || '';
    const r = L.queueForCareerOps({ ...ctx, text, link });
    return { json: r, text: r.already ? 'Already in career-ops\' inbox' : `Queued in career-ops' inbox (${r.pending} waiting)` };
  }
  bad(USAGE);
}
