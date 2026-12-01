/**
 * Autofill engine tests. Fixture forms mirror the field markup captured from
 * live applications (July 2026): Greenhouse ids, Lever names, Ashby system
 * fields, Workable data-ui, Personio names.
 */

import { JSDOM } from "jsdom";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// lib/autofill.js is a classic content script, not a module — eval it into
// each jsdom window exactly as Chrome does, and read the API off the global.
// This also means the engine sees that window's HTMLInputElement/Event/File
// natively, instead of the test hand-wiring globals.
const ENGINE_SRC = readFileSync(path.join(EXT, "lib/autofill.js"), "utf8");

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

// Engine instance for the current test document, set by docFor().
let engine = null;

const PROFILE = {
  personal: {
    firstName: "Ada",
    lastName: "Lovelace",
    email: "ada@example.com",
    phone: { e164: "+4915112345678", countryIso2: "de" },
    location: { city: "Berlin", country: "Germany" },
    currentCompany: "Analytical Engines GmbH",
    currentTitle: "Engineer",
    salaryExpectation: "€70,000",
    availableFrom: "2026-09-01"
  },
  links: {
    linkedin: "https://linkedin.com/in/ada",
    github: "https://github.com/ada",
    portfolio: "https://ada.dev",
    website: "",
    twitter: ""
  },
  work: [],
  education: [],
  documents: {
    resume: {
      fileName: "ada.pdf",
      mimeType: "application/pdf",
      bytesBase64: Buffer.from("%PDF-1.4 fake").toString("base64"),
      updatedAt: ""
    },
    coverLetterText: "Dear team, I build engines."
  },
  answers: []
};

function docFor(html, host) {
  const dom = new JSDOM(html, { url: `https://${host}/apply`, runScripts: "outside-only" });
  // jsdom has no atob on the window in some versions; the engine needs it to
  // rebuild the resume bytes.
  if (typeof dom.window.atob !== "function") {
    dom.window.atob = (s) => Buffer.from(s, "base64").toString("binary");
  }
  dom.window.eval(ENGINE_SRC);
  engine = dom.window.__jobTrackerAutofillEngine;
  if (!engine) {
    throw new Error("engine did not attach to the window global");
  }
  return dom.window.document;
}

// ---------------------------------------------------------------- Greenhouse
console.log("\n--- greenhouse ---");
{
  const doc = docFor(
    `<form id="application_form">
      <input id="first_name" autocomplete="given-name" />
      <input id="last_name" autocomplete="family-name" />
      <input id="email" />
      <input id="phone" type="tel" />
      <label for="question_123">LinkedIn Profile</label><input id="question_123" />
      <input id="resume" type="file" />
    </form>`,
    "job-boards.greenhouse.io"
  );

  const events = [];
  doc.getElementById("first_name").addEventListener("input", () => events.push("input"));

  const adapter = engine.detectAdapter(doc, "job-boards.greenhouse.io");
  check("detects greenhouse", adapter && adapter.key === "greenhouse");

  const result = await engine.fillApplication(PROFILE, doc, "job-boards.greenhouse.io", { skipSettle: true });
  check("first name", doc.getElementById("first_name").value === "Ada");
  check("last name", doc.getElementById("last_name").value === "Lovelace");
  check("email", doc.getElementById("email").value === "ada@example.com");
  check("phone e164", doc.getElementById("phone").value === "+4915112345678");
  check("linkedin via label fallback", doc.getElementById("question_123").value === "https://linkedin.com/in/ada");
  check("input event dispatched", events.includes("input"));
  check("resume attached", result.resumeAttached === true);
  check("resume file landed", doc.getElementById("resume").files && doc.getElementById("resume").files[0].name === "ada.pdf");
}

