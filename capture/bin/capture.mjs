#!/usr/bin/env node
// capture: the laptop side of Capture. No AI in here; it moves items and records outcomes.
// The capture skill (/cockpit:capture, or "process my inbox") does the reading and sorting.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addLocal, KINDS, markSent, openItems, readCaptures } from '../lib/captures.mjs';
import { alreadyQueued, queueInCareerOps } from '../lib/careerops.mjs';
import { configFile, connectedQueues, loadConfig, redacted, resolvePaths, saveConfig, setValue, SETTABLE_KEYS } from '../lib/config.mjs';
import { allLinks, firstLink, isPostLink, normaliseLink } from '../lib/link.mjs';
import { queuesFrom } from '../lib/queues.mjs';
import { addRecord, TABLES } from '../lib/records.mjs';
import { done, pull } from '../lib/sync.mjs';

const HELP = `capture: your saved links and posts, on the laptop

  capture pull                    copy new items from your queue(s) into captures.tsv
  capture list [--all] [--json]   the items waiting (new first, then sent back)
  capture done <id> --kind <kind> --verdict "<text>" --next "<text>" [--result "<text>"]
                                  record the outcome and write it back to the queue
                                  kinds: ${KINDS.join(', ')}
  capture send-job <id> [--link <posting url>]           hand a job link to career-ops' own inbox
  capture add <link or text> [--note "<text>"]
                                  save something typed at the desk
  capture row <${Object.keys(TABLES).join('|')}> --<field> <value> ... [--replace] [--json]
                                  add a row to people.tsv, events.tsv or companies-seen.tsv;
                                  prints the row's id (P7, E3), which the cockpit's commands take
  capture config [--json]         settings, data folder and connected queues
  capture config set <key> <value>
                                  keys: ${SETTABLE_KEYS.join(', ')}

Settings: ~/.career-cockpit/config.json (CAREER_COCKPIT_HOME moves it).`;

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[name] = true; else { flags[name] = next; i++; }
    } else pos.push(a);
  }
  return { pos, flags };
}

