/**
 * Popup controller.
 *
 * The popup is a small state machine:
 *   destination -> connect -> (database | sheet) -> main -> saved
 * plus a settings screen reachable once set up.
 *
 * Optional features (mail scan, autofill) have no UI or code here while their
 * flags in lib/config.js are off. README.md "Feature flags" says how to wire
 * them back in.
 */

import { STORAGE_KEYS, PROPERTY_NAMES, STATUS_OPTIONS, DEFAULT_SKILLS } from "./lib/config.js";
import * as auth from "./lib/auth.js";
import * as notion from "./lib/notion.js";
import * as googleAuth from "./lib/google-auth.js";
import * as sheets from "./lib/sheets.js";
import { blocksFromHtml, blocksFromText, buildJobProperties } from "./lib/blocks.js";
import { captureKey, capturedJobFor, pickBestJob } from "./lib/capture.js";

const el = (id) => document.getElementById(id);

const NOTION = "notion";
const FLOATING_SIZES = ["small", "medium", "large"];
const SHEETS = "sheets";

const state = {
  destination: NOTION,
  skills: [...DEFAULT_SKILLS],
  autoTagSkills: true,
  dateTimeEnabled: true,
  floatingButtonEnabled: true,
  floatingButtonSize: "medium",
  descriptionHtml: "",
  descriptionText: "",
  sourceUrl: "",
  sourcePlatform: "",
  schema: {},
  savedPageUrl: ""
};

const SCREENS = [
  "destination",
  "connect",
  "database",
  "sheet",
  "main",
  "saved",
  "settings"
];

function show(screen) {
  SCREENS.forEach((name) => el(`screen-${name}`).classList.toggle("hidden", name !== screen));
  const hideGear = screen === "settings" || screen === "destination";
  el("open-settings").classList.toggle("hidden", hideGear);
}

function isSheets() {
  return state.destination === SHEETS;
}

function busy(on, label = "Working…") {
  el("busy-label").textContent = label;
  el("busy").classList.toggle("hidden", !on);
}

function setError(id, message) {
  el(id).textContent = message || "";
}

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

function isScriptableUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) {
    return false;
  }
  // Chrome refuses injection here, and would throw rather than no-op.
  return !/^https:\/\/chrome(webstore)?\.google\.com\//i.test(url);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

/**
 * Extract from every frame. Job pages routinely embed the real posting in an
 * ATS iframe (Greenhouse, iCIMS), so the top frame alone is not enough.
 *
 * Injection needs an activeTab grant, which only a click on the toolbar icon
 * gives. A popup opened by the floating button has none, so it asks the
 * service worker to scan through the content scripts already on the page.
 */
async function extractFromTab(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["content_script.js"]
    });
  } catch (error) {
    // Sandboxed or about:blank frames refuse injection. Keep going.
  }

  let results = null;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => (window.__applicationTracker ? window.__applicationTracker.extract() : null)
    });
  } catch (error) {
    results = null;
  }

  if (results) {
    return pickBestJob(results.map((entry) => entry && entry.result));
  }
  return scanThroughWorker(tabId);
}

async function scanThroughWorker(tabId) {
  try {
    const response = await chrome.runtime.sendMessage({ type: "SCAN_TAB", tabId });
    return pickBestJob([response && response.job]);
  } catch (error) {
    return null;
  }
}

/** The page's address: from the tab when Chrome shows it, else from the page's own content script. */
async function pageUrlFor(tab) {
  if (tab.url) return tab.url;
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_URL" }, { frameId: 0 });
    return (response && response.url) || "";
  } catch (error) {
    return "";
  }
}

/**
 * The floating button's scan result for this tab, if it is for the page still
 * open and under two minutes old. Removed either way: it is used once.
 */
async function takeCapturedJob(tab) {
  if (!tab || !tab.id || !chrome.storage.session) return null;
  const key = captureKey(tab.id);
  const stored = await chrome.storage.session.get(key);
  const entry = stored[key];
  if (!entry) return null;
  await chrome.storage.session.remove(key);
  return capturedJobFor(entry, { tabId: tab.id, url: await pageUrlFor(tab) });
}

