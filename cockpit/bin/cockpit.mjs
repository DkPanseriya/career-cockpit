#!/usr/bin/env node
// cockpit start [--career-ops <folder>] [--port N]   the dashboard on http://127.0.0.1:5180/
// cockpit demo <folder> [--force]                     write the made-up demo search into a folder
// cockpit doctor [--career-ops <folder>]              career-ops' health lines; exit 0 when usable
// cockpit state | person | plan | step | event | link | inbox ...   records, for skills (cli/records.mjs)
//
// The career-ops folder comes from --career-ops, else CAREER_OPS_DIR, else the careerOps
// setting capture keeps in ~/.career-cockpit/config.json.
import { loadConfig } from '../../capture/lib/config.mjs';
import { writeDemo } from '../demo/demo.mjs';
import { careerOpsHealth, isDay, localToday, locateCareerOps } from '../lib/index.mjs';
import { RECORD_COMMANDS, USAGE as RECORD_USAGE, UsageError, runRecord } from '../cli/records.mjs';
import { createCockpitServer, DEFAULT_PORT } from '../server.mjs';

const USAGE = `Usage:
  cockpit start [--career-ops <folder>] [--port N]
  cockpit demo <folder> [--force]
  cockpit doctor [--career-ops <folder>]

${RECORD_USAGE}`;

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

function careerOpsFolder() {
  const given = flag('--career-ops');
  if (given) return { folder: given, from: '--career-ops' };
  if (process.env.CAREER_OPS_DIR) return { folder: process.env.CAREER_OPS_DIR, from: 'CAREER_OPS_DIR' };
  try {
    const cfg = loadConfig();
    if (cfg.careerOps) return { folder: cfg.careerOps, from: '~/.career-cockpit/config.json' };
  } catch (e) { console.error(`Could not read the settings: ${e.message}`); }
  return { folder: '', from: '' };
}

const line = (name, part) => `${part.warn ? 'warn' : part.ok ? 'ok  ' : 'FAIL'} ${name}: ${part.why}`;

async function start() {
  const { folder, from } = careerOpsFolder();
  const port = Number(flag('--port') || process.env.COCKPIT_PORT || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('The port must be a number from 0 to 65535.'); process.exit(1); }
  // COCKPIT_TODAY pins the day (tests, filming dated states), as it does for the command line.
  const app = createCockpitServer({ folder, port, today: () => (isDay(process.env.COCKPIT_TODAY) ? process.env.COCKPIT_TODAY : localToday()) });
  let where;
  try { where = await app.listen(); } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Start with --port <another number>.` : `Could not start: ${e.message}`);
    process.exit(1);
  }
  console.log(`Cockpit on ${where.url}`);
  console.log(folder ? `career-ops folder: ${folder} (from ${from})` : 'No career-ops folder is set: the page shows what to set.');
  console.log('Answers this computer only. Ctrl+C stops it.');
  const stop = () => { app.close().then(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

function demo() {
  const folder = args.slice(1).find((a) => !a.startsWith('--'));
  if (!folder) { console.error(USAGE); process.exit(1); }
  try {
    const r = writeDemo(folder, localToday(), { force: args.includes('--force') });
    console.log(`Demo written to ${r.folder}: ${r.rows} tracker rows, ${r.people} people, ${r.events} events, ${r.sends} sends.`);
  } catch (e) { console.error(e.message); process.exit(1); }
}

function doctor() {
  const { folder, from } = careerOpsFolder();
  if (!folder) {
    console.log('FAIL career-ops folder: none set. Pass --career-ops <folder>, set CAREER_OPS_DIR, or run "capture config careerOps <folder>".');
    process.exit(1);
  }
  console.log(`career-ops folder: ${folder} (from ${from})`);
  const h = careerOpsHealth({ folder });
  if (h.version) console.log(`career-ops version: ${h.version} (tested with 1.41.0)`);
  console.log(line('doctor.mjs', h.doctor));
  if (h.doctor.ok) { console.log(line('states', h.states)); console.log(line('status writes', h.write)); }
  console.log(h.ok ? 'Cockpit can read and write this install.' : 'Cockpit cannot use this install yet. Fix the line marked FAIL.');
  process.exit(h.ok ? 0 : 1);
}

function record() {
  const json = args.includes('--json');
  const rest = args.slice(1);
  // --career-ops is the folder, not a record option.
  const at = rest.indexOf('--career-ops');
  if (at >= 0) rest.splice(at, 2);
  const fail = (msg) => {
    if (json) console.log(JSON.stringify({ error: msg }));
    console.error(msg);
    process.exit(1);
  };
  const { folder } = careerOpsFolder();
  if (!folder) fail('No career-ops folder is set. Pass --career-ops <folder>, set CAREER_OPS_DIR, or run "capture config set careerOps <folder>".');
  let ctx;
  try { ctx = locateCareerOps(folder); } catch (e) { fail(e.message); }
  // COCKPIT_TODAY pins the day (tests); otherwise the computer's own date.
  const today = isDay(process.env.COCKPIT_TODAY) ? process.env.COCKPIT_TODAY : localToday();
  try {
    const out = runRecord(cmd, rest, { ctx, today });
    console.log(json ? JSON.stringify(out.json, null, 2) : out.text);
  } catch (e) {
    fail(e instanceof UsageError ? e.message : e.message || String(e));
  }
}

if (cmd === 'start') start();
else if (cmd === 'demo') demo();
else if (cmd === 'doctor') doctor();
else if (RECORD_COMMANDS.includes(cmd)) record();
else { console.log(USAGE); process.exit(cmd ? 1 : 0); }
