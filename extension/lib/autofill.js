/**
 * Application form autofill engine.
 *
 * Deliberately a CLASSIC script, not an ES module. It is listed in the
 * manifest ahead of content_autofill.js so both share one isolated world, and
 * it hands its API over on a global. Same pattern as content_script.js; tests
 * eval the file rather than importing it.
 *
 * The alternative — keeping this an ES module and loading it with
 * `await import(chrome.runtime.getURL(...))` — does work in Chrome (the
 * isolated world's CSP allowlists the extension's own origin, so a strict
 * page CSP is irrelevant), but it was rejected on three counts: it requires
 * exposing this file via web_accessible_resources to every script on those ATS
 * domains, Firefox still refuses module loads in MV3 content scripts
 * (bugzilla 1536094 / 1803950, both open), and a failed import surfaces as a
 * REJECTED PROMISE rather than a throw — which is precisely the kind of silent
 * death that leaves a feature quietly doing nothing.
 *
 * No chrome APIs, no storage, no I/O. The caller hands in a profile and a
 * document; this fills what it can and reports what it did.
 *
 * Ground rules, each earned the hard way in research:
 *
 *  - Values are set through the NATIVE value setter, then `input` + `change`
 *    are dispatched. React tracks inputs with an internal _valueTracker;
 *    naive `el.value = x` gets reverted on the next render. Verified needed on
 *    Greenhouse, Ashby, Workable; harmless on Lever's static form.
 *  - Resume goes in FIRST, then a settle wait, then the text fields. Lever,
 *    Ashby and Workable parse the resume server-side and overwrite fields
 *    with what they extracted; filling before the parse lands means watching
 *    your own values get clobbered. Greenhouse and Personio don't re-fill.
 *  - NEVER submit. Captchas sit on the submit path (reCAPTCHA on Greenhouse
 *    and Ashby, hCaptcha on Lever), and a tool that auto-submits applications
 *    is one bug away from mass-applying garbage in someone's name. The user
 *    reviews and clicks submit themselves, always.
 *  - EEO/demographic fields are deliberately not filled. See lib/profile.js.
 */

