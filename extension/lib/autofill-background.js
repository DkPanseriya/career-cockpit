/**
 * Autofill wiring for the service worker. NOT loaded while FEATURES.autofill
 * is false: background.js does not import this file.
 *
 * To switch the feature on, see README.md "Feature flags". In short: set
 * FEATURES.autofill = true, add to background.js
 *
 *   import { installAutofill } from "./lib/autofill-background.js";
 *   installAutofill();
 *
 * and restore the autofill content script block and the options page
 * (profile.html) in manifest.json.
 */

import { getProfile, isProfileUsable } from "./profile.js";
import { FEATURES } from "./config.js";

export function installAutofill() {
  if (!FEATURES.autofill) {
    return;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "AUTOFILL_GET_PROFILE") {
      return false;
    }
    (async () => {
      const profile = await getProfile();
      if (!isProfileUsable(profile)) {
        return { ok: false, error: "Set up your autofill profile in the extension first." };
      }
      return { ok: true, profile };
    })()
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: "Could not load your profile." }));
    return true; // async response
  });
}
