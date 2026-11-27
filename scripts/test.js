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

// --- manifest & locales ---------------------------------------------------
const manifest = JSON.parse(read("manifest.json"));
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

// --- experiments/quitConfirmation/parent.js ------------------------------
function loadExperiment({ promptAnswer = 0, mainWindows = 1 } = {}) {
  const observers = new Map();
  let windowListener = null;
  const prompts = [];
  const wins = [];

  const makeWindow = () => {
    const listeners = new Map();
    return {
      closed: false,
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: type => listeners.delete(type),
      listeners
    };
  };
  for (let i = 0; i < mainWindows; i++) {
    wins.push(makeWindow());
  }

  const Services = {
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
      BUTTON_TITLE_IS_STRING: 127,
      BUTTON_TITLE_CANCEL: 2,
      BUTTON_POS_1_DEFAULT: 1 << 24,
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
  const Ci = { nsISupportsPRBool: {} };
  const ctx = vm.createContext({ ChromeUtils, Ci, Services, Date });
  vm.runInContext(read("experiments/quitConfirmation/parent.js"), ctx);
  const api = new ctx.quitConfirmation();
  api.extension = { localizeMessage: key => en[key].message };
  api.onStartup();

  const requestQuit = (data = null) => {
    const subject = { data: false, QueryInterface: () => subject };
    observers.get("quit-application-requested").observe(subject, "quit-application-requested", data);
    return !subject.data; // true = quit proceeds
  };
  const closeWindow = (win = wins[0]) => {
    let prevented = false;
    win.listeners.get("close")({
      preventDefault: () => (prevented = true),
      stopImmediatePropagation: () => {}
    });
    return !prevented; // true = window closes
  };
  return { api, ctx, prompts, wins, observers, requestQuit, closeWindow, getWindowListener: () => windowListener };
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
