/**
 * Detects application outcomes in email, entirely on the user's device.
 *
 * Why there is no Gmail API here. Every Gmail scope that can read a subject or
 * a sender -- readonly, metadata, modify -- is classified RESTRICTED by Google,
 * which compels an annual third-party CASA security assessment costing roughly
 * EUR 900-4,500 a year, forever, with no exemption for a solo developer selling
 * publicly. Reading the DOM of the inbox the user already has open needs none of
 * that, and is the same act as reading the job page they already opened.
 *
 * The price of that choice is a hard rule: email content is classified here, in
 * the page, and never leaves the device. Only a derived verdict -- "the row for
 * Acme looks like a rejection" -- is ever shown, and only the user can act on
 * it. Chrome Web Store's Limited Use policy binds DOM-read data even though
 * Google's API policy does not, and on-device processing is what keeps us
 * inside it.
 *
 * This module is deliberately pure: no DOM, no chrome APIs, no network. It is
 * the part worth testing.
 *
 * Classic script, not an ES module, for the same reasons as lib/autofill.js:
 * dynamic import would need this file exposed via web_accessible_resources,
 * breaks in Firefox MV3, and fails as a silent rejected promise. It is
 * registered ahead of content_gmail.js and hands its API over on a global.
 */

(() => {
  "use strict";

/** The statuses we are willing to infer, in order of how strong the signal is. */
const OUTCOME = {
  REJECTED: "Rejected",
  OFFER: "Offer",
  INTERVIEW: "Interview",
  TEST: "Test"
};

// Phrases are matched against subject + snippet, lowercased and accent-folded.
// English and German for now; both are cheap to extend.
//
// Ordering matters. "We would like to invite you to interview" and "unfortunately
// we are not moving forward" can both contain the word "interview", so rejection
// is evaluated first and wins.
const RULES = [
  {
    outcome: OUTCOME.REJECTED,
    // Strong, unambiguous rejection language. A generic "unfortunately" alone is
    // not enough -- newsletters and scheduling emails say it too.
    strong: [
      "we regret to inform",
      "not moving forward",
      "not move forward",
      "will not be moving forward",
      // normalize() turns apostrophes into spaces, so "won't" arrives as
      // "won t" — the phrase below is the normalized form, not a typo.
      "won t be moving forward",
      "sorry to share",
      "sorry to inform",
      "on this occasion",
      "unable to consider",
      "encourage you to reapply",
      // The long form on purpose: interview invites also close with "we wish
      // you all the best", but "in your future" is goodbye language.
      "wish you all the best in your future",
      "decided not to proceed",
      "not to proceed with your application",
      "unable to offer you",
      "not been selected",
      "were not selected",
      "not shortlisted",
      "other candidates",
      "another candidate",
      "pursue other candidates",
      "unsuccessful on this occasion",
      "your application was unsuccessful",
      "keep your details on file",
      "leider",
      "absage",
      "eine absage",
      "nicht beruecksichtigen",
      "nicht weiter beruecksichtigen",
      "nicht zu beruecksichtigen",
      "entschieden uns fuer einen anderen",
      "anderen bewerber",
      "haben uns gegen"
    ]
  },
  {
    outcome: OUTCOME.OFFER,
    strong: [
      "pleased to offer",
      "happy to offer",
      "delighted to offer",
      "we would like to offer you",
      "offer of employment",
      "job offer",
      "your offer letter",
      "freuen uns, ihnen anzubieten",
      "stellenangebot",
      "vertragsangebot",
      "zusage"
    ]
  },
  {
    outcome: OUTCOME.INTERVIEW,
    strong: [
      "invite you to an interview",
      "invite you to interview",
      "would like to invite you",
      "schedule an interview",
      "schedule a call",
      "next stage of the process",
      "next round",
      "meet the team",
      "phone screen",
      "einladung zum vorstellungsgespraech",
      "vorstellungsgespraech",
      "einladung zum gespraech",
      "kennenlernen",
      "wir wuerden sie gerne kennenlernen"
    ]
  },
  {
    outcome: OUTCOME.TEST,
    strong: [
      "coding challenge",
      "technical assessment",
      "online assessment",
      "take-home",
      "take home task",
      "complete this test",
      "aptitude test",
      "online-test",
      "testaufgabe",
      "arbeitsprobe",
      "eignungstest"
    ]
  }
];

/** Legal-entity noise that stops "Acme GmbH" matching "Acme". */
const COMPANY_SUFFIXES = [
  "gmbh",
  "mbh",
  "ag",
  "kg",
  "ohg",
  "se",
  "ug",
  "inc",
  "inc.",
  "llc",
  "ltd",
  "ltd.",
  "limited",
  "corp",
  "corp.",
  "corporation",
  "co",
  "co.",
  "company",
  "plc",
  "bv",
  "nv",
  "sa",
  "srl",
  "spa",
  "oy",
  "ab",
  "as",
  "group",
  "holding",
  "holdings",
  "international",
  "technologies",
  "technology"
];

/** Domains that host many employers, so their domain says nothing about who. */
const ATS_DOMAINS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "myworkday.com",
  "myworkdayjobs.com",
  "workday.com",
  "icims.com",
  "successfactors.com",
  "smartrecruiters.com",
  "workable.com",
  "recruitee.com",
  "personio.de",
  "personio.com",
  "teamtailor.com",
  "bamboohr.com",
  "jobvite.com",
  "taleo.net",
  "avature.net",
  "eightfold.ai",
  "phenompeople.com",
  "breezy.hr",
  "applytojob.com",
  "linkedin.com",
  "indeed.com",
  "notifications.google.com"
];

/** Lowercase, strip accents, collapse punctuation to spaces. */
function normalize(value) {
  return (
    String(value || "")
      .toLowerCase()
      // German transliteration first, and it must come first. Stripping the
      // umlaut would turn "Vorstellungsgespräch" into "gesprach", which matches
      // nothing -- Germans write it "gespraech" when they can't type the umlaut,
      // and so does our phrase list.
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      // Now flatten any remaining accents (é -> e) for other languages.
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9@.\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** "Acme GmbH" -> ["acme"]. Returns the meaningful tokens only. */
function companyTokens(company) {
  return normalize(company)
    .split(/[\s-]+/)
    .filter((token) => token.length >= 3 && !COMPANY_SUFFIXES.includes(token));
}

function domainOf(email) {
  const match = normalize(email).match(/@([a-z0-9.-]+)/);
  return match ? match[1] : "";
}

function isAtsDomain(domain) {
  return ATS_DOMAINS.some((ats) => domain === ats || domain.endsWith(`.${ats}`));
}

/**
 * Does this email plausibly concern this application?
 *
 * Two independent signals, either sufficient:
 *   - the sender's domain contains a company token (acme.com <- "Acme")
 *   - the subject or snippet names the company
 *
 * Mail from a shared ATS domain proves nothing about *which* employer, so for
 * those we require the name to appear in the text.
 */
function escapeRe(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word presence in normalized text. "acme" must not match "acmeta". */
function wordInText(token, haystack) {
  return new RegExp(`\\b${escapeRe(token)}\\b`).test(haystack);
}

// Words that appear inside company names without identifying the company.
// Legal suffixes are stripped by companyTokens; these are the geographic and
// generic fillers that remain. Requiring every word of "Google Germany GmbH"
// missed real rejections in the field — the mail just says "Google".
const COMPANY_GENERIC = new Set([
  "the", "deutschland", "germany", "german",
  "deutsche", "deutschen", "deutscher", "deutsches",
  "europe", "european", "europaeische", "europaeischen", "europaeischer",
  "global", "digital", "labs", "systems", "solutions", "software",
  "services", "consulting", "engineering", "ventures", "partners",
  "applied", "north", "south", "east", "west", "new"
]);

function matchesCompany(email, company) {
  const tokens = companyTokens(company);
  if (!tokens.length) {
    return false;
  }

  const domain = domainOf(email.from || "");
  const haystack = `${normalize(email.subject)} ${normalize(email.snippet)} ${normalize(email.fromName)}`;
  // Subject and sender name are short, human-curated fields. The snippet can
  // be 4000 chars of opened-message body, where any single common English
  // word is near-certain to appear — so the relaxed rules below only ever
  // consult the short fields, and the body can only satisfy the strict ones.
  const strong = `${normalize(email.subject)} ${normalize(email.fromName)}`;
  const subjectText = normalize(email.subject);

  const distinctive = tokens.filter((token) => !COMPANY_GENERIC.has(token));

  // Full name anywhere, word boundaries, generic words included. This was
  // the whole rule once; everything below only ADDS recall.
  if (tokens.every((token) => wordInText(token, haystack))) {
    return true;
  }

  // Two or more distinctive name-words together, anywhere: accidental joint
  // co-occurrence is unlikely even in a long body.
  if (distinctive.length >= 2 && distinctive.every((token) => wordInText(token, haystack))) {
    return true;
  }

  // A LONE distinctive word is weak evidence — "Deutsche Bank" must not
  // match every mail that mentions a bank. It counts only in the subject or
  // sender name, and only when long enough to not be everyday vocabulary:
  // "Google Germany GmbH" matches "Update from Google"; "bank", "work",
  // "face" never match alone.
  if (
    distinctive.length === 1 &&
    distinctive[0].length >= 5 &&
    wordInText(distinctive[0], strong)
  ) {
    return true;
  }

  // Multi-word names abbreviated to their leading word, subject only:
  // "Siemens Energy" matches "Your Siemens application". Not the sender name
  // — recruiters called Robert must not light up "Robert Half".
  if (
    distinctive.length >= 2 &&
    distinctive[0].length >= 6 &&
    wordInText(distinctive[0], subjectText)
  ) {
    return true;
  }

  if (!domain || isAtsDomain(domain)) {
    return false;
  }

  return (distinctive.length ? distinctive : tokens).some((token) =>
    domainLabels(domain).includes(token)
  );
}

/**
 * The name-bearing labels of a host. "jobs.acme.com" -> ["jobs", "acme"], and
 * "acme.co.uk" -> ["acme"]. Dropping only the public suffix matters: a greedy
 * strip of everything after the first dot turns "jobs.acme.com" into "jobs",
 * and then "Acme" never matches its own careers subdomain.
 */
function domainLabels(domain) {
  const labels = domain.split(".").filter(Boolean);
  if (labels.length < 2) {
    return labels;
  }

  labels.pop(); // the TLD

  // Handle the common two-part suffixes (.co.uk, .com.au, .co.jp).
  const last = labels[labels.length - 1];
  if (labels.length > 1 && ["co", "com", "org", "net", "ac", "gov"].includes(last)) {
    labels.pop();
  }

  return labels.flatMap((label) => label.split("-"));
}

/**
 * Classify an email into an outcome, or null.
 * `email` is { from, fromName, subject, snippet } -- never a body. We do not
 * need the body, and not reading it is a feature.
 */
function classify(email) {
  const text = `${normalize(email.subject)} ${normalize(email.snippet)}`;
  if (!text.trim()) {
    return null;
  }

  for (const rule of RULES) {
    if (rule.strong.some((phrase) => text.includes(phrase))) {
      return rule.outcome;
    }
  }
  return null;
}

/**
 * Given one email and the applications the user is tracking, return the single
 * best suggestion, or null. Never returns more than one -- a prompt the user has
 * to disambiguate is a prompt they will dismiss.
 *
 * `applications` is [{ company, title, savedAt, status }].
 */
function suggestUpdate(email, applications) {
  const outcome = classify(email);
  if (!outcome) {
    return null;
  }

  const candidates = (applications || [])
    .filter((app) => app && app.company)
    .filter((app) => app.status !== outcome)
    // Terminal states are terminal. Do not "helpfully" reopen a rejection.
    .filter((app) => app.status !== OUTCOME.REJECTED && app.status !== OUTCOME.OFFER)
    .filter((app) => matchesCompany(email, app.company));

  if (!candidates.length) {
    return null;
  }

  // Most recently saved application wins: if you applied to Acme twice, the
  // email almost certainly concerns the one you sent last.
  candidates.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const application = candidates[0];

  return {
    outcome,
    company: application.company,
    title: application.title || "",
    applicationId: application.id || "",
    // Carried only so the UI can say "from: recruiting@acme.com". Never sent
    // anywhere, never stored.
    from: email.from || ""
  };
}

/**
 * Gmail search queries for the bulk "scan my inbox" feature.
 *
 * Deliberately BROAD single words (unfortunately, regret, leider), not exact
 * phrases. Gmail matches these in the full message body — which we never see;
 * a row only shows us subject + a ~90-char snippet. So the search itself is
 * the body-level evidence ("this mail contains rejection language"), and each
 * query carries the outcome that evidence implies. Precision comes from
 * matching the row against the applications the user actually tracked, not
 * from re-classifying a snippet that often doesn't contain the phrase.
 *
 * The first version got this wrong twice over: exact phrases missed most
 * rejections at the search stage, and the snippet re-classification threw
 * away most of what search did find.
 *
 * newer_than:6m bounds the scan to a plausible job-search window.
 */
function buildScanQueries() {
  return [
    {
      // English and German in one pass: the user reviews one result list, not
      // two, and Gmail handles the OR chain fine.
      q: "(unfortunately OR regret OR regrettably OR sorry OR \"not been selected\" OR \"other candidates\" OR \"on this occasion\" OR \"unable to consider\" OR \"wish you all the best\" OR leider OR Absage OR bedauern OR \"nicht berücksichtigen\" OR \"anderen Bewerber\") newer_than:6m",
      outcome: OUTCOME.REJECTED,
      label: "rejection language"
    },
    {
      q: "(\"pleased to offer\" OR \"offer letter\" OR \"offer of employment\" OR Zusage OR Vertragsangebot) newer_than:6m",
      outcome: OUTCOME.OFFER,
      label: "offer language"
    }
  ];
}

// Words in a job title that identify nothing by themselves. Seniority noise
// and the m/w/d gender marker German postings carry.
const TITLE_STOPWORDS = new Set([
  "senior", "junior", "lead", "staff", "principal", "intern", "working",
  "student", "the", "and", "for", "with"
]);

/** Does any identifying word of the tracked job title appear in the text? */
function titleMatches(title, haystack) {
  const tokens = normalize(title || "")
    .split(/[\s-]+/)
    .filter((t) => t.length >= 4 && !TITLE_STOPWORDS.has(t));
  return tokens.some((t) => wordInText(t, haystack));
}

/**
 * All open applications this email could plausibly concern — powers the inline
 * badges in scan mode. No verdict is produced here at all: rejection language
 * sits in message bodies we never read, so guessing outcomes from up here is
 * exactly what produced misses and false positives. The extension's actual
 * knowledge is the LOOKUP — "you applied to this company, at these positions"
 * — and the human, who can see the whole email, makes the call.
 *
 * Company match is the gate (word-boundary, ATS-domain aware). When the row's
 * visible text names one of the tracked job titles, only the named ones come
 * back; otherwise every open application at that company does, newest first,
 * and the user picks.
 */
function matchApplications(email, applications) {
  const haystack = `${normalize(email.subject)} ${normalize(email.snippet)}`;

  const open = (applications || [])
    .filter((app) => app && app.company && app.id)
    .filter((app) => app.status !== OUTCOME.REJECTED && app.status !== OUTCOME.OFFER)
    .filter((app) => matchesCompany(email, app.company));

  if (!open.length) {
    return [];
  }

  const titled = open.filter((app) => titleMatches(app.title, haystack));
  const chosen = titled.length ? titled : open;
  return [...chosen].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

  globalThis.__jobTrackerMailScan = {
    OUTCOME,
    normalize,
    companyTokens,
    matchesCompany,
    classify,
    suggestUpdate,
    matchApplications,
    buildScanQueries
  };
})();
