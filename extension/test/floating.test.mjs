/**
 * Floating button and scan hand-over (1.0.2).
 *
 * - lib/capture.js: the keyed scan result the popup takes (match, stale, wrong
 *   page, wrong tab, empty) and the frame merge shared by popup and worker.
 * - content_script.js: the button's pure position logic (clamping, migration
 *   of the 1.0.1 offset, drop position, drag threshold), reached through
 *   window.__applicationTracker.floatingButton, and its click/drag behaviour
 *   driven in jsdom with a fake chrome.* that records every message.
 */

import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  CAPTURE_MAX_AGE_MS,
  captureKey,
  capturedJobFor,
  isUsableJob,
  pickBestJob,
  samePage
} from "../lib/capture.js";

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = readFileSync(path.join(EXT, "content_script.js"), "utf8");

let pass = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name} ${detail}`);
  }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------
console.log("\n--- keyed scan result (lib/capture.js) ---");

const job = { title: "Perception Engineer", company: "Acme", description: "Build perception." };
const URL_A = "https://jobs.example.com/acme/123";
const now = 1_800_000_000_000;
const entry = { tabId: 7, url: URL_A, at: now - 5000, job };

check("key is per tab", captureKey(7) === "capture:7" && captureKey(8) !== captureKey(7));
check("match: same tab, same page, fresh", capturedJobFor(entry, { tabId: 7, url: URL_A, now }) === job);
check("match ignores a #fragment", capturedJobFor(entry, { tabId: 7, url: `${URL_A}#apply`, now }) === job);
check("stale: older than 2 minutes", capturedJobFor({ ...entry, at: now - CAPTURE_MAX_AGE_MS - 1 }, { tabId: 7, url: URL_A, now }) === null);
check("exactly 2 minutes still counts", capturedJobFor({ ...entry, at: now - CAPTURE_MAX_AGE_MS }, { tabId: 7, url: URL_A, now }) === job);
check("future timestamp is refused", capturedJobFor({ ...entry, at: now + 60000 }, { tabId: 7, url: URL_A, now }) === null);
check("wrong page: other URL", capturedJobFor(entry, { tabId: 7, url: "https://jobs.example.com/acme/124", now }) === null);
check("wrong page: other query (SPA job switch)", capturedJobFor(entry, { tabId: 7, url: `${URL_A}?currentJobId=9`, now }) === null);
check("unknown page URL is refused", capturedJobFor(entry, { tabId: 7, url: "", now }) === null);
check("wrong tab", capturedJobFor(entry, { tabId: 8, url: URL_A, now }) === null);
check("empty object is not data", capturedJobFor({ ...entry, job: {} }, { tabId: 7, url: URL_A, now }) === null);
check("whitespace-only fields are not data", capturedJobFor({ ...entry, job: { title: "  ", company: "", description: "\n" } }, { tabId: 7, url: URL_A, now }) === null);
check("location alone is not data", !isUsableJob({ location: "Munich" }));
check("company alone is data", isUsableJob({ company: "Acme" }));
check("missing entry", capturedJobFor(undefined, { tabId: 7, url: URL_A, now }) === null);
check("samePage needs both", !samePage("", URL_A) && samePage(URL_A, URL_A));

const topFrame = { title: "Careers - Beta", source: "generic", description: "" };
const iframe = { title: "Radar Engineer", company: "Beta Mobility", location: "Stuttgart", description: "x".repeat(900), source: "generic" };
const merged = pickBestJob([topFrame, null, {}, iframe]);
check("frame merge: the iframe posting wins", merged && merged.title === "Radar Engineer" && merged.company === "Beta Mobility");
check("frame merge: nothing usable gives null", pickBestJob([null, {}, { location: "x" }]) === null);

// ---------------------------------------------------------------------------
console.log("\n--- button position logic (content_script.js) ---");

