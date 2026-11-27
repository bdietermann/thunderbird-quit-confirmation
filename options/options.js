/* global browser, DEFAULT_SETTINGS, normalizeSettings */
"use strict";

const statusEl = document.getElementById("status");
const checkboxIds = ["confirmOnQuit", "confirmOnWindowClose"];
const defaultButtonEl = document.getElementById("defaultButton");
let statusTimer = null;

for (const el of document.querySelectorAll("[data-i18n]")) {
  el.textContent = browser.i18n.getMessage(el.dataset.i18n);
}

async function load() {
  // The tray button only exists on Windows.
  const { os } = await browser.runtime.getPlatformInfo();
  const trayOption = document.getElementById("trayOption");
  if (os === "win") {
    trayOption.hidden = false;
  } else {
    trayOption.remove();
  }
  const settings = normalizeSettings(
    await browser.storage.local.get(Object.keys(DEFAULT_SETTINGS))
  );
  if (settings.defaultButton === "tray" && os !== "win") {
    settings.defaultButton = DEFAULT_SETTINGS.defaultButton;
  }
  for (const id of checkboxIds) {
    document.getElementById(id).checked = settings[id];
  }
  defaultButtonEl.value = settings.defaultButton;
}

async function save() {
  const settings = {};
  for (const id of checkboxIds) {
    settings[id] = document.getElementById(id).checked;
  }
  settings.defaultButton = defaultButtonEl.value;
  await browser.storage.local.set(normalizeSettings(settings));
  statusEl.textContent = browser.i18n.getMessage("optionsSaved");
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (statusEl.textContent = ""), 1500);
}

document.getElementById("settings-form").addEventListener("change", () => {
  save().catch(console.error);
});

load().catch(console.error);
