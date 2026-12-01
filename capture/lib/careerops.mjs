// The only two places capture touches career-ops, both through career-ops' own scripts
// (behaviour observed in docs/REHEARSAL.md, career-ops v1.40.0):
//
//   doctor.mjs --json      where the user's data is: `data_root` is the folder that
//                          CONTAINS data/, reports/ and cv.md. Exit 1 with data_root null
//                          means the install is not usable; we stop.
//   agent-inbox.mjs add    queues "evaluate <link>" for career-ops' next session. It reads
//                          and writes data/agent-inbox.md RELATIVE TO THE WORKING DIRECTORY
//                          and, run from anywhere else, exits 0 having done nothing useful.
//                          So it runs with cwd = data_root, CAREER_OPS_INBOX set to the
//                          absolute file, and the pending count is checked before and after.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { normaliseLink } from './link.mjs';

function lastJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

/** { dataRoot, projectRoot } of the career-ops install in `folder`, or an Error that says why not. */
export function locateCareerOps(folder) {
  const dir = path.resolve(folder);
  const doctor = path.join(dir, 'doctor.mjs');
  if (!fs.existsSync(doctor)) {
    throw new Error(`No doctor.mjs in ${dir}. Set careerOps to the folder where you installed career-ops (the one with doctor.mjs in it).`);
  }
  const r = spawnSync(process.execPath, [doctor, '--json'], { cwd: dir, encoding: 'utf8', timeout: 120_000, windowsHide: true });
  if (r.error) throw new Error(`Could not run career-ops' doctor.mjs: ${r.error.message}`);
  const j = lastJson(r.stdout);
  if (!j) throw new Error(`career-ops' doctor.mjs --json gave no JSON (exit ${r.status}). ${String(r.stderr || '').trim().slice(0, 300)}`);
  if (r.status !== 0 || !j.data_root) {
    const why = j.dataRootError ? ` (${j.dataRootError.code || ''} ${j.dataRootError.root || ''})`.trimEnd() : '';
    throw new Error(`career-ops reports no usable data folder${why}. Run "node doctor.mjs" in ${dir} and fix what it says.`);
  }
  return { dataRoot: path.resolve(j.data_root), projectRoot: path.resolve(j.project_root || dir) };
}

export const inboxFile = (dataRoot) => path.join(dataRoot, 'data', 'agent-inbox.md');

/** Every checklist line of career-ops' inbox file: { done, text }. */
export function inboxLines(file) {
  let txt = '';
  try { txt = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return txt.split(/\r?\n/).map((l) => /^- \[([ xX])\]\s*(.*)$/.exec(l.trim())).filter(Boolean)
    .map((m) => ({ done: m[1] !== ' ', text: m[2] }));
}

/** True when career-ops' inbox already names this link, pending or resolved. */
export function alreadyQueued(dataRoot, link) {
  const key = normaliseLink(link);
  return inboxLines(inboxFile(dataRoot)).some((l) => l.text.includes(link) || (key && l.text.includes(key)));
}

/**
 * Run career-ops' agent-inbox.mjs to queue one line, and prove it landed: the pending count
 * in <dataRoot>/data/agent-inbox.md must go up by exactly one and the new line must hold
 * `mustContain`. Throws otherwise, with what the script printed.
 * `cwd` and `env` exist so the test can reproduce the wrong-folder failure.
 */
export function queueInCareerOps({ projectRoot, dataRoot, text, mustContain, cwd = dataRoot, env }) {
  const file = inboxFile(dataRoot);
  const script = path.join(projectRoot, 'agent-inbox.mjs');
  if (!fs.existsSync(script)) throw new Error(`No agent-inbox.mjs in ${projectRoot}. This career-ops version may be too old (tested with v1.40.0).`);
  const before = inboxLines(file).filter((l) => !l.done);
  const r = spawnSync(process.execPath, [script, 'add', text], {
    cwd,
    env: env || { ...process.env, CAREER_OPS_INBOX: file },
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  });
  const said = `${String(r.stdout || '').trim()} ${String(r.stderr || '').trim()}`.trim().slice(0, 400);
  if (r.error) throw new Error(`Could not run agent-inbox.mjs: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`career-ops' agent-inbox.mjs failed (exit ${r.status}): ${said}`);
  const after = inboxLines(file).filter((l) => !l.done);
  const landed = after.length === before.length + 1 && after.some((l) => l.text.includes(mustContain));
  if (!landed) {
    throw new Error(`career-ops did not queue the item: pending items in ${file} went from ${before.length} to ${after.length}. `
      + `agent-inbox.mjs exited 0 and said: "${said}". Nothing was recorded as sent.`);
  }
  return { file, pending: after.length };
}
