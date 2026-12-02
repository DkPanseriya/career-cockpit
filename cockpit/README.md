# Cockpit

A job search is a project with a plan and action items. Cockpit is the one place where the results land: what your chats and agent sessions found, career-ops' role evaluations, the leads you saved, the outreach plans. Nothing slips between them. AI reads, evaluates and drafts; you choose, write and apply.

It is a local dashboard that runs beside a career-ops install: what to do today across your applications, the people worth a message and the events worth your time, a board over career-ops' job states and one for people, and a streak that counts only what you sent.
It reads career-ops' files and changes them only through career-ops' own scripts. Its own data lives in a folder career-ops leaves alone.
Tested against career-ops v1.41.0.

## Install and start

Needs Node.js 22 or newer and a working career-ops install. No `npm install`: Cockpit has no dependencies and no build step.

```bash
cd cockpit
node bin/cockpit.mjs start --career-ops /full/path/to/career-ops
```

Then open http://127.0.0.1:5180/. `npm install -g .` in this folder gives you a `cockpit` command instead.

Where the career-ops folder comes from, first match wins: `--career-ops <folder>`, the `CAREER_OPS_DIR` environment variable, then the `careerOps` setting capture keeps in `~/.career-cockpit/config.json` (`capture config set careerOps <folder>`). The folder is the one with `doctor.mjs` in it. The port is 5180; change it with `--port N` or `COCKPIT_PORT`.

Without a usable folder the server still starts, and the page says what to set and what career-ops' `doctor.mjs` reported.

```bash
node bin/cockpit.mjs doctor      # the health lines; exit 0 when Cockpit can read and write the install
```

## Try it with the demo

The demo is the made-up search of a robotics and perception software engineer in Munich, two months in: 45 applications across career-ops' states, 15 people (two with step plans, one with a company brief), 9 events, eight saved leads (a hiring post, a startup, a PhD opening, a fellowship with a plan of its own, a meetup, a job link sent to career-ops, one not looked at, one that gave nothing) and five weeks of sends, written in career-ops' own formats. Every name in it is invented and every link is on example.test.

```bash
git clone https://github.com/career-ops-hq/career-ops /tmp/career-ops-demo   # a scratch install
node bin/cockpit.mjs demo /tmp/career-ops-demo
node bin/cockpit.mjs start --career-ops /tmp/career-ops-demo
```

`demo` refuses a folder whose tracker already has rows; `--force` overwrites. Use a scratch install, never your real one.

## What it reads and writes

Reads, without running anything: the tracker (`data/applications.md`, columns by header name), the job states (`templates/states.yml`), the status log (`data/status-log.tsv`), follow-up dates (`data/follow-ups.md`), the inbox count (`data/agent-inbox.md`), and the Machine Summary block of each report in `reports/`.

Changes to career-ops go through career-ops' scripts, so its web app, terminal view and history see every change:

