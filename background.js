/* global browser, DEFAULT_SETTINGS, normalizeSettings */
"use strict";

async function applySettings() {
  const stored = await browser.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  await browser.quitConfirmation.configure(normalizeSettings(stored));
}

browser.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") {
    applySettings().catch(console.error);
  }
});

applySettings().catch(console.error);
