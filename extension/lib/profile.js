/**
 * The autofill profile: everything needed to fill a job application, stored in
 * chrome.storage.local and nowhere else. No account, no sync, no server — the
 * privacy stance the product sells, applied to its biggest feature. Competitors
 * require a logged-in account for autofill; we deliberately do not.
 *
 * Deliberate omission: no EEO/demographics section (gender, ethnicity, veteran,
 * disability). Those questions are legally sensitive, vary by jurisdiction, and
 * auto-answering them on someone's behalf is a mistake waiting to happen. The
 * user answers those by hand.
 */

import { STORAGE_KEYS } from "./config.js";

// Resume PDFs are typically 100-500 KB. Base64 inflates by ~33%; 8 MB of raw
// file keeps the stored profile safely inside quota even without accounting
// tricks (the manifest requests unlimitedStorage regardless).
export const MAX_RESUME_BYTES = 8 * 1024 * 1024;

export function emptyProfile() {
  return {
    version: 1,
    personal: {
      firstName: "",
      lastName: "",
      email: "",
      // E.164 plus ISO country so intl-tel-input widgets infer the flag.
      phone: { e164: "", countryIso2: "" },
      location: { city: "", country: "" },
      currentCompany: "",
      currentTitle: "",
      salaryExpectation: "",
      availableFrom: ""
    },
    links: {
      linkedin: "",
      github: "",
      portfolio: "",
      website: "",
      twitter: ""
    },
    work: [
      // { title, company, startYear, startMonth, endYear, endMonth, current, description }
    ],
    education: [
      // { school, degree, field, endYear }
    ],
    documents: {
      // { fileName, mimeType, bytesBase64, updatedAt }
      resume: null,
      coverLetterText: ""
    },
    // Stored now, consumed by a later engine version: normalized-label ->
    // canned answer for recurring custom questions.
    answers: []
  };
}

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

/** Load the profile, merged over defaults so new fields never read undefined. */
export async function getProfile() {
  const data = await storageGet([STORAGE_KEYS.autofillProfile]);
  const stored = data[STORAGE_KEYS.autofillProfile];
  const base = emptyProfile();
  if (!stored || typeof stored !== "object") {
    return base;
  }
  return {
    ...base,
    ...stored,
    personal: { ...base.personal, ...(stored.personal || {}) },
    links: { ...base.links, ...(stored.links || {}) },
    documents: { ...base.documents, ...(stored.documents || {}) },
    work: Array.isArray(stored.work) ? stored.work : [],
    education: Array.isArray(stored.education) ? stored.education : [],
    answers: Array.isArray(stored.answers) ? stored.answers : []
  };
}

export async function saveProfile(profile) {
  await storageSet({ [STORAGE_KEYS.autofillProfile]: profile });
}

/**
 * Lever and Ashby want one full-name field; Greenhouse, Workable and Personio
 * want it split. Derive the joined form — never split a stored full name
 * heuristically, that guess breaks on most non-Western names.
 */
export function fullName(profile) {
  const p = profile.personal || {};
  return [p.firstName, p.lastName].map((s) => (s || "").trim()).filter(Boolean).join(" ");
}

/** Is there enough here for a fill to be worth offering? */
export function isProfileUsable(profile) {
  const p = profile.personal || {};
  return Boolean((p.email || "").trim() || (profile.documents && profile.documents.resume));
}

/** Rough completeness for the editor's progress hint. */
export function profileCompleteness(profile) {
  const p = profile.personal || {};
  const checks = [
    p.firstName,
    p.lastName,
    p.email,
    p.phone && p.phone.e164,
    p.location && p.location.city,
    profile.links && profile.links.linkedin,
    profile.documents && profile.documents.resume,
    profile.work && profile.work.length > 0
  ];
  const done = checks.filter(Boolean).length;
  return Math.round((done / checks.length) * 100);
}
