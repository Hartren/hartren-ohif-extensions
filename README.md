# Hartren Assistant and Reporting for OHIF

**Dictate findings, get a structured draft report, and sign it, all without leaving the [OHIF](https://ohif.org) viewer.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OHIF 3.13+](https://img.shields.io/badge/OHIF-3.13%2B%20(3.x)-5acce6.svg)](https://github.com/OHIF/Viewers)
[![Node.js 24+](https://img.shields.io/badge/node-%3E%3D24-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-viewer%20pinned-f69220.svg?logo=pnpm&logoColor=white)](https://pnpm.io)
[![Changelog](https://img.shields.io/badge/changelog-0.2.0-orange.svg)](CHANGELOG.md)

[🚀 Quick start](#quick-start) · [🎬 Demo](#see-it-in-action) · [📝 Changelog](CHANGELOG.md) · [🌐 hartren.com](https://www.hartren.com)

Two extensions and a mode for the OHIF medical image viewer (3.13 or a newer 3.x). The radiologist dictates or types findings, the **Assistant** records them as report data, and **Reporting** turns that data into a report from a template. Reports are drafts: the radiologist reviews, edits and signs them.

**Free Hartren account:** 15 reports per user each month, no card needed.

Hartren is a reporting add-on for OHIF, not a PACS. It drafts reports; a person reviews and signs.

## See it in action

![Hartren Reporting panel drafting a report in OHIF](https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/docs/images/hartren-reporting-demo.gif)

*Reporting drafts findings, impression and recommendation from the study; the radiologist edits and signs. Public lung CT demo study.*

[![Hartren demo: an AI-drafted radiology report in the OHIF Viewer](https://img.youtube.com/vi/GNnScgCtiz4/hqdefault.jpg)](https://www.youtube.com/watch?v=GNnScgCtiz4)

A chest CT read in the OHIF Viewer: Hartren drafts, the radiologist edits and signs.

![The OHIF Viewer on a public lung CT demo study, with the Reporting panel and the Assistant open](https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/images/patient-and-study-information/viewer-overview.png)

*The viewer on a public lung CT demo study (`R_259`): the image in the middle, the Reporting panel and the Assistant beside it.*

## Highlights

- 🎙️ **Talk or type.** Dictate findings, type them, or upload an audio file. Spoken replies come with a mute button.
- 📋 **Structured report data.** Findings, impression, measurements, prior reports, key images and report instructions, side by side with the images.
- 📐 **Measurements that stay in sync.** Tracked viewer measurements flow into Report data, and findings link to the measurements they describe.
- 🧩 **Template-driven drafts.** Generate or update the report from a template, then edit it in place.
- ✍️ **You sign, always.** Drafts assist; the Assistant can open the Sign dialog but never signs for you.
- 📤 **Export your way.** Copy, print, PDF, HTML, and now CSV and JSON for spreadsheets and downstream tools.
- 🔌 **Drop-in install.** One script adds everything to an OHIF 3.13+ checkout on macOS, Linux or Windows.

## Quick start

You need [Node.js](https://nodejs.org) 24+, git, and a free Hartren account ([Step 1](#step-1-create-your-hartren-account)).

```bash
# 1. Get OHIF (v3.13.18 here; any 3.13 or newer 3.x release tag works) and these extensions
git clone --branch v3.13.18 https://github.com/OHIF/Viewers.git
git clone https://github.com/Hartren/hartren-ohif-extensions.git

# 2. Install the extensions into the viewer
node hartren-ohif-extensions/scripts/install.mjs Viewers

# 3. Install and start the viewer
cd Viewers
corepack enable
pnpm install --no-frozen-lockfile
pnpm start
```

Open `http://localhost:3000/hartren?StudyInstanceUIDs=<uid>` (or pick **Reporting Viewer** in the study list) and choose **Sign in with Hartren**. 🎉

If pnpm refuses a `@hartren` package published in the last 2 days, add `'@hartren/*'` to `minimumReleaseAgeExclude` in the viewer's `pnpm-workspace.yaml` and run the install again. The full walkthrough, options and troubleshooting are below.

## Step 1: Create your Hartren account

Do this first, before you install anything. The Assistant and Reporting only work for a signed-in Hartren account that has accepted the Terms of Use.

1. Go to [https://www.hartren.com/plans](https://www.hartren.com/plans) and choose **Sign up free**.
2. Accept the Terms of Use. Right after you sign up, the site asks you to accept them (or sign out). You can't use the Assistant or Reporting until you accept, and the site asks again when the Terms change.
3. Next time, sign in at [https://www.hartren.com/login](https://www.hartren.com/login).

You'll use the same account when you choose **Sign in with Hartren** in the viewer ([Step 3](#step-3-run-the-viewer-and-sign-in)).

![The Assistant panel in the OHIF Viewer, showing the Sign in with Hartren button](https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/docs/images/assistant-signin.png)

*The Assistant panel in the OHIF Viewer, asking you to sign in with your Hartren account.*

Creating an account from inside the viewer is coming later. The website stays the recommended way.

## What you get

| Folder | Package | What it adds |
| --- | --- | --- |
| `extensions/ohif-assistant-extension` | `@hartren/ohif-assistant-extension` | **Assistant**: a chat panel and a floating control. Dictation, typed messages, audio file upload, spoken replies with mute, and the session history for the study. |
| `extensions/ohif-reporting-extension` | `@hartren/ohif-reporting-extension` | **Reporting**: a panel beside the image with **Report data** (findings, impression, measurements, prior reports, key images, report instructions) and **Report preview**. Generate or update the report from a template, edit it, Prelim or Sign, copy, print or download it as PDF, HTML, CSV or JSON. Findings link to the measurements they describe. Auto-saves the report. |
| `modes/ohif-reporting-mode` | `@hartren/ohif-reporting-mode` | **Reporting Viewer** mode at `/hartren`. OHIF's basic viewer with measurement tracking, plus the Assistant and Reporting. |

## What the Assistant can do

Say or type requests such as "3.3 cm nodule in the right upper lobe", "add this image to the report", "generate the report" or "sign the report". The Assistant can:

- record a finding or another report item (history, impression, recommendation, and so on)
- read, change or delete report items (it asks before deleting)
- add the current image to the report
- record a report instruction that every Generate follows (for example "keep the impression to three lines")
- answer a reporting question
- generate or update the report
- open the Sign confirmation. It never signs: you press **Sign**.

It does not control the viewer (zoom, window/level, scrolling and so on stay with OHIF's own tools).

## Templates

Reporting builds each report from a template. Your account starts with a set of ready-made templates (about a dozen common studies). To make your own, use **Template Builder** on the website: [https://www.hartren.com/user/templateBuilder](https://www.hartren.com/user/templateBuilder). Your templates then appear in Reporting's template picker in the viewer.

A site can also open a study in a given template by adding `template=<template id>` to the viewer address, next to `StudyInstanceUIDs`, for example `/hartren#StudyInstanceUIDs=1.2.3&template=ct-chest`. It applies to a new report for that study only.

## Compatibility

- OHIF viewer 3.13 or a newer 3.x (tested on 3.13.18). The installer refuses older versions and 4.0 or later unless you pass `--force`.
- Node.js 24 or newer, and the pnpm version the viewer pins (run `corepack enable` in the viewer folder first)
- A free Hartren account ([Step 1](#step-1-create-your-hartren-account))
- Serve the viewer over `https`, or from `http://localhost` while you develop.

## Step 2: Install

The viewer compiles these packages from source. You need a git checkout of OHIF 3.13 or a newer 3.x. Pick one:

- **Copy** (simplest): the installer copies this repository into the viewer.
- **Link** (recommended if you work on the code): the installer links your clone into the viewer, so your edits show up in the viewer.
- **By hand**: the same edits, done yourself.

The repository is `https://github.com/Hartren/hartren-ohif-extensions`.

### With the installer

```bash
git clone https://github.com/Hartren/hartren-ohif-extensions.git
node hartren-ohif-extensions/scripts/install.mjs /path/to/OHIF
```

`scripts/install.sh` (macOS, Linux) and `scripts/install.ps1` (Windows PowerShell) run the same file.

The installer:

- copies this repository into the viewer as `hartren-ohif-extensions/` (or links it, with `--link`)
- adds the two extensions and the mode to `platform/app/pluginConfig.json`
- adds `@hartren/assistant-js` and `@hartren/auth` to `platform/app/package.json`
- adds the two package folders to the viewer's `pnpm-workspace.yaml`
- adds the folder and its record file, `.hartren-install.json`, to the viewer's `.gitignore`
- with `--link`, also links the `@ohif` packages the extensions use, in your clone's `node_modules/@ohif/`, to the viewer's own packages, so the viewer builds from your clone

It writes no settings or keys. When it's done, it prints the next steps (see [Step 3](#step-3-run-the-viewer-and-sign-in)).

Options:

| Option | What it does |
| --- | --- |
| `--link` | Links your clone into the viewer instead of copying it (a junction on Windows), so edits in your clone are what the viewer builds. Keep the clone where it is while it's installed. A clone is linked into one viewer at a time. |
| `--dry-run` | Lists the changes and makes none. |
| `--uninstall` | Undoes what the installer added, using `.hartren-install.json`. Run it from your clone, not from the copy inside the viewer. |
| `--force` | Runs on an OHIF version older than 3.13 or 4.0 and up, and replaces or deletes a copy that has local edits. |

To update, `git pull` in your clone and run the installer again. It replaces the copy, but stops and lists the files if you edited the copy; copy your edits back first or use `--force`. Then run `pnpm install --no-frozen-lockfile` again.

### For developers: link your clone (recommended)

```bash
git clone https://github.com/Hartren/hartren-ohif-extensions.git ~/src/hartren-ohif-extensions
node ~/src/hartren-ohif-extensions/scripts/install.mjs /path/to/OHIF --link
```

Then follow [Step 3](#step-3-run-the-viewer-and-sign-in). Edit and `git pull` in your clone; the viewer builds from it, and `pnpm start` picks up your edits as you save them. Run the installer with `--link` again after a pull that changes a `package.json`. To remove it, run the installer from the clone with `--uninstall`.

Another way to work on the code: clone this repository into the viewer root (see [By hand](#by-hand)) and run the installer from that folder. It then edits only the viewer's files and leaves your clone in place.

### By hand

From the viewer root:

```bash
git clone https://github.com/Hartren/hartren-ohif-extensions.git
```

Then:

1. Add `/hartren-ohif-extensions/` to the viewer's `.gitignore`.
2. In `platform/app/pluginConfig.json`, add these entries to the existing `extensions` and `modes` arrays. Don't replace the file, or you will drop OHIF's own extensions.

   ```json
   {
     "extensions": [
       { "packageName": "@hartren/ohif-assistant-extension", "default": false, "directory": "./hartren-ohif-extensions/extensions/ohif-assistant-extension" },
       { "packageName": "@hartren/ohif-reporting-extension", "default": false, "directory": "./hartren-ohif-extensions/extensions/ohif-reporting-extension" }
     ],
     "modes": [
       { "packageName": "@hartren/ohif-reporting-mode", "directory": "./hartren-ohif-extensions/modes/ohif-reporting-mode" }
     ]
   }
   ```

   Keep `@ohif/mode-basic` and `@ohif/extension-measurement-tracking`: the mode is built on them. Don't set `"default": false` on the mode, or `/hartren` returns a 404. To hide OHIF's Basic Viewer from the study list, set `"default": false` on it; deleting it breaks the build.
3. In `platform/app/package.json`, add to `dependencies` (the versions in `extensions/ohif-assistant-extension/package.json`):

   ```json
   "@hartren/assistant-js": "3.0.1",
   "@hartren/auth": "0.3.1"
   ```
4. In the viewer's `pnpm-workspace.yaml`, add two lines to `packages`:

   ```yaml
   packages:
     - platform/*
     - extensions/*
     - modes/*
     - hartren-ohif-extensions/extensions/*
     - hartren-ohif-extensions/modes/*
   ```

Install all three packages: Reporting uses the Assistant's sign-in and session, and the mode uses both.

## Step 3: Run the viewer and sign in

1. From the viewer root, install. OHIF 3.13 sets `frozenLockfile: true` and the new packages change the lockfile:

   ```bash
   pnpm install --no-frozen-lockfile
   ```

   If pnpm refuses a `@hartren` version published in the last 2 days (OHIF 3.13 sets `minimumReleaseAge`), add `'@hartren/*'` to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.
2. Start the viewer:

   ```bash
   pnpm start
   ```

   No Hartren settings are needed: the viewer connects to `https://api.hartren.com/api`. To change a setting, copy `platform/app/public/config/default.js` to `platform/app/public/config/hartren.js`, add the keys you need from [`examples/hartren.config.sample.js`](examples/hartren.config.sample.js) (see [Configuration](#configuration)), and start with `APP_CONFIG=config/hartren.js pnpm start` (Windows PowerShell: `$env:APP_CONFIG='config/hartren.js'; pnpm start`).
3. Open `http://localhost:3000/hartren?StudyInstanceUIDs=<uid>`, or open a study from the study list with **Reporting Viewer**.
4. Choose **Sign in with Hartren** in the Reporting or Assistant panel (use the account from [Step 1](#step-1-create-your-hartren-account)).

For a production build, `pnpm build` (with the same `APP_CONFIG` if you set one).

## Configuration

Hartren settings go in the viewer's app config (`window.config`), next to OHIF's own settings. A complete example with comments is in [`examples/hartren.config.sample.js`](examples/hartren.config.sample.js).

Every value has a default in the code, so you can leave all Hartren keys out: the viewer connects to `https://api.hartren.com/api` and shows **Sign in with Hartren**.

The Assistant and Reporting then show **Sign in with Hartren**. It opens a Hartren sign-in window: sign in with your Step 1 account, pick an organization if you have several, and confirm your viewer's address on the consent screen. The window closes and the panels start. Allow pop-ups for your viewer's address.

| Key | Purpose | Required or optional | Default value | Example value |
| --- | --- | --- | --- | --- |
| `hartren.apiUrl` | Hartren API that **Sign in with Hartren** signs in against. Must be `https` (`http://localhost` is allowed for development). | Optional | `'https://api.hartren.com/api'` | `'https://api.hartren.com/api'` |
| `hartren.clientId` | Which Hartren sign-in client the viewer is. | Optional | `'hartren-ohif'` | `'hartren-ohif'` |
| `hartren.authorizeUrl` | Address of the Hartren sign-in page. | Optional | `'https://www.hartren.com/oauth/authorize'` | `'https://www.hartren.com/oauth/authorize'` |
| `hartrenApiUrl` | API the Assistant and Reporting send sessions, chat and reports to. Leave it out to use `hartren.apiUrl`. | Optional | `hartren.apiUrl`, then `'https://api.hartren.com/api'` | `'https://api.hartren.com/api'` |
| `reporting.measurementSync` | Keeps Report data's measurements in step with the viewer's tracked measurements (added, changed and deleted), so findings can link to the measurements and images they describe. `false` turns it off. | Optional | `true` | `false` |
| `reporting.autoLoadPriors` | Automatically loads prior reports into Report data's Prior reports when a study or order opens: priors sent with the matching HL7 order, and FHIR priors for an active SMART on FHIR launch. `false` turns it off. | Optional | `true` | `false` |
| `reporting.priorLookbackYears` | How many years back the FHIR prior lookup searches. Leave it out to use the server default. | Optional | Server default | `3` |
| `reporting.getSmartPriorsContext` | Function, sync or async, that returns the active SMART on FHIR launch credentials (`{ hubId, patientId, accessToken }`), or `null` when there is none. It is called each time a report opens, so it can return a refreshed token. Set it when the viewer runs in another window, iframe or origin than the page that completed the SMART launch, for example a cross-origin embed: without it, FHIR priors load automatically only when a SMART launch that has not expired is stored in the viewer's own `sessionStorage`. | Optional | Not set: reads the viewer's own `sessionStorage` | `async () => host.getSmartLaunch()` |
| `accessToken` | For a viewer with its own sign-in that passes each user's short-lived Hartren token itself, as a value or a function. Leave it out: **Sign in with Hartren** fills it in while you use the viewer. Setting it turns the sign-in button off. | Optional (leave unset) | Not set: Sign in with Hartren sets it after you sign in | `() => myBackend.getHartrenUserToken()` |

Advanced. Most viewers never set these:

| Key | Purpose | Required or optional | Default value | Example value |
| --- | --- | --- | --- | --- |
| `ohifBaseUrl` | A different address for the report API only. | Optional (leave unset) | `hartrenApiUrl` | `'https://api.hartren.com/api'` |
| `hartrenAuthHostOrigins` | Only when another web page shows this viewer inside a frame: the exact origins of that page, which may tell the viewer it was hidden or that the account changed. | Optional (leave unset) | `[]` (messages from other pages are ignored) | `['https://portal.example.org']` |

Never put a password, a personal access token or any long-lived secret in the app config; anyone who opens the viewer can read it.

Sign-in session: the access token is kept in memory and the refresh token in `sessionStorage`, so a reload keeps you signed in and closing the tab signs you out. Sessions expire; when one does, the panels ask you to sign in again.

### Your own sign-in

A viewer that already has its own sign-in can pass each user's short-lived Hartren token in `accessToken`, so users don't sign in to Hartren separately. Otherwise, use **Sign in with Hartren**.

## Panel presentation

Optional choices under `window.config.hartren.reporting.presentation`, for example `presentation: { expandedLayout: 'split', theme: { accent: '#c4a574' } }`. Unknown or invalid values use the default.

| Key | Purpose | Default value |
| --- | --- | --- |
| `formattingToolbar` | `'contextual'` floats the formatting toolbar beside the field being edited. `'pinned'` keeps it in a row above the report. | `'contextual'` |
| `expandedLayout` | Layout each expansion of the panel starts in: `'single'` or `'split'`. | `'single'` |
| `showLayoutControls` | Whether the expanded header offers Single view and Split view. | `true` |
| `splitMinWidth` | Below this panel width (px), split view falls back to a single view. | `640` |
| `narrowPanelWidth` | Below this panel width (px), Check report collapses to an icon and jumping to a section collapses the results. | `420` |
| `notices` | `'shared'` shows one notice with the rest behind +N. `'stacked'` lists every notice. | `'shared'` |
| `autoOpenOrderDetails` | Whether order details open by themselves when an order needs attention. | `true` |
| `fhircastStatus` | Where normal FHIRcast status shows: `'header'` or `'notice'`. Warnings always use the notice row. | `'header'` |
| `saveStatus` | Whether the save state sits inside the status chip (`'chip'`) or beside it (`'separate'`). | `'chip'` |
| `templatePicker` | `'popover'` or a native `'select'`. | `'popover'` |
| `autoOptions` | Auto-generate and Auto-check in split-button menus (`'menu'`) or beside their buttons (`'inline'`). | `'menu'` |
| `stalePreview` | An out-of-date preview shown on Generate/Update (`'button'`) or in a row above the footer (`'hint'`). | `'button'` |
| `dicomSrLoadedDismissMs` | How long (ms) a loaded DICOM SR entry stays in its banner. `0` keeps it. | `4000` |
| `reportCheckResults` | Where Report Check results show: `'drawer'`, `'popover'` or `'inline'`. | `'drawer'` |
| `reportCheckMaxHeight` | Largest share (percent, 10 to 100) of the panel height the results take. | `35` |
| `signedPresentation` | `'compact'` shows a lock in the Assistant bar, the signed message in place of the chat input, and a signed footer. `'banner'` keeps the earlier banners. | `'compact'` |
| `theme` | Overrides of panel styles: `panel`, `header`, `data`, `preview`, `text`, `muted`, `line`, `accent`, `onAccent`, `warning`, `danger`, `paper`, `paperInk`, `radius`, `controlHeight`, `sidePadding`, `sectionGap`. | `{}` |

## Hartren endpoints

| Endpoint | Used for |
| --- | --- |
| `https://api.hartren.com/api` | Sessions, chat, report data, templates, Generate, file transcription |
| `wss://api.hartren.com/ws/speech/transcribe`, `wss://api.hartren.com/ws/speech/speak` | Dictation and spoken replies (derived from the API URL) |
| `https://www.hartren.com/oauth/authorize` | Sign in with Hartren |
| `https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@…`, `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.14.0` | Voice activity detection, loaded by `@hartren/assistant-js` when you dictate |

The viewer sends the study's identifiers and the report content to the API, which is how the Assistant and Reporting work. See [patient-and-study-information.md](patient-and-study-information.md) for what is shown and sent.

## Release notes

What changed in each version is in the [CHANGELOG](CHANGELOG.md). One thing to know when you upgrade from 0.1.0:

**Measurement sync is on by default.** `reporting.measurementSync` is now on unless you set it to `false`. A deployment that omitted the key will start syncing tracked viewer measurements into Report data. To keep the previous off-by-default behaviour, set:

```js
reporting: {
  measurementSync: false,
}
```

## Tests

From the viewer root, with the viewer's jest:

```bash
npx jest -c hartren-ohif-extensions/extensions/ohif-assistant-extension/tests/jest.config.js
npx jest -c hartren-ohif-extensions/extensions/ohif-reporting-extension/tests/jest.config.js
npx jest -c hartren-ohif-extensions/modes/ohif-reporting-mode/tests/jest.config.js
node --test hartren-ohif-extensions/scripts/install.test.mjs
```

## More

- [Assistant extension](extensions/ohif-assistant-extension/README.md)
- [Reporting extension](extensions/ohif-reporting-extension/README.md)
- [Reporting Viewer mode](modes/ohif-reporting-mode/README.md)
- [Patient and study information](patient-and-study-information.md)

## License

[MIT](LICENSE). Copyright 2026 Hartren LLC. Third-party code and fonts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Security

Report vulnerabilities to support@hartren.com, not in a public issue. Don't include patient information. See [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