function boot({ stored = {}, url = "https://boards.greenhouse.io/acme/jobs/1", width = 1200, height = 800 } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head><title>Engineer</title></head><body><h1>Engineer</h1></body></html>`, {
    url,
    runScripts: "outside-only",
    pretendToBeVisual: true
  });
  const { window } = dom;
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
  const store = { ...stored };
  const sent = [];
  const storageListeners = [];
  const responders = {};
  window.chrome = {
    runtime: {
      lastError: undefined,
      onMessage: { addListener: () => {} },
      sendMessage: (message, cb) => {
        sent.push(message);
        const respond = responders[message.type];
        if (cb && respond) respond(cb);
      }
    },
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]))),
        set: (items) => {
          const changes = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: store[k], newValue: v };
            store[k] = v;
          }
          storageListeners.forEach((fn) => fn(changes, "local"));
        },
        remove: (keys) => {
          const changes = {};
          for (const k of [].concat(keys)) {
            changes[k] = { oldValue: store[k] };
            delete store[k];
          }
          storageListeners.forEach((fn) => fn(changes, "local"));
        }
      },
      onChanged: { addListener: (fn) => storageListeners.push(fn) }
    }
  };
  window.fetch = () => {
    throw new Error("no network");
  };
  window.eval(SRC);
  const host = () => window.document.getElementById("application-tracker-capture-button");
  const button = () => host() && host().shadowRoot.querySelector("button");
  return { window, store, sent, responders, host, button, api: window.__applicationTracker.floatingButton };
}

const { api } = boot();
const vp = { width: 1200, height: 800 };
const box = { width: 120, height: 36 };

check("clamp: inside stays put", eq(api.clampPosition({ side: "right", x: 24, bottom: 72 }, vp, box), { side: "right", x: 24, bottom: 72 }));
check("clamp: past the far edge comes back 8 px inside", eq(api.clampPosition({ side: "left", x: 5000, bottom: 72 }, vp, box), { side: "left", x: 1200 - 120 - 8, bottom: 72 }));
check("clamp: above the top comes back 8 px inside", eq(api.clampPosition({ side: "right", x: 24, bottom: 9999 }, vp, box), { side: "right", x: 24, bottom: 800 - 36 - 8 }));
check("clamp: negative and zero become 8", eq(api.clampPosition({ side: "right", x: -40, bottom: 0 }, vp, box), { side: "right", x: 8, bottom: 8 }));
check("clamp: viewport smaller than the button pins to 8", eq(api.clampPosition({ side: "left", x: 50, bottom: 50 }, { width: 100, height: 30 }, box), { side: "left", x: 8, bottom: 8 }));
check("clamp: garbage falls back to the default", eq(api.clampPosition({ x: "a" }, vp, box), { side: "right", x: 24, bottom: 72 }));

check("migrate: 1.0.1 offset becomes a bottom-right position", eq(api.resolveStoredPosition({ floatingButtonOffset: 140 }), { position: { side: "right", x: 24, bottom: 140 }, migrated: true }));
check("migrate: offset 0 kept as 0 (clamp makes it 8 on screen)", eq(api.resolveStoredPosition({ floatingButtonOffset: 0 }).position, { side: "right", x: 24, bottom: 0 }));
check("migrate: a stored position wins over the old offset", eq(api.resolveStoredPosition({ floatingButtonOffset: 140, floatingButtonPosition: { side: "left", x: 30, bottom: 200 } }), { position: { side: "left", x: 30, bottom: 200 }, migrated: false }));
check("migrate: nothing stored gives the default, no write", eq(api.resolveStoredPosition({}), { position: { side: "right", x: 24, bottom: 72 }, migrated: false }));
check("migrate: a non-numeric offset is ignored", api.resolveStoredPosition({ floatingButtonOffset: "abc" }).migrated === false);

check("drop in the left half: measured from the left", eq(api.positionFromRect({ left: 100, top: 500, width: 120, height: 36 }, vp), { side: "left", x: 100, bottom: 264 }));
check("drop in the right half: measured from the right", eq(api.positionFromRect({ left: 1000, top: 700, width: 120, height: 36 }, vp), { side: "right", x: 80, bottom: 64 }));
check("drop partly off screen is clamped", eq(api.positionFromRect({ left: -30, top: 790, width: 120, height: 36 }, vp), { side: "left", x: 8, bottom: 8 }));

check("drag threshold: 5 px is still a click", !api.isDragMove(5, 0) && !api.isDragMove(3, 4));
check("drag threshold: past 5 px is a drag", api.isDragMove(5.1, 0) && api.isDragMove(4, 4));

check("size: unknown falls back to medium", api.normalizeSize("huge") === "medium" && api.normalizeSize("small") === "small");

// ---------------------------------------------------------------------------
console.log("\n--- button behaviour (jsdom) ---");

{
  const t = boot({ stored: { floatingButtonOffset: 120 } });
  check("button uses its own id, not the private build's", !!t.host() && !t.window.document.getElementById("notion-job-capture-button"));
  check("it is a real <button>", t.button() && t.button().tagName === "BUTTON" && t.button().type === "button");
  check("medium: visible label is the accessible name", t.button().textContent === "Add to Tracker" && !t.button().hasAttribute("aria-label"));
  check("migration wrote the new position and dropped the old key", eq(t.store.floatingButtonPosition, { side: "right", x: 24, bottom: 120 }) && !("floatingButtonOffset" in t.store));
  check("placed from the migrated position", t.host().style.bottom === "120px" && t.host().style.right === "24px");

  // Click: scanning state, ignores further clicks.
  t.button().click();
  check("click asks the worker to scan and open", t.sent.filter((m) => m.type === "SCAN_AND_OPEN").length === 1);
  check("scanning: label and busy state", t.button().textContent === "Reading…" && t.button().getAttribute("aria-busy") === "true" && t.button().dataset.state === "scanning");
  t.button().click();
  check("scanning: a second click sends nothing", t.sent.filter((m) => m.type === "SCAN_AND_OPEN").length === 1 && !t.sent.some((m) => m.type === "OPEN_POPUP"));
}

{
  // openPopup refused: Ready state, next click opens immediately.
  const t = boot();
  t.responders.SCAN_AND_OPEN = (cb) => cb({ opened: false, captured: true });
  t.button().click();
  check("open refused: button says Ready", t.button().dataset.state === "ready" && /Ready, click to open/.test(t.button().textContent));
  check("ready: accessible name says what a click does", /open the tracker/i.test(t.button().getAttribute("aria-label") || ""));
  t.responders.OPEN_POPUP = (cb) => cb({ opened: true });
  t.button().click();
  check("ready: the next click opens the popup without a new scan", t.sent.filter((m) => m.type === "OPEN_POPUP").length === 1 && t.sent.filter((m) => m.type === "SCAN_AND_OPEN").length === 1);
  check("ready: back to idle once open", t.button().dataset.state === "idle");
}

{
  // Even the Ready click cannot open it: point at the toolbar icon instead of looping.
  const t = boot();
  t.responders.SCAN_AND_OPEN = (cb) => cb({ opened: false, captured: true });
  t.responders.OPEN_POPUP = (cb) => cb({ opened: false });
  t.button().click();
  t.button().click();
  check("ready click refused: says to use the toolbar icon", t.button().dataset.state === "ready" && t.button().textContent === "Open from the toolbar icon" && /toolbar/.test(t.button().getAttribute("aria-label")));
}

{
  // Opened at once: back to idle.
  const t = boot();
  t.responders.SCAN_AND_OPEN = (cb) => cb({ opened: true, captured: true });
  t.button().click();
  check("opened: button back to idle", t.button().dataset.state === "idle" && t.button().textContent === "Add to Tracker");
}

{
  // Worker gone (no response): open the popup anyway, never stuck in scanning.
  const t = boot();
  t.responders.SCAN_AND_OPEN = (cb) => cb(undefined);
  t.responders.OPEN_POPUP = (cb) => cb({ opened: false });
  t.button().click();
  check("no answer: falls back to OPEN_POPUP and ends in Ready, not scanning", t.sent.some((m) => m.type === "OPEN_POPUP") && t.button().dataset.state === "ready");
}

{
  // Small size: icon only, named by aria-label.
  const t = boot({ stored: { floatingButtonSize: "small" } });
  const b = t.button();
  check("small: no text, an SVG mark, named Add to Tracker", b.textContent === "" && !!b.querySelector("svg") && b.getAttribute("aria-label") === "Add to Tracker");
  check("small: tooltip Add to Tracker", b.title === "Add to Tracker");
  t.button().click();
  check("small scanning: spinner only, still named", !!b.querySelector(".spinner") && b.textContent === "" && /Reading/.test(b.getAttribute("aria-label")));
}

{
  // Settings change in another tab arrives through storage.onChanged.
  const t = boot();
  t.window.chrome.storage.local.set({ floatingButtonSize: "large" });
  check("storage change: size follows", t.button().dataset.size === "large");
  t.window.chrome.storage.local.set({ floatingButtonEnabled: false });
  check("storage change: hiding removes the button", !t.host());
  t.window.chrome.storage.local.set({ floatingButtonEnabled: true });
  check("storage change: showing brings it back", !!t.host());
}

{
  // Drag vs click.
  const t = boot();
  const b = t.button();
  const fire = (type, x, y) => {
    const ev = new t.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(ev, "pointerId", { value: 1 });
    b.dispatchEvent(ev);
  };
  fire("pointerdown", 100, 100);
  fire("pointermove", 103, 103); // 4.2 px: still a press
  fire("pointerup", 103, 103);
  check("press without real movement saves no position", !("floatingButtonPosition" in t.store));
  b.click();
  check("...and stays a click", t.sent.filter((m) => m.type === "SCAN_AND_OPEN").length === 1);

  const t2 = boot();
  const b2 = t2.button();
  const fire2 = (type, x, y) => {
    const ev = new t2.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(ev, "pointerId", { value: 1 });
    b2.dispatchEvent(ev);
  };
  fire2("pointerdown", 1100, 700);
  fire2("pointermove", 900, 500);
  fire2("pointerup", 900, 500);
  check("drag saves a position once", !!t2.store.floatingButtonPosition && ["left", "right"].includes(t2.store.floatingButtonPosition.side));
  b2.click();
  check("the click after a drag never scans", !t2.sent.some((m) => m.type === "SCAN_AND_OPEN"));
}

console.log(`\n${pass} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