// ---------------------------------------------------------------- Lever
console.log("\n--- lever ---");
{
  const doc = docFor(
    `<form id="application-form">
      <input name="name" />
      <input name="email" />
      <input name="phone" />
      <input name="org" />
      <input id="location-input" name="location" />
      <input name="urls[LinkedIn]" />
      <input name="urls[GitHub]" />
      <input name="urls[Portfolio]" />
      <textarea name="comments"></textarea>
      <input id="resume-upload-input" name="resume" type="file" />
    </form>`,
    "jobs.lever.co"
  );

  const result = await engine.fillApplication(PROFILE, doc, "jobs.lever.co", { skipSettle: true });
  check("full name derived (never split)", doc.querySelector("input[name='name']").value === "Ada Lovelace");
  check("org gets current company", doc.querySelector("input[name='org']").value === "Analytical Engines GmbH");
  check("location city", doc.getElementById("location-input").value === "Berlin");
  check("urls[LinkedIn]", doc.querySelector("input[name='urls[LinkedIn]']").value === "https://linkedin.com/in/ada");
  check("urls[GitHub]", doc.querySelector("input[name='urls[GitHub]']").value === "https://github.com/ada");
  check("comments gets cover letter", doc.querySelector("textarea[name='comments']").value === "Dear team, I build engines.");
  check("resume attached", result.resumeAttached === true);
}

// ---------------------------------------------------------------- Ashby
console.log("\n--- ashby ---");
{
  const doc = docFor(
    `<div>
      <input id="_systemfield_name" />
      <input id="_systemfield_email" />
      <div class="_fieldEntry_1e3gg_28"><label>Phone Number</label><input type="text" /></div>
      <div class="_fieldEntry_1e3gg_28"><label>LinkedIn URL</label><input type="text" /></div>
      <input id="_systemfield_resume" type="file" />
    </div>`,
    "jobs.ashbyhq.com"
  );

  const result = await engine.fillApplication(PROFILE, doc, "jobs.ashbyhq.com", { skipSettle: true });
  check("legal name full", doc.getElementById("_systemfield_name").value === "Ada Lovelace");
  check("email", doc.getElementById("_systemfield_email").value === "ada@example.com");
  const boxes = doc.querySelectorAll("div[class*='_fieldEntry'] input");
  check("phone via container label", boxes[0].value === "+4915112345678");
  check("linkedin via container label", boxes[1].value === "https://linkedin.com/in/ada");
  check("resume attached", result.resumeAttached === true);
}

// ---------------------------------------------------------------- Workable
console.log("\n--- workable ---");
{
  const doc = docFor(
    `<form>
      <input id="firstname" />
      <input id="lastname" />
      <input id="email" name="email" />
      <input name="phone" />
      <textarea id="cover_letter"></textarea>
      <div data-ui="resume"><input type="file" /></div>
    </form>`,
    "apply.workable.com"
  );

  const result = await engine.fillApplication(PROFILE, doc, "apply.workable.com", { skipSettle: true });
  check("first name", doc.getElementById("firstname").value === "Ada");
  check("last name", doc.getElementById("lastname").value === "Lovelace");
  check("cover letter", doc.getElementById("cover_letter").value === "Dear team, I build engines.");
  check("resume via data-ui", result.resumeAttached === true);
}

// ---------------------------------------------------------------- Personio
console.log("\n--- personio ---");
{
  const doc = docFor(
    `<form>
      <input id="field-first_name" name="first_name" />
      <input id="field-last_name" name="last_name" />
      <input id="field-email" name="email" />
      <input id="field-phone" name="phone" />
      <input name="salary_expectations" />
      <input name="available_from" />
      <input id="doc-input-cv" name="documents.cv" type="file" />
    </form>`,
    "acme.jobs.personio.de"
  );

  const result = await engine.fillApplication(PROFILE, doc, "acme.jobs.personio.de", { skipSettle: true });
  check("first name", doc.getElementById("field-first_name").value === "Ada");
  check("salary", doc.querySelector("input[name='salary_expectations']").value === "€70,000");
  check("available from", doc.querySelector("input[name='available_from']").value === "2026-09-01");
  check("cv slot gets resume", result.resumeAttached === true);
}

