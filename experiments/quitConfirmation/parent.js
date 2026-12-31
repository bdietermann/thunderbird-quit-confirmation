/* global ChromeUtils, Cc, Ci */
"use strict";

const { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
const { ExtensionSupport } = ChromeUtils.importESModule(
  "resource:///modules/ExtensionSupport.sys.mjs"
);
const Services =
  globalThis.Services ||
  ChromeUtils.importESModule("resource://gre/modules/Services.sys.mjs").Services;

const LISTENER_ID = "thunderbird-quit-confirmation";
const MAIN_WINDOW_TYPE = "mail:3pane";
const MAIN_WINDOW_URL = "chrome://messenger/content/messenger.xhtml";
const QUIT_REQUESTED_TOPIC = "quit-application-requested";
// Closing the last window may be followed by a quit request (or vice versa);
// don't ask twice for what the user just confirmed.
const CONFIRMATION_GRACE_MS = 3000;

let settings = {
  confirmOnQuit: true,
  confirmOnWindowClose: true,
  defaultButton: "quit"
};
let localize = key => key;
let confirmedAt = -Infinity;
// window -> close listener, so they can be removed on disable/uninstall.
const attachedWindows = new Map();

function countMainWindows() {
  let count = 0;
  for (const win of Services.wm.getEnumerator(MAIN_WINDOW_TYPE)) {
    if (!win.closed) {
      count++;
    }
  }
  return count;
}

function isWindows() {
  return Services.appinfo.OS === "WINNT";
}

function hideToTray(win) {
  // Same call Thunderbird uses for its own "minimize to tray" option; a click on
  // the tray icon restores all hidden windows.
  Cc["@mozilla.org/messenger/osintegration;1"]
    .getService(Ci.nsIMessengerWindowsIntegration)
    .hideWindow(win.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow));
}

/**
 * Hides all main windows to the tray (Windows only; the button isn't offered
 * elsewhere). Deferred so it doesn't run while a close event or quit request
 * is still being handled.
 */
function sendToTray() {
  const windows = [...Services.wm.getEnumerator(MAIN_WINDOW_TYPE)].filter(w => !w.closed);
  if (!windows.length) {
    return;
  }
  windows[0].setTimeout(() => {
    for (const win of windows) {
      if (win.closed) {
        continue;
      }
      try {
        hideToTray(win);
      } catch (err) {
        // Don't leave the user with nothing happening.
        console.error("[thunderbird-quit-confirmation] Hiding to tray failed, minimizing instead.", err);
        win.minimize();
      }
    }
  }, 0);
}

/** Shows the dialog; returns "quit", "cancel" or "tray". */
function askUser(parentWin) {
  if (Date.now() - confirmedAt < CONFIRMATION_GRACE_MS) {
    return "quit";
  }
  const ps = Services.prompt;
  // Thunderbird only has a tray icon on Windows; elsewhere there is no third button.
  const offerTray = isWindows();
  let flags =
    ps.BUTTON_POS_0 * ps.BUTTON_TITLE_IS_STRING +
    ps.BUTTON_POS_1 * ps.BUTTON_TITLE_CANCEL;
  if (offerTray) {
    flags += ps.BUTTON_POS_2 * ps.BUTTON_TITLE_IS_STRING;
  }
  if (settings.defaultButton === "cancel") {
    flags += ps.BUTTON_POS_1_DEFAULT;
  } else if (settings.defaultButton === "tray" && offerTray) {
    flags += ps.BUTTON_POS_2_DEFAULT;
  }
  // Closing the dialog (Esc, X) also returns 1 = cancel.
  const button = ps.confirmEx(
    parentWin || null,
    localize("dialogTitle"),
    localize("dialogMessage"),
    flags,
    localize("dialogQuitButton"),
    null,
    offerTray ? localize("dialogTrayButton") : null,
    null,
    { value: false }
  );
  if (button === 0) {
    confirmedAt = Date.now();
    return "quit";
  }
  return button === 2 && offerTray ? "tray" : "cancel";
}

/** Asks and acts on the answer; returns true when quitting may proceed. */
function confirmQuit(parentWin) {
  const answer = askUser(parentWin);
  if (answer === "tray") {
    sendToTray();
  }
  return answer === "quit";
}

const quitObserver = {
  observe(subject, topic, data) {
    if (topic !== QUIT_REQUESTED_TOPIC || !settings.confirmOnQuit) {
      return;
    }
    // Restarts (add-on updates, "Restart with add-ons disabled", ...) are intentional.
    if (data === "restart") {
      return;
    }
    const cancelQuit = subject.QueryInterface(Ci.nsISupportsPRBool);
    if (cancelQuit.data) {
      return; // Someone else already cancelled.
    }
    if (!confirmQuit(Services.wm.getMostRecentWindow(MAIN_WINDOW_TYPE))) {
      cancelQuit.data = true;
    }
  }
};

function attachToWindow(win) {
  if (attachedWindows.has(win)) {
    return;
  }
  const onClose = event => {
    // In-document elements fire "close" too (e.g. the <dialog> used by the new
    // calendar event dialog). As a capturing listener we see those as well, so
    // only react when the window itself is being closed.
    if (event.target !== win) {
      return;
    }
    if (!settings.confirmOnWindowClose || countMainWindows() > 1) {
      return;
    }
    if (!confirmQuit(win)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  // Capture so we run before Thunderbird's own close handling starts tearing things down.
  win.addEventListener("close", onClose, true);
  attachedWindows.set(win, onClose);
}

function detachFromWindow(win) {
  const onClose = attachedWindows.get(win);
  if (onClose) {
    win.removeEventListener("close", onClose, true);
    attachedWindows.delete(win);
  }
}

this.quitConfirmation = class extends ExtensionCommon.ExtensionAPI {
  onStartup() {
    const { extension } = this;
    localize = key => extension.localizeMessage(key) || key;

    Services.obs.addObserver(quitObserver, QUIT_REQUESTED_TOPIC);
    ExtensionSupport.registerWindowListener(LISTENER_ID, {
      chromeURLs: [MAIN_WINDOW_URL],
      onLoadWindow: attachToWindow,
      onUnloadWindow: detachFromWindow
    });
  }

  onShutdown(isAppShutdown) {
    Services.obs.removeObserver(quitObserver, QUIT_REQUESTED_TOPIC);
    ExtensionSupport.unregisterWindowListener(LISTENER_ID);
    if (!isAppShutdown) {
      for (const win of [...attachedWindows.keys()]) {
        detachFromWindow(win);
      }
    }
    attachedWindows.clear();
  }

  getAPI() {
    return {
      quitConfirmation: {
        async configure(newSettings) {
          settings = { ...settings, ...newSettings };
        }
      }
    };
  }
};
