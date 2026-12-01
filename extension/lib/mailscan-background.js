/**
 * Mail-scan wiring for the service worker. NOT loaded while
 * FEATURES.mailScan is false: background.js does not import this file.
 *
 * To switch the feature on, see README.md "Feature flags". In short: set
 * FEATURES.mailScan = true, add to background.js
 *
 *   import { installMailScan } from "./lib/mailscan-background.js";
 *   installMailScan();
 *
 * and add "https://mail.google.com/*" back to optional_host_permissions in
 * manifest.json. The Gmail content scripts are registered at runtime below,
 * only after the user grants that optional permission.
 */

import { getNotionToken } from "./auth.js";
import { getAccessToken } from "./google-auth.js";
import * as notion from "./notion.js";
import * as sheets from "./sheets.js";
import { setApplicationStatus, getApplications, replaceApplications } from "./app-index.js";
import { FEATURES, STORAGE_KEYS } from "./config.js";

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

/**
 * Push a status change into whichever tracker the user configured.
 *
 * Called only from the Gmail content script, and only after the user clicked
 * "Mark as X". No email content reaches this function -- just a company name and
 * the verdict, both of which the user has now seen and approved.
 */
async function applyStatusUpdate({ company, applicationId, status }) {
  if (!company || !status) {
    return { ok: false, error: "Nothing to update." };
  }

  const data = await storageGet([
    STORAGE_KEYS.destination,
    STORAGE_KEYS.dataSourceId,
    STORAGE_KEYS.spreadsheetId,
    STORAGE_KEYS.sheetTabName
  ]);

  const usingSheets = data[STORAGE_KEYS.destination] === "sheets";

  // The exact row the user clicked, recorded at save or sync time. Falling
  // back to latest-row-by-company marks the wrong row when several positions
  // are tracked at one company — the exact case the position chips exist
  // for. So: an id that no longer resolves, or resolves to a ref from the
  // other destination, is an ERROR ("run the scan again"), never a silent
  // company-based guess. Only legacy entries that never had a ref keep the
  // company fallback.
  let entry = null;
  if (applicationId) {
    entry = (await getApplications()).find((item) => item.id === applicationId) || null;
    if (!entry) {
      return {
        ok: false,
        error: "That application is no longer in the synced list. Run the scan again."
      };
    }
  }
  const ref = entry ? entry.ref : null;

  if (usingSheets) {
    const spreadsheetId = data[STORAGE_KEYS.spreadsheetId];
    if (!spreadsheetId) {
      return { ok: false, error: "No spreadsheet connected." };
    }
    const token = await getAccessToken();
    const tab = data[STORAGE_KEYS.sheetTabName] || sheets.DEFAULT_TAB;
    const headers = await sheets.getHeaders(token, spreadsheetId, tab);

    let row = 0;
    if (typeof ref === "number" && ref > 1) {
      // A row number is a physical position; the user may have sorted or
      // deleted rows since the sync. Never write blind.
      const intact = await sheets.rowStillMatchesCompany(
        token, spreadsheetId, tab, headers, ref, company
      );
      if (!intact) {
        return { ok: false, error: "The sheet has changed since the scan — run the scan again." };
      }
      row = ref;
    } else if (ref !== null && ref !== undefined) {
      return { ok: false, error: "Run the scan again to refresh the tracker list." };
    } else {
      row = await sheets.findLatestRowByCompany(token, spreadsheetId, tab, headers, company);
    }
    if (!row) {
      return { ok: false, error: `No row found for ${company}.` };
    }
    await sheets.updateRowStatus(token, spreadsheetId, tab, headers, row, status);
  } else {
    const dataSourceId = data[STORAGE_KEYS.dataSourceId];
    if (!dataSourceId) {
      return { ok: false, error: "No Notion database connected." };
    }
    const token = await getNotionToken();
    if (!token) {
      return { ok: false, error: "Notion is not connected." };
    }
    const schema = await notion.getDataSourceSchema(token, dataSourceId);

    let pageId = "";
    if (typeof ref === "string" && ref) {
      pageId = ref;
    } else if (ref !== null && ref !== undefined) {
      return { ok: false, error: "Run the scan again to refresh the tracker list." };
    } else {
      pageId = await notion.findLatestPageByCompany(token, dataSourceId, company, schema);
    }
    if (!pageId) {
      return { ok: false, error: `No row found for ${company}.` };
    }
    await notion.updatePageStatus(token, pageId, status, schema);
  }

  if (applicationId) {
    await setApplicationStatus(applicationId, status);
  }
  return { ok: true };
}