// ---------------------------------------------------------------- guards
console.log("\n--- guards ---");
{
  const doc = docFor(`<div><h1>Just a posting, no form</h1></div>`, "jobs.lever.co");
  const adapter = engine.detectAdapter(doc, "jobs.lever.co");
  check("no form -> no adapter", adapter === null);

  const result = await engine.fillApplication(PROFILE, doc, "jobs.lever.co", { skipSettle: true });
  check("no adapter -> empty result", result.adapter === null && result.filled.length === 0);

  const gh = docFor(`<form id="application_form"><input id="email" /></form>`, "job-boards.greenhouse.io");
  const emptyProfileResult = await engine.fillApplication(
    { personal: {}, links: {}, documents: {} },
    gh,
    "job-boards.greenhouse.io",
    { skipSettle: true }
  );
  check("empty profile fills nothing", emptyProfileResult.filled.length === 0);

  const select = docFor(
    `<form id="application_form"><input id="first_name" />
     <label for="country">Country</label>
     <select id="country"><option value="">--</option><option value="DE">Germany</option></select></form>`,
    "job-boards.greenhouse.io"
  );
  await engine.fillApplication(PROFILE, select, "job-boards.greenhouse.io", { skipSettle: true });
  check("native select matched by option text", select.getElementById("country").value === "DE");

  // The engine must never touch a submit control.
  const submitDoc = docFor(
    `<form id="application_form"><input id="first_name" /><button type="submit" id="s">Submit</button></form>`,
    "job-boards.greenhouse.io"
  );
  let submitted = false;
  submitDoc.getElementById("s").addEventListener("click", () => (submitted = true));
  submitDoc.querySelector("form").addEventListener("submit", () => (submitted = true));
  await engine.fillApplication(PROFILE, submitDoc, "job-boards.greenhouse.io", { skipSettle: true });
  check("never submits", submitted === false);
}

// ---------------------------------------------------------------- wiring
// The v1 autofill shipped doing nothing because the engine never reached the
// content script. These assertions pin the loading contract itself, which is
// invisible to every behavioural test above.
console.log("\n--- manifest wiring ---");
{
  const manifest = JSON.parse(readFileSync(path.join(EXT, "manifest.json"), "utf8"));

  const { FEATURES } = await import(pathToFileURL(path.join(EXT, "lib/config.js")).href);
  const autofillBlock = manifest.content_scripts.find((b) =>
    b.js.includes("content_autofill.js")
  );
  if (FEATURES.autofill) {
    check("autofill content script block exists", Boolean(autofillBlock));
    check(
      "engine is listed BEFORE its consumer",
      autofillBlock &&
        autofillBlock.js.indexOf("lib/autofill.js") === 0 &&
        autofillBlock.js.indexOf("content_autofill.js") === 1,
      JSON.stringify(autofillBlock && autofillBlock.js)
    );
  } else {
    check("autofill off: no autofill content script in manifest", !autofillBlock);
    check("autofill off: no options page in manifest", !manifest.options_ui && !manifest.options_page);
  }
  if (!FEATURES.mailScan) {
    check(
      "mail scan off: no mail.google.com permission in manifest",
      !JSON.stringify(manifest).includes("mail.google.com")
    );
  }

  // Dynamic import works in Chrome but needs a web_accessible_resources entry,
  // breaks in Firefox MV3, and fails as a silent rejected promise. Neither
  // content script may depend on it.
  const autofillSrc = readFileSync(path.join(EXT, "content_autofill.js"), "utf8");
  const gmailSrc = readFileSync(path.join(EXT, "content_gmail.js"), "utf8");
  check("content_autofill.js does not dynamically import", !/await\s+import\s*\(/.test(autofillSrc));
  check("content_gmail.js does not dynamically import", !/await\s+import\s*\(/.test(gmailSrc));

  // Engines must publish on the shared isolated-world global.
  check("autofill engine publishes a global", /globalThis\.__jobTrackerAutofillEngine\s*=/.test(ENGINE_SRC));
  const mailSrc = readFileSync(path.join(EXT, "lib/mail-scan.js"), "utf8");
  check("mail-scan publishes a global", /globalThis\.__jobTrackerMailScan\s*=/.test(mailSrc));
  check("mail-scan has no ESM exports left", !/^export /m.test(mailSrc));

  // The Gmail pair is registered at runtime, so its order lives in code.
  const bgSrc = readFileSync(path.join(EXT, "lib/mailscan-background.js"), "utf8");
  const jsList = bgSrc.match(/js:\s*\[([^\]]*)\]/);
  check(
    "gmail registration lists mail-scan before content_gmail",
    Boolean(jsList) &&
      jsList[1].indexOf("lib/mail-scan.js") < jsList[1].indexOf("content_gmail.js"),
    jsList && jsList[1]
  );

  // Files loaded as content scripts must not be web-accessible — that exposes
  // them to every script on the page and makes the extension fingerprintable.
  const war = JSON.stringify(manifest.web_accessible_resources || []);
  check("engine files are not web-accessible", !war.includes("lib/autofill.js") && !war.includes("lib/mail-scan.js"), war);
}

console.log(`\n${pass} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
