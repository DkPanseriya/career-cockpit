/**
 * Extraction tests for content_script.js.
 *
 * The extractor is an IIFE, not a module, so it can't be imported — it gets
 * eval'd into a jsdom page the same way Chrome injects it, and driven through
 * the real `window.__applicationTracker.extract()` entry point.
 *
 * These pages carry ONLY a <title>, so the meta layer's title parsing is the
 * only possible source of a company. That is deliberate: it pins the parser
 * that produced the "Jobs at …" bug.
 */

import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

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

/** Run the real extractor over a minimal page and return its result. */
async function extract(html, url) {
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true });
  const { window } = dom;
  window.chrome = {
    runtime: { onMessage: { addListener: () => {} }, sendMessage: () => {} },
    storage: { local: { get: (keys, cb) => cb({}) } }
  };
  // Extraction must never hit the network. Booby-trap it.
  window.fetch = () => {
    throw new Error("extraction attempted a network call");
  };
  dom.window.eval(SRC);
  return window.__applicationTracker.extract();
}

const titlePage = (title) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>x</h1></body></html>`;

console.log("\n--- company parsed from document title ---");

// [title, expected company]. "" means: refuse to guess, so a better source wins.
const CASES = [
  // Personio titles the page "<Role> | Jobs at <Company>" (English) or
  // "… | Jobs bei <Company>" (German). The prefix must not survive.
  ["Mobile Engineer (React Native) | Jobs bei Parqet Fintech GmbH", "Parqet Fintech GmbH"],
  ["Software Engineer | Jobs at Assaia", "Assaia"],
  ["Software Engineer | Jobs at Assaia - Personio", "Assaia"],
  ["Nurse | Careers at St Mary's", "St Mary's"],
  ["Engineer | Stellenangebote bei Bosch", "Bosch"],

  // Three segments, and the board left the employer blank. Better to return
  // nothing than the middle segment.
  ["Senior Software Engineer (m/w/d) | Fullstack für SaaS-Produkte | Jobs bei ", ""],

  // The board's own name is not the employer.
  ["Software Engineer | Acme | LinkedIn", "Acme"],
  ["Driver | Acme GmbH - Careers", "Acme GmbH"],

  // Hyphens are part of real company names — never split on them.
  ["Software Engineer - Mercedes-Benz", "Mercedes-Benz"],

  // Existing special-cased formats must keep working.
  ["Job Application for Data Analyst at Stripe", "Stripe"],
  ["Acme Corp hiring Software Engineer in Berlin", "Acme Corp"]
];

for (const [title, want] of CASES) {
  const job = await extract(titlePage(title), "https://example-co.example.com/job/1");
  const got = job.company || "";
  // On a generic host with no company in the title, the subdomain fallback may
  // supply one; either that or empty is an acceptable "didn't guess" outcome.
  const ok = want === "" ? got === "" || got === "Example-co" : got === want;
  check(title.slice(0, 58), ok, `want ${JSON.stringify(want)} got ${JSON.stringify(got)}`);
}

console.log(`\n${pass} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
