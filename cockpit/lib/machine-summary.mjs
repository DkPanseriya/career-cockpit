// The Machine Summary of a career-ops evaluation report: a `## Machine Summary` heading
// followed by a fenced yaml block.
//
// Which heading is the report's own follows career-ops' rule (lib/machine-summary-section.mjs
// in career-ops, re-implemented here): a report may archive the job description under
// `## Job Description`, and a posting is untrusted text that can carry its own fake summary.
//   - Before the first `## Job Description` heading, the first summary heading outside a
//     code fence is the real one (older reports put it right after the header).
//   - Otherwise the last summary heading after the job description is the real one (newer
//     reports end with it), but not when that heading sits inside a fence.
//   - Headings inside fences are examples, never the report's own.
import fs from 'node:fs';
import { parseFlatYaml } from './yaml-lite.mjs';

const SUMMARY = /^##[ \t]*Machine Summary[ \t]*$/i;
const JOB_DESCRIPTION = /^##[ \t]+Job Description\b/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Index of the line holding the report's own summary heading, or -1. */
export function summaryHeadingLine(lines) {
  let fence = null;
  let pastDescription = false;
  let last = -1;
  let lastInFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (pastDescription && SUMMARY.test(line)) { last = i; lastInFence = fence !== null; }
    const f = FENCE.exec(line);
    if (fence) {
      // A fence closes on the same character, at least as long, with nothing after it.
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      continue;
    }
    if (f) { fence = f[1]; continue; }
    if (!pastDescription && SUMMARY.test(line)) return i;
    if (JOB_DESCRIPTION.test(line)) pastDescription = true;
  }
  return lastInFence ? -1 : last;
}

/** The yaml text of the summary block, or '' when the report has none. */
export function summaryBlock(markdown) {
  const lines = String(markdown || '').split('\n').map((l) => l.replace(/\r$/, ''));
  const at = summaryHeadingLine(lines);
  if (at < 0) return '';
  const out = [];
  let fence = null;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (!fence) {
      if (f) { fence = f[1]; continue; }
      if (/^#{1,2}\s/.test(line)) break; // next section, no fence found: read the plain lines
      out.push(line);
      continue;
    }
    if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) break;
    out.push(line);
  }
  return out.join('\n');
}

export const SUMMARY_FIELDS = ['score', 'final_decision', 'next_action', 'posting_location', 'risk_level',
  'top_strengths', 'hard_stops', 'soft_gaps', 'advertised_comp'];

const asList = (v) => (Array.isArray(v) ? v.map(String) : v === null || v === undefined || v === '' ? [] : [String(v)]);

/**
 * The summary as { found, score, final_decision, next_action, posting_location, risk_level,
 * top_strengths[], hard_stops[], soft_gaps[], advertised_comp, all } where `all` is every
 * top-level key read. Missing keys are null (lists: []).
 */
export function readMachineSummary(markdown) {
  const block = summaryBlock(markdown);
  const all = block ? parseFlatYaml(block) : {};
  const text = (k) => (all[k] === null || all[k] === undefined ? null : String(all[k]));
  const score = typeof all.score === 'number' ? all.score : Number.isFinite(Number.parseFloat(all.score)) ? Number.parseFloat(all.score) : null;
  return {
    found: !!block,
    score,
    final_decision: text('final_decision'),
    next_action: text('next_action'),
    posting_location: text('posting_location'),
    risk_level: text('risk_level'),
    top_strengths: asList(all.top_strengths),
    hard_stops: asList(all.hard_stops),
    soft_gaps: asList(all.soft_gaps),
    advertised_comp: text('advertised_comp'),
    all,
  };
}

/** The summary of a report file (tracker row `reportPath`), or null when the file is missing. */
export function readReportSummary(reportPath) {
  if (!reportPath) return null;
  let md;
  try { md = fs.readFileSync(reportPath, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return readMachineSummary(md);
}

/**
 * The report with its own Machine Summary left out (the heading and its fenced block, or its
 * plain lines up to the next heading), found by the same rule as summaryBlock. A summary that
 * only sits inside the archived job description stays, as text. Everything else is unchanged.
 */
export function reportWithoutSummary(markdown) {
  const text = String(markdown || '');
  const lines = text.split('\n');
  const at = summaryHeadingLine(lines.map((l) => l.replace(/\r$/, '')));
  if (at < 0) return text;
  let end = lines.length;
  let fence = null;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const f = FENCE.exec(line);
    if (!fence) {
      if (f) { fence = f[1]; continue; }
      if (/^#{1,2}\s/.test(line)) { end = i; break; }
      continue;
    }
    if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) { end = i + 1; break; }
  }
  return [...lines.slice(0, at), ...lines.slice(end)].join('\n');
}
