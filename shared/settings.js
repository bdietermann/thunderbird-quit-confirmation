/* exported DEFAULT_SETTINGS, normalizeSettings */
"use strict";

const DEFAULT_SETTINGS = Object.freeze({
  // Ctrl+Q, File > Quit, app menu > Quit.
  confirmOnQuit: true,
  // Closing the last main window (X button, Alt+F4).
  confirmOnWindowClose: true,
  // Which button Enter triggers: "quit" or "cancel".
  defaultButton: "quit"
});

function normalizeSettings(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const bool = (key) =>
    typeof value[key] === "boolean" ? value[key] : DEFAULT_SETTINGS[key];
  return {
    confirmOnQuit: bool("confirmOnQuit"),
    confirmOnWindowClose: bool("confirmOnWindowClose"),
    defaultButton: value.defaultButton === "cancel" ? "cancel" : DEFAULT_SETTINGS.defaultButton
  };
}
