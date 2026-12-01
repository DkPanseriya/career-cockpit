/**
 * Service worker.
 *
 * Owns the OAuth flow, because `chrome.identity.launchWebAuthFlow` opens a
 * window that steals focus, which closes the popup, which would tear down a
 * flow started there. The popup fires OAUTH_START and then watches storage.
 *
 * Results are written to storage rather than returned over the message port,
 * so the outcome survives the popup closing (and survives this worker being
 * evicted mid-flow, on the next open).
 *
 * Also runs the floating button's scan: it asks every frame of the tab to read
 * the posting, merges what comes back, keeps it for the popup and then opens
 * the popup. See "Floating button scan" below for why it works this way.
 *
 * Optional features (mail scan, autofill) are not imported here while their
 * flags in lib/config.js are off. README.md "Feature flags" says how to wire
 * them back in.
 */

import { connectNotion } from "./lib/auth.js";
import { connectGoogle } from "./lib/google-auth.js";
import { captureKey, isUsableJob, pickBestJob } from "./lib/capture.js";

const OAUTH_STATE_KEY = "oauthState";

function setOAuthState(state) {
  return new Promise((resolve) =>
    chrome.storage.local.set({ [OAUTH_STATE_KEY]: state }, resolve)
  );
}

async function runConnectFlow(provider) {
  await setOAuthState({ status: "pending", at: Date.now() });
  try {
    if (provider === "sheets") {
      await connectGoogle();
      await setOAuthState({ status: "connected", provider, at: Date.now() });
    } else {
      const { workspaceName } = await connectNotion();
      await setOAuthState({ status: "connected", provider: "notion", workspaceName, at: Date.now() });
    }
  } catch (error) {
    await setOAuthState({
      status: "error",
      message: (error && error.message) || "Connection failed.",
      at: Date.now()
    });
  }
}

// ---------------------------------------------------------------------------
// Floating button scan
//
// The worker cannot inject into the page itself: without an activeTab grant
// (the toolbar icon was not clicked) chrome.scripting.executeScript is refused
// on job sites, because the manifest lists them only as content-script
// matches, not host permissions. The content script already runs in every
// matching frame, so each frame is asked over messaging instead:
//   worker -> tabs.sendMessage(SCAN_FRAME)      reaches every frame
//   frame  -> SCAN_ACK at once, SCAN_RESULT when its extraction is done
// The worker cannot count a tab's frames (that needs webNavigation), so it
// waits for the frames that acknowledged, up to a deadline.
//
// chrome.action.openPopup() needs no user gesture (Chrome 127+), but it fails
// when the browser window is not focused ("Could not find an active browser
// window"). The button then shows "Ready, click to open" and the user's next
// click opens the popup with the stored result.
// ---------------------------------------------------------------------------

const SCAN_DEADLINE_MS = 7500;  // the button gives up at about 9 s
const ACK_WINDOW_MS = 400;      // frames acknowledge within a few ms; wait this long before trusting the count
const scans = new Map();        // scanId -> { acked:Set, results:Map, onChange }

function newScanId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Ask every frame of a tab to extract; resolve with the merged job (or null). */
function scanTab(tabId, deadlineMs = SCAN_DEADLINE_MS) {
  return new Promise((resolve) => {
    const scanId = newScanId();
    const started = Date.now();
    const scan = { acked: new Set(), results: new Map(), onChange: () => {} };
    scans.set(scanId, scan);

    let settled = false;
    let deadline = null;
    let ackTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(ackTimer);
      scans.delete(scanId);
      resolve(pickBestJob([...scan.results.values()]));
    };
    const allIn = () =>
      scan.acked.size > 0 && [...scan.acked].every((frame) => scan.results.has(frame));
    scan.onChange = () => {
      if (Date.now() - started >= ACK_WINDOW_MS && allIn()) finish();
    };

    deadline = setTimeout(finish, deadlineMs);
    // Frames that answered inside the ack window are only trusted once it has closed.
    // No ack by then: no content script on this page (not a matched job site), so stop.
    ackTimer = setTimeout(() => (scan.acked.size === 0 ? finish() : scan.onChange()), ACK_WINDOW_MS);

    try {
      chrome.tabs.sendMessage(tabId, { type: "SCAN_FRAME", scanId }, () => void chrome.runtime.lastError);
    } catch (error) {
      finish();
    }
  });
}

/** Open the popup over `tabId`, only while that tab is still the one in front. */
async function openPopupFor(tabId, windowId) {
  if (!chrome.action || !chrome.action.openPopup) return false;
  try {
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (!active || active.id !== tabId) return false;
    await chrome.action.openPopup({ windowId });
    return true;
  } catch (error) {
    return false;
  }
}

async function scanAndOpen(sender) {
  const tabId = sender.tab.id;
  const job = await scanTab(tabId);
  const captured = isUsableJob(job);
  if (captured) {
    // Keyed by tab and page, so the popup never applies it to another page.
    await chrome.storage.session.set({
      [captureKey(tabId)]: { tabId, url: sender.url, at: Date.now(), job }
    });
  }
  const opened = await openPopupFor(tabId, sender.tab.windowId);
  return { opened, captured };
}

function frameKey(sender) {
  return `${sender.frameId}:${sender.documentId || ""}`;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  if (message.type === "OAUTH_START") {
    // Acknowledge immediately; the popup watches storage for the outcome.
    // Holding the port open across a multi-second interactive flow is
    // unreliable, and the auth window closes the popup anyway.
    runConnectFlow(message.provider);
    sendResponse({ started: true });
    return false;
  }

  // Floating button click: scan every frame, keep the result, open the popup.
  if (message.type === "SCAN_AND_OPEN") {
    if (!sender.tab || sender.frameId !== 0) return false;
    scanAndOpen(sender).then(sendResponse, () => sendResponse({ opened: false, captured: false }));
    return true;
  }

  // Floating button click while it shows "Ready, click to open", or after a scan that never answered.
  if (message.type === "OPEN_POPUP") {
    if (!sender.tab) return false;
    openPopupFor(sender.tab.id, sender.tab.windowId).then((opened) => sendResponse({ opened }));
    return true;
  }

  // The popup's fallback when it cannot inject (opened by the button, so no activeTab grant).
  if (message.type === "SCAN_TAB") {
    if (sender.tab || !Number.isInteger(message.tabId)) return false;
    scanTab(message.tabId).then((job) => sendResponse({ job }));
    return true;
  }

  if (message.type === "SCAN_ACK" || message.type === "SCAN_RESULT") {
    const scan = scans.get(message.scanId);
    if (!scan || !sender.tab) return false;
    const key = frameKey(sender);
    scan.acked.add(key);
    if (message.type === "SCAN_RESULT") {
      scan.results.set(key, message.job || null);
    }
    scan.onChange();
    return false;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(captureKey(tabId)).catch(() => {});
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  }
  // 1.0.1 kept the button's result here, unkeyed; 1.0.2 keeps it per tab in session storage.
  chrome.storage.local.remove("pendingJobData");
});
