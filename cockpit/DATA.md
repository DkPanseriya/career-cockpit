# Cockpit data contract

The cockpit keeps its own files in `<data_root>/data/cockpit/`, where `<data_root>` is the folder career-ops' `doctor.mjs --json` names (the one that contains `data/`, `reports/` and `cv.md`). career-ops ignores this folder in git, includes it in its backup, and its updater never writes there.

career-ops' own files (`data/applications.md`, `data/status-log.tsv`, `data/follow-ups.md`, `data/agent-inbox.md`, `reports/`) are only read. Changes to them go through career-ops' scripts: `set-status.mjs` for a status, `import-tracker.mjs` for a new row, `agent-inbox.mjs` for a request.

## Rules for every writer

- Tab-separated files with a header row. A tab, line break or backslash inside a cell is written `\t`, `\n`, `\\`.
- Columns are found by header name. A writer keeps every column it does not know, after the known ones. A missing column reads as empty.
- Every write takes the file's lock (a folder `<file>.lock` next to it) and replaces the file atomically (write a temporary file, then rename). Use `capture/lib/tsv.mjs` (`updateTable`, `withLock`); never append with a plain write.
- Dates are `YYYY-MM-DD`, in the user's local time.
- Dated notes: `YYYY-MM-DD: text`, several joined by ` | ` in one cell.
- Writers: **capture** (the `capture row` command and `/cockpit:capture`), **cockpit** (the dashboard), **skills** (Claude Code skills such as `/cockpit:lead` and `/cockpit:events`, which write through the `cockpit` command line, never by editing the files: `cockpit person ...`, `cockpit plan set`, `cockpit step`, `cockpit event ...`, `cockpit link`; `node bin/cockpit.mjs` with no arguments lists them).

## people.tsv

A person worth a message: a hiring manager, a recruiter, someone who posted a role. The first ten columns are capture's.

| Column | Meaning | Values |
|---|---|---|
| name, role, company | who | text |
| link | profile or post | URL, tracking parameters removed; with name+company, the row's identity |
| why | why this person | one line |
| next_step | the next thing to do, in words | one line |
| next_date | the follow-up date | date or empty |
| draft | path of a drafted message, if any | text |
| item | the capture item it came from | `c<n>` or empty |
| added | day found | date |
| id | stable id | `P<n>`; a row added before ids existed reads as `p` + 6 hex characters until a write stores it |
| status | where it stands | `Identified`, `Drafted`, `In process`, `Replied`, `Conversation`, `Meeting`, `Dormant`, `Closed`, `Skipped`; empty reads as `Identified` |
| notes | what happened | dated notes: `sent`, `started (<step title>)`, `followed up`, `followed up (<step title>)`, `status <S>`, `closed: <reason>`, free text |
| plan | the person's Action plan | `plans/<name>.md` or empty; several people may share one plan |
| updated | last change by the cockpit | date |
| brief | the company brief | `briefs/<company-slug>.md` or empty; several people at one company share it |

Status meaning: `Drafted` means a first message is written and nothing has gone out. A person is `In process` from the first thing that left the user's hands ("mark sent", or the first ticked plan step). `Dormant` is no reply (a late answer can wake it); `Closed` is ended for another reason (`Not a fit`, `Role filled`, `Became an application`, `Referred me on`, `Talked, ended well`); `Skipped` is not pursued. Nothing is closed automatically: a person contacted 30 or more days ago with nothing planned is shown as quiet and the user decides; two follow-ups without a reply is shown as left out.

## plans/<name>.md

One person's Action plan: the numbered steps for reaching them. Store it with `cockpit plan set <person id> --file <file.md>`, which refuses a file with no step, writes `plans/<person id>.md` (or the person's existing plan file) and points the person's `plan` column at it. Several people may share one plan file (one post, two contacts); a tick then moves all of them.

A complete plan file:

````markdown
# Jonas Reuter, Fernlicht Robotics

Anything before the section is free text for the user; the cockpit ignores it.

## Action plan

### 1. Connection note to Jonas
- When: now
- Who: Jonas Reuter, Head of Perception
- Link: https://www.linkedin.com/in/...
- Files: cv.pdf; letter.pdf
Use the short CV.
```text
Hi Jonas, I saw your post about the Perception Engineer role in Munich ...
```

### 2. Follow-up after he accepts
- When: 3 days after he accepts
```text
Thanks for connecting, Jonas. ...
```
If he answered in German:
```text
Danke fürs Vernetzen, Jonas. ...
```

### 3. Optional: say hello at the Tessmar Perception Night
- When: 3 Dec, in person
- Who: Jonas Reuter, speaker

## Notes
Not part of the plan: the section ended at this heading.
````

