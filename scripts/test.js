// Offline tests: run with `node scripts/test.js`. The experiment is loaded with
// mocked Gecko globals so the quit/close logic can be exercised without Thunderbird.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");

// --- shared/settings.js ---------------------------------------------------
const settingsCtx = vm.createContext({});
vm.runInContext(read("shared/settings.js"), settingsCtx);
// JSON round-trip: objects from the vm realm have a foreign Object prototype.
const normalize = s => JSON.parse(JSON.stringify(vm.runInContext("normalizeSettings", settingsCtx)(s)));

assert.deepStrictEqual(normalize(undefined), {
  confirmOnQuit: true,
  confirmOnWindowClose: true,
  defaultButton: "quit"
});
assert.deepStrictEqual(
  normalize({ confirmOnQuit: false, confirmOnWindowClose: "yes", defaultButton: "cancel" }),
  { confirmOnQuit: false, confirmOnWindowClose: true, defaultButton: "cancel" }
);
assert.strictEqual(normalize({ defaultButton: "bogus" }).defaultButton, "quit");
assert.strictEqual(normalize({ defaultButton: "tray" }).defaultButton, "tray");

// --- manifest & locales ---------------------------------------------------
const manifest = JSON.parse(read("manifest.json"));
assert.match(manifest.version, /^\d+\.\d+$/, "version must be major.minor, e.g. 0.2");
const en = JSON.parse(read("_locales/en/messages.json"));
const de = JSON.parse(read("_locales/de/messages.json"));
assert.deepStrictEqual(Object.keys(de).sort(), Object.keys(en).sort(), "locale keys differ");
for (const file of manifest.background.scripts) {
  assert.ok(fs.existsSync(path.join(root, file)), `missing ${file}`);
}
const html = read("options/options.html");
for (const [, key] of html.matchAll(/data-i18n="([^"]+)"/g)) {
  assert.ok(en[key], `missing locale key ${key}`);
}

