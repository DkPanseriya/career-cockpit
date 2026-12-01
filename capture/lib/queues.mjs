// The three queues a share can wait in. Each one answers the same two questions:
//
//   list()                       the items still open there (new, or sent back by you)
//   writeBack(remoteId, outcome) record Claude's outcome there, so you see it on the phone
//
// An open item: { remote_id, saved_at, source, link, text, note, reply, sentBack }
//   note   the note saved with the share
//   reply  what you wrote when you sent it back (a new note), if anything
//
// Nothing is closed or moved when it is read. An item leaves the open list only through
// writeBack, which runs after the outcome is safely in the local file.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hasOutcome, outcomeBlock, parseShare } from './share.mjs';

const TIMEOUT = 30_000;
export const outcomeTag = (rowId, o) => `${rowId} ${crypto.createHash('sha1').update([o.kind, o.verdict, o.next_step, o.result].join('\u0001')).digest('hex').slice(0, 8)}`;

// ---------------------------------------------------------------- Google Sheet

export function sheetQueue({ url, key }) {
  async function call(body) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key, ...body }),
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (e) {
      throw new Error(`could not reach the Sheet web app (${e.cause?.code || e.message})`);
    }
    const txt = await res.text();
    if (!res.ok) throw new Error(`the Sheet web app answered ${res.status}`);
    let j;
    try { j = JSON.parse(txt); } catch {
      throw new Error('the Sheet web app did not answer with data. Check the web app address and that it is deployed with access "Anyone"');
    }
    if (!j.ok) {
      throw new Error(j.error === 'wrong-key' ? 'the Sheet refused the key. Copy it again from the sheet menu Capture > Show my key'
        : `the Sheet answered "${j.error}"${j.detail ? `: ${j.detail}` : ''}`);
    }
    return j;
  }
  return {
    name: 'sheet',
    async list() {
      const { items = [] } = await call({ action: 'list', status: 'new,sent back' });
      return items.map((it) => ({
        remote_id: String(it.id),
        saved_at: it.saved_at || '',
        source: it.source || 'phone',
        link: it.link || '',
        text: it.text || '',
        note: it.note || '',
        reply: it.status === 'sent back' ? (it.note || '') : '',
        sentBack: it.status === 'sent back',
      }));
    },
    async writeBack(remoteId, o) {
      await call({ action: 'update', id: remoteId, fields: { kind: o.kind, verdict: o.verdict, next_step: o.next_step, result: o.result || '', status: 'processed' } });
    },
  };
}

// ---------------------------------------------------------------- GitHub issues

let ghCliToken;
function tokenFromGh() {
  if (ghCliToken !== undefined) return ghCliToken;
  ghCliToken = '';
  try {
    const r = spawnSync('gh auth token', { shell: true, encoding: 'utf8', timeout: 15_000, windowsHide: true });
    if (r.status === 0) ghCliToken = String(r.stdout || '').trim();
  } catch { /* gh not installed */ }
  return ghCliToken;
}

const MARK = '<!-- cockpit:outcome';

