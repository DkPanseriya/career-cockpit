# Application Tracker

A free Chrome extension (Manifest V3) that saves the job posting you have open into your
own Notion database or Google Sheet in one click: title, company, location, salary, the
full description and a link back to the posting. There is no account to create, no
licence key and no tracking.

```
./           the extension
backend/     a Cloudflare Worker that completes the Notion and Google OAuth sign-in
test/        extraction and library tests (jsdom)
```

## The floating button

On known job sites the extension adds an "Add to Tracker" button to the page. A click reads
the posting first (the button shows "Reading…"), then opens the form already filled. If
Chrome will not open the popup at that moment (the window lost focus), the button turns into
"Ready, click to open" and the next click opens it at once. Drag the button anywhere; the
spot is remembered on every site and kept inside the window. Settings has Small, Medium and
Large, Reset position, and a switch to hide it. Since 1.0.2.

## How extraction works

When you click the icon (or the floating "Add to Tracker" button on a known job site),
the extension reads the page you already have open, in every frame, and merges six
layers field by field, best result winning:

1. **Platform adapter**: hand-written selectors for a known hiring platform (Workday,
   Greenhouse, Lever, Ashby, SuccessFactors, iCIMS and more: 43 hiring platforms and 8
   large employers' own career sites, counted in `content_script.js`).
2. **schema.org JSON-LD**: the `JobPosting` block most hiring platforms emit.
3. **Microdata**: `itemprop` attributes.
4. **Embedded JSON**: data a page ships inline, such as `__NEXT_DATA__` or Phenom's
   `phApp.ddo`.
5. **Meta tags**: `og:title`, `og:description`.
6. **Heuristic DOM scan**: the last resort.

Platforms are recognised by hostname or by DOM fingerprint, so a company career site on
its own domain that runs Workday is treated as Workday. Nothing is fetched from any
site's private API.

## Where your data goes

- Job data goes from your browser straight to Notion (`api.notion.com`) or Google
  (`sheets.googleapis.com`, `www.googleapis.com`). It never passes through the Worker.
- The Worker is contacted only to finish the OAuth sign-in (`/notion/exchange`,
  `/google/exchange`) and to refresh Google's hourly access token (`/google/refresh`),
  because both providers require a client secret that cannot ship in an extension.
- The Worker exchanges a code only for a redirect address of the form
  `https://<id>.chromiumapp.org/notion` (or `/google`), where `<id>` is an extension id
  in its `ALLOWED_ORIGINS`. Any other address is refused before Notion or Google is called.
- The extension contacts no other host.

## Load it unpacked

1. `chrome://extensions` (or `edge://extensions`), turn on Developer mode.
2. Load unpacked, pick this folder.
3. Click the icon, choose Notion or Google Sheets, connect, and create the tracker.

`manifest.json` carries a `key` so the unpacked build keeps a fixed extension ID, which
the OAuth redirect URIs and the Worker's `ALLOWED_ORIGINS` depend on. **Remove `key`
before uploading to the Chrome Web Store** (the store rejects it and assigns its own ID).
Then add the store ID to `ALLOWED_ORIGINS` and register its redirect URIs with Notion and
Google.

## Self-host the Worker

Full detail in [`backend/README.md`](backend/README.md). In short:

1. Create a Notion public integration and a Google Cloud OAuth client of type
   *Web application* (scope `drive.file` only; enable the Sheets and Drive APIs).
2. `cd backend && npm install`, then `npx wrangler d1 create job-tracker` and put the id
   in `wrangler.toml`; `npm run db:init:remote` creates the one rate-limit table.
3. `npx wrangler secret put NOTION_CLIENT_SECRET` and `GOOGLE_CLIENT_SECRET`.
4. In `wrangler.toml` set `NOTION_CLIENT_ID`, `GOOGLE_CLIENT_ID` and `ALLOWED_ORIGINS`
   (`chrome-extension://<your extension id>`), then `npm run deploy`.
5. Put the Worker URL in `lib/config.js` (`API_BASE`) and in `manifest.json`
   `host_permissions`, and the two client IDs in `lib/config.js`.
6. Register the redirect URIs: in the extension's service-worker console run
   `chrome.identity.getRedirectURL("notion")` and `chrome.identity.getRedirectURL("google")`
   and paste each into Notion and Google Cloud, byte for byte.

## Feature flags

`lib/config.js` exports `FEATURES`. Both are off in this version:

| Flag | Feature | Source kept in place |
| --- | --- | --- |
| `mailScan` | Reads outcome emails in your open Gmail tab and suggests a status change | `lib/mail-scan.js`, `content_gmail.js`, `lib/app-index.js`, `lib/mailscan-background.js` |
| `autofill` | Fills application forms on Greenhouse, Lever, Ashby, Workable, Personio from a local profile | `lib/autofill.js`, `content_autofill.js`, `lib/profile.js`, `profile.html`, `profile-page.js`, `lib/autofill-background.js` |

With a flag off, the feature has no UI, no manifest entry, and nothing loads its code.
Flipping the flag alone does not switch it on. To turn one back on:

**Mail scan**
1. `FEATURES.mailScan = true`.
2. In `background.js`: `import { installMailScan } from "./lib/mailscan-background.js";`
   and call `installMailScan();`.
3. In `manifest.json`: `"optional_host_permissions": ["https://mail.google.com/*"]`.
   The Gmail content scripts are registered at runtime once the user grants it.
4. In the popup: restore the "Email updates" settings group (toggle that requests the
   permission, "Scan inbox now" button) and, after each save, call `recordApplication()`
   from `lib/app-index.js`; on a destination change call `clearApplications()`. The
   toggle must call `chrome.permissions.request` from its click handler.
5. Update `PRIVACY.md` and the store listing: the extension then reads Gmail.

**Autofill**
1. `FEATURES.autofill = true`.
2. In `background.js`: `import { installAutofill } from "./lib/autofill-background.js";`
   and call `installAutofill();`.
3. In `manifest.json`: add `"options_ui": { "page": "profile.html", "open_in_tab": true }`,
   `"unlimitedStorage"` to `permissions` (the profile stores a resume file), and a
   content-script block for the five platforms above with
   `"js": ["lib/autofill.js", "content_autofill.js"]` (engine first).
4. In the popup: add an "Autofill" settings group with a button that calls
   `chrome.runtime.openOptionsPage()`.
5. Update `PRIVACY.md` and the store listing.

`test/autofill.test.mjs` checks the manifest against the flags either way.

## Tests

```bash
npm install && npm test                 # extension: extraction, Notion/Sheets clients, engines
cd backend && npm install && npm test   # Worker: origin guard, OAuth routes, rate limit
```