// --- scripts/build.js -----------------------------------------------------
const os = require("os");
const buildLib = require("./build.js");
assert.ok(manifest.browser_specific_settings.gecko.update_url.startsWith("https://github.com/"), "updates from GitHub releases");
{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "thunderbird-quit-build-"));
  try {
    const { xpiPath, updatesPath } = buildLib.build({ outDir });
    const xpi = fs.readFileSync(xpiPath);
    const updates = JSON.parse(fs.readFileSync(updatesPath, "utf8"));
    const entry = updates.addons[manifest.browser_specific_settings.gecko.id].updates[0];
    assert.strictEqual(entry.version, manifest.version);
    assert.strictEqual(
      entry.update_link,
      new URL("thunderbird-quit-confirmation.xpi", manifest.browser_specific_settings.gecko.update_url).href,
      "XPI sits next to updates.json"
    );
    assert.strictEqual(entry.update_hash, `sha256:${require("crypto").createHash("sha256").update(xpi).digest("hex")}`);
    assert.strictEqual(entry.applications.gecko.strict_min_version, manifest.browser_specific_settings.gecko.strict_min_version);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

// --- experiments/quitConfirmation/parent.js ------------------------------
function loadExperiment({ promptAnswer = 0, mainWindows = 1, os = "WINNT", trayFails = false } = {}) {
  const observers = new Map();
  let windowListener = null;
  const prompts = [];
  const wins = [];
  const hidden = [];
  const minimized = [];

  const makeWindow = () => {
    const listeners = new Map();
    const win = {
      closed: false,
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: type => listeners.delete(type),
      setTimeout: fn => fn(),
      minimize: () => minimized.push(win),
      docShell: { treeOwner: { QueryInterface: () => ({ win }) } },
      listeners
    };
    return win;
  };
  for (let i = 0; i < mainWindows; i++) {
    wins.push(makeWindow());
  }

  const Services = {
    appinfo: { OS: os },
    obs: {
      addObserver: (obs, topic) => observers.set(topic, obs),
      removeObserver: (_obs, topic) => observers.delete(topic)
    },
    wm: {
      getEnumerator: () => wins.filter(w => !w.closed)[Symbol.iterator](),
      getMostRecentWindow: () => wins[0]
    },
    prompt: {
      BUTTON_POS_0: 1,
      BUTTON_POS_1: 256,
      BUTTON_POS_2: 65536,
      BUTTON_TITLE_IS_STRING: 127,
      BUTTON_TITLE_CANCEL: 2,
      BUTTON_POS_1_DEFAULT: 1 << 24,
      BUTTON_POS_2_DEFAULT: 1 << 25,
      confirmEx: (...args) => {
        prompts.push(args);
        return promptAnswer;
      }
    }
  };
  const ExtensionSupport = {
    registerWindowListener: (_id, listener) => {
      windowListener = listener;
      wins.forEach(w => listener.onLoadWindow(w));
    },
    unregisterWindowListener: () => {
      windowListener = null;
    }
  };
  const ChromeUtils = {
    importESModule: url =>
      url.includes("ExtensionCommon")
        ? { ExtensionCommon: { ExtensionAPI: class {} } }
        : url.includes("ExtensionSupport")
          ? { ExtensionSupport }
          : { Services }
  };
  const Ci = { nsISupportsPRBool: {}, nsIMessengerWindowsIntegration: {}, nsIBaseWindow: {} };
  const Cc = {
    "@mozilla.org/messenger/osintegration;1": {
      getService: () => ({
        hideWindow: baseWindow => {
          if (trayFails) {
            throw new Error("no tray");
          }
          hidden.push(baseWindow.win);
        }
      })
    }
  };
  const console = { error: () => {} };
  const ctx = vm.createContext({ ChromeUtils, Cc, Ci, Services, Date, console });
  vm.runInContext(read("experiments/quitConfirmation/parent.js"), ctx);
  const api = new ctx.quitConfirmation();
  api.extension = { localizeMessage: key => en[key].message };
  api.onStartup();

  const requestQuit = (data = null) => {
    const subject = { data: false, QueryInterface: () => subject };
    observers.get("quit-application-requested").observe(subject, "quit-application-requested", data);
    return !subject.data; // true = quit proceeds
  };
  const closeWindow = (win = wins[0], target = win) => {
    let prevented = false;
    win.listeners.get("close")({
      target,
      preventDefault: () => (prevented = true),
      stopImmediatePropagation: () => {}
    });
    return !prevented; // true = window closes
  };
  return {
    api, ctx, prompts, wins, observers, hidden, minimized,
    requestQuit, closeWindow, getWindowListener: () => windowListener
  };
}

(async () => {
  // User cancels: quit request is vetoed, close is prevented.
  {
    const t = loadExperiment({ promptAnswer: 1 });
    assert.strictEqual(t.requestQuit(), false);
    assert.strictEqual(t.closeWindow(), false);
    assert.strictEqual(t.prompts.length, 2);
    assert.strictEqual(t.prompts[0][1], "Quit Thunderbird?");
    assert.strictEqual(t.prompts[0][4], "Quit");
    assert.strictEqual(t.prompts[0][6], "Send to Tray");
    assert.strictEqual(t.hidden.length, 0);
  }

  // Tray button on Windows: close/quit is stopped and all main windows are hidden.
  {
    const t = loadExperiment({ promptAnswer: 2, mainWindows: 1 });
    assert.strictEqual(t.closeWindow(), false);
    assert.deepStrictEqual(t.hidden, [t.wins[0]]);
    const q = loadExperiment({ promptAnswer: 2, mainWindows: 2 });
    assert.strictEqual(q.requestQuit(), false);
    assert.deepStrictEqual(q.hidden, q.wins);
    // Choosing the tray must not start the "already confirmed" grace period.
    assert.strictEqual(q.requestQuit(), false);
    assert.strictEqual(q.prompts.length, 2);
  }

  // Linux/macOS: no third button, and a "tray" default doesn't select anything odd.
  for (const os of ["Linux", "Darwin"]) {
    const t = loadExperiment({ promptAnswer: 1, os });
    await t.api.getAPI().quitConfirmation.configure({ defaultButton: "tray" });
    assert.strictEqual(t.closeWindow(), false);
    const [, , , flags, , , button2] = t.prompts[0];
    assert.strictEqual(button2, null);
    assert.strictEqual(flags & (255 * 65536), 0, "button 2 must not be set");
    assert.strictEqual(flags & (1 << 25), 0, "button 2 must not be default");
    assert.strictEqual(t.minimized.length + t.hidden.length, 0);
  }

  // If the tray call fails on Windows, the window is minimized instead.
  {
    const f = loadExperiment({ promptAnswer: 2, trayFails: true });
    assert.strictEqual(f.closeWindow(), false);
    assert.deepStrictEqual(f.minimized, [f.wins[0]]);
  }

  // User confirms: allowed, and a follow-up quit request right after close isn't asked twice.
  {
    const t = loadExperiment({ promptAnswer: 0 });
    assert.strictEqual(t.closeWindow(), true);
    assert.strictEqual(t.requestQuit(), true);
    assert.strictEqual(t.prompts.length, 1);
  }

  // Restarts and already-cancelled quits are not prompted.
  {
    const t = loadExperiment({ promptAnswer: 1 });
    assert.strictEqual(t.requestQuit("restart"), true);
    const subject = { data: true, QueryInterface: () => subject };
    t.observers.get("quit-application-requested").observe(subject, "quit-application-requested", null);
    assert.strictEqual(t.prompts.length, 0);
  }

  // A "close" event from an element inside the window (e.g. the calendar event
  // <dialog>) reaches the capturing listener but must not prompt.
  {
    const t = loadExperiment({ promptAnswer: 1 });
    assert.strictEqual(t.closeWindow(t.wins[0], { localName: "dialog" }), true);
    assert.strictEqual(t.prompts.length, 0);
  }

  // Closing one of several main windows does not prompt.
  {
    const t = loadExperiment({ promptAnswer: 1, mainWindows: 2 });
    assert.strictEqual(t.closeWindow(), true);
    assert.strictEqual(t.prompts.length, 0);
  }

  // Settings switch features off and change the default button.
  {
    const t = loadExperiment({ promptAnswer: 1 });
    const api = t.api.getAPI().quitConfirmation;
    await api.configure({ confirmOnQuit: false, confirmOnWindowClose: false, defaultButton: "quit" });
    assert.strictEqual(t.requestQuit(), true);
    assert.strictEqual(t.closeWindow(), true);
    assert.strictEqual(t.prompts.length, 0);

    await api.configure({ confirmOnQuit: true, defaultButton: "cancel" });
    t.requestQuit();
    assert.ok(t.prompts[0][3] & (1 << 24), "cancel should be the default button");

    await api.configure({ defaultButton: "tray" });
    t.requestQuit();
    assert.ok(t.prompts[1][3] & (1 << 25), "tray should be the default button");
  }

  // Shutdown (disable/uninstall) removes observer and listeners.
  {
    const t = loadExperiment();
    t.api.onShutdown(false);
    assert.strictEqual(t.observers.size, 0);
    assert.strictEqual(t.getWindowListener(), null);
    assert.strictEqual(t.wins[0].listeners.has("close"), false);
  }

  console.log("All tests passed.");
})().catch(err => {
  console.error(err);
  process.exit(1);
});
