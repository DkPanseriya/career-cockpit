# Privacy Policy

**Application Tracker for Notion & Sheets**
Last updated: 14 November 2026

## The short version

The extension is free. It has no account, no licence key and no tracking. Job postings
you save go from your browser directly into your own Notion workspace or Google Sheet.
They do not pass through our servers, and we cannot read them.

## What the extension reads

Only the page you have open, and only when you ask: when you click the extension icon, or
the "Add to Tracker" button it shows on known job sites. It reads that page's job posting
(title, company, location, salary, description and the page URL) so you can review it
before saving. It does not read other tabs, your browsing history, or your email.

## Where your data goes

### Job data: from your browser to your tracker, nowhere else

When you click Save, the extension sends what is in the form straight to Notion's API or
Google's Sheets API, using the access token stored in your browser. Our server is not in
that request path and never receives this data.

### Connecting Notion or Google

Notion and Google both require a client secret to complete sign-in, and a secret cannot
safely live inside a browser extension. So one step runs on our server (a Cloudflare
Worker): it receives the short-lived authorization code the provider issued to you,
exchanges it for an access token, and passes the token back to your browser. For Google,
your browser asks the same server for a fresh access token about once an hour, sending the
refresh token Google issued.

We do not store your authorization code, access token or refresh token. They exist on our
server only for the length of that request. The tokens are kept in your browser's local
extension storage.

To limit abuse, the server counts requests per coarse IP prefix (for example `203.0`,
never the full address) in hourly windows. That counter holds nothing else.

You choose what the extension can reach on the provider's own consent screen: in Notion,
the pages you tick; in Google, only the spreadsheets this extension creates (the
`drive.file` scope), never the rest of your Drive.

## What we never collect

- The contents of job postings
- Your Notion pages or spreadsheets, beyond what a save writes
- Your name, email address, or account details
- Your email or Gmail (this version has no email feature)
- Browsing history, or which pages you visit
- Usage statistics or analytics of any kind

## Third parties

| Who | What they get | Why |
| --- | --- | --- |
| **Notion** | Your job data, sent by your browser, if you chose Notion | It's your tracker |
| **Google** | Your job data, sent by your browser, if you chose Google Sheets | It's your tracker |
| **Cloudflare** | The sign-in and token-refresh requests to our Worker | It hosts the server |

## Retention

We retain no job data and no tokens, because we never store them. The rate-limit counters
are overwritten every hour.

## Your rights

Disconnect Notion or Google at any time in the extension's Settings, which deletes the
stored tokens from your browser. You can also revoke access on Notion's or Google's own
account pages. Uninstalling the extension deletes everything it stored in your browser.

## Contact

dkpanseriya99@gmail.com

## Changes

If a later version adds a feature that reads more (for example email), this policy will be
updated before that version is published.
