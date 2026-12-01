/**
 * Reads the Gmail inbox the user already has open, on their own screen, and
 * offers to update their tracker when an email looks like an application
 * outcome.
 *
 * Hard rules, in order of importance:
 *
 *  1. Email content NEVER leaves this page. Matching happens here, in memory.
 *     What crosses to the background worker is the user's own click -- "mark
 *     Acme as rejected" -- and nothing else.
 *  2. The passive watcher reads subject, sender and preview snippet only. The
 *     user-triggered scan additionally matches against the text of a message
 *     the USER has opened on their screen -- we never open one ourselves.
 *  3. Nothing is written to the tracker without an explicit click.
 *
 * This script only runs if the user granted the optional mail.google.com
 * permission from Settings. It is not part of the default install.
 */

(() => {
  "use strict";

  if (window.__jobTrackerGmailLoaded) {
    return;
  }
  window.__jobTrackerGmailLoaded = true;

  const BANNER_ID = "job-tracker-mail-banner";
  const SEEN_KEY = "__jobTrackerSeenThreads";

  // Gmail's class names are obfuscated and change without warning. Each of
  // these is a best-effort guess with a structural fallback; if they all miss we
  // simply do nothing, which is the correct failure mode for a feature nobody
  // asked to be loud.
  const ROW = "tr.zA";
  const SUBJECT = ".bog";
  const SNIPPET = ".y2";
  const SENDER = ".yX span[email], .yW span[email]";

  // Threads already offered this session. Prevents re-prompting on every
  // repaint, which Gmail does constantly.
  const seen = new Set();

  let applications = [];
  let enabled = false;
  // The classifier engine, published on the shared isolated-world global by
  // lib/mail-scan.js, which is registered ahead of this file.
  let mailScan = null;

  function text(node) {
    return node ? (node.textContent || "").trim() : "";
  }

  /** Pull what we need from one thread row. Returns null if the row is unreadable. */
  function readRow(row) {
    const subjectEl = row.querySelector(SUBJECT);
    const senderEl = row.querySelector(SENDER);
    if (!subjectEl && !senderEl) {
      return null;
    }

    const snippetEl = row.querySelector(SNIPPET);
    const from = senderEl ? senderEl.getAttribute("email") || "" : "";
    const fromName = senderEl ? senderEl.getAttribute("name") || text(senderEl) : "";

    return {
      from,
      fromName,
      subject: text(subjectEl),
      // Gmail prefixes the snippet with a dash; harmless, but tidy it.
      snippet: text(snippetEl).replace(/^[–—-]\s*/, "")
    };
  }

  function rowKey(email) {
    return `${email.from}|${email.subject}`.slice(0, 200);
  }

  function removeBanner() {
    const existing = document.getElementById(BANNER_ID);
    if (existing) {
      existing.remove();
    }
  }

  /**
   * Build the prompt entirely with createElement + textContent. The subject and
   * company come from an email; treating them as markup would be an XSS hole
   * with a very silly root cause.
   */
  function showBanner(suggestion) {
    removeBanner();

    const banner = document.createElement("div");
    banner.id = BANNER_ID;
    banner.style.cssText = [
      "position:fixed",
      "right:24px",
      "bottom:24px",
      "z-index:2147483647",
      "max-width:340px",
      "padding:14px 16px",
      "border-radius:10px",
      "background:#0f766e",
      "color:#fff",
      "box-shadow:0 12px 32px rgba(0,0,0,.28)",
      "font:13px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif"
    ].join(";");

    const title = document.createElement("div");
    title.style.cssText = "font-weight:600;margin-bottom:2px";
    title.textContent = `Looks like a ${suggestion.outcome.toLowerCase()}`;

    const detail = document.createElement("div");
    detail.style.cssText = "opacity:.9;margin-bottom:10px";
    detail.textContent = suggestion.title
      ? `${suggestion.company} — ${suggestion.title}`
      : suggestion.company;

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px";

    const update = document.createElement("button");
    update.type = "button";
    update.textContent = `Mark as ${suggestion.outcome}`;
    update.style.cssText =
      "flex:1;padding:7px 10px;border:none;border-radius:6px;background:#fff;color:#0f766e;" +
      "font:inherit;font-weight:600;cursor:pointer";

    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "Not this";
    dismiss.style.cssText =
      "padding:7px 10px;border:1px solid rgba(255,255,255,.5);border-radius:6px;" +
      "background:transparent;color:#fff;font:inherit;cursor:pointer";

    const status = document.createElement("div");
    status.style.cssText = "margin-top:8px;font-size:12px;opacity:.9";

    update.addEventListener("click", () => {
      update.disabled = true;
      dismiss.disabled = true;
      status.textContent = "Updating…";

      chrome.runtime.sendMessage(
        {
          type: "APPLY_STATUS_UPDATE",
          payload: {
            company: suggestion.company,
            applicationId: suggestion.applicationId,
            status: suggestion.outcome
          }
        },
        (response) => {
          if (chrome.runtime.lastError || !response || !response.ok) {
            status.textContent =
              (response && response.error) || "Couldn't update. Open the extension and try again.";
            update.disabled = false;
            dismiss.disabled = false;
            return;
          }
          status.textContent = "Updated.";
          // Reflect it locally so we don't offer the same change again.
          const app = applications.find((a) => a.id === suggestion.applicationId);
          if (app) {
            app.status = suggestion.outcome;
          }
          setTimeout(removeBanner, 1400);
        }
      );
    });

    dismiss.addEventListener("click", removeBanner);

    actions.append(update, dismiss);
    banner.append(title, detail, actions, status);
    document.body.appendChild(banner);
  }

  function scan() {
    if (scanMode) {
      return; // Scan mode owns the page; no competing banners.
    }
    if (!enabled || !mailScan || !applications.length || document.getElementById(BANNER_ID)) {
      return;
    }

    let rows;
    try {
      rows = document.querySelectorAll(ROW);
    } catch (error) {
      return;
    }

    // Only the visible page of the inbox, newest first. Scanning hundreds of
    // rows on every mutation would make Gmail feel broken.
    for (const row of Array.from(rows).slice(0, 40)) {
      const email = readRow(row);
      if (!email) {
        continue;
      }

      const key = rowKey(email);
      if (seen.has(key)) {
        continue;
      }

      const suggestion = mailScan.suggestUpdate(email, applications);
      if (suggestion) {
        seen.add(key);
        showBanner(suggestion);
        return; // One prompt at a time.
      }
      seen.add(key);
    }
  }

  // Gmail mutates constantly. Debounce hard.
  let pending = false;
  function scheduleScan() {
    if (pending) {
      return;
    }
    pending = true;
    setTimeout(() => {
      pending = false;
      try {
        scan();
      } catch (error) {
        // Never let a DOM change in Gmail throw into their page.
      }
    }, 800);
  }

  // -------------------------------------------------------------------------
  // Inbox scan: user-triggered from the popup, drives Gmail's own search UI.
  //
  // The extension does NOT judge these emails. Rejection language lives in
  // message bodies we never read — subjects usually say nothing — so any
  // verdict produced up here is a guess, and guessed wrong in the field. The
  // search results themselves are the review list: each row matching a tracked
  // company gets inline badges, one per open application there (just the named
  // one when the row mentions the position, all of them when it doesn't), and
  // the human — who can see the whole email — clicks the one it's about.
  //
  // When the user opens a message from the results, the same badges appear in
  // a panel under the subject, matched against the text now on their screen —
  // bodies usually name the position where subjects don't.
  //
  // Privacy contract unchanged: everything read stays on-device; we never
  // open a message ourselves; nothing is written without a click.
  // -------------------------------------------------------------------------

  const JOB_KEY = "mailScanJob";
  const BAR_ID = "job-tracker-scan-bar";
  const CHIP_ATTR = "data-jobtracker-chip";
  const ROW_SEEN_ATTR = "data-jobtracker-seen";
  const MSG_PANEL_ATTR = "data-jobtracker-msgpanel";

  // Conversation view (an opened email). Same caveat as the row selectors:
  // obfuscated Gmail classes, verified in the field, may rot without warning.
  const OPEN_SUBJECT = "h2.hP";
  const OPEN_SENDER = "span.gD[email]";
  const OPEN_BODY = "div.a3s";

  // { queryIndex, outcome, label, marked } while a scan drives the page.
  let scanMode = null;

  /**
   * Gmail navigates to a search asynchronously; until the results render, the
   * previous view — possibly the previous step's results, with a different
   * outcome — is still on screen, and annotating it would offer "Mark as
   * Offer" chips on rejection emails. The search box reflects the query only
   * once the view actually swapped, so gate on it instead of guessing with
   * timers. If the selector ever rots we fail open: a transient mislabel
   * during navigation beats a permanently dead feature.
   */
  function scanViewReady() {
    if (!scanMode || !mailScan) {
      return false;
    }
    const input = document.querySelector("form input[name='q'], input[aria-label='Search mail']");
    if (!input) {
      return true;
    }
    const want = mailScan.buildScanQueries()[scanMode.queryIndex].q.replace(/\s+/g, " ").trim();
    const have = (input.value || "").replace(/\s+/g, " ").trim();
    return have === want || (have.length > 0 && have.slice(0, 24) === want.slice(0, 24));
  }

  function annotateRows() {
    if (!scanMode || !mailScan || !scanViewReady()) {
      return;
    }
    for (const row of document.querySelectorAll(ROW)) {
      const email = readRow(row);
      if (!email) {
        continue;
      }

      // Gmail recycles row nodes two ways: swapping the email under a node
      // (marker keyed on the email catches that) and rebuilding a row's
      // children while the node — marker included — survives. The second one
      // silently eats our chips, e.g. when coming back to results from an
      // opened message, so "seen" alone is not enough: a row whose marker
      // says it was annotated must still actually carry the chips.
      const key = rowKey(email);
      if (row.getAttribute(ROW_SEEN_ATTR) === key && row.querySelector(`[${CHIP_ATTR}]`)) {
        continue;
      }
      row.setAttribute(ROW_SEEN_ATTR, key);
      row.querySelectorAll(`[${CHIP_ATTR}]`).forEach((el) => el.remove());

      const subjectEl = row.querySelector(SUBJECT);
      const host = (subjectEl && subjectEl.closest("td")) || subjectEl || row.lastElementChild;
      if (!host) {
        continue;
      }

      // Every result row gets an action: matched rows their application
      // chips, unmatched rows a Link picker — the search found rejection
      // language in this email either way, and "no button at all" reads as
      // the feature being broken when the match merely failed. Marks made on
      // this email earlier in the session stay visible across rebuilds.
      const matches = mailScan.matchApplications(email, applications);
      const display = [...markedForEmail(key, matches), ...matches];
      const wrap = document.createElement("span");
      wrap.setAttribute(CHIP_ATTR, "1");
      wrap.style.cssText = "display:inline-flex;gap:4px;margin-left:8px;vertical-align:middle";
      if (display.length) {
        for (const app of display.slice(0, 3)) {
          wrap.appendChild(buildChip(app, 34, key));
        }
      } else {
        wrap.appendChild(buildLinkChip(key));
      }
      host.appendChild(wrap);
    }
  }

  // Chip state per application id, for the whole scan session. Gmail rebuilds
  // row children under us and we rebuild the panel when the body streams in;
  // without this map, a rebuild mid-request orphans the "Updating…" button
  // (its response lands on a detached node, and a fresh enabled chip invites
  // a duplicate write) and a rebuild after success erases the ✓ confirmation.
  const chipMarks = new Map(); // app.id -> { state: "inflight"|"done"|"error", outcome, error, emailKey }

  // Chips are addressed in the DOM by an opaque per-session alias, never by
  // the real application id: after a sync those ids are Notion page ids /
  // sheet row numbers, and Gmail's page world can read any attribute we set.
  let chipAliasSeq = 0;
  const chipAlias = new Map(); // app.id -> "a<N>"
  function aliasFor(id) {
    if (!chipAlias.has(id)) {
      chipAliasSeq += 1;
      chipAlias.set(id, `a${chipAliasSeq}`);
    }
    return chipAlias.get(id);
  }

  function paintChip(chip, app) {
    const mark = chipMarks.get(app.id);
    if (mark && mark.state === "done") {
      chip.disabled = true;
      chip.textContent = `✓ ${mark.outcome}`;
      chip.style.background = "#0f766e";
      chip.style.color = "#fff";
    } else if (mark && mark.state === "inflight") {
      chip.disabled = true;
      chip.textContent = "Updating…";
    } else if (mark && mark.state === "error") {
      chip.disabled = false;
      chip.textContent = "Retry";
      chip.title = mark.error || "Update failed.";
    } else {
      chip.disabled = false;
      chip.textContent = chip.getAttribute("data-jobtracker-label");
    }
  }

  function paintAllChips(app) {
    document
      .querySelectorAll(`[data-jobtracker-app="${aliasFor(app.id)}"]`)
      .forEach((chip) => paintChip(chip, app));
  }

  /**
   * Mark one application with the current step's outcome. All chip clicks —
   * row chips, panel chips, Link-menu items — funnel through here, so the
   * double-fire guard and the counter live in exactly one place.
   */
  async function markApplication(app, emailKey) {
    // Re-check the map, not the button: a rebuild may have produced a fresh
    // enabled node after the click that started the request.
    const existing = chipMarks.get(app.id);
    if (existing && (existing.state === "inflight" || existing.state === "done")) {
      return existing;
    }

    const outcome = scanMode ? scanMode.outcome : "Rejected";
    chipMarks.set(app.id, { state: "inflight", outcome, emailKey });
    paintAllChips(app);

    const response = await applyOne({ company: app.company, applicationId: app.id, outcome });

    if (response.ok) {
      chipMarks.set(app.id, { state: "done", outcome, emailKey });
      const tracked = applications.find((a) => a.id === app.id);
      if (tracked) {
        tracked.status = outcome;
      }
      if (scanMode) {
        scanMode.marked += 1;
        showScanBar();
      }
    } else {
      chipMarks.set(app.id, { state: "error", outcome, emailKey, error: response.error });
    }
    paintAllChips(app);
    return chipMarks.get(app.id);
  }

  /** Session marks tied to this email, so a rebuild keeps showing them. */
  function markedForEmail(emailKey, excluding) {
    return (applications || []).filter((app) => {
      const mark = chipMarks.get(app.id);
      return (
        mark &&
        mark.emailKey === emailKey &&
        !(excluding || []).some((other) => other.id === app.id)
      );
    });
  }

  function buildChip(app, maxLen = 34, emailKey = "") {
    const chip = document.createElement("button");
    chip.type = "button";
    const label = app.title ? `${app.title} @ ${app.company}` : app.company;
    chip.setAttribute("data-jobtracker-app", aliasFor(app.id));
    chip.setAttribute(
      "data-jobtracker-label",
      `✕ ${label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label}`
    );
    chip.title = `Mark "${label}" as ${scanMode ? scanMode.outcome : "Rejected"}`;
    chip.style.cssText =
      "padding:2px 8px;border:1px solid #0f766e;border-radius:999px;background:#e6f4f2;" +
      "color:#0f766e;font:600 11px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;" +
      "cursor:pointer;white-space:nowrap";
    paintChip(chip, app);

    chip.addEventListener("click", (event) => {
      // A row click opens the email; a chip click must not. And only REAL
      // clicks count: a page-world script can dispatch synthetic events at
      // our buttons, and a status write needs a human behind it.
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) {
        return;
      }
      markApplication(app, emailKey);
    });
    return chip;
  }

  // -------------------------------------------------------------------------
  // The Link picker: rows (and opened emails) where no tracked application
  // matched still carry an action. Company matching is best-effort text
  // matching and WILL miss — renamed companies, agency mail, subsidiaries —
  // and a silent miss looks like a broken feature. The picker lists every
  // open application; the human is the matcher of last resort.
  // -------------------------------------------------------------------------

  const MENU_ID = "job-tracker-link-menu";

  function openApplications() {
    return (applications || [])
      .filter((app) => app && app.company && app.id)
      .filter((app) => app.status !== "Rejected" && app.status !== "Offer")
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }

  function closeLinkMenu() {
    removeEl(MENU_ID);
    document.removeEventListener("click", onDocClickCloseMenu, true);
  }

  function onDocClickCloseMenu(event) {
    const menu = document.getElementById(MENU_ID);
    if (menu && !menu.contains(event.target)) {
      closeLinkMenu();
    }
  }

  function openLinkMenu(anchor, emailKey) {
    closeLinkMenu();
    const outcome = scanMode ? scanMode.outcome : "Rejected";

    const menu = document.createElement("div");
    menu.id = MENU_ID;
    menu.setAttribute(CHIP_ATTR, "1"); // swept by the same cleanup as chips
    menu.style.cssText = [
      "position:fixed",
      "z-index:2147483647",
      "min-width:260px",
      "max-width:340px",
      "max-height:300px",
      "overflow-y:auto",
      "padding:6px",
      "border:1px solid #d7d7d2",
      "border-radius:10px",
      "background:#fff",
      "box-shadow:0 12px 32px rgba(0,0,0,.18)",
      "font:12.5px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif"
    ].join(";");

    const head = document.createElement("div");
    head.style.cssText = "padding:4px 8px 6px;color:#6b6b66;font-weight:600";
    head.textContent = `Mark as ${outcome}:`;
    menu.appendChild(head);

    const open = openApplications();
    if (!open.length) {
      const empty = document.createElement("div");
      empty.style.cssText = "padding:4px 8px 6px;color:#6b6b66";
      empty.textContent = "No open applications to link.";
      menu.appendChild(empty);
    }

    for (const app of open.slice(0, 30)) {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = app.title ? `${app.title} — ${app.company}` : app.company;
      item.style.cssText =
        "display:block;width:100%;text-align:left;padding:5px 8px;border:none;" +
        "border-radius:6px;background:transparent;color:#1b1a16;font:inherit;cursor:pointer";
      item.addEventListener("mouseenter", () => (item.style.background = "#f0efe9"));
      item.addEventListener("mouseleave", () => (item.style.background = "transparent"));
      item.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.isTrusted) {
          return;
        }
        item.disabled = true;
        item.textContent = "Updating…";
        const mark = await markApplication(app, emailKey);
        if (mark && mark.state === "done") {
          item.textContent = `✓ ${mark.outcome}`;
          item.style.color = "#0f766e";
          setTimeout(closeLinkMenu, 900);
        } else {
          item.disabled = false;
          item.textContent = `Retry — ${(mark && mark.error) || "update failed"}`;
        }
      });
      menu.appendChild(item);
    }

    document.body.appendChild(menu);

    // Place near the anchor, clamped to the viewport; above it when the
    // bottom would overflow.
    const rect = anchor.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - menuRect.height - 6);
    }
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuRect.width - 8));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;

    // Defer the outside-click closer so the opening click doesn't trigger it.
    setTimeout(() => document.addEventListener("click", onDocClickCloseMenu, true), 0);
  }

  function buildLinkChip(emailKey) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = "＋ Link";
    chip.title = "No tracked application matched this email — pick one to mark";
    chip.style.cssText =
      "padding:2px 8px;border:1px dashed #a8a8a2;border-radius:999px;background:transparent;" +
      "color:#6b6b66;font:600 11px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;" +
      "cursor:pointer;white-space:nowrap";
    chip.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) {
        return;
      }
      openLinkMenu(chip, emailKey);
    });
    return chip;
  }

  /** The email the user has open on screen, or null when viewing a list. */
  function readOpenMessage() {
    let subjectEl = null;
    for (const el of document.querySelectorAll(OPEN_SUBJECT)) {
      // Gmail keeps previous views cached in hidden containers; only a
      // subject that is actually rendered counts as "open".
      if (el.offsetParent !== null) {
        subjectEl = el;
        break;
      }
    }
    if (!subjectEl) {
      return null;
    }

    const root = subjectEl.closest("div[role='main']") || document;

    // The FIRST sender is the thread starter — the recruiter or the ATS. The
    // last one is often the user's own polite reply ("thanks for letting me
    // know"), which would misattribute the thread to their own address. All
    // sender names and addresses go into the haystack anyway, so the company
    // still matches even when the rejection itself is collapsed and bodyless.
    const senders = Array.from(root.querySelectorAll(OPEN_SENDER));
    const senderEl = senders[0] || null;
    const senderText = senders
      .map((el) => `${el.getAttribute("name") || text(el)} ${el.getAttribute("email") || ""}`)
      .join(" ");

    // The visible text of the message the USER opened. Rejections rarely name
    // the position in the subject; the body almost always does. Read here,
    // matched here, never sent anywhere. Newest message first: it's the one
    // the panel exists for, and an earlier long email must not be able to
    // push it out of the budget.
    let body = "";
    for (const el of Array.from(root.querySelectorAll(OPEN_BODY)).reverse()) {
      body += ` ${el.innerText || ""}`;
      if (body.length > 4000) {
        break;
      }
    }

    // "you applied via LinkedIn" footers are near-universal in ATS mail and
    // would false-match a tracked application AT that job board.
    body = body.replace(
      /\b(?:via|on|through)\s+(?:LinkedIn|Indeed|XING|StepStone|Glassdoor|Monster)\b/gi,
      " "
    );

    return {
      subjectEl,
      email: {
        from: senderEl ? senderEl.getAttribute("email") || "" : "",
        fromName: senderEl ? senderEl.getAttribute("name") || text(senderEl) : "",
        subject: text(subjectEl),
        snippet: `${senderText} ${body}`.slice(0, 4000)
      }
    };
  }

  /**
   * Chips inside an opened email: a panel under the subject, so the user can
   * mark the application right where they read the rejection instead of
   * having to go back to the results list first.
   */
  function annotateOpenMessage() {
    if (scanMode && mailScan && !scanViewReady()) {
      return; // Mid-navigation: leave the previous view alone.
    }
    const open = scanMode && mailScan ? readOpenMessage() : null;
    if (!open) {
      document.querySelectorAll(`[${MSG_PANEL_ATTR}]`).forEach((el) => el.remove());
      return;
    }

    // Key on subject + query + how much body text has rendered. The subject
    // is the one stable identity of the open thread (the "last sender" flips
    // as messages stream in); the length bucket rebuilds the panel as the
    // body arrives so the match can narrow from "every open application at
    // Acme" to the one position the email names. Rebuilds are safe: chip
    // state lives in chipMarks, not in the nodes.
    const key = [
      open.email.subject.slice(0, 120),
      scanMode.queryIndex,
      Math.min(8, Math.floor(open.email.snippet.length / 800))
    ].join("|");
    let current = null;
    document.querySelectorAll(`[${MSG_PANEL_ATTR}]`).forEach((el) => {
      if (!current && el.getAttribute(MSG_PANEL_ATTR) === key) {
        current = el;
      } else {
        el.remove();
      }
    });
    if (current) {
      return;
    }

    // Applications already marked ON THIS EMAIL stay visible as ✓ chips even
    // though matchApplications now excludes them (their status is terminal)
    // — and even when they never text-matched at all (the Link picker's
    // case). The confirmation must not vanish from under the user's cursor.
    const matches = mailScan.matchApplications(open.email, applications);
    const emailKey = rowKey(open.email);
    const marked = applications.filter((app) => {
      const mark = chipMarks.get(app.id);
      return (
        mark &&
        !matches.some((other) => other.id === app.id) &&
        (mark.emailKey === emailKey || mailScan.matchesCompany(open.email, app.company))
      );
    });
    const display = [...marked, ...matches];

    const panel = document.createElement("div");
    panel.setAttribute(MSG_PANEL_ATTR, key);
    panel.setAttribute(CHIP_ATTR, "1"); // swept by the same cleanup as row chips
    panel.style.cssText =
      "display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:10px 0 4px;" +
      "padding:9px 12px;border:1px solid #cfe5e1;border-radius:10px;background:#f2faf8;" +
      "font:12.5px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif";

    const lead = document.createElement("span");
    lead.style.cssText = display.length ? "color:#0f766e;font-weight:600" : "color:#6b6b66";
    lead.textContent = display.length
      ? `Mark as ${scanMode.outcome}:`
      : "No tracked application matched this email.";
    panel.appendChild(lead);

    for (const app of display.slice(0, 6)) {
      panel.appendChild(buildChip(app, 60, emailKey));
    }
    // The human is the matcher of last resort, here too.
    panel.appendChild(buildLinkChip(emailKey));

    const host = open.subjectEl.closest(".ha") || open.subjectEl.parentElement;
    if (host) {
      host.appendChild(panel);
    }
  }

  let annotatePending = false;
  function scheduleAnnotate() {
    if (annotatePending) {
      return;
    }
    annotatePending = true;
    setTimeout(() => {
      annotatePending = false;
      try {
        annotateRows();
        annotateOpenMessage();
      } catch (error) {
        // Never throw into Gmail.
      }
    }, 600);
  }

  function barButtonCss(bg, color, border) {
    return (
      `padding:5px 12px;border:${border || "none"};border-radius:999px;background:${bg};` +
      `color:${color};font:600 12px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;cursor:pointer`
    );
  }

  /** The floating control bar shown while a scan drives the page. */
  function showScanBar() {
    if (!scanMode) {
      return;
    }
    let bar = document.getElementById(BAR_ID);
    if (!bar) {
      bar = document.createElement("div");
      bar.id = BAR_ID;
      bar.style.cssText = [
        "position:fixed",
        "left:50%",
        "transform:translateX(-50%)",
        "bottom:20px",
        "z-index:2147483647",
        "display:flex",
        "align-items:center",
        "gap:12px",
        "padding:10px 16px",
        "border-radius:999px",
        "background:#1b1a16",
        "color:#fff",
        "box-shadow:0 10px 28px rgba(0,0,0,.35)",
        "font:12.5px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif"
      ].join(";");
      document.body.appendChild(bar);
    }
    bar.replaceChildren();

    const text = document.createElement("span");
    text.textContent =
      `Showing emails with ${scanMode.label}. Green badges are your tracked applications — ` +
      `click one to mark it. Updated: ${scanMode.marked}`;
    bar.appendChild(text);

    const queries = mailScan.buildScanQueries();
    if (scanMode.queryIndex + 1 < queries.length) {
      const next = document.createElement("button");
      next.type = "button";
      next.textContent = `Next: ${queries[scanMode.queryIndex + 1].label} →`;
      next.style.cssText = barButtonCss("#fff", "#1b1a16");
      next.addEventListener("click", () => enterScanStep(scanMode.queryIndex + 1));
      bar.appendChild(next);
    }

    const done = document.createElement("button");
    done.type = "button";
    done.textContent = "Done";
    done.style.cssText = barButtonCss("transparent", "#fff", "1px solid rgba(255,255,255,.5)");
    done.addEventListener("click", exitScanMode);
    bar.appendChild(done);
  }

  function removeEl(id) {
    const el = document.getElementById(id);
    if (el) {
      el.remove();
    }
  }

  function applyOne(suggestion) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: "APPLY_STATUS_UPDATE",
          payload: {
            company: suggestion.company,
            applicationId: suggestion.applicationId,
            status: suggestion.outcome
          }
        },
        (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: "Extension not responding." });
            return;
          }
          resolve(response || { ok: false, error: "No response." });
        }
      );
    });
  }

  function enterScanStep(index) {
    const queries = mailScan.buildScanQueries();
    if (index >= queries.length) {
      exitScanMode();
      return;
    }
    scanMode = {
      queryIndex: index,
      outcome: queries[index].outcome,
      label: queries[index].label,
      marked: scanMode ? scanMode.marked : 0
    };

    // Fresh result set: clear per-row markers so it gets annotated anew.
    document.querySelectorAll(`[${ROW_SEEN_ATTR}]`).forEach((row) =>
      row.removeAttribute(ROW_SEEN_ATTR)
    );
    document.querySelectorAll(`[${CHIP_ATTR}]`).forEach((el) => el.remove());

    // Gmail's own deep-link, account-agnostic: the hash rides on whatever
    // /mail/u/N/ mailbox this tab is already signed into. No forced /u/0.
    window.location.hash = `search/${encodeURIComponent(queries[index].q)}`;
    showScanBar();
    scheduleAnnotate();
  }

  function exitScanMode() {
    scanMode = null;
    chipMarks.clear();
    chipAlias.clear();
    closeLinkMenu();
    removeEl(BAR_ID);
    document.querySelectorAll(`[${CHIP_ATTR}]`).forEach((el) => el.remove());
    document.querySelectorAll(`[${ROW_SEEN_ATTR}]`).forEach((row) =>
      row.removeAttribute(ROW_SEEN_ATTR)
    );
    // Leave the user back on their inbox rather than a search nobody typed.
    window.location.hash = "inbox";
  }

  async function checkForJob() {
    if (!enabled || !mailScan) {
      return;
    }
    const data = await new Promise((resolve) => chrome.storage.local.get([JOB_KEY], resolve));
    const job = data[JOB_KEY];
    if (!job || job.status !== "pending") {
      return;
    }
    // Claim-by-delete so a second Gmail tab doesn't start the same scan. The
    // flag must ALWAYS be claimed once seen — a pending flag left in storage
    // would hijack a Gmail tab opened days later.
    await new Promise((resolve) => chrome.storage.local.remove(JOB_KEY, resolve));

    // "Scan now" during a running scan is a restart: fresh session state,
    // fresh ids from the sync the popup just ran.
    scanMode = null;
    chipMarks.clear();
    chipAlias.clear();
    closeLinkMenu();
    enterScanStep(0);
  }

  async function boot() {
    const data = await new Promise((resolve) =>
      chrome.storage.local.get(["mailScanEnabled", "applicationIndex"], resolve)
    );

    enabled = data.mailScanEnabled === true;
    applications = Array.isArray(data.applicationIndex) ? data.applicationIndex : [];

    // An EMPTY index must not kill the boot: the popup syncs the index from
    // the tracker right before a scan, and this tab — possibly open since
    // before that sync — hears about it through the storage listener.
    if (!enabled) {
      return;
    }

    // lib/mail-scan.js is a classic content script registered ahead of this
    // one, sharing the same isolated world. Dynamic import would work in
    // Chrome but needs web_accessible_resources exposure, breaks in Firefox
    // MV3, and fails as a silent rejected promise — see lib/autofill.js.
    mailScan = globalThis.__jobTrackerMailScan || null;
    if (!mailScan) {
      console.error("[Application Tracker] mail-scan engine missing — check content script order");
      return;
    }

    const observer = new MutationObserver(() => {
      scheduleScan();
      scheduleAnnotate();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    scheduleScan();
    checkForJob();
  }

  // Keep the in-memory list fresh when the user saves a new job in another tab.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") {
      return;
    }
    if (changes.applicationIndex) {
      applications = changes.applicationIndex.newValue || [];
      // Fresh data invalidates every "already looked at this row" marker:
      // a row stamped "no match" may match an application saved seconds ago.
      document.querySelectorAll(`[${ROW_SEEN_ATTR}]`).forEach((row) =>
        row.removeAttribute(ROW_SEEN_ATTR)
      );
      document.querySelectorAll(`[${MSG_PANEL_ATTR}]`).forEach((el) => el.remove());
      if (scanMode) {
        scheduleAnnotate();
      }
    }
    if (changes.mailScanEnabled) {
      enabled = changes.mailScanEnabled.newValue === true;
      if (!enabled) {
        removeBanner();
        if (scanMode) {
          // The Settings toggle is the off switch for everything this script
          // does, including a scan already in progress.
          exitScanMode();
        }
      }
    }
    // A scan requested from the popup while this tab was already open.
    if (changes[JOB_KEY] && changes[JOB_KEY].newValue) {
      checkForJob();
    }
  });

  boot();
})();
