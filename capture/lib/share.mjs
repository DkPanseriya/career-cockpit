// The text format of one share, used by GitHub issue bodies and by files in a synced
// folder. The share page, the iPhone Shortcut and a hand-written file all produce it:
//
//   <shared text, if any>
//
//   <link>
//
//   Note: <your note, optional>
//
//   _shared 2026-11-15T09:30:00Z from phone_
//
// Every part is optional except a link or some text. A file in the synced folder also
// gets an outcome block appended when Claude has sorted it (see outcomeBlock).
import { splitShare } from './link.mjs';

const OUTCOME_START = /^--- Sorted by Claude[^\n]*---$/m;
const OUTCOME_RE = /\n*--- Sorted by Claude[^\n]*---\n[\s\S]*?\n--- end ---\n?/g;

export function parseShare(body) {
  let raw = String(body || '').replace(/\r\n/g, '\n').replace(OUTCOME_RE, '\n');
  const marker = raw.match(/_shared ([^_\n]+?)(?: from ([a-z]+))?_/);
  raw = raw.replace(/_shared [^_\n]*_/g, '');
  const notes = [];
  raw = raw.replace(/^[ \t]*note:[ \t]*(.*)$/gim, (_, n) => { if (n.trim()) notes.push(n.trim()); return ''; });
  const { link, text } = splitShare(raw);
  return {
    link,
    text,
    note: notes.join(' | '),
    lastNote: notes.length ? notes[notes.length - 1] : '',
    sharedAt: marker ? marker[1].trim() : '',
    source: marker && marker[2] ? marker[2] : '',
  };
}

export function shareBody({ text = '', link = '', note = '', at = new Date().toISOString(), source = 'phone' }) {
  return [text.trim(), link.trim(), note.trim() ? `Note: ${note.trim().replace(/\s*\n\s*/g, ' ')}` : '', `_shared ${at} from ${source}_`]
    .filter(Boolean).join('\n\n');
}

export const hasOutcome = (body, tag) => String(body || '').includes(`--- Sorted by Claude (${tag}) ---`);
export const hasAnyOutcome = (body) => OUTCOME_START.test(String(body || ''));

export function outcomeBlock(tag, o) {
  return [
    `--- Sorted by Claude (${tag}) ---`,
    `Kind: ${o.kind}`,
    `Verdict: ${o.verdict}`,
    `Next step: ${o.next_step}`,
    o.result ? `Result: ${o.result}` : '',
    '--- end ---',
  ].filter(Boolean).join('\n');
}
