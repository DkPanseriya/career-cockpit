#!/usr/bin/env node
// node demo/cli.mjs <folder> [--today YYYY-MM-DD] [--force]
// Writes the made-up demo search into <folder>.
import { localToday } from '../lib/dates.mjs';
import { writeDemo } from './demo.mjs';

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--today');
const at = args.indexOf('--today');
const today = at >= 0 ? args[at + 1] : localToday();
if (!folder) {
  console.error('Usage: node demo/cli.mjs <folder> [--today YYYY-MM-DD] [--force]');
  process.exit(1);
}
try {
  const r = writeDemo(folder, today, { force: args.includes('--force') });
  console.log(`Demo written to ${r.folder}: ${r.rows} tracker rows, ${r.people} people, ${r.events} events, ${r.sends} sends.`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
