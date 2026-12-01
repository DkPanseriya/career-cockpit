/**
 * Build-time configuration.
 *
 * NOTION_CLIENT_ID is not a secret -- it is visible in the OAuth authorize URL
 * of every integration on earth. The client *secret* lives only in the Worker.
 */

export const CONFIG = {
  // Your deployed Cloudflare Worker. No trailing slash.
  API_BASE: "https://job-tracker-api.job-tracker-api.workers.dev",

  // From your Notion public integration.
  NOTION_CLIENT_ID: "39dd872b-594c-8118-96be-00374b49a6e2",

  // From your Google Cloud OAuth client. Must be a "Web application" client --
  // its redirect URI list has to accept the chromiumapp.org URL, and its token
  // endpoint requires the client secret, which is what keeps the exchange on
  // our Worker. The secret itself lives only in the Worker.
  GOOGLE_CLIENT_ID: "840866166751-qtqeja13m9b9dk9em9607qi2jncehqfl.apps.googleusercontent.com",

  // Notion API version this extension speaks. Changing this is a breaking
  // change -- read backend/README.md first.
  NOTION_VERSION: "2026-03-11"
};

/**
 * Optional features. Both are off in the first store version: with a flag off,
 * the feature has no UI, no manifest entry (content script or permission), and
 * no code path that loads it. See README.md "Feature flags" for how to switch
 * one back on -- flipping the flag alone is not enough.
 */
export const FEATURES = {
  // Reads outcome emails in the user's open Gmail tab (lib/mail-scan.js,
  // content_gmail.js, lib/app-index.js, lib/mailscan-*.js).
  mailScan: false,
  // Fills application forms from a local profile (lib/autofill.js,
  // content_autofill.js, lib/profile.js, profile.html, lib/autofill-*.js).
  autofill: false
};

export const STORAGE_KEYS = {
  // Where saves go: "notion" | "sheets"
  destination: "destination",

  // Notion connection
  notionToken: "notionToken",
  notionRefreshToken: "notionRefreshToken",
  notionTokenExpiresAt: "notionTokenExpiresAt",
  workspaceName: "workspaceName",
  databaseId: "databaseId",
  dataSourceId: "dataSourceId",

  // Google Sheets connection
  googleAccessToken: "googleAccessToken",
  googleRefreshToken: "googleRefreshToken",
  googleTokenExpiresAt: "googleTokenExpiresAt",
  spreadsheetId: "spreadsheetId",
  sheetTabName: "sheetTabName",

  // Mail scanning (optional, off by default)
  mailScanEnabled: "mailScanEnabled",
  applicationIndex: "applicationIndex",
  mailScanJob: "mailScanJob",

  // Autofill profile (local-only, never leaves the device)
  autofillProfile: "autofillProfile",

  // Preferences
  lastStatus: "lastStatus",
  customSkills: "customSkills",
  autoTagSkills: "autoTagSkills",
  dateTimeEnabled: "dateTimeEnabled",
  floatingButtonEnabled: "floatingButtonEnabled",
  // "small" | "medium" | "large"
  floatingButtonSize: "floatingButtonSize",
  // { side: "left" | "right", x, bottom }: px from that side edge and from the bottom.
  // Written by the content script when the user drags the button; removed by Reset position.
  floatingButtonPosition: "floatingButtonPosition",
  // 1.0.1 only (px from the bottom). Read once, turned into a position, then removed.
  floatingButtonOffset: "floatingButtonOffset"

  // The floating button's scan result is not in local storage: it is kept per
  // tab in chrome.storage.session (lib/capture.js captureKey).
};

/** Column names created in the user's Notion database. */
export const PROPERTY_NAMES = {
  title: "Title",
  status: "Status",
  company: "Company",
  recruiter: "Recruiter",
  applicationDate: "Application Date",
  location: "Location",
  skills: "Skills",
  salary: "Salary",
  url: "URL"
};

export const STATUS_OPTIONS = ["Submitted", "Test", "Interview", "Rejected", "Offer"];

/**
 * Notion's status property groups every option into one of exactly three
 * buckets. Getting these wrong makes the board view useless.
 */
export const STATUS_GROUPS = {
  Submitted: "To-do",
  Test: "In progress",
  Interview: "In progress",
  Rejected: "Complete",
  Offer: "Complete"
};

/**
 * Starting tag list. Empty on purpose: every user tracks a different field, so
 * the extension ships no opinion and the user adds their own tags in Settings.
 */
export const DEFAULT_SKILLS = [];