export function githubQueue({ repo, token, api }) {
  const base = (api || process.env.CAPTURE_GITHUB_API || 'https://api.github.com').replace(/\/+$/, '');
  const auth = () => token || process.env.CAPTURE_GITHUB_TOKEN || tokenFromGh();
  async function gh(method, endpoint, body) {
    const t = auth();
    if (!t) throw new Error('no GitHub token. Set one with: capture config set github.token <token> (or sign in with the gh CLI)');
    let res;
    try {
      res = await fetch(`${base}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${t}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'career-cockpit-capture',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (e) {
      throw new Error(`could not reach GitHub (${e.cause?.code || e.message})`);
    }
    if (!res.ok) {
      const hint = [401, 403, 404].includes(res.status) ? '. Check the repo name and that the token may read and write its issues' : '';
      throw new Error(`GitHub ${method} ${endpoint} answered ${res.status}${hint}`);
    }
    return res.status === 204 ? null : res.json();
  }
  async function comments(n) {
    const out = [];
    for (let page = 1; page <= 10; page++) {
      const batch = await gh('GET', `/repos/${repo}/issues/${n}/comments?per_page=100&page=${page}`);
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  }
  return {
    name: 'github',
    async list() {
      const out = [];
      for (let page = 1; page <= 20; page++) {
        const batch = await gh('GET', `/repos/${repo}/issues?state=open&per_page=100&page=${page}`);
        for (const issue of batch) {
          if (issue.pull_request) continue;
          const p = parseShare(issue.body);
          if (!p.link && !p.text) continue;
          let reply = '';
          let sentBack = false;
          if (issue.comments > 0) {
            const all = await comments(issue.number);
            const lastOurs = all.map((c) => String(c.body || '').includes(MARK)).lastIndexOf(true);
            sentBack = lastOurs >= 0;
            reply = all.slice(lastOurs + 1).map((c) => String(c.body || '').trim()).filter(Boolean).join(' | ');
          }
          out.push({
            remote_id: String(issue.number),
            saved_at: p.sharedAt || issue.created_at || '',
            source: p.source || 'phone',
            link: p.link,
            text: p.text,
            note: p.note,
            reply,
            sentBack,
          });
        }
        if (batch.length < 100) break;
      }
      return out;
    },
    async writeBack(remoteId, o, row) {
      const tag = outcomeTag(row.id, o);
      const seen = (await comments(remoteId)).some((c) => String(c.body || '').includes(`${MARK} ${tag} -->`));
      if (!seen) {
        const body = [
          `${MARK} ${tag} -->`,
          '**Sorted by Claude** (Career Cockpit)',
          '',
          `- Kind: ${o.kind}`,
          `- Verdict: ${o.verdict}`,
          `- Next step: ${o.next_step}`,
          o.result ? `- Result: ${o.result}` : null,
          '',
          'To ask a follow-up question, reopen this issue and add a comment.',
        ].filter((l) => l !== null).join('\n');
        await gh('POST', `/repos/${repo}/issues/${remoteId}/comments`, { body });
      }
      await gh('PATCH', `/repos/${repo}/issues/${remoteId}`, { state: 'closed', state_reason: 'completed' });
    },
  };
}

// ---------------------------------------------------------------- synced folder

// A sync client writes a file in stages; a file this fresh may still be arriving.
export const SETTLE_MS = 5000;

export function folderQueue({ path: dir }) {
  const doneDir = path.join(dir, 'done');
  return {
    name: 'folder',
    async list(now = Date.now()) {
      if (!fs.existsSync(dir)) throw new Error(`the synced folder was not found: ${dir}`);
      const out = [];
      for (const name of fs.readdirSync(dir).sort()) {
        if (!/\.(txt|md)$/i.test(name) || name.startsWith('.')) continue;
        const file = path.join(dir, name);
        const st = fs.statSync(file);
        if (!st.isFile() || now - st.mtimeMs < SETTLE_MS) continue;
        const body = fs.readFileSync(file, 'utf8');
        const p = parseShare(body);
        if (!p.link && !p.text) continue;
        const sentBack = /--- Sorted by Claude/.test(body);
        out.push({
          remote_id: name,
          saved_at: p.sharedAt || st.mtime.toISOString(),
          source: p.source || 'folder',
          link: p.link,
          text: p.text,
          note: p.note,
          reply: sentBack ? p.lastNote : '',
          sentBack,
        });
      }
      return out;
    },
    async writeBack(name, o, row) {
      const file = path.join(dir, name);
      const target = path.join(doneDir, name);
      const tag = outcomeTag(row.id, o);
      if (!fs.existsSync(file)) {
        if (fs.existsSync(target)) return;
        throw new Error(`${name} is no longer in the synced folder`);
      }
      const body = fs.readFileSync(file, 'utf8');
      if (!hasOutcome(body, tag)) fs.writeFileSync(file, `${body.replace(/\s*$/, '')}\n\n${outcomeBlock(tag, o)}\n`, 'utf8');
      fs.mkdirSync(doneDir, { recursive: true });
      fs.renameSync(file, target);
    },
  };
}

/** The queue objects for every connection in the config, by name. */
export function queuesFrom(cfg) {
  const q = cfg.queues || {};
  const out = {};
  if (q.sheet?.url && q.sheet?.key) out.sheet = sheetQueue(q.sheet);
  if (q.github?.repo) out.github = githubQueue(q.github);
  if (q.folder?.path) out.folder = folderQueue(q.folder);
  return out;
}