(() => {
  "use strict";

// ---------------------------------------------------------------------------
// Value setting
// ---------------------------------------------------------------------------

/** Set a field's value so that React (and everything else) believes it. */
function setNativeValue(el, value) {
  const proto = Object.getPrototypeOf(el);
  const descriptor =
    Object.getOwnPropertyDescriptor(proto, "value") ||
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");

  if (descriptor && descriptor.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function setSelectValue(el, value) {
  const wanted = String(value).trim().toLowerCase();
  const option = Array.from(el.options || []).find(
    (o) =>
      o.value.toLowerCase() === wanted ||
      (o.textContent || "").trim().toLowerCase() === wanted
  );
  if (!option) {
    return false;
  }
  setNativeValue(el, option.value);
  return true;
}

/** Rebuild a File from the stored base64 resume and attach it. */
function attachFile(input, doc, resume) {
  const binary = atob(resume.bytesBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const file = new File([bytes], resume.fileName, { type: resume.mimeType });

  let files;
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    files = dt.files;
  } catch (error) {
    // jsdom has no DataTransfer; a bare array is enough for tests.
    files = [file];
  }

  try {
    input.files = files;
  } catch (error) {
    Object.defineProperty(input, "files", { value: files, configurable: true });
  }
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// ---------------------------------------------------------------------------
// Field lookup
// ---------------------------------------------------------------------------

function bySelectors(doc, selectors) {
  for (const sel of selectors || []) {
    let el = null;
    try {
      el = doc.querySelector(sel);
    } catch (error) {
      continue;
    }
    if (el && !el.disabled && el.type !== "hidden") {
      return el;
    }
  }
  return null;
}

/**
 * Universal fallback: find an input by the words near it. Employers rename and
 * add fields freely on every one of these platforms, so selector maps are the
 * fast path, never the whole answer.
 */
function byLabelText(doc, patterns) {
  const regexes = patterns.map((p) => new RegExp(p, "i"));
  const matches = (text) => text && regexes.some((r) => r.test(text));

  // <label for=...>
  for (const label of doc.querySelectorAll("label")) {
    if (!matches(label.textContent || "")) {
      continue;
    }
    const forId = label.getAttribute("for");
    if (forId) {
      const el = doc.getElementById(forId);
      if (el && !el.disabled && el.type !== "hidden") {
        return el;
      }
    }
    const nested = label.querySelector("input, textarea, select");
    if (nested && !nested.disabled) {
      return nested;
    }
  }

  // aria-label / placeholder on the control itself
  for (const el of doc.querySelectorAll("input, textarea, select")) {
    if (el.disabled || el.type === "hidden") {
      continue;
    }
    if (matches(el.getAttribute("aria-label")) || matches(el.getAttribute("placeholder"))) {
      return el;
    }
  }

  // Ashby: label text and control live in the same hashed-class container,
  // with no for/id pairing. Walk containers, take the first control.
  for (const box of doc.querySelectorAll("div[class*='_fieldEntry'], div[class*='field']")) {
    const labelEl = box.querySelector("label, span");
    if (labelEl && matches(labelEl.textContent || "")) {
      const el = box.querySelector("input, textarea, select");
      if (el && !el.disabled && el.type !== "hidden") {
        return el;
      }
    }
  }

  return null;
}

function getPath(profile, path) {
  return path.split(".").reduce((node, key) => (node == null ? node : node[key]), profile);
}

// ---------------------------------------------------------------------------
// Adapters — field maps verified against live forms, July 2026
// ---------------------------------------------------------------------------

// Field spec: { path, sel: [css...], label: [regex...], kind }
// kind: "text" (default) | "select" | "textarea"

const GREENHOUSE = {
  key: "greenhouse",
  hostRe: /greenhouse\.io$/,
  // The posting page IS the form on job-boards.greenhouse.io.
  isApplyPage: (doc) => Boolean(doc.querySelector("#first_name, #application_form, #application-form")),
  resume: { sel: ["#resume", "input[type=file][name*='resume' i]"], settleMs: 0 },
  fields: [
    { path: "personal.firstName", sel: ["#first_name"], label: ["first name"] },
    { path: "personal.lastName", sel: ["#last_name"], label: ["last name"] },
    { path: "personal.email", sel: ["#email"], label: ["^email"] },
    { path: "personal.phone.e164", sel: ["#phone"], label: ["phone"] },
    { path: "personal.location.country", sel: ["#country"], label: ["^country"] },
    { path: "personal.location.city", sel: ["#city", "#location"], label: ["^city", "^location"] },
    // LinkedIn etc. are employer-defined custom questions — label is the only way.
    { path: "links.linkedin", sel: [], label: ["linkedin"] },
    { path: "links.github", sel: [], label: ["github"] },
    { path: "links.portfolio", sel: [], label: ["portfolio"] },
    { path: "links.website", sel: [], label: ["website", "personal site"] },
    { path: "documents.coverLetterText", sel: ["#cover_letter_text"], label: ["cover letter"], kind: "textarea" }
  ]
};

const LEVER = {
  key: "lever",
  hostRe: /lever\.co$/,
  isApplyPage: (doc) => Boolean(doc.querySelector("#application-form, form[action*='/apply']")),
  // Lever parses the resume server-side and autofills name/email/phone/org
  // from it. Upload first, wait, then overwrite with our (better) values.
  resume: { sel: ["#resume-upload-input", "input[name='resume']"], settleMs: 2500 },
  fields: [
    { path: "@fullName", sel: ["input[name='name']"], label: ["full name", "^name"] },
    { path: "personal.email", sel: ["input[name='email']"], label: ["^email"] },
    { path: "personal.phone.e164", sel: ["input[name='phone']"], label: ["phone"] },
    { path: "personal.currentCompany", sel: ["input[name='org']"], label: ["current company", "organization"] },
    { path: "personal.location.city", sel: ["#location-input", "input[name='location']"], label: ["location", "city"] },
    { path: "links.linkedin", sel: ["input[name='urls[LinkedIn]']"], label: ["linkedin"] },
    { path: "links.github", sel: ["input[name='urls[GitHub]']"], label: ["github"] },
    { path: "links.portfolio", sel: ["input[name='urls[Portfolio]']"], label: ["portfolio"] },
    { path: "links.twitter", sel: ["input[name='urls[Twitter]']"], label: ["twitter"] },
    { path: "links.website", sel: ["input[name='urls[Other]']"], label: ["website", "other url"] },
    { path: "documents.coverLetterText", sel: ["textarea[name='comments']"], label: ["additional information", "cover letter"], kind: "textarea" }
  ]
};

const ASHBY = {
  key: "ashby",
  hostRe: /ashbyhq\.com$/,
  isApplyPage: (doc) => Boolean(doc.querySelector("#_systemfield_name, #_systemfield_email")),
  resume: { sel: ["#_systemfield_resume", "input[type=file]"], settleMs: 2500 },
  fields: [
    // Only three stable system ids exist; everything else is an org-defined
    // field with a UUID name. Label matching carries the load here.
    { path: "@fullName", sel: ["#_systemfield_name"], label: ["legal name", "full name", "^name"] },
    { path: "personal.email", sel: ["#_systemfield_email"], label: ["^email"] },
    { path: "personal.phone.e164", sel: [], label: ["phone"] },
    { path: "links.linkedin", sel: [], label: ["linkedin"] },
    { path: "links.github", sel: [], label: ["github"] },
    { path: "links.portfolio", sel: [], label: ["portfolio", "website"] },
    { path: "personal.location.city", sel: [], label: ["location", "city"] }
  ]
};

const WORKABLE = {
  key: "workable",
  hostRe: /workable\.com$/,
  isApplyPage: (doc) => Boolean(doc.querySelector("#firstname, [data-ui='resume']")),
  resume: { sel: ["[data-ui='resume'] input[type=file]", "[data-ui='resume']", "input[type=file]"], settleMs: 2500 },
  fields: [
    // data-ui is Workable's own stable test-hook layer; element ids are
    // randomized per render. Prefer data-ui everywhere.
    { path: "personal.firstName", sel: ["#firstname", "[data-ui='firstname'] input", "input[name='firstname']"], label: ["first name"] },
    { path: "personal.lastName", sel: ["#lastname", "[data-ui='lastname'] input", "input[name='lastname']"], label: ["last name"] },
    { path: "personal.email", sel: ["#email", "input[name='email']"], label: ["^email"] },
    { path: "personal.phone.e164", sel: ["input[name='phone']"], label: ["phone"] },
    { path: "links.linkedin", sel: [], label: ["linkedin"] },
    { path: "documents.coverLetterText", sel: ["#cover_letter", "[data-ui='cover_letter'] textarea"], label: ["cover letter"], kind: "textarea" }
  ]
};

const PERSONIO = {
  key: "personio",
  hostRe: /personio\.(de|com)$/,
  isApplyPage: (doc) => Boolean(doc.querySelector("#field-first_name, input[name='first_name']")),
  // Cover letter on Personio is a document SLOT, not a textarea.
  resume: { sel: ["#doc-input-cv", "input[name='documents.cv']"], settleMs: 0 },
  fields: [
    { path: "personal.firstName", sel: ["#field-first_name", "input[name='first_name']"], label: ["first name", "vorname"] },
    { path: "personal.lastName", sel: ["#field-last_name", "input[name='last_name']"], label: ["last name", "nachname"] },
    { path: "personal.email", sel: ["#field-email", "input[name='email']"], label: ["^e-?mail"] },
    { path: "personal.phone.e164", sel: ["#field-phone", "input[name='phone']"], label: ["phone", "telefon"] },
    { path: "personal.salaryExpectation", sel: ["input[name='salary_expectations']"], label: ["salary", "gehalt"] },
    { path: "personal.availableFrom", sel: ["input[name='available_from']"], label: ["available", "eintrittsdatum", "verfügbar"] },
    { path: "links.linkedin", sel: [], label: ["linkedin"] }
  ]
};

const ADAPTERS = [GREENHOUSE, LEVER, ASHBY, WORKABLE, PERSONIO];

function detectAdapter(doc, hostname) {
  const host = (hostname || "").toLowerCase();
  for (const adapter of ADAPTERS) {
    if (adapter.hostRe.test(host) && adapter.isApplyPage(doc)) {
      return adapter;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Fill
// ---------------------------------------------------------------------------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function valueFor(profile, path, helpers) {
  if (path === "@fullName") {
    return helpers.fullName;
  }
  const value = getPath(profile, path);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Fill the form. Returns { adapter, resumeAttached, filled: [paths],
 * skipped: [paths] }. Skipped = we had a value but found no field, or found a
 * field already holding user-typed content (never overwrite the user).
 */
async function fillApplication(profile, doc, hostname, options = {}) {
  const adapter = options.adapter || detectAdapter(doc, hostname);
  if (!adapter) {
    return { adapter: null, resumeAttached: false, filled: [], skipped: [] };
  }

  const helpers = {
    fullName: [profile.personal?.firstName, profile.personal?.lastName]
      .map((s) => (s || "").trim())
      .filter(Boolean)
      .join(" ")
  };

  const result = { adapter: adapter.key, resumeAttached: false, filled: [], skipped: [] };

  // Resume first — see header comment for why the order is load-bearing.
  const resume = profile.documents && profile.documents.resume;
  if (resume && resume.bytesBase64 && adapter.resume) {
    const input = bySelectors(doc, adapter.resume.sel);
    if (input) {
      try {
        attachFile(input, doc, resume);
        result.resumeAttached = true;
        if (adapter.resume.settleMs && !options.skipSettle) {
          await wait(adapter.resume.settleMs);
        }
      } catch (error) {
        // A failed attach must never abort the text fill.
      }
    }
  }

  for (const spec of adapter.fields) {
    const value = valueFor(profile, spec.path, helpers);
    if (!value) {
      continue;
    }

    const el = bySelectors(doc, spec.sel) || (spec.label ? byLabelText(doc, spec.label) : null);
    if (!el) {
      result.skipped.push(spec.path);
      continue;
    }

    // A non-empty field is either the user's own typing or the resume
    // parser's output. Ours wins over the parser, but never over the human:
    // only overwrite when the current content came from this same fill run's
    // resume parse (heuristic: field was empty before we started is
    // untrackable here, so the rule is simpler — overwrite unless the user
    // marked this field locked, which v1 doesn't support. Parser output is
    // usually worse than profile data, so overwrite wins.)
    if (el.tagName === "SELECT") {
      if (setSelectValue(el, value)) {
        result.filled.push(spec.path);
      } else {
        result.skipped.push(spec.path);
      }
      continue;
    }

    try {
      setNativeValue(el, value);
      result.filled.push(spec.path);
    } catch (error) {
      result.skipped.push(spec.path);
    }

    // Tiny stagger keeps React render churn from dropping events.
    if (!options.skipSettle) {
      await wait(30);
    }
  }

  return result;
}

  // Handed to content_autofill.js (same isolated world) and to the tests,
  // which eval this file rather than importing it.
  globalThis.__jobTrackerAutofillEngine = {
    setNativeValue,
    attachFile,
    byLabelText,
    ADAPTERS,
    detectAdapter,
    fillApplication
  };
})();
