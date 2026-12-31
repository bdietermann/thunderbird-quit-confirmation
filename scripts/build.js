#!/usr/bin/env node
// Builds the XPI into dist/.
//
// If the manifest has an update_url, dist/updates.json is written too. It points to
// the XPI in the same folder as updates.json, so upload both files side by side.
//
// Usage: node scripts/build.js

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const PACKAGED = [
  "manifest.json",
  "background.js",
  "_locales",
  "experiments",
  "icons",
  "options",
  "shared",
  "README.md"
];
const XPI_NAME = "thunderbird-quit-confirmation";

function geckoSettings(manifest) {
  return manifest.browser_specific_settings.gecko;
}

// Thunderbird's update manifest: https://extensionworkshop.com/documentation/manage/updating-your-extension/
function renderUpdatesJson(manifest, xpiFileName, xpiBytes) {
  const gecko = geckoSettings(manifest);
  const applications = { gecko: { strict_min_version: gecko.strict_min_version } };
  if (gecko.strict_max_version) {
    applications.gecko.strict_max_version = gecko.strict_max_version;
  }
  const update = {
    version: manifest.version,
    update_link: new URL(xpiFileName, gecko.update_url).href,
    update_hash: `sha256:${crypto.createHash("sha256").update(xpiBytes).digest("hex")}`,
    applications
  };
  return `${JSON.stringify({ addons: { [gecko.id]: { updates: [update] } } }, null, 2)}\n`;
}

function build({ outDir = path.join(ROOT, "dist") } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const xpiFileName = `${XPI_NAME}.xpi`;
  const xpiPath = path.join(outDir, xpiFileName);
  execFileSync("zip", ["-r", "-q", xpiPath, ...PACKAGED], { cwd: ROOT, stdio: "inherit" });

  let updatesPath = null;
  if (geckoSettings(manifest).update_url) {
    updatesPath = path.join(outDir, "updates.json");
    fs.writeFileSync(updatesPath, renderUpdatesJson(manifest, xpiFileName, fs.readFileSync(xpiPath)));
  }
  return { xpiPath, updatesPath, manifest };
}

function main() {
  const { xpiPath, updatesPath, manifest } = build();
  console.log(`Built: ${xpiPath} (version ${manifest.version})`);
  if (updatesPath) {
    console.log(`Update manifest: ${updatesPath} -> ${geckoSettings(manifest).update_url}`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = {
  renderUpdatesJson,
  build
};