The grammar, line by line:

- **Section.** The plan starts at a line that is exactly `## Action plan` and ends at the next line starting with `# ` or `## `. Only one section per file is read.
- **Step heading.** `### <n>. <title>`, where `<n>` is the step number (1, 2, 3, in the order the steps are done) and the title is the action in a few words ("Connection note to Jonas", "Follow-up after he accepts"). A step is identified by its title's slug (lower case, every run of other characters replaced by `-`: `connection-note-to-jonas`), so marks survive renumbering; reword a title only when the action changed. Command-line steps are addressed by number (`cockpit step P1 2 --done`).
- **Fields**, each optional, each a list line `- Name: value` directly under the heading: `When`, `Who`, `Link`, `Files` (several separated by `;`).
- **When** is a day or a condition: `now`, `today`, `day 3, if accepted`, `29 Nov`, `2026-12-03`, `3 days after he accepts`. It decides whose move the step is:
  - the user's when it opens with `now`, `today`, `asap`, `done`, `with step` or `after step`;
  - otherwise theirs when it waits on the other side: it mentions accept, reply, answer, respond, offer, call, meet, `if`, `after he/she/they/it/the...`, `N days after`, `day N`; a title like "if he replies" counts too;
  - otherwise the user's (a plain day such as `Tuesday morning` or `29 Nov`).
  To make a step the user's move on a named day, write the day and nothing that waits: `3 Dec, in person`, `29 Nov, by email`. Today then holds the person under Waiting, Scheduled, with that day, until it comes. The waiting words match inside longer words too: `3 Dec, at the meetup` reads as theirs, because "meetup" contains "meet".
  The first date it names (`2026-12-03`, `3 Dec`, `Dec 3`) is the planned day; a day without a year is the one within half a year of today.
- **Guidance.** A plain line under the fields is a note shown with the step. A plain line between two fences labels the fence after it ("If he answered in German:").
- **Fences** (` ``` ` or ` ```text `) hold only the exact text to paste; a second option is a second fence.
- **Optional steps.** A step with "optional" in its title or When line is passed over while a required step is open, unless the user marks it or gives it a day.
- **Marks** (done, skipped, mine, on them, a day) are not written in the plan; they live in `steps.tsv` (below).

## briefs/<company-slug>.md

A short brief on a company, written by a skill when a hiring post or a company is processed: what it builds, where, how big, what stage, anything recent, and the people there worth a message. Taken only from the company's own site and the post; every fact names the page it was read on, and a part the site does not cover reads "Not stated.". Store it with `cockpit brief set --company <name> --file <file.md>` (the slug is the company name in lower case, every run of other characters a hyphen), and name it on each person at that company: `cockpit person update <id> --brief briefs/<slug>.md`. A path outside `briefs/` is refused. The person pane shows it beside the draft.

## drafts/<file>.md

A drafted first message, written by a skill, in `data/cockpit/drafts/` (name it `<person id>-<name-slug>.md`). The person's `draft` column holds the path relative to `data/cockpit/` (`drafts/P7-ada-example.md`); a path that leaves `data/cockpit/` is refused. Never sent by the cockpit: the page shows it with a Copy button.

## steps.tsv

One row per marked step. Written by the cockpit (and skills that tick a step for the user).

| Column | Values |
|---|---|
| plan | the plan path, as in people.tsv `plan` |
| step | the step's slug |
| done_at | date it was ticked, or empty |
| state | empty, `skipped`, `mine` (the user's move whatever the When line says), `theirs` (waits on them) |
| due | the day the user will take the step, or empty; a done or skipped step has none |

Effects, applied by the cockpit's `markStep`: the first tick on a plan moves everyone on it from `Identified` or `Drafted` to `In process`, with a dated `started (<title>)` note, a follow-up date three days out (or the next step's day), and a first-message send. Unticking that only tick on the same day puts them back to `Drafted` and removes the send. Ticking a step that was the user's own move (marked `mine`, or a When line with nothing that waits on them) on someone already `In process` or talking is a follow-up, as the Followed up button records it: a dated `followed up (<title>)` note, a follow-up date seven days out (or the next step's day) and a follow-up send. The button and a ticked step on the same day are one follow-up and one send. Unticking that step the same day removes its note and the send (unless the button recorded one that day too) and makes the step due today again. A step marked `theirs`, or skipped, counts nothing; a tick keeps a `mine` or `theirs` mark, so an untick puts the step back as it was. A day on the plan's next step becomes the follow-up date of everyone on it, and wins over an older follow-up date.

## events.tsv

An event worth attending or applying to. The first ten columns are capture's.