/**
 * Rebuild the local application index from the connected tracker. Run before
 * every inbox scan: the index otherwise only knows what THIS device saved,
 * and the scan would silently skip everything else the user tracks.
 */
async function syncApplications() {
  const data = await storageGet([
    STORAGE_KEYS.destination,
    STORAGE_KEYS.dataSourceId,
    STORAGE_KEYS.spreadsheetId,
    STORAGE_KEYS.sheetTabName
  ]);
  const usingSheets = data[STORAGE_KEYS.destination] === "sheets";

  let entries;
  if (usingSheets) {
    const spreadsheetId = data[STORAGE_KEYS.spreadsheetId];
    if (!spreadsheetId) {
      return { ok: false, error: "No spreadsheet connected." };
    }
    const token = await getAccessToken();
    const tab = data[STORAGE_KEYS.sheetTabName] || sheets.DEFAULT_TAB;
    const headers = await sheets.getHeaders(token, spreadsheetId, tab);
    entries = (await sheets.listApplicationRows(token, spreadsheetId, tab, headers)).map(
      (entry) => ({ id: `sheet:${entry.ref}`, ...entry })
    );
  } else {
    const dataSourceId = data[STORAGE_KEYS.dataSourceId];
    if (!dataSourceId) {
      return { ok: false, error: "No Notion database connected." };
    }
    const token = await getNotionToken();
    if (!token) {
      return { ok: false, error: "Notion is not connected." };
    }
    const schema = await notion.getDataSourceSchema(token, dataSourceId);
    entries = (await notion.listApplications(token, dataSourceId, schema)).map((entry) => ({
      id: `notion:${entry.ref}`,
      ...entry
    }));
  }

  const usable = entries.filter((entry) => entry.company);

  // Rows came back but none had a readable company: the tracker uses a
  // column name or type we don't understand. Replacing a WORKING index with
  // nothing would kill the scan and the passive watcher while reporting
  // success — fail loudly instead.
  if (entries.length && !usable.length) {
    return {
      ok: false,
      error: "Couldn't read the Company column from your tracker — check its name and type."
    };
  }

  await replaceApplications(usable);
  return { ok: true, count: usable.length };
}

const GMAIL_SCRIPT_ID = "job-tracker-gmail";

/**
 * The Gmail scanner is an optional feature behind an optional host permission,
 * so it is registered at runtime rather than declared in the manifest. Register
 * it when the permission is present, unregister it when it is revoked.
 */
async function syncGmailContentScript() {
  let granted = false;
  try {
    granted = await chrome.permissions.contains({
      origins: ["https://mail.google.com/*"]
    });
  } catch (error) {
    return;
  }

  let registered = [];
  try {
    registered = await chrome.scripting.getRegisteredContentScripts({
      ids: [GMAIL_SCRIPT_ID]
    });
  } catch (error) {
    registered = [];
  }

  if (granted && !registered.length) {
    try {
      await chrome.scripting.registerContentScripts([
        {
          id: GMAIL_SCRIPT_ID,
          matches: ["https://mail.google.com/*"],
          // Engine first: content_gmail.js reads it off the shared global.
          js: ["lib/mail-scan.js", "content_gmail.js"],
          runAt: "document_idle"
        }
      ]);
    } catch (error) {
      // Already registered, or permission raced away. Harmless.
    }
  } else if (!granted && registered.length) {
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [GMAIL_SCRIPT_ID] });
    } catch (error) {
      // Nothing to remove.
    }
  }
}

export function installMailScan() {
  if (!FEATURES.mailScan) {
    return;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) {
      return false;
    }

    if (message.type === "SYNC_APPLICATIONS") {
      syncApplications()
        .then(sendResponse)
        .catch((error) =>
          sendResponse({ ok: false, error: (error && error.message) || "Sync failed." })
        );
      return true; // async response
    }

    if (message.type === "APPLY_STATUS_UPDATE") {
      applyStatusUpdate(message.payload || {})
        .then(sendResponse)
        .catch((error) =>
          sendResponse({ ok: false, error: (error && error.message) || "Update failed." })
        );
      return true; // async response
    }

    return false;
  });

  // Re-register the Gmail scanner if the user had granted it before an update.
  chrome.runtime.onInstalled.addListener(syncGmailContentScript);
  chrome.runtime.onStartup.addListener(syncGmailContentScript);
  chrome.permissions.onAdded.addListener(syncGmailContentScript);
  chrome.permissions.onRemoved.addListener(syncGmailContentScript);
}
