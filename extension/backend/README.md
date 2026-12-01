# Application Tracker — backend

A single Cloudflare Worker with one job: hold the Notion and Google client secrets and
complete the OAuth sign-in for the extension.

- **Notion's REST OAuth has no PKCE.** The token exchange needs HTTP Basic auth with
  `client_id:client_secret`, and a client secret cannot ship inside a browser extension.
- **Google's "Web application" OAuth client** also needs its secret at the token
  endpoint, for the first exchange and for every hourly refresh.

So the code→token exchange and Google's refresh happen here, and nothing else does.

> If you search for "Notion OAuth PKCE" you will find confident claims that PKCE is
> mandatory. Those describe Notion's *MCP* OAuth (`mcp.notion.com`), a different system.
> The REST API at `api.notion.com/v1/oauth/token` requires the client secret. Do not
> delete this Worker on the strength of a search result.

## What it deliberately does not do

It never sees a job title, description, salary, or URL. Those go from the user's browser
straight to the user's own Notion workspace or spreadsheet. It stores no tokens: each one
passes through for the length of one request. Proxying job data here would make the
operator a data processor under GDPR and add latency for no gain.

## Endpoints

All OAuth routes are `POST` and require an `Origin` listed in `ALLOWED_ORIGINS`.

| Path | Purpose |
| --- | --- |
| `/notion/exchange` | OAuth code → Notion access token. Body: `code`, `redirectUri`. |
| `/google/exchange` | OAuth code + PKCE verifier → Google tokens. Body: `code`, `codeVerifier`, `redirectUri`. |
| `/google/refresh` | Refresh token → new Google access token (~hourly). Body: `refreshToken`. |
| `/health` | Liveness (GET). |

### Abuse guards

- **Origin allowlist.** Only `chrome-extension://<id>` origins in `ALLOWED_ORIGINS`; an
  empty list refuses everyone.
- **POST only, 16 KB body cap,** malformed JSON is a 400, never a 500.
- **Rate limit** per coarse IP prefix, fixed hourly window, in D1: 30 Notion exchanges,
  30 Google exchanges, 120 Google refreshes per prefix per hour.
- **`redirect: "manual"`** on every outbound call, so a redirect can never carry the
  client secret to another host.

There is no licence or account check, so these guards are the whole defence. Note what
they do not stop: the `Origin` header is enforced by browsers, not by `curl`, so a script
can still call the routes. It gains nothing it couldn't get from the extension itself
(a token for an account it already controls), but it can spend the Worker's request and
D1 write quota up to the rate limit per IP prefix.

## D1

The Worker keeps one table, `rate_limits` (`schema.sql`): a bucket name made of the
route and a coarse IP prefix, a counter, and a window start. Nothing else is stored.

## Setup

```bash
npm install

# 1. Create the database and note the id it prints.
npx wrangler d1 create job-tracker
#    -> paste database_id into wrangler.toml

# 2. Create the rate-limit table.
npm run db:init:remote

# 3. Secrets (never commit these).
npx wrangler secret put NOTION_CLIENT_SECRET
npx wrangler secret put GOOGLE_CLIENT_SECRET

# 4. Edit wrangler.toml [vars]:
#    NOTION_CLIENT_ID  - from your Notion integration
#    GOOGLE_CLIENT_ID  - from your Google Cloud OAuth client
#    ALLOWED_ORIGINS   - chrome-extension://<extension id>, comma separated
#                        (the unpacked dev ID and the Web Store ID)

npm run deploy
```

Then put the deployed URL into the extension's `lib/config.js` (`API_BASE`) **and** into
its `manifest.json` under `host_permissions`.

### Notion integration

Create a **public** integration at <https://www.notion.so/my-integrations>. Register the
redirect URI exactly as Chrome produces it:

```
https://<your-extension-id>.chromiumapp.org/notion
```

Get that string by loading the extension unpacked and running
`chrome.identity.getRedirectURL("notion")` in its service-worker console. It is matched
byte-for-byte, trailing slash included.

### Google integration

1. In Google Cloud, **enable both the Google Sheets API and the Google Drive API**. Drive
   is needed only to list the trackers this app created; forgetting it produces a
   confusing 403 on an otherwise-correct setup.
2. Create an OAuth client of type **Web application** — not "Chrome Extension", not
   "Desktop app". Only the Web application type both accepts the `chromiumapp.org`
   redirect URI and requires a client secret at the token endpoint.
3. Register the redirect URI exactly as `chrome.identity.getRedirectURL("google")` prints
   it: `https://<extension-id>.chromiumapp.org/google`.
4. On the OAuth consent screen, request exactly one scope:
   `https://www.googleapis.com/auth/drive.file`.

Two things that will bite you:

- **`drive.file` is non-sensitive**, so you need no verification review. If you are ever
  tempted to add `https://www.googleapis.com/auth/spreadsheets`, don't — it is classified
  *sensitive* and drags you through weeks of Google review to gain nothing we use.
- **Publish the consent screen to "In production."** While it sits in *Testing*, Google
  expires every refresh token after **7 days**, and your users get silently logged out
  each week. Because we only use a non-sensitive scope, moving to production requires no
  verification.

## Local development

```bash
cp .dev.vars.example .dev.vars   # then fill it in
npm run db:init                  # local D1 table
npm run dev
```

To run before the local D1 exists, set `DEV_SKIP_RATE_LIMIT="1"` in `.dev.vars`.
**Never set it in `wrangler.toml` or production.**

## Tests

```bash
npm test
```

Runs the Worker against an in-memory SQLite shim with stubbed Notion and Google. Covers
the origin allowlist (including that a disallowed origin never reaches Notion or Google),
method and payload guards, the exchange and refresh routes answering without any licence,
the removed licence and telemetry routes returning 404, the rate limit, the
`redirect: "manual"` requirement, and that no client secret appears in a response body.

## Notes for future you

- `redirect: "manual"` on every outbound `fetch` is not optional. Cloudflare forwards the
  `Authorization` header across cross-host redirects when following them, which would
  hand your Notion client secret to whatever host the redirect points at.
- The rate limiter fails closed: if D1 is unreachable, the OAuth routes answer 500 rather
  than run unlimited.
