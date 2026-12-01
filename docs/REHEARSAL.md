# Rehearsal: the add-on shape against a real career-ops checkout

Date: 2026-11-15. Checkout: career-ops **v1.40.0** (commit `b0a03753`, 14 Nov 2026), git clone with made-up sample data (26 tracker rows, two reports). Node 24.19 on Windows 11, Git Bash. Every command below ran once, from the checkout root unless stated. `data/` was copied before the first write and restored at the end.

Purpose: check, by doing each step once, the architecture the feasibility study proposed from reading code (locate with `doctor.mjs`, read files by header, write only through career-ops' scripts, own data in `data/cockpit/`). Where the study was right it says "matches the study"; otherwise the correction follows.

## 1. Locate

```bash
node doctor.mjs --json
```

Exit 0. One JSON object on stdout with these top-level keys:

```
onboardingNeeded  data_root  project_root  missing  unpersonalized  warnings
autoCopied  plugins  playwright_mcp  active_cli  cli_source
```

- `data_root`: absolute path of the folder that **contains** `data/`, `reports/`, `cv.md` (here the checkout itself). It is not the `data/` folder. The add-on's data folder is `<data_root>/data/cockpit/`.
- `project_root`: absolute path of the code (where `set-status.mjs` and the other scripts live). Same as `data_root` in a plain clone; different in a split or plugin layout.
- On an unsafe data root (an explicit data root inside a plugin install copy) the same keys come back with `data_root: null`, `onboardingNeeded: true`, a `dataRootError: {code, source, root}` object, and **exit 1** (`doctor.mjs` lines 33 to 54).
- `--target <path>` diagnoses another checkout without changing directory.
- `warnings` is free text (here: Playwright MCP not detected), not a failure.

Matches the study, with one precision: the data folder is `data_root` + `/data`.

## 2. Read

```bash
node tracker.mjs --help
node tracker.mjs query --json
```

- Exit 0. The first call printed `(index stale — resyncing from …/data/applications.md)` on **stderr** and then the JSON on stdout.
- **A read writes a file:** the first query created `data/applications.db` (the derived SQLite index). It is gitignored and safe to delete, but a read-only add-on still causes a write in the user's data folder.
- Default returns all rows (26), newest first. Filters: `--status --company --role --since --min-score --id --limit`, and `--csv`.
- Row shape (every value a string except `id`):

```json
{"id":1,"date":"2026-10-02","company":"Acme","role":"Senior Platform Engineer",
 "score":"4.2/5","status":"Applied","pdf":"✅",
 "report":"[1](../reports/001-acme-2026-06-20.md)","notes":"Strong platform fit"}
```

  `report` is the raw cell: a markdown link relative to `data/` (`../reports/…`), or `—` when there is none. `score` keeps the `/5` (and is `N/A` for imported rows). `pdf` is the emoji.
- **The JSON drops the `Via` column.** The fixture tracker has ten columns (`# | Date | Company | Via | Role | Score | Status | PDF | Report | Notes`), and neither `--json` nor `--csv` carries `via`. A user's extra columns (URL, Location) would be dropped the same way.
- `node tracker.mjs history --id 2` prints text (`#2 Globex — Staff DevOps Engineer` / `2026-10-05  Interview`), not JSON.

**Own parse by header name** (script: split on `|`, map cells by the lower-cased header row): 26 rows, all 26 identical to the query on date, company, role, score, status, pdf, report and notes. Statuses: Applied 8, Evaluated 5, Rejected 4, Interview 2, SKIP 2, Responded 2, Assessment 1, Discarded 1, Offer 1.

**States** (`templates/states.yml`, top-level key `states:`, each item `id`, `label`, `aliases`, `description`, `dashboard_group`, optional `terminal: true`), in order:

| label | id | terminal |
|---|---|---|
| Evaluated | evaluated | |
| Applied | applied | |
| Responded | responded | |
| Assessment | assessment | |
| Interview | interview | |
| Offer | offer | yes |
| Rejected | rejected | yes |
| Discarded | discarded | yes |
| SKIP | skip | yes |
| Hired | hired | yes |

The tracker stores the label; matching is case-insensitive and aliases are accepted on write.

**Machine Summary.** Both fixture reports have one, a fenced `yaml` block under `## Machine Summary`, with: `company, role, score (number), legitimacy_tier, archetype, final_decision, hard_stops, soft_gaps, top_strengths, risk_level, confidence, next_action, via, company_confidential, advertised_comp`. The full schema (in `batch/batch-prompt.md`, named there as the authority) also has `posting_location, work_auth, reports_to, discard_reasons, risk_summary, score_evidence, confidence_gaps, positioning_band(_reason, _evidence), evidence_freshness, requirement_importance, job_facts_cache`. The fixtures carry no `**Decision:**` header line.

Correction: the block is **not always at the end** of a report. In the fixtures it sits right after the header. career-ops' own locator (`lib/machine-summary-section.mjs`) takes the heading that comes before the first `## Job Description` heading, else the last `## Machine Summary` heading, and ignores headings inside code fences, because an archived job description can carry a fake one. The cockpit should use the same rule (copy it, it is short) rather than "last block in the file".

Otherwise matches the study.

## 3. Status write

```bash
node set-status.mjs --help
node set-status.mjs --row 4 Applied --dry-run --json
node set-status.mjs --row 4 Applied --json
```

Both exit 0. Reply (pretty-printed over several lines; the dry run is the same with `"dryRun": true` and without `statusLogged`):

```json
{
  "changed": true, "num": 4, "company": "Umbrella Cloud", "role": "Platform Engineer",
  "oldStatus": "Evaluated", "newStatus": "Applied",
  "followupSeedCandidate": true,
  "followupSeeded": { "seeded": true, "nextDate": "2026-11-22" },
  "statusLogged": true,
  "tracker": "<data_root>\\data\\applications.md"
}
```

What it wrote:

- `data/applications.md`: only the Status cell of row 4. The Date column was not changed.
- `data/status-log.tsv` (created, no header line): `4<TAB>2026-11-15<TAB>Evaluated<TAB>Applied<TAB>set-status<TAB>` (columns `tracker# date from to source note`, note empty).
- **`data/follow-ups.md`**: a line appended under the table, `- next #4 2026-11-22 (set 2026-11-15)`. A transition to Applied seeds a follow-up date (seven days) even when no follow-up was asked for. Even the dry run reports `followupSeeded.seeded: true`.

Failure shapes (`--json`: one JSON line on stdout, a human line on stderr):

| Case | stdout | exit |
|---|---|---|
| `--row 4 Ghosted` | `{"error":"\"Ghosted\" is not a canonical state. Valid states: Evaluated · Applied · …","code":"invalid-state"}` | 1 |
| `--row 999 Applied` | `{"error":"No tracker row with #999","code":"not-found"}` | 2 |
| `--row 4 Applied` when already Applied | normal reply with `"changed": false` | 0 |

Undo:

```bash
node set-status.mjs --row 4 --undo --dry-run --json
node set-status.mjs --row 4 --undo --json
```

Exit 0; reply as above plus `"undone": {"from":"Evaluated","to":"Applied","date":"2026-11-15"}`. The tracker was back byte for byte. The ledger got a retraction line: `4<TAB>2026-11-15<TAB>-<TAB>-<TAB>set-status<TAB>undo Evaluated → Applied`.

Correction: **undo does not remove the follow-up line** it seeded; `follow-ups.md` keeps `- next #4 …`. The study did not mention the follow-up side effect at all. Otherwise matches the study (flags, exit codes, ledger, multi-line JSON). `--source` accepts only `set-status` (default) or `web`.

## 4. New row

```bash
node import-tracker.mjs --help
node import-tracker.mjs applied.csv            # preview
node import-tracker.mjs applied.csv --confirm
```

Input: a CSV with a header row; needs a company and a role column. Recognised headers include `company`, `role`/`job title`/`title`, `status`, `date applied`/`date`, `url`/`job url`/`link`, `location`, `notes`. No `--json`; output is human text. Dry run by default.

First attempt with a `url` column: the preview warned, and `--confirm` **refused with exit 1**: "the tracker has no URL column, so --confirm would drop the posting links. Run `node merge-tracker.mjs --backfill-urls` once to add it, then import." Nothing was written.

Second attempt, same row without `url` (`company,role,status,date applied,location,notes` / `Havelgrund Logistik,Operations Analyst,Applied,2026-11-14,Hamburg,saved by the extension`): exit 0. It merged through `merge-tracker.mjs` under the tracker lock and appended:

```
| 27 | 2026-11-14 | Havelgrund Logistik | — | Operations Analyst | N/A | Applied | ❌ | — | imported from applied-nourl.csv; saved by the extension; Hamburg |
```

- Location and notes go into Notes, after `imported from <file name>`. Name the temp file well; its name ends up in the user's tracker.
- The staging TSV goes to an OS temp folder (`mkdtemp(tmpdir(), 'import-tracker-')`), not `batch/tracker-additions/`.
- It left `data/applications.md.bak`.
- **No line in `status-log.tsv`.** A row imported as Applied has no ledger entry.
- Running the same CSV again: "1 already in the tracker … (#27)", exit 0, nothing written.

Corrections: (a) an "I applied" with a link fails on a tracker without a URL column, which is the default tracker; the cockpit must either leave the link out (and keep it in its own data), or ask the user to run the one-time `merge-tracker.mjs --backfill-urls`. (b) Imported rows are invisible to a streak built only from the ledger. (c) No machine-readable output; success is exit 0 and the row has to be found by re-reading the tracker.

## 5. Inbox

```bash
node agent-inbox.mjs --help
node agent-inbox.mjs add "evaluate https://jobs.example.test/nordkai/ops-analyst-7"
node agent-inbox.mjs list
```

Exit 0, prints `Queued: evaluate …`. It created `data/agent-inbox.md` with a heading and an agent protocol paragraph, then one line per item:

```
- [ ] 2026-11-15 01:31 — evaluate https://jobs.example.test/nordkai/ops-analyst-7
```

Local time, no zone, an em dash separator, text on one line. `list` shows ` 1. [ ] …`; `resolve <n> [--expect "…"] [--result "…"]` checks one off.

Confirmed the study's warning: the path is relative to the working directory. `list` run from another folder printed "No pending items." with exit 0, silently reading a file that does not exist. With `CAREER_OPS_INBOX=<data_root>/data/agent-inbox.md` set, the same call from another folder found the item. Also from the source: on first use with the default path it appends `data/agent-inbox.md` to the `.gitignore` of the **current folder** if that folder has one. Run it with `cwd` = `data_root` or always set `CAREER_OPS_INBOX`. Matches the study.

## 6. Our own data

```bash
mkdir -p data/cockpit && printf '…' > data/cockpit/people.tsv
git status --short          # prints nothing
git check-ignore -v data/cockpit/people.tsv   # .gitignore:24:data/*
```

Ignored by git: `data/*` with exceptions only for `.gitkeep`, `offers/`, `parser-output/`. Matches the study.

Backup, from `backup.mjs`'s source: it copies the user layer (`USER_PATHS`, which includes `data/`) and excludes only editor leftovers, `.env*`, `.git` and `node_modules` folders, `data/cache/`, files ending `.lock .tmp .tick .part`, and, unless `--include-contacts`, the contact files `data/Connections.csv`, `data/contacts.tsv`, `data/reply-candidates.json` and any `.vcf`. `data/cockpit/people.tsv` matches none of these. Confirmed with a local dry run (`node backup.mjs --dest <scratch folder> --dry-run --json`, no network, copies nothing): `"found": 47` with the file, `46` without it.

Matches the study, plus two things to design around: our people file (other people's names and contact details) is backed up by default, while career-ops holds its own contact files back unless asked; and lock files must end in `.lock` (or live in a folder) to stay out of backups.

## 7. Their updater

```bash
node update-system.mjs --help
node update-system.mjs status      # career-ops v1.40.0 (b0a03753), exit 0
```

`status` is the only mode that makes no request and changes nothing (it prints the version). `check` contacts upstream, and `apply` needs `--confirm`; neither was run. From the source:

- `apply` checks out from the target commit only the paths in `lib/update-manifest.mjs` (`git checkout <commit> -- <paths>`), then runs `npm install` in the checkout. The manifest's only entries under `data/` are `data/.gitkeep`, `data/offers/.gitkeep`, `data/parser-output/.gitkeep`. `data/` is in `USER_PATHS`.
- All paths are relative to the checkout; nothing outside it is addressed. A sibling folder (the cockpit's own install) cannot be reached.
- No tracker migration or data script runs as part of an update (no call to `merge-tracker`, `tracker.mjs` or the status ledger in `update-system.mjs`).

So `data/cockpit/` and a sibling folder are untouched by an update, by contract (user layer) and by construction (manifest paths only). The study's full rehearsal (`apply --channel main --confirm` on a fresh install) needs a network fetch and was not run; this result is from reading the code. Matches the study.

## 8. State left behind

`data/` restored from `data.before-rehearsal/` (byte-identical, `diff -r` clean; `git status` clean). The data as it stood after the rehearsal is kept beside the checkout in `data.after-rehearsal/` for reference. Removed by the restore: `data/applications.db`, `status-log.tsv`, `agent-inbox.md`, `applications.md.bak`, `cockpit/`, row #27, the follow-up line.

## What the dashboard task can rely on

- `doctor.mjs --json` gives `data_root` (parent of `data/`) and `project_root`; exit 1 with `data_root: null` means stop.
- The tracker parses by header name to exactly what `tracker.mjs` returns; `states.yml` gives ten states with `terminal` flags.
- `set-status.mjs --row N <state> --json`: multi-line JSON on success, one-line `{"error","code"}` on failure, exit 0/1/2 as documented, `changed:false` for a no-op, `--dry-run` for a health check, `--undo` that restores the tracker.
- `status-log.tsv`: six tab-separated columns, no header, append-only; undo is a `- -` line with the note `undo A → B`.
- `import-tracker.mjs <csv> --confirm` adds one row with score `N/A` and dedupes on re-run.
- `agent-inbox.mjs add` with `CAREER_OPS_INBOX` set appends one `- [ ] date time — text` line under a lock.
- `data/cockpit/` is ignored by git, included in `backup.mjs`, and outside every path the updater writes.

## What it must not assume

- That reads are side-effect free: `tracker.mjs query` creates `data/applications.db`.
- That `tracker.mjs query --json` has every column: Via (and any user column) is missing; read the file by header when those matter.
- That the Machine Summary is the last block; use career-ops' locator rule.
- That a status write touches only the tracker: Applied also seeds `follow-ups.md`, and undo leaves that line.
- That `import-tracker.mjs` accepts a URL: on a tracker without a URL column it refuses the whole import (exit 1).
- That every Applied row has a ledger entry: imported rows have none.
- That `import-tracker.mjs` reports in JSON, or that the temp CSV's name stays private (it is written into Notes).
- That `agent-inbox.mjs` finds its file from any folder: it reads `data/agent-inbox.md` relative to the working directory and fails silently elsewhere.
- That the updater was exercised end to end: `apply` was read, not run.