| You do | career-ops script |
|---|---|
| Drag a card or pick a status | `set-status.mjs --row N <state>` (a move to Applied also sets career-ops' follow-up date) |
| Undo that | `set-status.mjs --row N --undo` |
| I applied (an application made elsewhere) | `import-tracker.mjs` adds the row as Applied |
| Queue a request for career-ops | `agent-inbox.mjs add` |

Its own files are in `<career-ops data folder>/data/cockpit/`: `people.tsv`, `plans/`, `drafts/`, `briefs/`, `steps.tsv`, `events.tsv`, `leads.tsv`, `sends.tsv`, `links.tsv`, `job-links.tsv`, `app-notes.tsv`, `tracker-snapshot.json`. Every write takes a lock and replaces the file atomically. The format is in [`DATA.md`](DATA.md). career-ops ignores this folder in git and its updater never writes there.

The **Leads** section (after Today) is every item you saved from your phone or in Claude Code, with what came of it: the people, events and company it produced, the job career-ops got, and a follow-up of its own (a plan, a next date, close) for a saved item that has no person, like a fellowship. It reads `captures.tsv` and never writes it; "process my inbox" in Claude Code is what turns a saved item into rows. The stage rules are in [`DATA.md`](DATA.md).

The people file sits in career-ops' data folder, so it is in career-ops' backups by default (`backup.mjs`). It holds other people's names and links; keep that in mind when you share a backup.

Nothing is sent from Cockpit. Mark sent, Followed up and the step ticks record what you did elsewhere.

Follow-ups on applications: career-ops has no script for logging one, and Cockpit never writes career-ops' follow-ups file. So Followed up, Keep waiting and the notes Got a no and Close out add are kept in Cockpit's own `app-notes.tsv`, keyed by tracker row with company and role beside it, and Today uses the later of career-ops' follow-up date and Cockpit's. Got a no and Close out still change the status through `set-status.mjs`.

## Working in it

- **Today** puts the one or two buttons that finish a row on the row: Applied or Pass, Followed up or Got a no, Close out or Keep waiting, Mark sent, Dead or Still waiting, Park or Keep, Registered or Not this one. Every one answers with a toast and Undo. A row can be snoozed until tomorrow or for a week (in this browser only); several decisions of one kind can be done at once, after a confirm that names the count.
- **Search** (Ctrl K or /, or Search in the rail) looks through applications and their reports, people with their notes, plans, drafts and company briefs, and events. Every word must be in a record; a word found nowhere is read as a misspelling of the nearest word that is there. `cockpit search "<words>"` does the same in a terminal.
- **Keys**: j and k move through the rows (an open pane follows), Enter opens, Esc closes the search and then the pane, ? lists the keys. Nothing fires while you type in a field.
- The section, Today's tab, the People and Events views, list or calendar and its month, and the pane's file are remembered in this browser. The page reads the files again every 30 seconds and when you come back to the window, but not while you type or a form is open.

## From Claude Code

People, plans and events are meant to be filled by Claude Code, not typed by hand. Two skills in this repo's plugin do it: `/cockpit:lead` (a hiring post becomes four parts: the company (a brief from its own site and the post), the people there (the poster and up to three more the site names), a plan (the first message drafted, the steps after it, nothing sent) and the role (handed to career-ops, or a one-line verdict); "sent it" and "she replied" are recorded later) and `/cockpit:events` (an event checked at the organiser's page and scored, or a fresh search). When the Cockpit is installed, "process my inbox" (`/cockpit:capture`) does the same in one pass: a shared hiring post ends in the same four parts, a shared event with its score. They write through the command line, which you can use too:

```bash
node bin/cockpit.mjs state --json                      # Today, counts, applications, people, events
node bin/cockpit.mjs person add --name "Ada Example" --company "..." --link https://...
node bin/cockpit.mjs plan set P7 --file plan.md        # the Action plan grammar is in DATA.md
node bin/cockpit.mjs brief set --company "..." --file brief.md   # saved as briefs/<company-slug>.md
node bin/cockpit.mjs person update P7 --brief briefs/<company-slug>.md
node bin/cockpit.mjs search "<words>"                  # applications, reports, people, plans, briefs, events
node bin/cockpit.mjs step P7 1 --done                  # or --skip, --mine, --on-them, --day YYYY-MM-DD, --clear
node bin/cockpit.mjs event score E2 8 --why "..."
node bin/cockpit.mjs link person:P7 job:5 --note "his post"
node bin/cockpit.mjs inbox "evaluate https://..."      # a request for career-ops' next session
```

`node bin/cockpit.mjs` with no arguments lists every command. Each takes `--json`; a bad value exits 1 and says what is allowed.

## Health

The top strip has a health dot. It runs career-ops' `doctor.mjs`, reads the states file, and asks `set-status.mjs` for a dry run on the first tracker row, which proves writes will work and changes nothing. The result is kept for a minute. `node bin/cockpit.mjs doctor` prints the same lines.

## Security

The server has no login, so it binds 127.0.0.1 and answers only requests addressed to 127.0.0.1 or localhost on its port; writes must be JSON from the page's own origin, bodies are capped, and every file it reads is confined to its folder.
Everything shown comes from files others may have written (job descriptions, hiring posts), so the page builds text as text, escapes markdown before formatting it, and opens only http and https links.

## Tests

```bash
npm test
```

Runs against stand-in career-ops scripts. One integration test runs against a real career-ops checkout when `CAREER_OPS_DIR` names one; it writes to that checkout, so point it at a scratch copy.
