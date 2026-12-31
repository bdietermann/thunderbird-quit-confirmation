# TB Quit Confirmation

A Thunderbird add-on that asks **"Do you really want to quit Thunderbird?"** before Thunderbird closes, so you don't quit it by accident.

The dialog appears when:

- the **last main window is closed** (close button, Alt+F4)
- Thunderbird is **quit** from the menu or with **Ctrl+Q**

The dialog has these buttons:

- **Quit**: closes Thunderbird
- **Cancel**: keeps Thunderbird open
- **Send to Tray** (Windows only): hides the main window to the notification area, where a click on the tray icon brings it back. Thunderbird has no tray icon on Linux or macOS, so this button isn't shown there.

It is not shown for restarts (for example after an add-on update), or when closing one of several main windows.

## Installation

1. Build the XPI (see below) or download it from the GitHub releases.
1. In Thunderbird, open **Tools → Add-ons and Themes → Extensions**.
1. Click the gear icon, choose **Install Add-on From File...** and select the `.xpi`.
1. Updates are installed automatically by Thunderbird.

## Options

Under **Add-on Options** you can:

- turn the prompt on or off for closing the window and for quitting separately
- choose which button Enter triggers (**Quit**, **Cancel**, or on Windows **Send to Tray**)

## Permissions

Thunderbird shows an "unrestricted access" warning because the add-on uses an Experiment API. That is the only way to intercept quitting. The add-on only stores its settings locally (`storage`) and sends no data anywhere.

## Development

Key files:

- `manifest.json`
- `background.js`: loads the settings and passes them to the experiment
- `experiments/quitConfirmation/parent.js`: quit observer, window close hook, dialog
- `experiments/quitConfirmation/schema.json`
- `shared/settings.js`: defaults and validation
- `options/`: options page
- `_locales/`: English and German strings

Commands:

- `node scripts/test.js`: offline tests (the experiment runs against mocked Gecko globals)
- `node scripts/build.js` (or `scripts/build-xpi.sh`): builds `dist/tb-quit-confirmation.xpi` and `dist/updates.json`

To try it without packaging: **Tools → Developer Tools → Debug Add-ons → Load Temporary Add-on...** and select `manifest.json`.

Releases: bump `version` in `manifest.json`, then push a matching `v*` tag (two parts, `major.minor`, e.g. `0.2` and tag `v0.2`). The GitHub workflow runs the tests, builds the XPI and `updates.json`, and publishes the release right away. The build fails if the tag and the manifest version differ.

Automatic updates: Thunderbird checks the manifest's `update_url` (`releases/latest/download/updates.json`) about once a day and installs a newer version from there. The build writes `dist/updates.json` next to the XPI: it names the built version, links to the XPI **in the same folder** as `updates.json` and includes its SHA-256 hash. The workflow marks each release as latest, so a pushed tag reaches users without further steps. Installations made before `update_url` was added (0.1) must be updated by hand once.

## License

MIT, see [LICENSE](LICENSE).