| Column | Meaning | Values |
|---|---|---|
| name | event name | text |
| date | start date | date |
| city | city | text |
| fee | entry fee | text (`free`, `EUR 90`) |
| entry | entry restriction | `open`, `registration`, `application`, `invite only`, `students only`, `sold out` |
| deadline | registration deadline | date or empty |
| link | organiser's page | URL; with name+date, the row's identity |
| verified | where the facts come from | `verified` (checked at the organiser's page) or `unverified: <source>` |
| item | capture item | `c<n>` or empty |
| added | day found | date |
| id | stable id | `E<n>`, or `e` + 6 hex characters for an old row (as people) |
| type | kind of event | `hackathon`, `meetup`, `conference`, `job fair`, `expo`, `programme`, `competition`, `other` |
| end_date | last day | date or empty |
| venue | where in the city | text |
| gives | prize, or what it gives | one line |
| score | one judged upside score | 1 to 10, or empty when not scored yet |
| score_why | the reason for the score | one line: the upside, and what holds it back |
| status | the user's decision | `Watching`, `Registered`, `Going`, `Attended`, `Skipped`, `Archived`; empty reads as `Watching` |
| notes | dated notes | `status <S>`, free text |
| updated | last change by the cockpit | date |

Today shows a `Watching` event as **Register** when registration (or, without a deadline, the start) is within 14 days and the score is 6 or more, or empty.

## sends.tsv

Everything that left the user's hands. Written only by the cockpit.

| Column | Values |
|---|---|
| id | running number |
| date | the day it went out |
| type | `application`, `message` (a first message to a person), `followup` |
| kind | `job`, `person`, `contact` (someone not in people.tsv) |
| key | identity: `job:<tracker row>` (one application per row, ever), `person:<id>` (one first message), `person:<id>:<date>` (one follow-up a day), `job:<tracker row>:<date>` (one follow-up on an application a day) |
| label | short description | text |
| source | how it was found: `ledger` (career-ops' status log), `tracker` (a row first seen already applied, e.g. imported), `snapshot` (a status change seen by comparing with tracker-snapshot.json), `cockpit`, `demo` |

Applications are reconciled on every load: a tracker row counts once when the status log says it reached Applied, or when it sits at Applied or a later open state (or Offer or Hired). An undo that puts a row back before Applied removes its application. Daily target 10; a day counts for the streak at 5 sends; one day below that per week (Monday to Sunday) is a rest day.

## tracker-snapshot.json

`{ "rows": { "<tracker row>": "<status>" }, "at": "<date>" }`: the tracker's statuses at the last reconcile, so a status reached without a status-log line (an imported row) is still seen once. Written only by the cockpit.

## links.tsv

| Column | Values |
|---|---|
| from | `person:<id>` or `event:<id>` |
| to | `job:<tracker row>`, `person:<id>` or `event:<id>` |
| note | why they belong together, one line |
| added | date |

## app-notes.tsv

The cockpit's own notes and follow-up dates on applications. career-ops records a status change through `set-status.mjs`, but it has no script for "I followed up" (its web app writes its own follow-ups file), and the cockpit never writes a career-ops file. So these live here. Written only by the cockpit.

| Column | Values |
|---|---|
| job | tracker row number |
| company, role | the tracker row's company and role when the note was written |
| next_date | the cockpit's follow-up date, or empty |
| notes | dated notes: `followed up`, `still waiting`, `got a no`, `closed out, no reply in N days` |
| updated | date |

Today's follow-up day for an application is the later of career-ops' pin (`data/follow-ups.md`) and `next_date` here. A row whose company or role no longer matches the tracker row of that number (the tracker was renumbered) is not applied; the application pane says so. "Followed up" adds a dated note, sets `next_date` a week out and logs one follow-up send (`job:<row>:<date>`, one a day). "Got a no" and "Close out" change the status through `set-status.mjs` (Rejected, Discarded) and add the note here. "Keep waiting" sets `next_date` 30 days out.

## Undo

Every write the page offers Undo for keeps, in the server's memory, the cockpit rows as they were and the sends it added; Undo puts them back. A status career-ops changed is put back by career-ops' own `set-status.mjs --undo`. Undo is offered in the toast after the write and does not survive a restart.

## job-links.tsv

| Column | Values |
|---|---|
| job | tracker row number |
| link | the posting URL |
| added | date |

The posting link of an application added through the cockpit when the tracker has no URL column (career-ops' `import-tracker.mjs` refuses a link it cannot store). Running career-ops' `node merge-tracker.mjs --backfill-urls` once adds that column; links added after that go into the tracker.

## Files capture owns

`captures.tsv` and `companies-seen.tsv` are described in `capture/README.md`. The cockpit reads `captures.tsv` and does not write it.
