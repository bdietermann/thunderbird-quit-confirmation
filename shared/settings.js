/* exported DEFAULT_SETTINGS, normalizeSettings */
"use strict";

const DEFAULT_SETTINGS = Object.freeze({
  // Ctrl+Q, File > Quit, app menu > Quit.
  confirmOnQuit: true,
  // Closing the last main window (X button, Alt+F4).
  confirmOnWindowClose: true,
  // Which button Enter triggers: "quit", "cancel" or "tray".
  defaultButton: "quit"
});

const DEFAULT_BUTTONS = Object.freeze(["quit", "cancel", "tray"]);

function normalizeSettings(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const bool = (key) =>
    typeof value[key] === "boolean" ? value[key] : DEFAULT_SETTINGS[key];
  return {
    confirmOnQuit: bool("confirmOnQuit"),
    confirmOnWindowClose: bool("confirmOnWindowClose"),
    defaultButton: DEFAULT_BUTTONS.includes(value.defaultButton)
      ? value.defaultButton
      : DEFAULT_SETTINGS.defaultButton
  };
}
