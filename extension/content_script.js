(() => {
  "use strict";

  // Distinct from the private Notion-only build's names: both can be installed.
  if (window.__applicationTrackerLoaded) {
    return;
  }
  window.__applicationTrackerLoaded = true;

  const IS_TOP_FRAME = (() => {
    try {
      return window.top === window;
    } catch (error) {
      return false;
    }
  })();

  const FLOATING_BUTTON_ID = "application-tracker-capture-button";

  // ---------------------------------------------------------------------
  // Generic text utilities
  // ---------------------------------------------------------------------

  function cleanText(value) {
    if (!value) {
      return "";
    }
    return String(value).replace(/\s+/g, " ").trim();
  }

  function normalizeWhitespace(value) {
    return cleanText(value);
  }

  function waitFor(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function stripHtml(html) {
    if (!html) {
      return "";
    }
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      return cleanText(doc.body ? doc.body.textContent : "");
    } catch (error) {
      return cleanText(html.replace(/<[^>]*>/g, " "));
    }
  }

  function decodeEntities(value) {
    if (!value || value.indexOf("&") === -1) {
      return value || "";
    }
    try {
      const doc = new DOMParser().parseFromString(value, "text/html");
      return doc.body ? doc.body.textContent || "" : value;
    } catch (error) {
      return value;
    }
  }

  function textFromSelectors(selectors, root = document) {
    for (const selector of selectors) {
      let element = null;
      try {
        element = root.querySelector(selector);
      } catch (error) {
        continue;
      }
      if (element) {
        // Schema.org microdata often puts itemprop on a <meta content="...">
        // (e.g. hiringOrganization), which has no rendered text at all.
        if (element.tagName === "META") {
          const content = cleanText(element.getAttribute("content"));
          if (content) {
            return content;
          }
          continue;
        }
        const text = cleanText(element.innerText || element.textContent);
        if (text) {
          return text;
        }
      }
    }
    return "";
  }

  function htmlFromSelectors(selectors, root = document) {
    for (const selector of selectors) {
      let element = null;
      try {
        element = root.querySelector(selector);
      } catch (error) {
        continue;
      }
      if (element && element.innerHTML) {
        const html = element.innerHTML.trim();
        if (html && stripHtml(html).length > 0) {
          return html;
        }
      }
    }
    return "";
  }

  function textListFromSelector(selector, limit = 3, root = document) {
    let nodes = [];
    try {
      nodes = Array.from(root.querySelectorAll(selector));
    } catch (error) {
      return "";
    }
    const seen = new Set();
    const parts = [];
    for (const node of nodes) {
      const text = normalizeLocationText(node.innerText || node.textContent);
      const key = text.toLowerCase();
      if (text && !seen.has(key)) {
        seen.add(key);
        parts.push(text);
      }
      if (parts.length >= limit) {
        break;
      }
    }
    return parts.join("; ");
  }

  function metaContent(property) {
    const element = document.querySelector(`meta[property='${property}']`);
    return element ? cleanText(element.getAttribute("content")) : "";
  }

  function metaNameContent(name) {
    const element = document.querySelector(`meta[name='${name}']`);
    return element ? cleanText(element.getAttribute("content")) : "";
  }

  // ---------------------------------------------------------------------
  // Location helpers
  // ---------------------------------------------------------------------

  function normalizeLocationText(value) {
    if (!value) {
      return "";
    }

    let text = cleanText(value);
    text = text.replace(/^locations?\s*[:\s]/i, "");
    text = text.replace(/^location\b/i, "");
    text = text.replace(/\([^)]*\)/g, " ");
    text = text.replace(/\s+-\s+.*$/g, " ");
    text = text.split(/[·•|]/)[0] || "";
    text = text.split(",")[0] || "";
    text = text.replace(/\bGreater\b/gi, " ");
    text = text.replace(/\bMetropolitan\b/gi, " ");
    text = text.replace(/\bArea\b/gi, " ");
    text = cleanText(text);

    if (!text) {
      return "";
    }

    if (/^(remote|hybrid|work from home|home office|virtual)$/i.test(text)) {
      return "Remote";
    }

    if (text.length > 60) {
      return "";
    }

    return text;
  }

  function joinLocations(parts, limit = 3) {
    const seen = new Set();
    const out = [];
    for (const part of parts) {
      const text = cleanText(part);
      const key = text.toLowerCase();
      if (text && !seen.has(key)) {
        seen.add(key);
        out.push(text);
      }
      if (out.length >= limit) {
        break;
      }
    }
    return out.join("; ");
  }

  function locationsFromJsonLd(job) {
    if (!job) {
      return "";
    }

    const list = Array.isArray(job.jobLocation)
      ? job.jobLocation
      : job.jobLocation
        ? [job.jobLocation]
        : [];

    const parts = [];
    for (const item of list) {
      if (!item) {
        continue;
      }
      const address = item.address || item;
      if (typeof address === "string") {
        const normalized = normalizeLocationText(address);
        if (normalized) {
          parts.push(normalized);
        }
        continue;
      }
      if (address && typeof address === "object") {
        const locality = cleanText(address.addressLocality);
        if (locality) {
          parts.push(locality);
          continue;
        }
        const fallback = normalizeLocationText(
          address.addressRegion || address.name || ""
        );
        if (fallback) {
          parts.push(fallback);
        }
      }
    }

    let joined = joinLocations(parts, 3);

    if (!joined) {
      const type = cleanText(
        Array.isArray(job.jobLocationType)
          ? job.jobLocationType[0]
          : job.jobLocationType
      );
      if (/telecommute|remote/i.test(type)) {
        joined = "Remote";
      }
    }

    return joined;
  }

  // ---------------------------------------------------------------------
  // Description cleanup
  // ---------------------------------------------------------------------

  const DESCRIPTION_TRIM_MARKERS = [
    "similar jobs",
    "similar job",
    "jobs you might like",
    "jobs you may like",
    "jobs you might be interested",
    "more jobs",
    "job offers",
    "salary forecast",
    "estimated salary",
    "estimated salary range",
    "nachfolgend einige weitere stellen",
    "weitere stellen",
    "weitere jobs",
    "weitere stellenangebote",
    "andere jobs",
    "andere stellen",
    "aehnliche jobs",
    "aehnliche stellen",
    "ahnliche jobs",
    "ahnliche stellen",
    "ähnliche jobs",
    "ähnliche stellen",
    "track_links(",
    "mixpanel.track"
  ];

  const DESCRIPTION_START_MARKERS = [
    "about this job",
    "about the role",
    "about the position",
    "about you",
    "about the team",
    "what you will do",
    "what you'll do",
    "responsibilities",
    "your responsibilities",
    "tasks",
    "aufgaben",
    "über diese stelle",
    "über die stelle",
    "deine aufgaben"
  ];

  const MAX_DESCRIPTION_LENGTH = 8000;

  function trimDescriptionAtMarkers(text) {
    if (!text) {
      return { text: "", trimmed: false };
    }

    const lower = text.toLowerCase();
    let cutIndex = -1;
    DESCRIPTION_TRIM_MARKERS.forEach((marker) => {
      const index = lower.indexOf(marker);
      if (index !== -1 && (cutIndex === -1 || index < cutIndex)) {
        cutIndex = index;
      }
    });

    if (cutIndex !== -1 && cutIndex > 200) {
      return { text: text.slice(0, cutIndex).trim(), trimmed: true };
    }

    return { text, trimmed: false };
  }

  function trimDescriptionToStartMarker(text) {
    if (!text) {
      return { text: "", trimmed: false };
    }

    const lower = text.toLowerCase();
    let startIndex = -1;
    DESCRIPTION_START_MARKERS.forEach((marker) => {
      const index = lower.indexOf(marker);
      if (index !== -1 && (startIndex === -1 || index < startIndex)) {
        startIndex = index;
      }
    });

    if (startIndex !== -1 && startIndex > 120) {
      return { text: text.slice(startIndex).trim(), trimmed: true };
    }

    return { text, trimmed: false };
  }

  function finalizeDescription(data, siteKey) {
    let text = data.description || "";
    let html = data.descriptionHtml || "";

    if (!text && html) {
      text = stripHtml(html);
    }

    text = normalizeWhitespace(text);

    // Only trim leading page noise when the description came from a broad
    // page scrape rather than a dedicated description container.
    const scoped = data.descriptionScoped !== false;
    if (!scoped && siteKey !== "linkedin") {
      const startTrim = trimDescriptionToStartMarker(text);
      if (startTrim.trimmed) {
        text = startTrim.text;
        html = "";
      }
    }

    const trimmed = trimDescriptionAtMarkers(text);
    text = trimmed.text;
    if (trimmed.trimmed) {
      html = "";
    }

    if (text.length > MAX_DESCRIPTION_LENGTH) {
      text = text.slice(0, MAX_DESCRIPTION_LENGTH).trim();
      html = "";
    }

    return { text, html };
  }

  // ---------------------------------------------------------------------
  // Salary helpers
  // ---------------------------------------------------------------------

  const SALARY_CURRENCY_PATTERN =
    "(?:\\u20AC|\\$|\\u00A3|CHF|EUR|USD|GBP|PLN|SEK|NOK|DKK|AUD|CAD|INR|\\u20B9)";

  const SALARY_RANGE_REGEX = new RegExp(
    `(${SALARY_CURRENCY_PATTERN}\\s*\\d[\\d.,]*\\s*(?:k|K)?\\s*(?:-|\\u2013|to|bis)\\s*${SALARY_CURRENCY_PATTERN}?\\s*\\d[\\d.,]*\\s*(?:k|K)?)`,
    "i"
  );

  const SALARY_RANGE_REGEX_SUFFIX = new RegExp(
    `(\\d[\\d.,]*\\s*(?:k|K)?\\s*${SALARY_CURRENCY_PATTERN}\\s*(?:-|\\u2013|to|bis)\\s*\\d[\\d.,]*\\s*(?:k|K)?\\s*${SALARY_CURRENCY_PATTERN})`,
    "i"
  );

  const SALARY_SINGLE_REGEX = new RegExp(
    `(${SALARY_CURRENCY_PATTERN}\\s*\\d[\\d.,]*\\s*(?:k|K)?)`,
    "i"
  );

  const SALARY_SINGLE_REGEX_SUFFIX = new RegExp(
    `(\\d[\\d.,]*\\s*(?:k|K)?\\s*${SALARY_CURRENCY_PATTERN})`,
    "i"
  );

  function parseSalaryNumber(value) {
    if (!value) {
      return 0;
    }

    const hasK = /k/i.test(value);
    const digits = value.replace(/[^0-9]/g, "");
    if (!digits) {
      return 0;
    }

    const number = Number.parseInt(digits, 10);
    if (Number.isNaN(number)) {
      return 0;
    }

    return hasK ? number * 1000 : number;
  }

  function isLikelySalary(matchText) {
    if (!matchText) {
      return false;
    }
    if (/k/i.test(matchText)) {
      return true;
    }
    return parseSalaryNumber(matchText) >= 1000;
  }

  function extractSalaryFromLine(line) {
    if (!line) {
      return "";
    }

    const rangeMatch =
      line.match(SALARY_RANGE_REGEX) || line.match(SALARY_RANGE_REGEX_SUFFIX);
    if (rangeMatch && isLikelySalary(rangeMatch[1])) {
      return normalizeWhitespace(rangeMatch[1]);
    }

    const singleMatch =
      line.match(SALARY_SINGLE_REGEX) || line.match(SALARY_SINGLE_REGEX_SUFFIX);
    if (singleMatch && isLikelySalary(singleMatch[1])) {
      return normalizeWhitespace(singleMatch[1]);
    }

    return "";
  }

  function extractSalaryFromText(text) {
    if (!text) {
      return "";
    }

    const rangeMatch =
      text.match(SALARY_RANGE_REGEX) || text.match(SALARY_RANGE_REGEX_SUFFIX);
    if (rangeMatch && isLikelySalary(rangeMatch[1])) {
      return normalizeWhitespace(rangeMatch[1]);
    }

    const keywordRegex =
      /\b(salary|compensation|pay range|base pay|wage|gehalt|verg(?:u|ue|ü)tung|jahresgehalt|brutto|income|jahresverg(?:u|ue|ü)tung|annual|per year)\b/i;
    const lines = text.split(/\n|\r|•/);
    for (const line of lines) {
      if (keywordRegex.test(line)) {
        const found = extractSalaryFromLine(line);
        if (found) {
          return found;
        }
      }
    }

    return "";
  }

  function formatCurrency(value, currency) {
    if (value === null || value === undefined || value === "") {
      return "";
    }

    const numeric = Number(value);
    const formatted = Number.isFinite(numeric)
      ? numeric.toLocaleString("en-US")
      : String(value);
    const symbol =
      currency === "EUR"
        ? "€"
        : currency === "USD"
          ? "$"
          : currency === "GBP"
            ? "£"
            : currency || "";
    return symbol ? `${symbol} ${formatted}` : formatted;
  }

  function getSalaryFromJsonLd(job) {
    if (!job) {
      return "";
    }

    const base = job.baseSalary || job.estimatedSalary;
    if (!base) {
      return "";
    }

    const currency =
      base.currency || job.salaryCurrency || (base.value && base.value.currency);
    const unit = (base.value && base.value.unitText) || base.unitText || "";

    let minValue = null;
    let maxValue = null;
    let singleValue = null;

    if (typeof base.value === "object" && base.value) {
      minValue = base.value.minValue ?? null;
      maxValue = base.value.maxValue ?? null;
      singleValue = base.value.value ?? null;
    } else if (typeof base.value !== "undefined") {
      singleValue = base.value;
    } else if (typeof base === "number" || typeof base === "string") {
      singleValue = base;
    }

    if (minValue !== null && maxValue !== null) {
      const range = `${formatCurrency(minValue, currency)} - ${formatCurrency(maxValue, currency)}`;
      return unit ? `${range} / ${unit.toLowerCase()}` : range;
    }

    if (singleValue !== null && typeof singleValue !== "object") {
      const formatted = formatCurrency(singleValue, currency);
      return unit ? `${formatted} / ${unit.toLowerCase()}` : formatted;
    }

    return "";
  }

  // ---------------------------------------------------------------------
  // Company derivation helpers
  // ---------------------------------------------------------------------

  const GENERIC_HOST_LABELS = new Set([
    "www",
    "careers",
    "career",
    "jobs",
    "job",
    "apply",
    "recruiting",
    "recruit",
    "talent",
    "work",
    "hire",
    "join",
    "boards",
    "job-boards",
    "app",
    "ats",
    "portal",
    "explore",
    "eu",
    "us",
    "de",
    "uk"
  ]);

  const SITE_NAME_SUFFIX_REGEX =
    /\s*[-|–]?\s*(careers?|jobs?|karriere|stellenangebote|career site|job board|hiring|recruiting)\s*$/i;

  function prettifySlug(slug) {
    if (!slug) {
      return "";
    }
    let text = "";
    try {
      text = decodeURIComponent(slug);
    } catch (error) {
      text = slug;
    }
    text = text.replace(/[-_+]+/g, " ");
    text = cleanText(text);
    if (!text || /^\d+$/.test(text)) {
      return "";
    }
    return text
      .split(" ")
      .map((word) => {
        if (word.length <= 4 && word === word.toUpperCase()) {
          return word;
        }
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(" ");
  }

  function companyFromSubdomain() {
    const labels = window.location.hostname.toLowerCase().split(".");
    for (const label of labels) {
      if (!GENERIC_HOST_LABELS.has(label) && label.length > 1) {
        return prettifySlug(label);
      }
    }
    return "";
  }

  function companyFromPath(index) {
    const segments = window.location.pathname
      .split("/")
      .map((segment) => segment.trim())
      .filter(Boolean);
    const value = segments[index] || "";
    if (!value || GENERIC_HOST_LABELS.has(value.toLowerCase())) {
      return "";
    }
    if (/^(jobs?|careers?|postings?|positions?|opportunit|embed|apply|en|de|fr|es|it|nl|en-us|en-gb)$/i.test(value)) {
      return "";
    }
    return prettifySlug(value);
  }

  function companyFromSiteName() {
    const siteName = metaContent("og:site_name");
    if (!siteName) {
      return "";
    }
    const cleaned = cleanText(siteName.replace(SITE_NAME_SUFFIX_REGEX, ""));
    return cleaned;
  }

  function deriveCompany(spec) {
    if (!spec) {
      return "";
    }
    if (spec === "subdomain") {
      return companyFromSubdomain();
    }
    if (spec === "path0") {
      return companyFromPath(0);
    }
    if (spec === "path1") {
      return companyFromPath(1);
    }
    if (spec === "ogSite") {
      return companyFromSiteName();
    }
    return "";
  }

  // ---------------------------------------------------------------------
  // Universal layer 1: schema.org JSON-LD JobPosting
  // ---------------------------------------------------------------------

  function collectJobPostings(data, results) {
    if (!data || results.length > 8) {
      return;
    }

    if (Array.isArray(data)) {
      data.forEach((item) => collectJobPostings(item, results));
      return;
    }

    if (typeof data !== "object") {
      return;
    }

    if (data["@graph"]) {
      collectJobPostings(data["@graph"], results);
    }

    const type = data["@type"];
    if (type) {
      const types = Array.isArray(type) ? type : [type];
      if (types.includes("JobPosting")) {
        results.push(data);
      }
    }
  }

  function extractJobFromJsonLd() {
    const scripts = Array.from(
      document.querySelectorAll("script[type='application/ld+json']")
    );

    const postings = [];
    for (const script of scripts) {
      const text = script.textContent;
      if (!text || !/JobPosting/i.test(text)) {
        continue;
      }
      try {
        const data = JSON.parse(text);
        collectJobPostings(data, postings);
      } catch (error) {
        // Some sites emit invalid JSON-LD with trailing commas etc.
        continue;
      }
    }

    if (!postings.length) {
      return null;
    }

    postings.sort((a, b) => {
      const scoreOf = (job) =>
        (job.title ? 2 : 0) +
        (job.description ? String(job.description).length : 0) / 1000;
      return scoreOf(b) - scoreOf(a);
    });

    return postings[0];
  }

  function normalizeRichDescription(raw) {
    if (!raw) {
      return { text: "", html: "" };
    }
    let value = String(raw);
    const looksLikeHtml = /<\/?[a-z][^>]*>/i.test(value);
    if (!looksLikeHtml && /&(lt|gt|amp|quot|nbsp|#\d+);/i.test(value)) {
      value = decodeEntities(value);
    }
    if (/<\/?[a-z][^>]*>/i.test(value)) {
      return { text: stripHtml(value), html: value };
    }
    return { text: cleanText(value), html: "" };
  }

  function hiringOrgName(org) {
    if (!org) {
      return "";
    }
    if (typeof org === "string") {
      return cleanText(org);
    }
    return cleanText(org.name || org.legalName || "");
  }

  function extractJsonLdLayer() {
    const job = extractJobFromJsonLd();
    if (!job) {
      return null;
    }

    const description = normalizeRichDescription(job.description);

    return {
      source: "jsonld",
      title: cleanText(job.title || ""),
      company: hiringOrgName(job.hiringOrganization),
      location: locationsFromJsonLd(job),
      description: description.text,
      descriptionHtml: description.html,
      descriptionScoped: true,
      salary: getSalaryFromJsonLd(job)
    };
  }

  // ---------------------------------------------------------------------
  // Universal layer 2: schema.org microdata (itemprop)
  // ---------------------------------------------------------------------

  function extractMicrodataLayer() {
    const postingScope = document.querySelector(
      "[itemtype*='JobPosting' i]"
    );
    const scope = postingScope || document;

    const title = textFromSelectors(["[itemprop='title']"], scope);
    const descriptionEl = (() => {
      try {
        return scope.querySelector("[itemprop='description']");
      } catch (error) {
        return null;
      }
    })();

    // Without an explicit JobPosting scope, only trust document-level
    // itemprops when both title and description are present.
    if (!postingScope && (!title || !descriptionEl)) {
      return null;
    }

    if (!title && !descriptionEl) {
      return null;
    }

    const company = textFromSelectors(
      [
        "[itemprop='hiringOrganization'] [itemprop='name']",
        "[itemprop='hiringOrganization']"
      ],
      scope
    );

    const location = normalizeLocationText(
      textFromSelectors(
        [
          "[itemprop='jobLocation'] [itemprop='addressLocality']",
          "[itemprop='addressLocality']",
          "[itemprop='jobLocation']"
        ],
        scope
      )
    );

    const descriptionHtml = descriptionEl
      ? descriptionEl.innerHTML.trim()
      : "";

    return {
      source: "microdata",
      title,
      company,
      location,
      description: descriptionHtml ? stripHtml(descriptionHtml) : "",
      descriptionHtml,
      descriptionScoped: true
    };
  }

  // ---------------------------------------------------------------------
  // Universal layer 3: embedded JSON blobs (Next.js, Phenom, app state)
  // ---------------------------------------------------------------------

  function pickString(node, keys) {
    for (const key of keys) {
      const value = node[key];
      if (typeof value === "string" && value.trim()) {
        return value;
      }
      if (value && typeof value === "object") {
        const nested = value.name || value.label || value.text || value.value;
        if (typeof nested === "string" && nested.trim()) {
          return nested;
        }
      }
    }
    return "";
  }

  function findJobLikeObject(node, depth) {
    if (!node || depth > 7 || typeof node !== "object") {
      return null;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = findJobLikeObject(item, depth + 1);
        if (found) {
          return found;
        }
      }
      return null;
    }

    const description = pickString(node, [
      "description",
      "jobDescription",
      "job_description",
      "descriptionHtml",
      "jobDescriptionText"
    ]);
    const title = pickString(node, ["title", "jobTitle", "job_title", "name"]);

    if (description && description.length > 150 && title && title.length < 200) {
      // Deliberately no "company" field here: a bare key-name match
      // ("company", "brand"...) inside an arbitrary internal state blob is
      // as likely to hit an org-unit/department code as the real employer
      // name (seen on Workday: "companyName" holding a cost-center label
      // like "IN01 NVIDIA Graphics Bengaluru"). Company comes from
      // JSON-LD/microdata/platform selectors or the subdomain/path fallback
      // instead, which are far less prone to grabbing the wrong string.
      return {
        title,
        description,
        location: pickString(node, [
          "location",
          "jobLocation",
          "locationName",
          "city",
          "primaryLocation",
          "location_name"
        ])
      };
    }

    for (const key of Object.keys(node)) {
      const found = findJobLikeObject(node[key], depth + 1);
      if (found) {
        return found;
      }
    }

    return null;
  }

  function parseBalancedJson(text, startIndex) {
    const start = text.indexOf("{", startIndex);
    if (start === -1) {
      return null;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length && i < start + 3000000; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch (error) {
            return null;
          }
        }
      }
    }

    return null;
  }

  function extractPhenomLayer() {
    // Phenom People career sites keep job data in `phApp.ddo`, written as an
    // inline script. Content scripts cannot read page window globals, so we
    // parse the script text instead.
    const scripts = Array.from(document.querySelectorAll("script:not([src])"));
    for (const script of scripts) {
      const text = script.textContent || "";
      const markerIndex = text.indexOf("phApp.ddo");
      if (markerIndex === -1) {
        continue;
      }
      const data = parseBalancedJson(text, markerIndex);
      if (!data) {
        continue;
      }
      const jobDetail =
        (data.jobDetail && data.jobDetail.data && data.jobDetail.data.job) ||
        (data.jobDetail && data.jobDetail.job) ||
        null;
      if (!jobDetail) {
        const fallback = findJobLikeObject(data, 0);
        if (fallback) {
          return buildEmbeddedResult(fallback, "phenom-json");
        }
        continue;
      }
      const description = normalizeRichDescription(
        jobDetail.description || jobDetail.jobDescription || ""
      );
      const location =
        normalizeLocationText(jobDetail.location || jobDetail.city || "") ||
        (Array.isArray(jobDetail.multi_location)
          ? joinLocations(
              jobDetail.multi_location.map((item) => normalizeLocationText(item)),
              3
            )
          : "");
      return {
        source: "phenom-json",
        title: cleanText(jobDetail.title || ""),
        company: cleanText(jobDetail.brand || jobDetail.company || ""),
        location,
        description: description.text,
        descriptionHtml: description.html,
        descriptionScoped: true
      };
    }
    return null;
  }

  function buildEmbeddedResult(found, source) {
    const description = normalizeRichDescription(found.description);
    return {
      source,
      title: cleanText(found.title),
      company: cleanText(found.company || ""),
      location: normalizeLocationText(found.location || ""),
      description: description.text,
      descriptionHtml: description.html,
      descriptionScoped: true
    };
  }

  function extractEmbeddedJsonLayer() {
    const phenom = extractPhenomLayer();
    if (phenom) {
      return phenom;
    }

    const candidates = [];
    const nextData = document.getElementById("__NEXT_DATA__");
    if (nextData && nextData.textContent) {
      candidates.push(nextData.textContent);
    }

    const scripts = Array.from(
      document.querySelectorAll("script[type='application/json']")
    );
    for (const script of scripts) {
      if (script.id === "__NEXT_DATA__") {
        continue;
      }
      const text = script.textContent;
      if (!text) {
        continue;
      }
      const trimmed = text.trim();
      if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
        continue;
      }
      if (trimmed.length > 2000000) {
        continue;
      }
      if (
        !trimmed.includes("description") &&
        !trimmed.includes("jobDescription")
      ) {
        continue;
      }
      candidates.push(trimmed);
    }

    for (const candidate of candidates) {
      try {
        const data = JSON.parse(candidate);
        const found = findJobLikeObject(data, 0);
        if (found) {
          return buildEmbeddedResult(found, "embedded-json");
        }
      } catch (error) {
        continue;
      }
    }

    return null;
  }

  // ---------------------------------------------------------------------
  // Universal layer 4: meta tags + document title
  // ---------------------------------------------------------------------

  // "Jobs at Acme" / "Jobs bei Acme GmbH" / "Stellenangebote bei X". Personio and
  // several other boards title their pages this way, and without stripping it the
  // company gets saved as "Jobs at Acme" -- or, when the board leaves the name
  // blank, as the bare prefix "Jobs at".
  const BOARD_PREFIX_RE =
    /^(?:jobs?|careers?|stellen(?:angebote)?|karriere|carriere|vacatures?|offres?|empleos?)\s+(?:at|bei|bij|chez|en|@)\b\s*/i;

  // Segments that name the board rather than the employer. Dropped before we pick
  // the company, so "Engineer | Acme | LinkedIn" still yields "Acme".
  const BOARD_NAME_RE =
    /^(?:linkedin|indeed|glassdoor|personio|greenhouse|lever|workday|smartrecruiters|recruitee|jobvite|teamtailor|breezy|ashby|icims|xing|stepstone|monster|dice|wellfound|jobs?|careers?|karriere|stellenangebote)$/i;

  // A vendor name tacked onto the end: "Acme - Personio".
  const VENDOR_SUFFIX_RE =
    /\s*[-–—]\s*(?:personio|greenhouse|lever|workday|smartrecruiters|recruitee|jobvite|teamtailor|breezy|ashby|icims|linkedin|indeed)\s*$/i;

  /**
   * Pull the employer out of the tail of a document title.
   *
   * Deliberately does NOT split on "-": company names legitimately contain
   * hyphens ("SaaS-Produkte", "Mercedes-Benz"), and the old hyphen split cut
   * them in half.
   */
  function companyFromTitleTail(tail) {
    const parts = tail
      .split("|")
      .map((part) => cleanText(part))
      .filter(Boolean)
      .filter((part) => !BOARD_NAME_RE.test(part));

    // The employer sits in the last meaningful segment: a title like
    // "Role | Team | Jobs bei Acme" puts it at the end, not the start.
    let company = parts.length ? parts[parts.length - 1] : cleanText(tail);

    company = cleanText(company.replace(BOARD_PREFIX_RE, ""));
    company = cleanText(company.replace(VENDOR_SUFFIX_RE, ""));
    company = cleanText(company.replace(SITE_NAME_SUFFIX_REGEX, ""));

    // Nothing left but the prefix ("Jobs bei ") means the title never named the
    // employer. Return empty so a better source -- JSON-LD, or the subdomain --
    // gets its turn.
    return company.length && company.length < 80 ? company : "";
  }

  function parseTitleCompanyFromString(raw) {
    const text = cleanText(raw);
    if (!text) {
      return { title: "", company: "" };
    }

    const greenhouseMatch = text.match(/^Job Application for (.+) at (.+)$/i);
    if (greenhouseMatch) {
      return {
        title: cleanText(greenhouseMatch[1]),
        company: cleanText(greenhouseMatch[2])
      };
    }

    const hiringMatch = text.match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+.+)?$/i);
    if (hiringMatch) {
      return {
        title: cleanText(hiringMatch[2]),
        company: cleanText(hiringMatch[1])
      };
    }

    for (const separator of [" | ", " - ", " – ", " — ", " @ ", " at "]) {
      const index = text.indexOf(separator);
      if (index > 3) {
        const left = cleanText(text.slice(0, index));
        const right = cleanText(text.slice(index + separator.length));
        if (left && right && right.length < 80) {
          return { title: left, company: companyFromTitleTail(right) };
        }
      }
    }

    return { title: text, company: "" };
  }

  function parseLocationFromMetaDescription() {
    const meta = metaNameContent("description") || metaContent("og:description");
    if (!meta) {
      return "";
    }

    const match = meta.match(/\bin\s+([^.,|]+)/i);
    if (!match) {
      return "";
    }

    return normalizeLocationText(match[1]);
  }

  function extractMetaLayer() {
    const ogTitle = metaContent("og:title") || metaNameContent("twitter:title");
    const parsed = parseTitleCompanyFromString(ogTitle || document.title || "");

    const company = parsed.company || companyFromSiteName();

    // Many heavy SPA career sites (Workday, Oracle Recruiting Cloud, etc.)
    // render the body as a client-hydrated app shell but still emit the full
    // job description into og:description server-side for link previews /
    // SEO. This makes the meta tag a strong fallback that works even before
    // the app finishes hydrating, or if the DOM markup changes.
    const ogDescriptionRaw =
      metaContent("og:description") || metaNameContent("twitter:description");
    const isFullDescription = ogDescriptionRaw && ogDescriptionRaw.length > 180;

    return {
      source: "meta",
      title: parsed.title,
      company,
      location: parseLocationFromMetaDescription(),
      description: isFullDescription ? cleanText(ogDescriptionRaw) : "",
      descriptionHtml: "",
      descriptionScoped: true
    };
  }

  // ---------------------------------------------------------------------
  // Universal layer 5: heuristic DOM scrape
  // ---------------------------------------------------------------------

  const HEURISTIC_DESCRIPTION_SELECTORS = [
    "#jobDescriptionText",
    "[data-qa='job-description']",
    "[data-testid='job-description']",
    "[data-automation-id='jobPostingDescription']",
    "[class*='job-description' i]",
    "[class*='jobDescription']",
    "[id*='job-description' i]",
    "[id*='jobDescription']",
    ".job-description",
    ".description"
  ];

  const HEURISTIC_BROAD_SELECTORS = ["article", "main"];

  function extractHeuristicLayer() {
    const title = plausibleTitle(
      textFromSelectors([
        "h1[class*='title' i]",
        "h1[class*='job' i]",
        "h1",
        "h2[class*='title' i]"
      ])
    );

    const company = textFromSelectors([
      "[data-qa='company-name']",
      "[data-testid='company-name']",
      "[class*='company-name' i]",
      ".company-name",
      "a[href*='/company/']"
    ]);

    const location = normalizeLocationText(
      textFromSelectors([
        "[data-qa='job-location']",
        "[data-testid='job-location']",
        "[class*='job-location' i]",
        ".job-location",
        ".location"
      ])
    );

    let descriptionHtml = htmlFromSelectors(HEURISTIC_DESCRIPTION_SELECTORS);
    let scoped = true;
    if (!descriptionHtml) {
      descriptionHtml = htmlFromSelectors(HEURISTIC_BROAD_SELECTORS);
      scoped = false;
    }

    const description = descriptionHtml ? stripHtml(descriptionHtml) : "";

    return {
      source: "heuristic",
      title,
      company,
      location,
      description,
      descriptionHtml,
      descriptionScoped: scoped
    };
  }

  // ---------------------------------------------------------------------
  // Bosch (proprietary "Global Career Website" portal, no ATS vendor)
  // ---------------------------------------------------------------------
  //
  // Verified live against jobs.bosch.com/en/job/*: no JSON-LD, no schema.org
  // microdata, plain <h1> title. Description body is split across several
  // ".A-Text-RichText" blocks inside <main>. Location isn't a standalone
  // element -- it's a "fact" value paired with a "Location" label inside
  // repeated .M-JobKeyFacts__term / .M-JobKeyFacts__fact rows (a "Work Mode"
  // row using similar markup must be excluded).

  function extractBoschLocation() {
    const terms = Array.from(
      document.querySelectorAll(".M-JobKeyFacts__term")
    );
    for (const term of terms) {
      const label = cleanText(term.textContent).toLowerCase();
      if (!label.includes("location") || label.includes("work mode")) {
        continue;
      }
      const fact =
        term.parentElement &&
        term.parentElement.querySelector(".M-JobKeyFacts__fact");
      if (fact) {
        const text = normalizeLocationText(fact.textContent);
        if (text) {
          return text;
        }
      }
    }
    return "";
  }

  function extractBoschDescription() {
    const scope = document.querySelector("main") || document;
    const blocks = Array.from(scope.querySelectorAll(".A-Text-RichText"));
    if (!blocks.length) {
      return "";
    }
    return blocks.map((block) => block.innerHTML).join("\n");
  }

  function extractBoschJob() {
    const descriptionHtml = extractBoschDescription();
    return {
      source: "bosch",
      title: textFromSelectors(["h1"]),
      company: "Bosch",
      location: extractBoschLocation(),
      description: descriptionHtml ? stripHtml(descriptionHtml) : "",
      descriptionHtml,
      descriptionScoped: true
    };
  }

  // ---------------------------------------------------------------------
  // Platform registry
  // ---------------------------------------------------------------------

  /**
   * On a half-hydrated SPA an `h1` can wrap an entire job card, so innerText
   * comes back as the title, locations, employment type and department run
   * together. A real job title is never this long. Reject it and let a later
   * layer (og:title, JSON-LD) supply a clean one during the merge.
   */
  const MAX_TITLE_LENGTH = 100;

  function plausibleTitle(value) {
    const text = cleanText(value);
    return text && text.length <= MAX_TITLE_LENGTH ? text : "";
  }

  function makeExtractor(key, config) {
    return () => {
      const title = plausibleTitle(textFromSelectors(config.title || []));
      // Note: config.companyFrom (subdomain/path/og:site_name guess) is
      // intentionally NOT applied here. It's a low-confidence fallback and
      // must not out-rank a real company name from JSON-LD or microdata just
      // because this platform layer happens to run first -- extractOnce()
      // applies it last, only if nothing else supplied a company.
      const company = textFromSelectors(config.company || []);

      let location = "";
      if (config.locationList) {
        location = textListFromSelector(config.locationList, 3);
      }
      if (!location) {
        location = normalizeLocationText(
          textFromSelectors(config.location || [])
        );
      }

      const descriptionHtml = htmlFromSelectors(config.description || []);
      const description = descriptionHtml ? stripHtml(descriptionHtml) : "";

      return {
        source: key,
        title,
        company,
        location,
        description,
        descriptionHtml,
        descriptionScoped: true
      };
    };
  }

  // Each entry: key, host regex (vendor domains), markers (CSS selectors that
  // fingerprint the platform on white-label/custom domains), spa flag for
  // slow-hydrating apps, and field selectors. Universal layers always run as
  // fallback, so selectors only need to cover the platform-specific parts.
  const PLATFORMS = [
    {
      key: "linkedin",
      host: /(^|\.)linkedin\.com$/
    },
    {
      key: "workday",
      host: /(myworkdayjobs|myworkdaysite)\.com$/,
      markers: ["[data-automation-id='jobPostingHeader']"],
      spa: true,
      // Verified live (NVIDIA tenant): Workday's own JSON-LD often puts an
      // internal supervisory-org / cost-center label in hiringOrganization
      // .name (e.g. "IN01 NVIDIA Graphics Bengaluru") instead of the brand
      // name -- a widespread Workday quirk, not tenant-specific. The tenant
      // subdomain is the reliable source, so it overrides rather than just
      // filling a gap.
      preferCompanyFrom: true,
      config: {
        title: ["h2[data-automation-id='jobPostingHeader']", "h1[data-automation-id='jobPostingHeader']", "h1"],
        company: ["[data-automation-id='jobPostingCompanyName']"],
        companyFrom: "subdomain",
        locationList: "[data-automation-id='locations'] dd",
        location: [
          "[data-automation-id='locations']",
          "[data-automation-id='location']",
          "[data-automation-id='jobLocation']"
        ],
        description: [
          "[data-automation-id='jobPostingDescription']",
          "[data-automation-id='jobDescription']"
        ]
      }
    },
    {
      key: "greenhouse",
      host: /greenhouse\.io$/,
      markers: ["#grnhse_app", "meta[name='greenhouse.io']"],
      config: {
        title: [".job__title h1", ".app-title", ".posting-headline h1", "h1"],
        company: [".company-name"],
        companyFrom: "path0",
        location: [".job__location", ".location", ".posting-location"],
        description: [".job__description", "#content", ".content"]
      }
    },
    {
      key: "lever",
      host: /(^|\.)lever\.co$/,
      markers: [".posting-headline"],
      config: {
        title: [".posting-headline h2", "h2"],
        companyFrom: "path0",
        location: [
          ".posting-categories .location",
          ".posting-category.location",
          ".location"
        ],
        description: [
          "[data-qa='job-description']",
          ".posting-page .section-wrapper",
          ".content"
        ]
      }
    },
    {
      key: "ashby",
      host: /(^|\.)ashbyhq\.com$/,
      markers: ["#ashby_embed", "[class*='ashby' i]"],
      spa: true,
      config: {
        title: ["h1"],
        companyFrom: "path0",
        location: [],
        description: ["[class*='descriptionText' i]", "[class*='description' i]"]
      }
    },
    {
      key: "smartrecruiters",
      host: /smartrecruiters\.com$/,
      markers: ["main[itemscope][itemtype*='JobPosting']"],
      config: {
        title: ["h1.job-title", "[itemprop='title']", "h1"],
        companyFrom: "path0",
        location: ["[itemprop='address']", "spl-job-location", ".job-location"],
        description: ["[itemprop='description']", ".job-sections"]
      }
    },
    {
      key: "icims",
      host: /icims\.com$/,
      markers: [".iCIMS_JobContent", ".iCIMS_Header"],
      config: {
        title: [".iCIMS_Header h1", "h1.iCIMS_Header", "h1"],
        companyFrom: "subdomain",
        location: [
          ".iCIMS_JobHeaderTag:nth-of-type(1)",
          "[class*='iCIMS_JobHeader'] span"
        ],
        description: [
          ".iCIMS_InfoMsg_Job",
          ".iCIMS_Expandable_Container",
          ".iCIMS_JobContent"
        ]
      }
    },
    {
      key: "successfactors",
      // Vendor domain OR a white-label custom domain (e.g. jobs.deere.com)
      // running the older SuccessFactors "Career Site Builder" template.
      // Verified live: .jobDisplayShell + itemprop microdata both present,
      // but the description body is fetched via XHR after initial load and
      // is empty in the first paint -- needs the longer SPA retry ladder.
      host: /successfactors\.(com|eu)$/,
      markers: [".jobDisplayShell", "#jobAppPageTitle"],
      spa: true,
      config: {
        title: ["[itemprop='title']", "#job-title", ".jobTitle", "h1"],
        company: ["[itemprop='hiringOrganization']"],
        companyFrom: "ogSite",
        location: [
          "[itemprop='jobLocation'] [itemprop='addressLocality']",
          "[itemprop='addressLocality']",
          "[itemprop='jobLocation']",
          ".jobGeoLocation",
          ".job-location",
          ".jobLocation"
        ],
        description: ["[itemprop='description']", ".jobdescription", ".jobDisplay"]
      }
    },
    {
      key: "taleo",
      host: /taleo\.net$/,
      markers: ["#requisitionDescriptionInterface"],
      config: {
        title: [
          "[id*='requisitionDescriptionInterface'][id*='reqTitle']",
          ".titlepage",
          "h1"
        ],
        companyFrom: "subdomain",
        location: ["[id*='requisitionDescriptionInterface'][id*='location']"],
        description: [
          "[id*='requisitionDescriptionInterface'][id*='descriptionEx']",
          "#requisitionDescriptionInterface",
          ".mastercontentpanel3"
        ]
      }
    },
    {
      key: "oracle-orc",
      host: /oraclecloud\.com$/,
      markers: ["[class*='job-details']"],
      spa: true,
      config: {
        title: ["h1[class*='job-details' i]", "h1", "h2[class*='title' i]"],
        companyFrom: "ogSite",
        location: ["[class*='job-details' i] [class*='location' i]"],
        description: [
          "[class*='job-details__description' i]",
          "[class*='basic-formatter' i]"
        ]
      }
    },
    {
      key: "phenom",
      markers: ["[data-ph-at-id]", "script[src*='phenompeople']", ".ph-page"],
      spa: true,
      config: {
        title: [
          "[data-ph-at-id='job-detail-header-title']",
          "h1.job-title",
          ".jd-info h1",
          "h1"
        ],
        companyFrom: "ogSite",
        location: [
          "[data-ph-at-id='job-detail-header-location']",
          ".job-info [class*='location' i]",
          ".au-target.location"
        ],
        description: [
          "[data-ph-at-id='jobdescription-text']",
          ".jd-info [class*='description' i]",
          ".job-description"
        ]
      }
    },
    {
      key: "eightfold",
      host: /eightfold\.ai$/,
      markers: [".position-title", "[data-test-id='position-title']"],
      spa: true,
      config: {
        title: ["[data-test-id='position-title']", ".position-title", "h1"],
        companyFrom: "ogSite",
        location: [
          "[data-test-id='position-location']",
          ".position-location",
          ".position-sub-title"
        ],
        description: [
          "[data-test-id='position-job-description']",
          ".position-job-description",
          ".position-details"
        ]
      }
    },
    {
      key: "avature",
      host: /avature\.net$/,
      markers: ["script[src*='avature']", ".article__header__text__title"],
      config: {
        title: [".article__header__text__title", "h1"],
        companyFrom: "ogSite",
        location: [".article__header__text__details", ".list-item__location"],
        description: [".article__content", ".article"]
      }
    },
    {
      key: "workable",
      host: /workable\.com$/,
      markers: ["[data-ui='job-title']"],
      spa: true,
      config: {
        title: ["h1[data-ui='job-title']", "h1"],
        company: ["[data-ui='company-name']"],
        companyFrom: "path0",
        location: ["[data-ui='job-location']", "[data-ui='job-location-tooltip']"],
        description: ["[data-ui='job-description']", "section[data-ui='job-description']"]
      }
    },
    {
      key: "bamboohr",
      host: /bamboohr\.com$/,
      config: {
        title: ["h1"],
        companyFrom: "subdomain",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "jobvite",
      host: /jobvite\.com$/,
      markers: [".jv-page-body"],
      config: {
        title: [".jv-header", "h1", "h2.jv-header"],
        companyFrom: "path0",
        location: [".jv-job-detail-meta"],
        description: [".jv-job-detail-description"]
      }
    },
    {
      key: "recruitee",
      host: /recruitee\.com$/,
      config: {
        title: ["[data-testid='job-title']", "h1"],
        companyFrom: "subdomain",
        location: ["[data-testid='job-location']"],
        description: ["[data-testid='job-description']", ".description"]
      }
    },
    {
      key: "personio",
      host: /personio\.(de|com)$/,
      config: {
        title: ["h1"],
        companyFrom: "subdomain",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "teamtailor",
      host: /teamtailor\.com$/,
      markers: ["meta[name='teamtailor']", "script[src*='teamtailor']"],
      config: {
        title: ["h1"],
        companyFrom: "ogSite",
        location: ["[class*='location' i]"],
        description: ["[class*='prose' i]", "[class*='body' i]", "main"]
      }
    },
    {
      key: "breezy",
      host: /breezy\.hr$/,
      config: {
        title: ["h1"],
        companyFrom: "subdomain",
        location: [".location"],
        description: [".description", "main"]
      }
    },
    {
      key: "jazzhr",
      host: /applytojob\.com$/,
      config: {
        title: ["h1.job-title", "h1"],
        companyFrom: "subdomain",
        location: [".job-header li", "[class*='location' i]"],
        description: ["#job-description", ".job-description", "main"]
      }
    },
    {
      key: "rippling",
      host: /(^|\.)rippling\.com$/,
      spa: true,
      config: {
        title: ["h1"],
        companyFrom: "path0",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "pinpoint",
      host: /pinpointhq\.com$/,
      config: {
        title: ["h1"],
        companyFrom: "subdomain",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "comeet",
      host: /comeet\.co$/,
      config: {
        title: ["h1"],
        companyFrom: "path1",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "homerun",
      host: /homerun\.co$/,
      config: {
        title: ["h1"],
        companyFrom: "subdomain",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "cornerstone",
      host: /csod\.com$/,
      spa: true,
      config: {
        title: ["[data-tag='displayJobTitle']", "h1"],
        companyFrom: "subdomain",
        location: ["[data-tag='displayLocation']", "[class*='location' i]"],
        description: [".fr-view", "[class*='description' i]"]
      }
    },
    {
      key: "adp",
      host: /adp\.com$/,
      spa: true,
      config: {
        title: ["h1"],
        companyFrom: "ogSite",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "ukg",
      host: /ultipro\.com$/,
      spa: true,
      config: {
        title: ["h1[data-automation='opportunity-title']", "h1"],
        companyFrom: "path0",
        location: [
          "[data-automation='city-state-zip-country-label']",
          "[data-automation='location']"
        ],
        description: [
          "[data-automation='job-description']",
          "[data-automation='jobDescription']"
        ]
      }
    },
    {
      key: "paylocity",
      host: /paylocity\.com$/,
      spa: true,
      config: {
        title: [".job-preview-title", "h1", "h2"],
        companyFrom: "ogSite",
        location: [".preview-location", "[class*='location' i]"],
        description: [".job-preview-details", "[class*='description' i]"]
      }
    },
    {
      key: "paycom",
      host: /paycomonline\.net$/,
      spa: true,
      config: {
        title: ["h1", "h2"],
        companyFrom: "ogSite",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "dayforce",
      host: /dayforcehcm\.com$/,
      spa: true,
      config: {
        title: ["h1", "h2"],
        companyFrom: "path0",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "indeed",
      host: /indeed\./,
      config: {
        title: [
          "h1.jobsearch-JobInfoHeader-title",
          "h1[data-testid='jobsearch-JobInfoHeader-title']",
          "h1"
        ],
        company: [
          "[data-testid='inlineHeader-companyName']",
          "div[data-testid='company-name']",
          ".jobsearch-InlineCompanyRating div:first-child",
          "div[data-testid='companyLocation'] span:first-child"
        ],
        location: [
          "div[data-testid='job-location']",
          "[data-testid='jobsearch-JobInfoHeader-companyLocation']",
          "div[data-testid='companyLocation'] span:nth-child(2)",
          "div[data-testid='companyLocation'] span:last-child"
        ],
        description: [
          "#jobDescriptionText",
          ".jobsearch-jobDescriptionText",
          ".jobsearch-JobComponent-description"
        ]
      }
    },
    {
      key: "stepstone",
      host: /stepstone\./,
      config: {
        title: ["[data-at='header-job-title']", ".listing__title", "h1"],
        company: [
          "[data-at='metadata-company-name']",
          "[data-at='company-name']",
          ".listing__company-name",
          "a[href*='/unternehmen/']"
        ],
        location: [
          "[data-at='metadata-location']",
          "[data-at='job-location']",
          ".listing__location",
          "[data-at='job-location-sticky']"
        ],
        description: [
          "[data-at='job-ad-content']",
          ".listing__description",
          "[data-at='job-description']",
          ".job-description"
        ]
      }
    },
    {
      key: "xing",
      host: /xing\.com$/,
      config: {
        title: ["[data-testid='job-title']", "[data-qa='job-title']", "h1"],
        company: [
          "[data-testid='company-name']",
          "[data-qa='company-name']",
          ".job-ad__company-name",
          "a[href*='/pages/']"
        ],
        location: [
          "[data-testid='job-location']",
          "[data-qa='job-location']",
          ".job-ad__location"
        ],
        description: [
          "[data-testid='expandable-content']",
          ".job-ad__description",
          "[data-qa='job-description']"
        ]
      }
    },
    {
      key: "join",
      host: /join\.com$/,
      config: {
        title: ["[data-testid='job-title']", "[data-qa='job-title']", "h1"],
        company: [
          "[data-testid='job-company']",
          "[data-qa='job-company']",
          "a[href*='/companies/']"
        ],
        location: [
          "[data-testid='job-location']",
          "[data-qa='job-location']",
          ".job-location"
        ],
        description: [
          "[data-testid='job-description']",
          "[data-qa='job-description']",
          ".job-description"
        ]
      }
    },
    {
      key: "ziprecruiter",
      host: /ziprecruiter\./,
      config: {
        title: ["h1[data-testid='job_title']", "h1.job_title", "h1"],
        company: [
          "[data-testid='job_company_name']",
          ".job_company_name",
          ".jobHeader__company"
        ],
        location: [
          "[data-testid='job_location']",
          ".job_location",
          ".jobHeader__location"
        ],
        description: [
          "#job_description",
          ".jobDescriptionSection",
          ".job_description"
        ]
      }
    },
    {
      key: "glassdoor",
      host: /glassdoor\./,
      config: {
        title: ["[data-test='job-title']", "h1"],
        company: ["[data-test='employer-name']", "[data-test='employer-short-name']"],
        location: ["[data-test='location']", "[data-test='emp-location']"],
        description: [
          "[class*='JobDetails_jobDescription']",
          "[data-test='jobDescriptionText']",
          "#JobDescriptionContainer"
        ]
      }
    },
    {
      key: "monster",
      host: /monster\./,
      config: {
        title: ["[data-testid='jobTitle']", "h1"],
        company: ["[data-testid='company']", "[data-testid='companyName']"],
        location: ["[data-testid='jobDetailLocation']", "[data-testid='location']"],
        description: [
          "[data-testid='svx-description-container-inner']",
          "[data-testid='jobDescription']",
          ".job-description"
        ]
      }
    },
    {
      key: "dice",
      host: /dice\.com$/,
      config: {
        title: ["h1[data-cy='jobTitle']", "h1"],
        company: ["[data-cy='companyNameLink']", "[data-cy='companyName']"],
        location: ["[data-cy='location']", "[data-cy='companyLocation']"],
        description: [
          "[data-testid='jobDescriptionHtml']",
          "#jobDescription",
          ".job-description"
        ]
      }
    },
    {
      key: "wellfound",
      host: /(wellfound\.com|angel\.co)$/,
      spa: true,
      config: {
        title: ["h1"],
        company: ["[class*='startup' i] a[href*='/company/']", "a[href*='/company/']"],
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "simplyhired",
      host: /simplyhired\./,
      config: {
        title: ["[data-testid='viewJobTitle']", "h1"],
        company: ["[data-testid='viewJobCompanyName']", "[data-testid='detailText']"],
        location: ["[data-testid='viewJobCompanyLocation']"],
        description: [
          "[data-testid='viewJobBodyJobFullDescriptionContent']",
          ".viewjob-description"
        ]
      }
    },
    {
      key: "otta",
      host: /otta\.com$/,
      spa: true,
      config: {
        title: ["h1", "h2"],
        companyFrom: "ogSite",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "amazon-jobs",
      host: /amazon\.jobs$/,
      config: {
        title: ["h1.title", "h1"],
        location: [".association.location .association-content", ".location-icon + *"],
        description: ["#job-detail-body .section.description", ".section.description"]
      },
      companyName: "Amazon"
    },
    {
      key: "apple-jobs",
      host: /jobs\.apple\.com$/,
      // Verified live: fully client-rendered, no content (not even
      // itemprop/JSON-LD) present until the app hydrates.
      spa: true,
      config: {
        title: ["#jdPostingTitle", "h1"],
        location: ["#job-location-name", "[class*='location' i]"],
        description: ["#jd-description", "#jd-key-qualifications", "main"]
      },
      companyName: "Apple"
    },
    {
      key: "google-careers",
      host: /google\.com$/,
      urlHint: /\/about\/careers\//,
      spa: true,
      config: {
        // Verified live: a bare h1/h2 hits generic page chrome ("job
        // details"), not the posting title -- the <title> tag (via the meta
        // layer's document.title parsing) is the reliable source here.
        title: ["h2[itemprop='title']"],
        location: ["[itemprop='jobLocation']", "[class*='location' i]"],
        description: ["[itemprop='description']", "[class*='description' i]", "main"]
      },
      companyName: "Google"
    },
    {
      key: "microsoft-careers",
      host: /careers\.microsoft\.com$/,
      spa: true,
      config: {
        title: ["h1"],
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      },
      companyName: "Microsoft"
    },
    {
      key: "meta-careers",
      host: /metacareers\.com$/,
      spa: true,
      config: {
        title: ["h1", "h2"],
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      },
      companyName: "Meta"
    },
    {
      key: "netflix-jobs",
      host: /(jobs\.netflix\.com|jobs\.netflix\.net)$/,
      spa: true,
      config: {
        title: ["[data-test-id='position-title']", ".position-title", "h1"],
        location: ["[data-test-id='position-location']", ".position-location"],
        description: [
          "[data-test-id='position-job-description']",
          ".position-job-description",
          "main"
        ]
      },
      companyName: "Netflix"
    },
    {
      key: "tesla-careers",
      host: /tesla\.com$/,
      urlHint: /careers/,
      spa: true,
      config: {
        title: ["h1"],
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      },
      companyName: "Tesla"
    },
    {
      key: "firststage",
      host: /firststage\.co$/,
      // "First" job pages are a Next.js SPA that only populates its
      // schema.org JSON-LD (and most DOM content) after client hydration.
      spa: true,
      config: {
        title: ["h1"],
        companyFrom: "subdomain",
        location: ["[class*='location' i]"],
        description: ["[class*='description' i]", "main"]
      }
    },
    {
      key: "bosch",
      host: /(jobs|careers)\.bosch\.com$/,
      // Custom-built portal, no config: extractOnce() calls
      // extractBoschJob() directly for this key instead.
      companyName: "Bosch"
    }
  ];

  function detectPlatform() {
    const host = window.location.hostname.toLowerCase();
    const href = window.location.href;

    for (const platform of PLATFORMS) {
      if (!platform.host) {
        continue;
      }
      if (platform.host.test(host)) {
        if (platform.urlHint && !platform.urlHint.test(href)) {
          continue;
        }
        return platform;
      }
    }

    for (const platform of PLATFORMS) {
      if (!platform.markers) {
        continue;
      }
      for (const marker of platform.markers) {
        try {
          if (document.querySelector(marker)) {
            return platform;
          }
        } catch (error) {
          continue;
        }
      }
    }

    return null;
  }

  // ---------------------------------------------------------------------
  // Merge + scoring
  // ---------------------------------------------------------------------

  function descriptionLength(data) {
    if (!data) {
      return 0;
    }
    if (data.description) {
      return data.description.length;
    }
    if (data.descriptionHtml) {
      return stripHtml(data.descriptionHtml).length;
    }
    return 0;
  }

  function mergeJobData(primary, fallback) {
    if (!fallback) {
      return primary || null;
    }
    if (!primary) {
      return fallback;
    }

    const merged = { ...primary };

    ["title", "company", "location", "salary"].forEach((field) => {
      if (!merged[field] && fallback[field]) {
        merged[field] = fallback[field];
      }
    });

    const currentLength = descriptionLength(merged);
    const fallbackLength = descriptionLength(fallback);
    const shouldReplace =
      (currentLength === 0 && fallbackLength > 0) ||
      (currentLength < 200 && fallbackLength > 400);

    if (shouldReplace) {
      merged.description = fallback.description || "";
      merged.descriptionHtml = fallback.descriptionHtml || "";
      merged.descriptionScoped = fallback.descriptionScoped !== false;
    }

    return merged;
  }

  function scoreJobData(data) {
    if (!data) {
      return 0;
    }
    let score = 0;
    if (data.title) {
      score += 4;
    }
    if (data.company) {
      score += 3;
    }
    if (data.location) {
      score += 2;
    }
    score += Math.min(descriptionLength(data) / 400, 8);
    return score;
  }

  function hasMeaningfulData(data) {
    if (!data) {
      return false;
    }
    return Boolean(
      data.title || data.company || data.location || data.description
    );
  }

  function isCompleteData(data) {
    if (!data) {
      return false;
    }
    const hasDescription = descriptionLength(data) > 120;
    return Boolean(data.title && data.location && hasDescription);
  }

  function finalizeJobData(data, siteKey) {
    if (!data) {
      return data;
    }

    const finalized = finalizeDescription(data, siteKey);
    const salary = data.salary || extractSalaryFromText(finalized.text || "");

    return {
      ...data,
      source: siteKey || data.source || "generic",
      url: window.location.href,
      title: cleanText(data.title || ""),
      company: cleanText(data.company || ""),
      location: cleanText(data.location || ""),
      description: finalized.text,
      descriptionHtml: finalized.html,
      salary: salary || ""
    };
  }

  // ---------------------------------------------------------------------
  // Extraction pipeline
  // ---------------------------------------------------------------------

  function extractOnce() {
    const platform = detectPlatform();

    const layers = [];
    if (platform && platform.key === "bosch") {
      try {
        layers.push(extractBoschJob());
      } catch (error) {
        // fall through to universal layers
      }
    } else if (platform && platform.config) {
      layers.push(makeExtractor(platform.key, platform.config)());
    }

    const layerBuilders = [
      extractJsonLdLayer,
      extractMicrodataLayer,
      extractEmbeddedJsonLayer,
      extractMetaLayer,
      extractHeuristicLayer
    ];
    for (const builder of layerBuilders) {
      try {
        const layer = builder();
        if (layer) {
          layers.push(layer);
        }
      } catch (error) {
        continue;
      }
    }

    let merged = null;
    for (const layer of layers) {
      merged = mergeJobData(merged, layer);
    }

    if (merged) {
      if (platform && platform.companyName) {
        // Hardcoded for single-tenant first-party portals (Amazon, Apple,
        // Google, Bosch...): the employer is unambiguous, so this always
        // wins over a guessed value (e.g. Apple's og:title format embeds the
        // internal team name where a generic parser expects "- Company").
        merged.company = platform.companyName;
      } else if (platform && platform.config && platform.config.companyFrom) {
        const shouldDerive = platform.preferCompanyFrom || !merged.company;
        if (shouldDerive) {
          const derived = deriveCompany(platform.config.companyFrom);
          if (derived) {
            merged.company = derived;
          }
        }
      }
      merged.source = platform ? platform.key : "generic";
    }

    return merged;
  }

  async function extractJobForSiteAsync() {
    const initialPlatform = detectPlatform();
    if (initialPlatform && initialPlatform.key === "linkedin") {
      const data = await extractLinkedInJobAsync();
      return finalizeJobData(data, "linkedin");
    }

    const spa = Boolean(initialPlatform && initialPlatform.spa);
    const delays = spa
      ? [0, 300, 700, 1200, 1800, 2500]
      : [0, 250, 600, 1100];

    let best = null;
    for (const delay of delays) {
      if (delay) {
        await waitFor(delay);
      }
      const data = extractOnce();
      if (scoreJobData(data) > scoreJobData(best)) {
        best = data;
      }
      if (isCompleteData(best)) {
        break;
      }
    }

    const platform = detectPlatform();
    return finalizeJobData(
      best || extractOnce() || {},
      platform ? platform.key : "generic"
    );
  }

  // ---------------------------------------------------------------------
  // LinkedIn (special-cased: SPA that lazily renders the description)
  // ---------------------------------------------------------------------

  function expandLinkedInDescription() {
    const selectors = [
      "button.show-more-less-html__button",
      "button.inline-show-more-text__button",
      "button[aria-label*='See more']",
      "button[aria-label*='Show more']",
      "button[aria-label*='More']"
    ];

    for (const selector of selectors) {
      const button = document.querySelector(selector);
      if (!button) {
        continue;
      }
      const expanded = button.getAttribute("aria-expanded");
      if (expanded === "true") {
        continue;
      }
      button.click();
      break;
    }
  }

  function isLikelyMetaNoise(value) {
    return /(applicants?|employees?|followers?|hours?|hrs?|days?|weeks?|minutes?|ago|updated|views?)/i.test(
      value
    );
  }

  function parseCompanyLocationFromMeta() {
    const ogDescription = metaContent("og:description");
    if (!ogDescription) {
      return { company: "", location: "" };
    }

    const parts = ogDescription
      .split("·")
      .map((part) => cleanText(part))
      .filter(Boolean);

    if (!parts.length) {
      return { company: "", location: "" };
    }

    const company = parts[0] || "";
    const location =
      parts.find((part, index) => index > 0 && !isLikelyMetaNoise(part)) || "";

    return { company, location };
  }

  function parseCompanyLocationFromPrimary() {
    const container =
      document.querySelector(
        ".job-details-jobs-unified-top-card__primary-description-container"
      ) ||
      document.querySelector(
        ".jobs-unified-top-card__primary-description-container"
      );

    if (!container) {
      return { company: "", location: "" };
    }

    const companyLink = container.querySelector("a");
    const company = cleanText(companyLink ? companyLink.innerText : "");

    const text = cleanText(container.textContent || "");
    const parts = text
      .split("·")
      .map((part) => cleanText(part))
      .filter(Boolean);

    const location =
      parts.find((part) => part && part !== company && !isLikelyMetaNoise(part)) ||
      "";

    return { company, location };
  }

  function parseLocationFromSubtitleGrouping() {
    const secondary = document.querySelector(
      ".jobs-unified-top-card__subtitle-secondary-grouping"
    );
    if (!secondary) {
      return "";
    }

    const text = cleanText(secondary.textContent || "");
    if (!text) {
      return "";
    }

    const parts = text
      .split("·")
      .map((part) => cleanText(part))
      .filter(Boolean);

    const candidate = parts.find((part) => !isLikelyMetaNoise(part)) || parts[0];
    return normalizeLocationText(candidate || "");
  }

  function extractLinkedInJob() {
    const jsonLd = extractJobFromJsonLd();
    const metaFallback = parseCompanyLocationFromMeta();
    const primaryFallback = parseCompanyLocationFromPrimary();
    const titleCompanyFromDoc = parseTitleCompanyFromString(document.title);
    const salaryFromJsonLd = getSalaryFromJsonLd(jsonLd);

    const title =
      (jsonLd && jsonLd.title ? cleanText(jsonLd.title) : "") ||
      textFromSelectors([
        ".job-details-jobs-unified-top-card__job-title h1",
        "h1.top-card-layout__title",
        "h1.topcard__title",
        "h1.jobs-unified-top-card__job-title",
        "h1.t-24",
        "h1.t-20",
        "h1"
      ]) ||
      metaContent("og:title") ||
      titleCompanyFromDoc.title;

    const company = textFromSelectors([
      ".job-details-jobs-unified-top-card__company-name a",
      ".job-details-jobs-unified-top-card__company-name",
      ".jobs-unified-top-card__company-name a",
      ".jobs-unified-top-card__company-name",
      ".jobs-unified-top-card__subtitle-primary-grouping a",
      ".jobs-unified-top-card__subtitle-primary-grouping",
      ".jobs-unified-top-card__company-name-wrapper a",
      ".jobs-unified-top-card__company-name-wrapper",
      "a[data-control-name='job_details_company_link']",
      "a.topcard__org-name-link",
      ".top-card-layout__company-name",
      ".top-card-layout__second-subline a",
      ".jobs-unified-top-card__primary-description-container a",
      "a[data-tracking-control-name='public_jobs_topcard-org-name']"
    ]);

    const location = textFromSelectors([
      ".job-details-jobs-unified-top-card__primary-description-container span.jobs-unified-top-card__bullet",
      ".top-card-layout__first-subline .top-card-layout__bullet",
      ".jobs-unified-top-card__bullet",
      ".jobs-unified-top-card__location",
      ".jobs-unified-top-card__subtitle-secondary-grouping",
      ".jobs-unified-top-card__primary-description-container span.tvm__text",
      ".topcard__flavor--bullet",
      ".jobs-unified-top-card__primary-description-container .t-black--light",
      "span[data-control-name='job_details_location']",
      "span[data-tracking-control-name='public_jobs_topcard-location']"
    ]);

    const cityFromSelectors = normalizeLocationText(location);
    const cityFromJsonLd = jsonLd ? locationsFromJsonLd(jsonLd) : "";
    const cityFromFallbacks = normalizeLocationText(
      primaryFallback.location || metaFallback.location
    );
    const cityFromMeta = parseLocationFromMetaDescription();
    const cityFromSubtitle = parseLocationFromSubtitleGrouping();

    const descriptionSelectors = [
      ".show-more-less-html__markup",
      ".description__text",
      ".jobs-description__content",
      ".jobs-description__container",
      ".jobs-description-content__text",
      ".jobs-description-content__text--stretch",
      ".jobs-box__html-content",
      ".jobs-description__text",
      "[data-test-job-description]",
      "[data-test-description]",
      "#job-details",
      "section.description"
    ];

    const descriptionHtml =
      htmlFromSelectors(descriptionSelectors) ||
      (jsonLd && jsonLd.description
        ? normalizeRichDescription(jsonLd.description).html
        : "");

    const descriptionText = descriptionHtml
      ? stripHtml(descriptionHtml)
      : textFromSelectors(descriptionSelectors) ||
        (jsonLd && jsonLd.description
          ? normalizeRichDescription(jsonLd.description).text
          : "") ||
        metaNameContent("description") ||
        metaContent("og:description");

    return {
      source: "linkedin",
      title,
      company:
        company ||
        (jsonLd ? hiringOrgName(jsonLd.hiringOrganization) : "") ||
        titleCompanyFromDoc.company ||
        primaryFallback.company ||
        metaFallback.company,
      location:
        cityFromSelectors ||
        cityFromJsonLd ||
        cityFromFallbacks ||
        cityFromSubtitle ||
        cityFromMeta ||
        "",
      description: descriptionText,
      descriptionHtml,
      descriptionScoped: true,
      salary: salaryFromJsonLd
    };
  }

  // Extraction is strictly DOM-only: we read the page the user already
  // opened, in their own session. We deliberately do NOT call LinkedIn's
  // undocumented /jobs-guest/jobs/api/jobPosting/ endpoint -- issuing our own
  // requests to an internal API is a materially different act from reading
  // markup already rendered on screen, and not something this extension
  // should do.
  async function extractLinkedInJobAsync() {
    expandLinkedInDescription();

    let best = extractLinkedInJob();
    if (isCompleteData(best)) {
      return best;
    }

    const delays = [200, 350, 600, 900, 1200, 1600];
    for (const delay of delays) {
      await waitFor(delay);
      expandLinkedInDescription();
      const data = extractLinkedInJob();
      if (scoreJobData(data) > scoreJobData(best)) {
        best = data;
      }
      if (isCompleteData(best)) {
        return best;
      }
    }

    return best;
  }

  // ---------------------------------------------------------------------
  // Floating button + messaging
  //
  // Click: the button shows "Reading…" and asks the service worker to scan
  // every frame of the tab (SCAN_AND_OPEN). The worker keeps the merged result
  // for the popup and opens it. If the browser refuses to open the popup (the
  // window lost focus meanwhile), the button shows "Ready, click to open" and
  // the next click opens it. It never stays in "Reading…": after
  // SCAN_TIMEOUT_MS it opens the popup anyway, which then reads the page itself.
  //
  // Drag: the user can move the button anywhere. Its place is stored once per
  // user as the distance from the nearer side edge and from the bottom.
  //
  // Styles live in a shadow root with a constructed stylesheet, so the page's
  // CSS cannot restyle the button and a strict page CSP cannot block them.
  // ---------------------------------------------------------------------

  const SIZES = ["small", "medium", "large"];
  const DEFAULT_SIZE = "medium";
  const DEFAULT_POSITION = Object.freeze({ side: "right", x: 24, bottom: 72 });
  const EDGE_MARGIN = 8;
  const DRAG_THRESHOLD = 5;
  const SCAN_TIMEOUT_MS = 9000;
  const READY_TTL_MS = 115000; // the stored result expires after 2 minutes
  const BUTTON_LABEL = "Add to Tracker";
  const SETTING_KEYS = {
    enabled: "floatingButtonEnabled",
    size: "floatingButtonSize",
    position: "floatingButtonPosition",
    legacyOffset: "floatingButtonOffset" // 1.0.1: distance from the bottom only
  };

  function normalizeSize(value) {
    return SIZES.includes(value) ? value : DEFAULT_SIZE;
  }

  function normalizePosition(raw) {
    if (!raw || typeof raw !== "object") return null;
    const x = Number(raw.x);
    const bottom = Number(raw.bottom);
    if (!Number.isFinite(x) || !Number.isFinite(bottom)) return null;
    return { side: raw.side === "left" ? "left" : "right", x, bottom };
  }

  /**
   * The stored position, or the 1.0.1 bottom offset turned into one.
   * `migrated` says the caller should write the result and drop the old key.
   */
  function resolveStoredPosition(stored) {
    const data = stored || {};
    const position = normalizePosition(data[SETTING_KEYS.position]);
    if (position) return { position, migrated: false };
    const legacy = data[SETTING_KEYS.legacyOffset];
    if (legacy !== undefined && legacy !== null && Number.isFinite(Number(legacy))) {
      return {
        position: { side: "right", x: DEFAULT_POSITION.x, bottom: Math.max(Number(legacy), 0) },
        migrated: true
      };
    }
    return { position: { ...DEFAULT_POSITION }, migrated: false };
  }

  /** Keep the whole button inside the viewport, at least `margin` px from every edge. */
  function clampPosition(position, viewport, box, margin = EDGE_MARGIN) {
    const pos = normalizePosition(position) || { ...DEFAULT_POSITION };
    const maxX = Math.max(margin, viewport.width - box.width - margin);
    const maxBottom = Math.max(margin, viewport.height - box.height - margin);
    return {
      side: pos.side,
      x: Math.round(Math.min(Math.max(pos.x, margin), maxX)),
      bottom: Math.round(Math.min(Math.max(pos.bottom, margin), maxBottom))
    };
  }

  /** Where a dropped button sits, measured from the nearer side edge and the bottom. */
  function positionFromRect(rect, viewport, margin = EDGE_MARGIN) {
    const center = rect.left + rect.width / 2;
    const side = center < viewport.width / 2 ? "left" : "right";
    const x = side === "left" ? rect.left : viewport.width - rect.left - rect.width;
    const bottom = viewport.height - rect.top - rect.height;
    return clampPosition({ side, x, bottom }, viewport, rect, margin);
  }

  /** A press becomes a drag only after the pointer moved more than the threshold. */
  function isDragMove(dx, dy, threshold = DRAG_THRESHOLD) {
    return Math.hypot(dx, dy) > threshold;
  }

  const floating = {
    enabled: true,
    size: DEFAULT_SIZE,
    position: { ...DEFAULT_POSITION },
    state: "idle", // idle | scanning | ready
    scanToken: 0,
    scanUrl: "",
    scanTimer: null,
    readyTimer: null,
    press: null,
    suppressClick: false,
    openFailed: false, // a Ready click could not open the popup either
    host: null,
    button: null
  };

  const BUTTON_CSS = `
    :host { all: initial; }
    .btn {
      box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
      gap: 6px; margin: 0; border: none; border-radius: 999px;
      background: #0f766e; color: #fff;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      font-size: 12px; font-weight: 600; line-height: 1; letter-spacing: normal;
      padding: 10px 16px; white-space: nowrap;
      box-shadow: 0 10px 18px rgba(15, 28, 37, 0.18);
      cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none;
      transition: background-color 120ms ease, box-shadow 120ms ease;
    }
    .btn:hover { background: #115e59; }
    .btn:focus { outline: none; }
    .btn:focus-visible { outline: 2px solid #fff; outline-offset: 0; box-shadow: 0 0 0 4px #0f766e, 0 10px 18px rgba(15, 28, 37, 0.18); }
    .btn[data-size="small"] { width: 40px; height: 40px; padding: 0; border-radius: 50%; }
    .btn[data-size="large"] { font-size: 15.6px; padding: 13px 21px; gap: 8px; }
    .btn[data-state="scanning"] { cursor: progress; }
    .btn.dragging { cursor: grabbing; box-shadow: 0 16px 28px rgba(15, 28, 37, 0.28); transition: none; }
    .icon { width: 1.25em; height: 1.25em; flex: none; display: block; }
    .btn[data-size="small"] .icon { width: 20px; height: 20px; }
    .spinner {
      box-sizing: border-box; flex: none; width: 1.1em; height: 1.1em;
      border: 2px solid rgba(255, 255, 255, 0.35); border-top-color: #fff; border-radius: 50%;
      animation: atc-spin 0.8s linear infinite;
    }
    .btn[data-size="small"] .spinner { width: 18px; height: 18px; }
    @keyframes atc-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) {
      .btn { transition: none; }
      .spinner { animation: none; border: 2px dotted #fff; }
    }
  `;

  let buttonSheet = null;
  function attachStyles(shadow) {
    try {
      if (!buttonSheet) {
        buttonSheet = new CSSStyleSheet();
        buttonSheet.replaceSync(BUTTON_CSS);
      }
      shadow.adoptedStyleSheets = [buttonSheet];
      return;
    } catch (error) {
      // No constructable stylesheets (very old engine, test DOM): fall back.
    }
    const style = document.createElement("style");
    style.textContent = BUTTON_CSS;
    shadow.appendChild(style);
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  function svgIcon(paths) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "icon");
    paths.forEach(([tag, attrs]) => {
      const node = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
      svg.appendChild(node);
    });
    return svg;
  }
  // The extension's mark: a check in a square.
  const markIcon = () =>
    svgIcon([
      ["rect", { x: "3.5", y: "3.5", width: "17", height: "17", rx: "4" }],
      ["path", { d: "M8 12.4l2.8 2.8L16.2 9.6" }]
    ]);
  const checkIcon = () => svgIcon([["path", { d: "M5 12.5l4.5 4.5L19 7.5" }]]);

  function renderButton() {
    const button = floating.button;
    if (!button) return;
    const small = floating.size === "small";
    const parts = [];
    let label = BUTTON_LABEL;
    let text = BUTTON_LABEL;
    if (floating.state === "scanning") {
      const spinner = document.createElement("span");
      spinner.className = "spinner";
      spinner.setAttribute("aria-hidden", "true");
      parts.push(spinner);
      text = "Reading…";
      label = "Reading the job posting…";
    } else if (floating.state === "ready" && floating.openFailed) {
      parts.push(checkIcon());
      text = "Open from the toolbar icon";
      label = "Job read, but Chrome could not open the tracker here. Click the Application Tracker icon in the toolbar";
    } else if (floating.state === "ready") {
      parts.push(checkIcon());
      text = "Ready, click to open";
      label = "Ready. Click to open the tracker";
    } else if (small) {
      parts.push(markIcon());
    }
    if (!small) {
      const span = document.createElement("span");
      span.textContent = text;
      parts.push(span);
    }
    button.replaceChildren(...parts);
    button.dataset.size = floating.size;
    button.dataset.state = floating.state;
    // The accessible name is the visible text where there is one, so speech
    // input ("click Add to Tracker") keeps working; the small button has none.
    if (small || floating.state === "scanning" || floating.state === "ready") {
      button.setAttribute("aria-label", label);
    } else {
      button.removeAttribute("aria-label");
    }
    button.title = floating.state === "idle" ? BUTTON_LABEL : label;
    if (floating.state === "scanning") {
      button.setAttribute("aria-busy", "true");
      button.setAttribute("aria-disabled", "true");
    } else {
      button.removeAttribute("aria-busy");
      button.removeAttribute("aria-disabled");
    }
  }

  function viewportSize() {
    const root = document.documentElement;
    return {
      width: (root && root.clientWidth) || window.innerWidth || 0,
      height: window.innerHeight || (root && root.clientHeight) || 0
    };
  }

  function buttonBox() {
    const rect = floating.host ? floating.host.getBoundingClientRect() : null;
    if (rect && rect.width && rect.height) return { width: rect.width, height: rect.height };
    return floating.size === "small" ? { width: 40, height: 40 } : { width: 140, height: 40 };
  }

  function placeHost() {
    const host = floating.host;
    if (!host) return;
    const pos = clampPosition(floating.position, viewportSize(), buttonBox());
    host.style.top = "auto";
    host.style.bottom = `${pos.bottom}px`;
    if (pos.side === "left") {
      host.style.left = `${pos.x}px`;
      host.style.right = "auto";
    } else {
      host.style.right = `${pos.x}px`;
      host.style.left = "auto";
    }
  }

  function setFloatingState(next) {
    if (next !== "ready") floating.openFailed = false;
    floating.state = next;
    clearTimeout(floating.readyTimer);
    if (next === "ready") {
      floating.readyTimer = setTimeout(() => setFloatingState("idle"), READY_TTL_MS);
    }
    if (next !== "scanning") {
      clearTimeout(floating.scanTimer);
    }
    renderButton();
    placeHost(); // the width changes with the label
  }

  function sendToWorker(message, callback) {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        const failed = chrome.runtime.lastError;
        if (callback) callback(failed ? null : response);
      });
    } catch (error) {
      // Extension updated or reloaded: this copy of the script is orphaned.
      if (callback) callback(null);
    }
  }

  function openPopupFromButton({ fromReady = false } = {}) {
    sendToWorker({ type: "OPEN_POPUP" }, (response) => {
      if (response && response.opened) {
        setFloatingState("idle");
        return;
      }
      setFloatingState("ready");
      if (fromReady) {
        // Even a fresh click could not open it: say where else to click.
        floating.openFailed = true;
        renderButton();
        placeHost();
      }
    });
  }

  function startScan() {
    const token = ++floating.scanToken;
    floating.scanUrl = location.href;
    setFloatingState("scanning");
    floating.scanTimer = setTimeout(() => {
      if (token !== floating.scanToken || floating.state !== "scanning") return;
      // The worker never answered: open the popup anyway; it reads the page itself.
      floating.scanToken += 1;
      openPopupFromButton();
    }, SCAN_TIMEOUT_MS);

    sendToWorker({ type: "SCAN_AND_OPEN" }, (response) => {
      if (token !== floating.scanToken) return;
      floating.scanToken += 1;
      if (!response) {
        openPopupFromButton();
        return;
      }
      setFloatingState(response.opened ? "idle" : "ready");
    });
  }

  function onFloatingClick(event) {
    if (floating.suppressClick) {
      floating.suppressClick = false;
      event.preventDefault();
      return;
    }
    if (floating.state === "scanning") {
      return;
    }
    if (floating.state === "ready" && location.href === floating.scanUrl) {
      openPopupFromButton({ fromReady: true });
      return;
    }
    startScan();
  }

  function onPointerDown(event) {
    if (event.button !== 0 || !floating.host) return;
    const rect = floating.host.getBoundingClientRect();
    floating.press = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      dragging: false
    };
    // Capture now: a quick flick leaves the button before the first move event,
    // and without capture the moves would go to the page instead.
    try {
      floating.button.setPointerCapture(event.pointerId);
    } catch (error) {
      // Synthetic or already released pointer.
    }
  }

  function onPointerMove(event) {
    const press = floating.press;
    if (!press || event.pointerId !== press.id) return;
    const dx = event.clientX - press.startX;
    const dy = event.clientY - press.startY;
    if (!press.dragging) {
      if (!isDragMove(dx, dy)) return;
      press.dragging = true;
      floating.button.classList.add("dragging");
    }
    const viewport = viewportSize();
    const box = buttonBox();
    const left = Math.min(Math.max(press.left + dx, EDGE_MARGIN), Math.max(EDGE_MARGIN, viewport.width - box.width - EDGE_MARGIN));
    const top = Math.min(Math.max(press.top + dy, EDGE_MARGIN), Math.max(EDGE_MARGIN, viewport.height - box.height - EDGE_MARGIN));
    const host = floating.host;
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.right = "auto";
    host.style.bottom = "auto";
    event.preventDefault();
  }

  function onPointerUp(event) {
    const press = floating.press;
    if (!press || event.pointerId !== press.id) return;
    floating.press = null;
    if (!press.dragging) return; // a press without movement stays a click
    floating.button.classList.remove("dragging");
    // The click that follows this pointerup must not start a scan.
    floating.suppressClick = true;
    setTimeout(() => {
      floating.suppressClick = false;
    }, 400);
    floating.position = positionFromRect(floating.host.getBoundingClientRect(), viewportSize());
    placeHost();
    try {
      chrome.storage.local.set({ [SETTING_KEYS.position]: floating.position });
    } catch (error) {
      // Orphaned script: the position holds until reload.
    }
  }

  function onPointerCancel(event) {
    const press = floating.press;
    if (!press || event.pointerId !== press.id) return;
    floating.press = null;
    if (floating.button) floating.button.classList.remove("dragging");
    placeHost();
  }

  function createFloatingButton() {
    const host = document.createElement("div");
    host.id = FLOATING_BUTTON_ID;
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;display:block;";
    const shadow = host.attachShadow({ mode: "open" });
    attachStyles(shadow);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.addEventListener("click", onFloatingClick);
    button.addEventListener("pointerdown", onPointerDown);
    button.addEventListener("pointermove", onPointerMove);
    button.addEventListener("pointerup", onPointerUp);
    button.addEventListener("pointercancel", onPointerCancel);
    shadow.appendChild(button);
    floating.host = host;
    floating.button = button;
    renderButton();
    return host;
  }

  // Called on load, on every settings change and by the observer below when
  // the page rebuilds its DOM. It only (re)attaches; it never moves the button.
  function ensureFloatingButton() {
    if (!IS_TOP_FRAME) {
      return;
    }

    const existing = document.getElementById(FLOATING_BUTTON_ID);
    if (!floating.enabled) {
      if (existing) {
        existing.remove();
      }
      return;
    }

    if (existing) {
      return;
    }

    if (!document.body) {
      return;
    }

    const host = floating.host || createFloatingButton();
    document.body.appendChild(host);
    placeHost();
  }

  function applyFloatingSettings(data) {
    floating.enabled = typeof data[SETTING_KEYS.enabled] === "boolean" ? data[SETTING_KEYS.enabled] : true;
    floating.size = normalizeSize(data[SETTING_KEYS.size]);
    floating.position = resolveStoredPosition(data).position;
    renderButton();
    ensureFloatingButton();
    placeHost();
  }

  function loadFloatingSettings() {
    try {
      chrome.storage.local.get(Object.values(SETTING_KEYS), (data) => {
        if (chrome.runtime.lastError) {
          return;
        }
        const resolved = resolveStoredPosition(data || {});
        if (resolved.migrated) {
          chrome.storage.local.set({ [SETTING_KEYS.position]: resolved.position });
          chrome.storage.local.remove(SETTING_KEYS.legacyOffset);
        }
        applyFloatingSettings(data || {});
      });
    } catch (error) {
      // Extension context may be gone (e.g. after an update); ignore.
    }
  }

  if (IS_TOP_FRAME) {
    loadFloatingSettings();

    // Every open tab follows a change made in the popup, not only the active one.
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (Object.values(SETTING_KEYS).some((key) => key in changes)) {
          loadFloatingSettings();
        }
      });
    } catch (error) {
      // No storage events (orphaned script, test DOM).
    }

    window.addEventListener("resize", () => placeHost());

    let observerScheduled = false;
    const floatingObserver = new MutationObserver(() => {
      if (observerScheduled) {
        return;
      }
      observerScheduled = true;
      setTimeout(() => {
        observerScheduled = false;
        ensureFloatingButton();
      }, 500);
    });

    floatingObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message) {
      return false;
    }
    if (message.type === "EXTRACT_JOB") {
      extractJobForSiteAsync()
        .then((data) => {
          sendResponse(data);
        })
        .catch(() => {
          sendResponse(null);
        });
      return true;
    }
    // The worker asks every frame; each answers on its own (tabs.sendMessage
    // hands only the first reply back), first an ack, then the result.
    if (message.type === "SCAN_FRAME") {
      const scanId = message.scanId;
      sendToWorker({ type: "SCAN_ACK", scanId });
      extractJobForSiteAsync()
        .then((job) => sendToWorker({ type: "SCAN_RESULT", scanId, job: job || null }))
        .catch(() => sendToWorker({ type: "SCAN_RESULT", scanId, job: null }));
      return false;
    }
    // The popup checks that a stored scan result belongs to the page still open.
    if (message.type === "GET_PAGE_URL" && IS_TOP_FRAME) {
      sendResponse({ url: location.href });
      return false;
    }
    return false;
  });

  // Exposed for popup-driven injection: the popup calls this via
  // chrome.scripting.executeScript in every frame and picks the best result.
  // `floatingButton` is the button's pure logic, for the tests.
  window.__applicationTracker = {
    extract: () => extractJobForSiteAsync(),
    floatingButton: {
      normalizeSize,
      normalizePosition,
      resolveStoredPosition,
      clampPosition,
      positionFromRect,
      isDragMove,
      DEFAULT_POSITION,
      EDGE_MARGIN,
      DRAG_THRESHOLD
    }
  };
})();