const str = (v) => (typeof v === 'string' ? v : '');
const out = (s) => process.stdout.write(`${s}\n`);
const age = (iso) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return !Number.isFinite(d) || d <= 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`;
};

function setup() {
  const cfg = loadConfig();
  const paths = resolvePaths(cfg);
  return { cfg, paths, dataDir: paths.dataDir, queues: queuesFrom(cfg) };
}

export async function main(argv) {
  const { pos, flags } = parseArgs(argv);
  const cmd = pos[0];
  const json = flags.json === true;

  if (!cmd || cmd === 'help' || flags.help) { out(HELP); return 0; }

  if (cmd === 'config') {
    const cfg = loadConfig();
    if (pos[1] === 'set') {
      if (!pos[2]) throw new Error(`capture config set <key> <value>. Keys: ${SETTABLE_KEYS.join(', ')}`);
      saveConfig(setValue(cfg, pos[2], pos[3] ?? ''));
      out(`Saved ${pos[2]} in ${configFile()}`);
      return 0;
    }
    let paths;
    let problem = '';
    try { paths = resolvePaths(cfg); } catch (e) { problem = e.message; }
    const info = {
      configFile: configFile(),
      queues: connectedQueues(cfg),
      dataDir: paths?.dataDir || '',
      careerOps: paths?.careerOps || null,
      cv: paths?.cv || '',
      problem,
      settings: redacted(cfg),
    };
    if (json) { out(JSON.stringify(info, null, 2)); return problem ? 1 : 0; }
    out(`Settings:   ${info.configFile}`);
    out(`Queues:     ${info.queues.length ? info.queues.join(', ') : 'none connected (see capture/README.md)'}`);
    out(`career-ops: ${info.careerOps ? `${info.careerOps.folder} (data in ${info.careerOps.dataRoot})` : cfg.careerOps ? 'not usable, see below' : 'not set, items are sorted into plain files'}`);
    out(`Data:       ${info.dataDir || '-'}`);
    out(`CV:         ${info.cv || 'not set (capture config set cv <file>)'}`);
    if (problem) { out(`\nProblem: ${problem}`); return 1; }
    return 0;
  }

  if (cmd === 'pull') {
    const { dataDir, queues } = setup();
    if (!Object.keys(queues).length) throw new Error('No queue connected. Connect one first, for example: capture config set sheet.url <web app address>, then capture config set sheet.key <key>');
    const r = await pull(dataDir, queues);
    const open = openItems(readCaptures(dataDir));
    if (json) out(JSON.stringify({ ...r, open: open.length, dataDir }, null, 2));
    else {
      out(`Pulled from ${Object.keys(queues).join(', ')}: ${r.added.length} new, ${r.reopened.length} sent back, ${r.merged.length} already saved under another entry.`);
      if (r.written.length) out(`Outcomes written back: ${r.written.join(', ')}.`);
      out(`${open.length} item${open.length === 1 ? '' : 's'} waiting. Run "capture list".`);
    }
    for (const e of r.errors) process.stderr.write(`Not done: ${e}\n`);
    return r.errors.length ? 1 : 0;
  }

  if (cmd === 'list') {
    const { dataDir } = setup();
    const rows = readCaptures(dataDir);
    const items = flags.all ? rows : openItems(rows);
    if (json) { out(JSON.stringify(items, null, 2)); return 0; }
    if (!items.length) { out('Nothing waiting.'); return 0; }
    for (const r of items) {
      out(`${r.id}  ${r.status === 'sent_back' ? 'SENT BACK' : r.status}, ${r.source}, saved ${age(r.saved_at)}${r.kind ? `, ${r.kind}` : ''}`);
      if (r.link) out(`  link:    ${r.link}`);
      if (r.note) out(`  note:    ${r.note}`);
      if (r.text) out(`  text:    ${r.text.replace(/\s+/g, ' ').slice(0, 300)}`);
      if (r.verdict) out(`  verdict: ${r.verdict}`);
      out('');
    }
    return 0;
  }

  if (cmd === 'done') {
    const id = pos[1];
    if (!id) throw new Error('capture done <id> --kind <kind> --verdict "..." --next "..."');
    const { dataDir, queues } = setup();
    const r = await done(dataDir, id, { kind: str(flags.kind), verdict: str(flags.verdict), next_step: str(flags.next), result: str(flags.result) }, queues);
    if (json) out(JSON.stringify({ ...r.row, errors: r.errors }, null, 2));
    else if (r.errors.length) out(`${id}: recorded here. Not yet written back (the next "capture pull" retries).`);
    else out(`${id}: recorded${r.row.written_back === 'yes' ? ' and written back to the queue' : ''}.`);
    for (const e of r.errors) process.stderr.write(`Not written back: ${e}\n`);
    return 0;
  }

  if (cmd === 'send-job') {
    const id = pos[1];
    if (!id) throw new Error('capture send-job <id>');
    const { dataDir, paths } = setup();
    if (!paths.careerOps) throw new Error('career-ops is not set. Set it with: capture config set careerOps <career-ops folder>. Without it, sort the job yourself.');
    const row = readCaptures(dataDir).find((r) => r.id === id);
    if (!row) throw new Error(`No item ${id}. Run "capture list" to see the ids.`);
    let link = '';
    if (flags.link !== undefined) {
      link = str(flags.link);
      if (!/^https?:\/\/\S+$/i.test(link)) throw new Error('--link needs the posting URL (http:// or https://)');
    } else {
      link = row.link || firstLink(row.text);
      // A hiring post names the posting; sending the post would have career-ops evaluate the wrong page.
      if (row.link && isPostLink(row.link)) {
        const found = allLinks(row.text).filter((u) => normaliseLink(u) !== normaliseLink(row.link));
        if (found.length) throw new Error(`${id}'s link is a post; pass --link <posting>; found: ${[...new Set(found)].join(', ')}`);
      }
    }
    if (!link) throw new Error(`${id} has no link. career-ops' inbox needs a link to evaluate.`);
    if (row.sent_to && !flags.again) { out(`${id} was already handed to ${row.sent_to}. Nothing queued again.`); return 0; }
    if (alreadyQueued(paths.careerOps.dataRoot, link) && !flags.again) {
      markSent(dataDir, id, `career-ops inbox (found there ${new Date().toISOString().slice(0, 10)})`, normaliseLink(link));
      out(`${id}: career-ops' inbox already has this link. Nothing queued again.`);
      return 0;
    }
    const note = row.note ? ` (note: ${row.note.replace(/\s+/g, ' ').slice(0, 300)})` : '';
    const r = queueInCareerOps({ projectRoot: paths.careerOps.projectRoot, dataRoot: paths.careerOps.dataRoot, text: `evaluate ${link}${note}`, mustContain: link });
    markSent(dataDir, id, `career-ops inbox ${new Date().toISOString().slice(0, 10)}`, normaliseLink(link));
    if (json) out(JSON.stringify({ id, link, inbox: r.file, pending: r.pending }, null, 2));
    else out(`${id}: queued in career-ops' inbox (${r.pending} pending there). career-ops evaluates it when its inbox is processed.`);
    return 0;
  }

  if (cmd === 'add') {
    const raw = pos.slice(1).join(' ').trim();
    if (!raw) throw new Error('capture add <link or text> [--note "..."]');
    const { dataDir } = setup();
    const link = firstLink(raw);
    const r = addLocal(dataDir, { link, text: link ? raw.replace(link, '').trim() : raw, note: str(flags.note) });
    out(r.what === 'added' ? `Saved as ${r.row.id}` : `Already saved as ${r.row.id}`);
    return 0;
  }

  if (cmd === 'row') {
    const table = pos[1];
    const { dataDir } = setup();
    const fields = {};
    for (const [k, v] of Object.entries(flags)) if (!['json', 'replace'].includes(k)) fields[k.replace(/-/g, '_')] = v === true ? '' : v;
    const r = addRecord(dataDir, table, fields, { replace: flags.replace === true });
    // The row's id (P7, E3) is printed too: the cockpit's commands take it.
    if (json) out(JSON.stringify(r, null, 2)); else out(`${r.what === 'added' ? 'Added to' : r.what === 'updated' ? 'Updated in' : 'Already in'} ${r.file}${r.row?.id ? ` as ${r.row.id}` : ''}`);
    return 0;
  }

  throw new Error(`Unknown command "${cmd}". Run "capture help".`);
}

const isMain = (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();

if (isMain) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`capture: ${e.message}\n`);
    process.exitCode = 1;
  });
}
