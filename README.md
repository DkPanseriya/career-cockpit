# Career Cockpit

career-ops evaluates the job. Cockpit runs the search around it.

Career Cockpit is an add-on that extends [career-ops](https://github.com/career-ops-hq/career-ops). It covers what sits around the evaluation: saving postings as you browse, catching links you see on your phone, and one screen for what to do today across jobs, people and events. It contains no career-ops code and never edits career-ops' files.

## The three pieces

| Piece | Folder | Needs career-ops? | Status |
|---|---|---|---|
| **Application Tracker** | [`extension/`](extension/) | No | [In the Chrome Web Store](https://chromewebstore.google.com/detail/bjjnomddafilebjgeppafhfeleplcmaf) |
| **Capture** | [`capture/`](capture/) | No. With it, job links go into career-ops' own inbox | Ready to try |
| **Cockpit** | [`cockpit/`](cockpit/) | Yes | Ready to try |

- **Application Tracker** is a Chrome extension. One click saves the job posting you have open (title, company, location, salary, full description, link) into your own Notion database or Google Sheet. Job data goes from your browser straight to Notion or Google. A small Worker in `extension/backend/` only completes the sign-in, because both providers need a client secret that cannot ship in an extension.
- **Capture** lets you share a job link, a hiring post or an event from your phone or laptop in one tap, into a queue you own: your own Google Sheet, GitHub issues in a private repo, or a synced folder. At your desk you tell Claude Code "process my inbox": Claude works through each item, gives a kind, a short verdict and a next step, and writes them back to the queue. Job links go into career-ops' own inbox; people, events and companies go into plain files. With the Cockpit installed, a person also gets a step plan and an event a judged score in the same pass. Nothing is sent for you.
- **Cockpit** is where it all comes together. A job search is a project with a plan and action items. Cockpit is the one place where the results land: what your chats and agent sessions found, career-ops' role evaluations, the leads you saved, the outreach plans. Nothing slips between them. AI reads, evaluates and drafts; you choose, write and apply. It is a local dashboard that runs beside a career-ops install. One Today list across your applications, the people worth a message and the events worth your time, in the order it pays off; a board over career-ops' job states where dragging a card changes the status; people with step plans, whose move it is and a drafted first message; events with deadlines, a calendar and a judged score; a streak that counts only what you sent. It reads your tracker and reports, writes to career-ops only through career-ops' own scripts, and keeps its own data in a folder career-ops leaves alone. Two Claude Code skills fill it: `/cockpit:lead` turns a hiring post or a person into a verdict, a step plan and a draft, and `/cockpit:events` checks, judges and finds events. Nothing is sent for you.

## Install

### Application Tracker

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/bjjnomddafilebjgeppafhfeleplcmaf), click the icon, choose Notion or Google Sheets, connect, and create the tracker.

From source instead:

1. Open `chrome://extensions` (or `edge://extensions`) and turn on Developer mode.
2. Choose **Load unpacked** and pick the `extension/` folder.
3. Click the icon, choose Notion or Google Sheets, connect, and create the tracker.

The unpacked build signs in through the author's hosted Worker, set in `extension/lib/config.js`. To run your own Worker instead, follow [`extension/README.md`](extension/README.md) and [`extension/backend/README.md`](extension/backend/README.md).

Tests:

```bash
cd extension && npm install && npm test
cd extension/backend && npm install && npm test
```

### Capture

Needs Node.js 22 or newer and Claude Code. career-ops is optional.

```bash
cd capture && npm install -g .      # the "capture" command, no dependencies
capture config set careerOps /full/path/to/career-ops   # optional
```

In Claude Code, add this repo as a plugin marketplace and install the plugin:

```text
/plugin marketplace add DkPanseriya/career-cockpit
/plugin install cockpit@career-cockpit
```

Then connect a queue (a Google Sheet takes about five minutes) and set up your phone (iPhone Shortcut, Android share page) and the laptop bookmark button, all in [`capture/README.md`](capture/README.md). Saving works with the laptop off. At your desk, say "process my inbox" or type `/cockpit:capture`.

Tests: `cd capture && npm test`.

### Cockpit

Needs a working career-ops install (any of the ways career-ops documents), Node.js 22 or newer, and the path to your career-ops folder. No dependencies, no build step.

```bash
cd cockpit
node bin/cockpit.mjs start --career-ops /full/path/to/career-ops    # then open http://127.0.0.1:5180/
node bin/cockpit.mjs doctor --career-ops /full/path/to/career-ops   # health check
```

`npm install -g .` in `cockpit/` gives you a `cockpit` command. If capture already knows your career-ops folder (`capture config set careerOps ...`), `cockpit start` finds it by itself.

To try it on a made-up search first, write the demo into a scratch career-ops clone (never your real one) and start against it:

```bash
node bin/cockpit.mjs demo /tmp/career-ops-demo
node bin/cockpit.mjs start --career-ops /tmp/career-ops-demo
```

With the plugin installed (see Capture above), two skills fill the cockpit from Claude Code: paste a hiring post and type `/cockpit:lead`, and it comes back in four parts: the company (a brief from its own site and the post), the people there (the poster and up to three more the site names), a plan (the first message drafted, the steps after it, nothing sent) and the role (handed to career-ops, or a one-line verdict); type `/cockpit:events` to add and judge an event, or to search for events in your field. Later, say "sent it" or "she replied" and the skill records it. Details in [`cockpit/README.md`](cockpit/README.md).

Tests: `cd cockpit && npm test`.

## Credits

The author forked [career-ops](https://github.com/career-ops-hq/career-ops) by Santiago Fernández de Valderrama at release 1.5.0 and built these pieces around it for his own career work. In the meantime career-ops, with hundreds of contributors, grew its own web app and much more. Both went after the same gaps; this repo shares what career-ops does not cover, and contains no career-ops code.

Not affiliated with or endorsed by career-ops.

## License

MIT. See [LICENSE](LICENSE).
