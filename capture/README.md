# Capture

Share a job link, a hiring post or an event from your phone or laptop in one tap. It waits in a queue you own. Later, at your desk, you tell Claude Code "process my inbox", and Claude works through each item: what it is, a short verdict, a next step, written back to the queue so you see it on the phone. With career-ops installed, job links go into career-ops' own inbox for a full evaluation. Without it, everything works on plain files.

Nothing is sent, posted or applied for you. You read the verdicts and decide.

```
 phone or laptop            your queue                 at your desk
 share in one tap  ----->   Google Sheet       ----->  "process my inbox"
 (Shortcut, share page,     or GitHub issues           kind, verdict, next step
  bookmark button)          or a synced folder         written back to the queue
```

| Queue | For | Setup |
|---|---|---|
| **Google Sheet** | Anyone with a Google account. Start here | About five minutes |
| **GitHub issues** | Developers who already use GitHub | A private repo and a token |
| **Synced folder** | No account at all: iCloud Drive, Dropbox, OneDrive | A folder both devices sync; iPhone only |

| From | How |
|---|---|
| iPhone | A Shortcut in the share sheet ([Sheet](#iphone-shortcut-sheet-queue), [GitHub](#iphone-shortcut-github-queue), [folder](#iphone-shortcut-synced-folder)) |
| Android | The [share page](#android-and-any-browser-the-share-page), installed to the home screen |
| Laptop | The [bookmark button](#laptop-bookmark-button) on the share page |

Contents of this folder:

```
sheet/   Google Apps Script for your own Sheet (save, list, update; nothing else)
phone/   share page: an installable web page that saves to your Sheet or GitHub repo
bin/     the "capture" command for your laptop (Node.js 22 or newer, no other installs)
lib/     its parts
test/    its tests: npm test
```

## 1. Install the laptop side

You need [Node.js](https://nodejs.org) 22 or newer and Claude Code.

```bash
git clone https://github.com/DkPanseriya/career-cockpit
cd career-cockpit/capture
npm install -g .
capture config
```

`npm install -g .` puts the `capture` command on your PATH. It installs nothing else: there are no dependencies. Without it, run `node bin/capture.mjs` instead of `capture`.

Then add the plugin in Claude Code, so it knows "process my inbox":

```text
/plugin marketplace add DkPanseriya/career-cockpit
/plugin install cockpit@career-cockpit
```

Settings live in one file, `~/.career-cockpit/config.json`. Change them with `capture config set <key> <value>`, look at them with `capture config` (keys and tokens are shortened when shown).

**With career-ops:** `capture config set careerOps /full/path/to/career-ops`. Capture asks career-ops' own `doctor.mjs` where your data is and keeps its files in `data/cockpit/` inside it. Your career-ops `cv.md` is used for verdicts.

**Without career-ops:** files go to `~/CareerCockpit/data/`. For verdicts against your CV, `capture config set cv /full/path/to/cv.md` (any text or Markdown file).

## 2. Connect a queue

### Google Sheet (start here)

About five minutes, once.

1. Open [sheets.new](https://sheets.new) to make a new Google Sheet. Name it, for example, `Capture`.
2. In the sheet: **Extensions > Apps Script**. Delete what is in the editor and paste all of [`sheet/Code.gs`](sheet/Code.gs).
3. Still in Apps Script: **Project Settings** (the gear), tick **Show "appsscript.json" manifest file in editor**. Back in the editor, open `appsscript.json` and replace it with [`sheet/appsscript.json`](sheet/appsscript.json). Save.
4. **Deploy > New deployment**. Type: **Web app**. Execute as: **Me**. Who has access: **Anyone**. Click **Deploy**.
5. Google asks you to authorize. Choose your account. You will see **"Google hasn't verified this app"**. This is expected: the script is your own, in your own account, and Google shows this warning for every script it has not reviewed. Click **Advanced**, then **Go to (your project name) (unsafe)**, then **Allow**. The script asks for two things only: this one spreadsheet, and showing its menu in the sheet.
6. Copy the **Web app URL**. It ends in `/exec`.
7. Reload the sheet. A **Capture** menu appears. **Capture > Show my key** shows your key.
8. On the laptop:

   ```bash
   capture config set sheet.url "https://script.google.com/macros/s/.../exec"
   capture config set sheet.key "<your key>"
   capture pull
   ```

   `capture pull` should say `Pulled from sheet: 0 new`. An error names what is wrong (address, key, or access not set to Anyone).

"Anyone" means anyone with the address can reach the script, and the script answers only requests that carry your key. Keep the key private. **Capture > Make a new key** replaces it; then update your phone and laptop.

The sheet has one tab, `Inbox`, one row per share: ID, Saved at, Source, Link, Text, Your note, Status, Kind, Verdict, Next step, Result, Updated. The same link shared twice stays one row. To ask a follow-up question about an item Claude already worked through, set its Status to `sent back` and write your question in **Your note**. Sharing the same link again with a note does the same.

If you change `Code.gs` later: **Deploy > Manage deployments**, edit, Version **New version**. The address stays the same.

### GitHub issues (for developers)

1. Create a **private** repo, for example `your-user/career-inbox`.
2. Create a fine-grained token: GitHub, Settings, Developer settings, Personal access tokens, **Fine-grained tokens**. Repository access: only that repo. Permissions: **Issues: Read and write**, nothing else. If you lose the phone, revoke that one token.
3. On the laptop:

   ```bash
   capture config set github.repo your-user/career-inbox
   capture config set github.token "<token>"
   ```

   With the `gh` command line tool signed in, you can leave out the token on the laptop.

Each share is an issue. It stays open until Claude has worked through it; then capture comments the verdict and closes it. To ask a follow-up question, reopen the issue and add a comment.

### Synced folder (no account)

1. Make a folder inside iCloud Drive, Dropbox or OneDrive, for example `career-inbox`, and let it sync to the laptop.
2. On the laptop: `capture config set folder.path "/full/path/to/career-inbox"`.

Each share is one `.txt` file. When Claude has worked through it, capture adds the outcome at the end of the file and moves it to `done/` inside the folder. To ask a follow-up question, move the file back out of `done/` and add a line `Note: your question`. A file is read once it has been still for a few seconds, so a half-synced file is never read.

You can connect more than one queue; `capture pull` reads them all.

## 3. Share from your devices

### iPhone Shortcut (Sheet queue)

Build it once in the Shortcuts app. Names can differ slightly between iOS versions.

1. New shortcut, named **Save to inbox**. Tap the info button: turn on **Show in Share Sheet**; under Share Sheet Types keep **URLs**, **Text** and **Safari web pages**.
2. Add **Ask for Input**. Prompt: `Your note (optional)`. Input type: Text.
3. Add **Get Contents of URL**:
   - URL: your Web app URL (ends in `/exec`)
   - Method: **POST**
   - Request Body: **JSON**, with five Text fields:
     - `key` = your key
     - `action` = `save`
     - `text` = the **Shortcut Input** variable
     - `note` = the **Provided Input** variable
     - `source` = `shortcut`
4. Add **Get Dictionary Value**: Get **Value** for key `error` in **Contents of URL**.
5. Add **If** **Dictionary Value** **has any value**:
   - inside If: **Show Alert** with `Not saved: ` and the **Dictionary Value** variable
   - inside Otherwise: **Show Notification** `Saved. Claude will work through it at your desk.`

Share any page to it to test. Leave the note empty and tap Done when you have nothing to add. Without signal the shortcut stops with an error: share again later.

### iPhone Shortcut (GitHub queue)

1. New shortcut, **Save to inbox**, **Show in Share Sheet** on, accepting URLs, Text and Safari web pages.
2. **Ask for Input**, prompt `Your note (optional)`, type Text.
3. **Format Date** on **Current Date**, Date Format **ISO 8601**.
4. **Text** action with exactly this, inserting the variables where shown:

   ```text
   [Shortcut Input]

   Note: [Provided Input]

   _shared [Formatted Date] from shortcut_
   ```

5. **Get Contents of URL**:
   - URL: `https://api.github.com/repos/your-user/career-inbox/issues`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <your token>`, `Accept` = `application/vnd.github+json`
   - Request Body: **JSON**, with `title` = `[capture] saved from iPhone` and `body` = the **Text** from step 4
6. **Show Notification**: `Saved. Claude will work through it at your desk.`

Check the repo for a new issue after the first share.

### iPhone Shortcut (synced folder)

Build the GitHub shortcut's steps 1 to 4, then:

5. **Format Date** on **Current Date**, Date Format **Custom**, `yyyy-MM-dd-HHmmss` (no colons, so the name works on every computer).
6. **Save File**: the Text from step 4, **Ask Where to Save** off, Destination your synced folder, Subpath `share-` followed by the Formatted Date from step 5 and `.txt`.
7. **Show Notification**: `Saved. Claude will work through it at your desk.`

### Android, and any browser: the share page

Open **<https://dkpanseriya.github.io/career-cockpit/capture/phone/>**. It is the page in [`phone/`](phone/), hosted on GitHub Pages. It has no server of its own: your settings stay in your browser, and saves go from your device straight to your Sheet or to GitHub. To host your own copy instead, fork this repo and turn on GitHub Pages for it (Settings, Pages, branch `main`).

1. Open the page in Chrome on the phone and choose **Add to Home screen** (or **Install app**).
2. Open it, then **Settings**: choose **Google Sheet** (Web app URL and key) or **GitHub issues** (repo and token), and tap **Keep on this device**.
3. Share from any app and choose **Save to inbox**. Add a note if you like, tap **Save**.

A save made without signal waits on the phone and goes out by itself when you are back online. The connection stays in that browser only. On iPhone the page works as a paste box (iOS does not list web pages in the share sheet); use the Shortcut there.

### Laptop bookmark button

Open the share page on the laptop, connect it the same way (**Settings**), then drag the **Save to inbox** button from the bottom of Settings to your bookmarks bar. On any page, click the bookmark: a small window opens with the page's title and link (and any text you selected) filled in. Add a note, click **Save**.

## 4. Process my inbox

At your desk, open Claude Code (in your career-ops folder if you use career-ops) and say **"process my inbox"**, or type `/cockpit:capture`. Claude:

1. runs `capture pull` to copy what you shared since last time,
2. takes the items one at a time, new ones first, then the ones you sent back (your note is the question it answers),
3. works out what each one is and does the matching step:
   - **job**: with career-ops, hands the link to career-ops' inbox (`capture send-job`), and career-ops evaluates it when you work through its inbox. Without career-ops, a short honest verdict against your CV and a next step.
   - **person or hiring post**: a row in `people.tsv` and a first-message draft in `drafts/`. With the Cockpit installed, the same person also gets a step plan (first message, follow-up, one further step) and links to any application at that company, shown on the Cockpit's People view. Never sent.
   - **event**: date, city, fee, who may enter and the registration deadline, checked at the organiser's own page; a row in `events.tsv`. With the Cockpit installed, also a judged score from 1 to 10 with a one-line reason.
   - **company or a list of companies**: one row each in `companies-seen.tsv`.
4. records the outcome with `capture done`, which writes it back to your Sheet row, GitHub issue or folder file.

A session that stops halfway loses nothing: the next one carries on with what is still open.

Files in your data folder (`capture config` shows where):

| File | What |
|---|---|
| `captures.tsv` | every item you shared, with its kind, verdict, next step and result; `sent_to` says a job was handed to career-ops and `sent_link` is the posting URL actually handed over (not always the item's own link: a hiring post names its posting) |
| `people.tsv` | name, role, company, link, why, next step, next date, draft |
| `events.tsv` | name, date, city, fee, entry, deadline, link, verified |
| `companies-seen.tsv` | name, link, one line |
| `drafts/` | first-message drafts, one file per person |

All are plain tab-separated text, readable in any spreadsheet program. With career-ops, they sit in `data/cockpit/`, which career-ops' git setup ignores and its `backup.mjs` copies by default. `people.tsv` holds other people's names and links; career-ops leaves its own contact files out of backups unless asked, but this folder is included.

## Commands

```text
capture pull                     copy new items from your queue(s)
capture list [--all] [--json]    what is waiting
capture done <id> --kind <job|person|event|company|other> --verdict "..." --next "..." [--result "..."]
capture send-job <id> [--link <posting>]   hand a job link to career-ops' inbox (checks that it arrived); a post that names a posting needs --link
capture add <link or text> [--note "..."]
capture row <people|events|companies> --<field> <value> ... [--replace]
capture config [--json]
capture config set <key> <value> keys: sheet.url, sheet.key, github.repo, github.token, folder.path, careerOps, cv
```

`capture pull` never closes or moves anything in a queue; only `capture done` does, after the outcome is saved on the laptop. If the queue cannot be reached at that moment, the outcome is kept and the next `capture pull` writes it back.

## Tests

```bash
cd capture && npm test
```

No network: the tests run the real `Code.gs` against stand-ins for Google's services, a stand-in GitHub, a temporary folder and a stand-in career-ops. Not covered by them: a real Apps Script deployment, a real iPhone Shortcut, a real share from a phone, and the share page's offline behaviour in a real browser.