function showCaptureHint(job) {
  const missing = ["title", "company", "location"].filter((f) => !job[f]);
  el("extract-hint").textContent = missing.length
    ? `Captured. Couldn't find: ${missing.join(", ")}.`
    : "Captured from this page.";
}

async function refreshFromPage() {
  const tab = await getActiveTab();
  // Without a grant Chrome may hide the address; then try the page anyway.
  if (!tab || !tab.id || (tab.url && !isScriptableUrl(tab.url))) {
    el("extract-hint").textContent = "Not a job page. Fill the form in by hand.";
    return;
  }

  busy(true, "Reading page…");
  let job = null;
  try {
    job = await extractFromTab(tab.id);
  } finally {
    busy(false);
  }

  if (!job) {
    el("extract-hint").textContent = "Couldn't read this page. Fill the form in by hand.";
    return;
  }

  applyJob(job);
  showCaptureHint(job);
}

function applyJob(job) {
  state.descriptionHtml = job.descriptionHtml || "";
  state.descriptionText = job.description || "";
  state.sourceUrl = job.url || "";
  state.sourcePlatform = job.source || "";

  if (job.title) el("job-title").value = job.title;
  if (job.company) el("job-company").value = job.company;
  if (job.location) el("job-location").value = job.location;
  if (job.salary && !el("job-salary").value.trim()) el("job-salary").value = job.salary;
  if (job.description) el("job-description").value = job.description;

  if (state.autoTagSkills && state.skills.length) {
    applySkillMatches([job.title, job.description].filter(Boolean).join(" "));
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function skillMatches(skill, text) {
  const trimmed = skill.trim();
  if (!trimmed) return false;
  // Short/acronym skills ("AI", "ML", "CAD") must match as whole words, or
  // "AI" fires on "certain" and every posting looks like an AI job.
  const isAcronym = /^[A-Z0-9]+$/.test(trimmed) || trimmed.length <= 3;
  if (isAcronym) {
    // Not \b: it needs a word character on one side, so "C++" and "C#" (which end in a
    // symbol) could never match. "No letter or digit on either side" works for both.
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`, "iu").test(text);
  }
  return text.toLowerCase().includes(trimmed.toLowerCase());
}

function applySkillMatches(text) {
  if (!text) return;
  document.querySelectorAll("input[name='skills']").forEach((box) => {
    if (!box.checked && skillMatches(box.value, text)) {
      box.checked = true;
    }
  });
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderStatusOptions() {
  const select = el("job-status");
  select.replaceChildren();
  STATUS_OPTIONS.forEach((status) => {
    const option = document.createElement("option");
    option.value = status;
    option.textContent = status;
    select.appendChild(option);
  });
}

function renderSkills() {
  const container = el("skills-list");
  container.replaceChildren();
  state.skills.forEach((skill) => {
    const label = document.createElement("label");
    label.className = "skill";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = skill;
    checkbox.name = "skills";

    const text = document.createElement("span");
    // textContent, never innerHTML: skill names are user-supplied.
    text.textContent = skill;

    label.append(checkbox, text);
    container.appendChild(label);
  });
  // With no tags (the default), say where they come from instead of showing
  // an empty box.
  el("skills-empty").classList.toggle("hidden", state.skills.length > 0);
}

function fillSelect(select, items, valueKey, labelKey) {
  select.replaceChildren();
  items.forEach((item) => {
    const option = document.createElement("option");
    option.value = item[valueKey];
    option.textContent = item[labelKey];
    select.appendChild(option);
  });
}

function uniqueList(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getSelectedSkills() {
  const selected = Array.from(
    document.querySelectorAll("input[name='skills']:checked")
  ).map((node) => node.value);

  const extra = el("job-other-skills").value.trim();
  if (extra) {
    extra.split(",").map((s) => s.trim()).filter(Boolean).forEach((s) => selected.push(s));
  }
  return uniqueList(selected);
}

function getLocations() {
  const value = el("job-location").value.trim();
  if (!value) return [];
  return uniqueList(value.split(";").map((s) => s.trim()).filter(Boolean));
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

function pad(value) {
  return String(value).padStart(2, "0");
}

function localDateTime(date) {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  );
}

function applicationDateValue() {
  const raw = el("job-date").value || new Date().toISOString().split("T")[0];
  if (!state.dateTimeEnabled) return raw;
  if (raw.includes("T")) return raw;

  const [year, month, day] = raw.split("-").map(Number);
  const now = new Date();
  return localDateTime(
    new Date(year, month - 1, day, now.getHours(), now.getMinutes(), now.getSeconds())
  );
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

function descriptionBlocks() {
  const typed = el("job-description").value.trim();
  const unchanged =
    state.descriptionHtml &&
    typed &&
    typed.replace(/\s+/g, " ") === state.descriptionText.replace(/\s+/g, " ");

  // Only reuse the rich HTML if the user hasn't edited the text. Otherwise we
  // would silently save the original, discarding their edits.
  if (unchanged) {
    const blocks = blocksFromHtml(state.descriptionHtml);
    if (blocks.length) return blocks;
  }
  return typed ? blocksFromText(typed) : [];
}

/** The captured job, as the form currently holds it. */
function currentJob() {
  return {
    title: el("job-title").value.trim() || "Untitled job",
    status: el("job-status").value,
    company: el("job-company").value.trim(),
    recruiter: el("job-recruiter").value.trim(),
    applicationDate: applicationDateValue(),
    locations: getLocations(),
    skills: getSelectedSkills(),
    salary: el("job-salary").value.trim(),
    description: el("job-description").value.trim(),
    url: state.sourceUrl
  };
}

// Guards against a second save starting while the first is still in flight.
// The busy overlay is not enough: it only appears after several awaits, and it
// blocks pointer events but not the Ctrl+Enter shortcut. Without this, an
// impatient double-submit writes two identical rows, because neither Notion's
// create-page nor Sheets' append offers an idempotency key we could reuse.
let saving = false;

async function saveJob() {
  if (saving) {
    return;
  }
  saving = true;
  el("save-job").disabled = true;
  try {
    await performSave();
  } finally {
    saving = false;
    el("save-job").disabled = false;
  }
}

async function performSave() {
  setError("save-error", "");

  try {
    if (isSheets()) {
      await saveToSheets();
    } else {
      await saveToNotion();
    }
  } catch (error) {
    busy(false);
    setError("save-error", error.message || "Could not save.");
    if (error.status === 401 || error.needsReconnect) {
      if (isSheets()) {
        await googleAuth.disconnectGoogle();
      } else {
        await auth.disconnectNotion();
      }
      show("connect");
    }
  }
}

function showSaved(url, label) {
  state.savedPageUrl = url || "";
  el("saved-heading").textContent = isSheets() ? "Saved to your sheet" : "Saved to Notion";
  el("saved-title").textContent = el("job-title").value.trim() || "Saved.";
  el("open-saved").href = url || "#";
  el("open-saved").textContent = label;
  busy(false);
  show("saved");
}

async function saveToNotion() {
  const token = await auth.getNotionToken();
  const data = await storageGet([STORAGE_KEYS.dataSourceId]);
  const dataSourceId = data[STORAGE_KEYS.dataSourceId];

  if (!token || !dataSourceId) {
    show(token ? "database" : "connect");
    return;
  }

  busy(true, "Saving to Notion…");

  // Re-read the schema each save: the user may have renamed or removed a
  // column since we last looked, and we would rather adapt than 400.
  state.schema = await notion.getDataSourceSchema(token, dataSourceId);
  const properties = buildJobProperties(currentJob(), PROPERTY_NAMES, state.schema);
  const page = await notion.createJobPage(token, dataSourceId, properties, descriptionBlocks());

  showSaved(page.url || "https://notion.so", "Open in Notion");
}

async function saveToSheets() {
  const data = await storageGet([STORAGE_KEYS.spreadsheetId, STORAGE_KEYS.sheetTabName]);
  const spreadsheetId = data[STORAGE_KEYS.spreadsheetId];

  if (!(await googleAuth.isConnected())) {
    show("connect");
    return;
  }
  if (!spreadsheetId) {
    show("sheet");
    await loadSheetScreen();
    return;
  }

  busy(true, "Saving to your sheet…");

  const token = await googleAuth.getAccessToken();
  const tab = data[STORAGE_KEYS.sheetTabName] || sheets.DEFAULT_TAB;

  // Read the headers each save, for the same reason as Notion's schema: the
  // user owns this sheet and may have reordered or deleted columns.
  const headers = await sheets.getHeaders(token, spreadsheetId, tab);
  const row = sheets.buildRow(currentJob(), headers);
  const result = await sheets.appendRow(token, spreadsheetId, tab, row);

  showSaved(result.url, "Open in Sheets");
}

// ---------------------------------------------------------------------------
// Notion setup
// ---------------------------------------------------------------------------

async function loadDatabaseScreen() {
  const token = await auth.getNotionToken();
  const data = await storageGet([STORAGE_KEYS.workspaceName]);
  el("workspace-name").textContent = data[STORAGE_KEYS.workspaceName] || "your workspace";

  busy(true, "Loading your pages…");
  try {
    const [pages, databases] = await Promise.all([
      notion.listAccessiblePages(token),
      notion.listAccessibleDatabases(token).catch(() => [])
    ]);

    const trackers = databases.filter((db) => db.dataSourceId && db.title);
    el("existing-db-wrap").classList.toggle("hidden", trackers.length === 0);
    if (trackers.length) {
      fillSelect(el("existing-db"), trackers, "dataSourceId", "title");
    }

    if (!pages.length) {
      el("database-note").textContent =
        "No pages were shared with the extension. Re-run Connect Notion and tick a page.";
      el("create-database").disabled = true;
    } else {
      fillSelect(el("parent-page"), pages, "id", "title");
      el("create-database").disabled = false;
    }
  } catch (error) {
    setError("database-error", error.message);
  } finally {
    busy(false);
  }
}

async function createDatabase() {
  setError("database-error", "");
  const parentPageId = el("parent-page").value;
  if (!parentPageId) {
    setError("database-error", "Pick a page first.");
    return;
  }

  busy(true, "Creating database…");
  try {
    const token = await auth.getNotionToken();
    const result = await notion.createTrackerDatabase(token, parentPageId, state.skills);
    await storageSet({
      [STORAGE_KEYS.databaseId]: result.databaseId,
      [STORAGE_KEYS.dataSourceId]: result.dataSourceId
    });
    busy(false);
    await enterMain();
  } catch (error) {
    busy(false);
    setError("database-error", error.message);
  }
}

async function useExistingDatabase() {
  setError("database-error", "");
  const dataSourceId = el("existing-db").value;
  if (!dataSourceId) return;

  busy(true, "Checking database…");
  try {
    const token = await auth.getNotionToken();
    await notion.testConnection(token, dataSourceId);
    await storageSet({ [STORAGE_KEYS.dataSourceId]: dataSourceId });
    busy(false);
    await enterMain();
  } catch (error) {
    busy(false);
    setError("database-error", error.message);
  }
}

// ---------------------------------------------------------------------------
// Google Sheets setup
// ---------------------------------------------------------------------------

async function loadSheetScreen() {
  busy(true, "Loading your spreadsheets…");
  try {
    const token = await googleAuth.getAccessToken();
    const trackers = await sheets.listTrackers(token).catch(() => []);

    el("existing-sheet-wrap").classList.toggle("hidden", trackers.length === 0);
    if (trackers.length) {
      fillSelect(el("existing-sheet"), trackers, "id", "name");
    }
  } catch (error) {
    setError("sheet-error", error.message);
  } finally {
    busy(false);
  }
}

async function createSheet() {
  setError("sheet-error", "");
  busy(true, "Creating spreadsheet…");
  try {
    const token = await googleAuth.getAccessToken();
    const result = await sheets.createTracker(token);
    await storageSet({
      [STORAGE_KEYS.spreadsheetId]: result.spreadsheetId,
      [STORAGE_KEYS.sheetTabName]: result.tab
    });
    busy(false);
    await enterMain();
  } catch (error) {
    busy(false);
    setError("sheet-error", error.message);
  }
}

async function useExistingSheet() {
  setError("sheet-error", "");
  const spreadsheetId = el("existing-sheet").value;
  if (!spreadsheetId) return;

  busy(true, "Checking spreadsheet…");
  try {
    const token = await googleAuth.getAccessToken();
    await sheets.testConnection(token, spreadsheetId);
    // The user may have renamed the tab; find the real one before we rely on it.
    const tab = await sheets.resolveTab(token, spreadsheetId);
    await sheets.getHeaders(token, spreadsheetId, tab);

    await storageSet({
      [STORAGE_KEYS.spreadsheetId]: spreadsheetId,
      [STORAGE_KEYS.sheetTabName]: tab
    });
    busy(false);
    await enterMain();
  } catch (error) {
    busy(false);
    setError("sheet-error", error.message);
  }
}

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

function renderConnectScreen() {
  const sheetsMode = isSheets();
  el("connect-title").textContent = sheetsMode ? "Connect Google" : "Connect Notion";
  el("connect-provider").textContent = sheetsMode ? "Connect Google" : "Connect Notion";
  el("connect-copy").textContent = sheetsMode
    ? "You'll approve access on Google's page. We only ever see the spreadsheet this extension creates, never the rest of your Drive."
    : "You'll be sent to Notion to approve access, and you choose exactly which pages this extension can see.";
  el("connect-note").textContent = sheetsMode
    ? "Your application data goes straight from this browser to your spreadsheet. It never passes through our servers."
    : "Your application data goes straight from this browser to your Notion workspace. It never passes through our servers.";
}

async function startConnect() {
  setError("connect-error", "");
  busy(true, isSheets() ? "Waiting for Google…" : "Waiting for Notion…");

  await storageSet({ oauthState: { status: "idle" } });

  // Attach the listener BEFORE asking the worker to start, so a fast failure
  // cannot land before we are watching.
  const outcome = await new Promise((resolve) => {
    const timeout = setTimeout(() => {
      chrome.storage.onChanged.removeListener(listener);
      resolve({ status: "error", message: "Timed out. Try again." });
    }, 180000);

    function listener(changes, area) {
      if (area !== "local" || !changes.oauthState) return;
      const value = changes.oauthState.newValue;
      if (!value || value.status === "pending" || value.status === "idle") return;
      clearTimeout(timeout);
      chrome.storage.onChanged.removeListener(listener);
      resolve(value);
    }
    chrome.storage.onChanged.addListener(listener);

    // The service worker owns the flow: the auth window steals focus and closes
    // this popup, which would tear down a flow started here.
    chrome.runtime.sendMessage({ type: "OAUTH_START", provider: state.destination });
  });

  busy(false);

  if (outcome.status !== "connected") {
    setError("connect-error", outcome.message || "Could not connect.");
    return;
  }
  await route();
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

async function openSettings() {
  const data = await storageGet([
    STORAGE_KEYS.workspaceName,
    STORAGE_KEYS.dataSourceId,
    STORAGE_KEYS.spreadsheetId
  ]);

  const sheetsMode = isSheets();
  el("settings-destination").textContent = sheetsMode ? "Google Sheets" : "Notion";

  if (sheetsMode) {
    el("settings-workspace").textContent = (await googleAuth.isConnected())
      ? "Google account"
      : "Not connected";
    el("settings-database").textContent = data[STORAGE_KEYS.spreadsheetId]
      ? "Spreadsheet ready"
      : "Not set";
  } else {
    el("settings-workspace").textContent = data[STORAGE_KEYS.workspaceName] || "Not connected";
    el("settings-database").textContent = data[STORAGE_KEYS.dataSourceId] ? "Database ready" : "Not set";
  }

  show("settings");
}

async function setDestination(destination) {
  state.destination = destination;
  await storageSet({ [STORAGE_KEYS.destination]: destination });
  await route();
}

async function savePreferences() {
  await storageSet({
    [STORAGE_KEYS.autoTagSkills]: state.autoTagSkills,
    [STORAGE_KEYS.dateTimeEnabled]: state.dateTimeEnabled,
    [STORAGE_KEYS.floatingButtonEnabled]: state.floatingButtonEnabled,
    [STORAGE_KEYS.floatingButtonSize]: state.floatingButtonSize
  });
}

// Open job pages follow these settings through chrome.storage.onChanged, in
// every tab, so nothing is sent to them from here.

async function resetFloatingPosition() {
  await new Promise((r) =>
    chrome.storage.local.remove(
      [STORAGE_KEYS.floatingButtonPosition, STORAGE_KEYS.floatingButtonOffset],
      r
    )
  );
  el("floating-status").textContent = "Moved back to the bottom right.";
}

function renderFloatingSize() {
  document.querySelectorAll("input[name='floating-size']").forEach((radio) => {
    radio.checked = radio.value === state.floatingButtonSize;
  });
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

async function enterMain() {
  show("main");
  el("save-job").textContent = isSheets() ? "Save to Sheets" : "Save to Notion";
  if (!el("job-date").value) {
    el("job-date").value = new Date().toISOString().split("T")[0];
  }

  // Back from Settings with the form already filled: keep what is there,
  // including the user's edits. Refresh reads the page again on request.
  if (el("job-title").value.trim() || el("job-description").value.trim()) {
    return;
  }

  // The floating button scanned before opening this popup: use that. Opened
  // from the toolbar icon there is nothing stored, so read the page now, with
  // the busy overlay showing, rather than an empty form.
  const job = await takeCapturedJob(await getActiveTab());
  if (job) {
    applyJob(job);
    showCaptureHint(job);
  } else {
    await refreshFromPage();
  }
}

async function route() {
  const stored = await storageGet([STORAGE_KEYS.destination]);
  if (!stored[STORAGE_KEYS.destination]) {
    show("destination");
    return;
  }
  state.destination = stored[STORAGE_KEYS.destination];

  const connected = isSheets() ? await googleAuth.isConnected() : await auth.isConnected();
  if (!connected) {
    renderConnectScreen();
    show("connect");
    return;
  }

  if (isSheets()) {
    const data = await storageGet([STORAGE_KEYS.spreadsheetId]);
    if (!data[STORAGE_KEYS.spreadsheetId]) {
      show("sheet");
      await loadSheetScreen();
      return;
    }
  } else {
    const data = await storageGet([STORAGE_KEYS.dataSourceId]);
    if (!data[STORAGE_KEYS.dataSourceId]) {
      show("database");
      await loadDatabaseScreen();
      return;
    }
  }

  await enterMain();
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

async function loadPreferences() {
  const data = await storageGet([
    STORAGE_KEYS.customSkills,
    STORAGE_KEYS.autoTagSkills,
    STORAGE_KEYS.dateTimeEnabled,
    STORAGE_KEYS.floatingButtonEnabled,
    STORAGE_KEYS.floatingButtonSize,
    STORAGE_KEYS.lastStatus
  ]);

  const custom = data[STORAGE_KEYS.customSkills];
  // An empty saved list is a real choice ("no tags"), not a missing one.
  state.skills = Array.isArray(custom) ? custom : [...DEFAULT_SKILLS];
  state.autoTagSkills = data[STORAGE_KEYS.autoTagSkills] !== false;
  state.dateTimeEnabled = data[STORAGE_KEYS.dateTimeEnabled] !== false;
  state.floatingButtonEnabled = data[STORAGE_KEYS.floatingButtonEnabled] !== false;
  state.floatingButtonSize = FLOATING_SIZES.includes(data[STORAGE_KEYS.floatingButtonSize])
    ? data[STORAGE_KEYS.floatingButtonSize]
    : "medium";

  renderStatusOptions();
  renderSkills();

  if (data[STORAGE_KEYS.lastStatus]) {
    el("job-status").value = data[STORAGE_KEYS.lastStatus];
  }

  el("auto-tag-skills").checked = state.autoTagSkills;
  el("date-time-enabled").checked = state.dateTimeEnabled;
  el("floating-button-enabled").checked = state.floatingButtonEnabled;
  renderFloatingSize();
  el("skills-input").value = state.skills.join("\n");
}

function wire() {
  el("choose-notion").addEventListener("click", () => setDestination(NOTION));
  el("choose-sheets").addEventListener("click", () => setDestination(SHEETS));

  el("connect-provider").addEventListener("click", startConnect);
  el("switch-destination").addEventListener("click", async () => {
    await new Promise((r) => chrome.storage.local.remove(STORAGE_KEYS.destination, r));
    await route();
  });

  el("create-database").addEventListener("click", createDatabase);
  el("use-existing-db").addEventListener("click", useExistingDatabase);
  el("create-sheet").addEventListener("click", createSheet);
  el("use-existing-sheet").addEventListener("click", useExistingSheet);
  el("refresh-from-page").addEventListener("click", () => refreshFromPage());
  el("save-job").addEventListener("click", saveJob);

  el("save-another").addEventListener("click", async () => {
    ["job-title", "job-company", "job-recruiter", "job-location", "job-salary", "job-description", "job-other-skills"]
      .forEach((id) => (el(id).value = ""));
    document.querySelectorAll("input[name='skills']:checked").forEach((b) => (b.checked = false));
    await enterMain();
  });

  el("job-status").addEventListener("change", () => {
    storageSet({ [STORAGE_KEYS.lastStatus]: el("job-status").value });
  });

  el("open-settings").addEventListener("click", openSettings);
  el("close-settings").addEventListener("click", route);

  el("change-database").addEventListener("click", async () => {
    if (isSheets()) {
      await new Promise((r) => chrome.storage.local.remove(STORAGE_KEYS.spreadsheetId, r));
      show("sheet");
      await loadSheetScreen();
    } else {
      await new Promise((r) => chrome.storage.local.remove(STORAGE_KEYS.dataSourceId, r));
      show("database");
      await loadDatabaseScreen();
    }
  });

  el("change-destination").addEventListener("click", async () => {
    await new Promise((r) => chrome.storage.local.remove(STORAGE_KEYS.destination, r));
    await route();
  });

  el("disconnect-provider").addEventListener("click", async () => {
    if (isSheets()) {
      await googleAuth.disconnectGoogle();
    } else {
      await auth.disconnectNotion();
    }
    await route();
  });

  el("auto-tag-skills").addEventListener("change", (event) => {
    state.autoTagSkills = event.target.checked;
    savePreferences();
  });

  el("date-time-enabled").addEventListener("change", (event) => {
    state.dateTimeEnabled = event.target.checked;
    savePreferences();
  });

  el("floating-button-enabled").addEventListener("change", (event) => {
    state.floatingButtonEnabled = event.target.checked;
    savePreferences();
  });

  document.querySelectorAll("input[name='floating-size']").forEach((radio) => {
    radio.addEventListener("change", (event) => {
      if (!event.target.checked) return;
      state.floatingButtonSize = event.target.value;
      savePreferences();
    });
  });

  el("reset-floating-position").addEventListener("click", resetFloatingPosition);

  el("save-skills").addEventListener("click", async () => {
    const parsed = uniqueList(
      el("skills-input").value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)
    );
    state.skills = parsed;
    await storageSet({ [STORAGE_KEYS.customSkills]: parsed });
    renderSkills();
    el("skills-status").textContent = parsed.length ? "Saved." : "Saved. No tags.";
  });

  el("reset-skills").addEventListener("click", async () => {
    state.skills = [...DEFAULT_SKILLS];
    await new Promise((r) => chrome.storage.local.remove(STORAGE_KEYS.customSkills, r));
    el("skills-input").value = state.skills.join("\n");
    renderSkills();
    el("skills-status").textContent = "Cleared.";
  });

  // Ctrl/Cmd+Enter saves from anywhere in the form.
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      if (!el("screen-main").classList.contains("hidden")) {
        saveJob();
      }
    }
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  wire();
  await loadPreferences();
  await route();
});
