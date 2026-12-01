/**
 * Autofill trigger. Runs on the ATS apply domains, stays invisible until an
 * application form is actually present, then offers one button.
 *
 * Split of responsibilities: the profile lives in storage and is handed out by
 * the background worker — this script asks for it in one message and receives
 * either a profile or a human-readable refusal. Email
 * content taught us the pattern: keep page-world scripts dumb.
 *
 * This never submits the form. It fills, reports what it filled, and leaves
 * the submit click to the human — captchas sit on that path, and a tool that
 * auto-applies on someone's behalf is a liability, not a feature.
 */

(() => {
  "use strict";

  if (window.__jobTrackerAutofillLoaded) {
    return;
  }
  window.__jobTrackerAutofillLoaded = true;

  const BUTTON_ID = "job-tracker-autofill-button";
  const TOAST_ID = "job-tracker-autofill-toast";

  let engine = null;
  let running = false;

  function removeEl(id) {
    const el = document.getElementById(id);
    if (el) {
      el.remove();
    }
  }

  function toast(message, ms = 6000) {
    removeEl(TOAST_ID);
    const el = document.createElement("div");
    el.id = TOAST_ID;
    el.textContent = message;
    el.style.cssText = [
      "position:fixed",
      "right:24px",
      "bottom:180px",
      "z-index:2147483647",
      "max-width:320px",
      "padding:12px 16px",
      "border-radius:10px",
      "background:#1b1a16",
      "color:#fff",
      "box-shadow:0 12px 32px rgba(0,0,0,.3)",
      "font:13px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif"
    ].join(";");
    document.body.appendChild(el);
    setTimeout(() => removeEl(TOAST_ID), ms);
  }

  function humanizeResult(result) {
    const n = result.filled.length;
    const parts = [];
    parts.push(n === 0 ? "No fields filled" : `Filled ${n} field${n === 1 ? "" : "s"}`);
    if (result.resumeAttached) {
      parts.push("resume attached");
    }
    return `${parts.join(", ")}. Review everything before you submit.`;
  }

  async function runFill() {
    if (running || !engine) {
      return;
    }
    running = true;

    const button = document.getElementById(BUTTON_ID);
    if (button) {
      button.disabled = true;
      button.textContent = "Filling…";
    }

    try {
      // Check for a form before asking for the profile, so "you're on the
      // wrong page" never masquerades as a profile problem.
      if (!engine.detectAdapter(document, location.hostname)) {
        toast(
          "No application form found on this page. Open the Apply form first, then click again.",
          8000
        );
        return;
      }

      const response = await new Promise((resolve) =>
        chrome.runtime.sendMessage({ type: "AUTOFILL_GET_PROFILE" }, (r) =>
          resolve(chrome.runtime.lastError ? null : r)
        )
      );

      if (!response) {
        toast("Extension not responding. Reload the page and try again.");
        return;
      }
      if (!response.ok) {
        toast(response.error || "Open the extension to set up autofill.");
        return;
      }

      const result = await engine.fillApplication(response.profile, document, location.hostname);
      toast(humanizeResult(result), 8000);
    } catch (error) {
      toast(`Could not fill this form. ${(error && error.message) || ""}`.trim());
    } finally {
      running = false;
      const btn = document.getElementById(BUTTON_ID);
      if (btn) {
        btn.disabled = false;
        btn.textContent = "⚡ Fill application";
      }
    }
  }

  function ensureButton() {
    if (!engine || document.getElementById(BUTTON_ID) || !document.body) {
      return;
    }
    // Deliberately NOT gated on detectAdapter. On Lever the form lives at
    // /apply and on Ashby behind an "Application" tab, so gating here meant a
    // user standing on the posting page saw no button and no reason why. The
    // button shows on every supported host; clicking it on a page without a
    // form explains what to do instead of failing quietly.

    const button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.textContent = "⚡ Fill application";
    // Sits above the capture button's default spot (bottom: 72px).
    button.style.cssText = [
      "position:fixed",
      "bottom:124px",
      "right:24px",
      "z-index:2147483647",
      "background:#1b1a16",
      "color:#fff",
      "border:none",
      "border-radius:999px",
      "padding:10px 16px",
      "font:600 12px/1 system-ui,-apple-system,'Segoe UI',sans-serif",
      "box-shadow:0 10px 18px rgba(15,28,37,.25)",
      "cursor:pointer"
    ].join(";");
    button.addEventListener("click", runFill);
    document.body.appendChild(button);
  }

  function boot() {
    // lib/autofill.js is a classic content script listed ahead of this one in
    // the manifest, so it has already run and left its API on the shared
    // isolated-world global. Loading it with dynamic import instead would work
    // in Chrome but needs a web_accessible_resources entry, breaks in Firefox,
    // and fails as a rejected promise — see that file's header.
    engine = globalThis.__jobTrackerAutofillEngine || null;
    if (!engine) {
      console.error(
        "[Application Tracker] autofill engine missing — lib/autofill.js did not run before content_autofill.js"
      );
      return;
    }

    ensureButton();

    // Apply forms hydrate late and appear behind "Apply" tabs on SPAs.
    let pending = false;
    const observer = new MutationObserver(() => {
      if (pending) {
        return;
      }
      pending = true;
      setTimeout(() => {
        pending = false;
        try {
          ensureButton();
        } catch (error) {
          // Never throw into the host page.
        }
      }, 800);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  boot();
})();
