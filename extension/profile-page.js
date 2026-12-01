/**
 * Autofill profile editor (options page).
 *
 * Plain form in, plain object out. The only mild complexity is the resume
 * file, which is stored as base64 inside the profile so the fill engine can
 * rebuild a File without ever touching a server.
 */

import { getProfile, saveProfile, emptyProfile, profileCompleteness, MAX_RESUME_BYTES } from "./lib/profile.js";

const el = (id) => document.getElementById(id);

let resume = null; // { fileName, mimeType, bytesBase64, updatedAt } | null

// ---------------------------------------------------------------------------
// Repeaters (work history, education)
// ---------------------------------------------------------------------------

function textInput(labelText, value, cls) {
  const label = document.createElement("label");
  const span = document.createElement("span");
  span.textContent = labelText;
  const input = document.createElement("input");
  input.type = "text";
  input.value = value || "";
  input.className = cls;
  label.append(span, input);
  return label;
}

function entryShell(onRemove) {
  const box = document.createElement("div");
  box.className = "entry";
  const grid = document.createElement("div");
  grid.className = "grid";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "danger";
  remove.textContent = "Remove";
  remove.addEventListener("click", onRemove);
  box.append(grid, remove);
  return { box, grid };
}

function addWorkEntry(list, item = {}) {
  const { box, grid } = entryShell(() => box.remove());
  grid.append(
    textInput("Job title", item.title, "w-title"),
    textInput("Company", item.company, "w-company"),
    textInput("From (YYYY-MM)", item.start, "w-start"),
    textInput("To (YYYY-MM, empty = current)", item.end, "w-end")
  );
  const desc = document.createElement("label");
  desc.className = "full";
  const span = document.createElement("span");
  span.textContent = "Description (optional)";
  const ta = document.createElement("textarea");
  ta.rows = 3;
  ta.value = item.description || "";
  ta.className = "w-desc";
  desc.append(span, ta);
  grid.append(desc);
  list.append(box);
}

function addEduEntry(list, item = {}) {
  const { box, grid } = entryShell(() => box.remove());
  grid.append(
    textInput("School", item.school, "e-school"),
    textInput("Degree", item.degree, "e-degree"),
    textInput("Field of study", item.field, "e-field"),
    textInput("Graduation year", item.endYear, "e-year")
  );
  list.append(box);
}

function readWorkEntries() {
  return Array.from(el("work-list").querySelectorAll(".entry"))
    .map((box) => ({
      title: box.querySelector(".w-title").value.trim(),
      company: box.querySelector(".w-company").value.trim(),
      start: box.querySelector(".w-start").value.trim(),
      end: box.querySelector(".w-end").value.trim(),
      current: !box.querySelector(".w-end").value.trim(),
      description: box.querySelector(".w-desc").value.trim()
    }))
    .filter((w) => w.title || w.company);
}

function readEduEntries() {
  return Array.from(el("edu-list").querySelectorAll(".entry"))
    .map((box) => ({
      school: box.querySelector(".e-school").value.trim(),
      degree: box.querySelector(".e-degree").value.trim(),
      field: box.querySelector(".e-field").value.trim(),
      endYear: box.querySelector(".e-year").value.trim()
    }))
    .filter((e) => e.school);
}

// ---------------------------------------------------------------------------
// Resume
// ---------------------------------------------------------------------------

function showResume() {
  el("resume-name").textContent = resume
    ? `${resume.fileName} (${Math.round(atob(resume.bytesBase64).length / 1024)} KB)`
    : "No resume uploaded";
  el("resume-remove").hidden = !resume;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function onResumePicked(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) {
    return;
  }
  if (file.size > MAX_RESUME_BYTES) {
    el("status").textContent = "Resume too large — keep it under 8 MB.";
    return;
  }
  resume = {
    fileName: file.name,
    mimeType: file.type || "application/pdf",
    bytesBase64: await fileToBase64(file),
    updatedAt: new Date().toISOString()
  };
  showResume();
}

// ---------------------------------------------------------------------------
// Load / save
// ---------------------------------------------------------------------------

function collect() {
  const profile = emptyProfile();
  profile.personal = {
    firstName: el("firstName").value.trim(),
    lastName: el("lastName").value.trim(),
    email: el("email").value.trim(),
    phone: { e164: el("phone").value.trim(), countryIso2: "" },
    location: { city: el("city").value.trim(), country: el("country").value.trim() },
    currentCompany: el("currentCompany").value.trim(),
    currentTitle: el("currentTitle").value.trim(),
    salaryExpectation: el("salaryExpectation").value.trim(),
    availableFrom: el("availableFrom").value.trim()
  };
  profile.links = {
    linkedin: el("linkedin").value.trim(),
    github: el("github").value.trim(),
    portfolio: el("portfolio").value.trim(),
    website: el("website").value.trim(),
    twitter: ""
  };
  profile.documents.resume = resume;
  profile.documents.coverLetterText = el("coverLetterText").value.trim();
  profile.work = readWorkEntries();
  profile.education = readEduEntries();
  return profile;
}

function populate(profile) {
  const p = profile.personal;
  el("firstName").value = p.firstName || "";
  el("lastName").value = p.lastName || "";
  el("email").value = p.email || "";
  el("phone").value = (p.phone && p.phone.e164) || "";
  el("city").value = (p.location && p.location.city) || "";
  el("country").value = (p.location && p.location.country) || "";
  el("currentCompany").value = p.currentCompany || "";
  el("currentTitle").value = p.currentTitle || "";
  el("salaryExpectation").value = p.salaryExpectation || "";
  el("availableFrom").value = p.availableFrom || "";

  el("linkedin").value = profile.links.linkedin || "";
  el("github").value = profile.links.github || "";
  el("portfolio").value = profile.links.portfolio || "";
  el("website").value = profile.links.website || "";

  el("coverLetterText").value = profile.documents.coverLetterText || "";
  resume = profile.documents.resume || null;
  showResume();

  (profile.work || []).forEach((item) => addWorkEntry(el("work-list"), item));
  (profile.education || []).forEach((item) => addEduEntry(el("edu-list"), item));

  el("meter").textContent = `${profileCompleteness(profile)}% complete`;
}

async function save() {
  const profile = collect();
  await saveProfile(profile);
  el("status").textContent = "Saved.";
  el("meter").textContent = `${profileCompleteness(profile)}% complete`;
  setTimeout(() => (el("status").textContent = ""), 2500);
}

document.addEventListener("DOMContentLoaded", async () => {
  el("resume-pick").addEventListener("click", () => el("resume-file").click());
  el("resume-file").addEventListener("change", onResumePicked);
  el("resume-remove").addEventListener("click", () => {
    resume = null;
    el("resume-file").value = "";
    showResume();
  });
  el("work-add").addEventListener("click", () => addWorkEntry(el("work-list")));
  el("edu-add").addEventListener("click", () => addEduEntry(el("edu-list")));
  el("save").addEventListener("click", save);

  populate(await getProfile());
});
