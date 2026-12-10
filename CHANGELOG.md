# Changelog

All notable changes to the Hartren Assistant and Reporting extensions for OHIF are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The two extensions and the mode share one version number.

## Unreleased

### Added

- A short looping demo GIF of the Reporting panel at the top of "See it in action" in the README.
- The README shows the viewer overview screenshot under "See it in action", and mentions the free Hartren account allowance.
- Issue templates for bug reports and feature requests, each with a reminder not to include patient information.

### Changed

- Screenshots in the README, `patient-and-study-information.md` and the Reporting extension README now use absolute `raw.githubusercontent.com` URLs, so they also show where relative paths don't resolve, for example in extension listings.
- Shorter `accessToken` configuration notes in the README, the Assistant extension README and the sample config.

## 0.2.0 - 2026-12-08

### Added

- **CSV and JSON export.** Reporting's Download menu now offers CSV and JSON next to PDF, HTML, Print and Copy. Both files are built in the browser from the report: the study header, the letter sections, findings with their linked measurements, impression, recommendations and all measurements. The CSV opens cleanly in Excel (UTF-8 with a byte-order mark) and guards against spreadsheet formula injection.
- **Findings linked to measurements.** Each finding in Report data shows its measurement links as chips. Jump to the measurement in the viewer, accept or reject a suggested link, remove a link, or link a finding by hand with the **Link…** picker. A chip says when the measurement has changed since it was linked. Sign never accepts open suggestions, and the Sign dialog tells you how many are still open.
- **Fields remember their sources.** Generate records which report items each field was written from. This stays in the editor: HTML, PDF, print and copy leave it out, and deleting an item removes it at once.
- **HL7 orders** (when your Hartren account receives orders):
  - An order status card at the top of the Reporting panel shows the matched order, or lets you choose when one accession has several orders. Orders whose result was already sent, or that were cancelled, are greyed out and never pre-selected. When every order already has a result, the card links to the signed report and offers an addendum.
  - The study list's Accession column shows a badge (`Ordered`, `Signed`, `Result sent`, `Result failed`), looked up in one request per page.
  - Launch by accession: `<viewer>/<mode>/<data-source>#accession=<value>` opens the study the order points to, once you are signed in.
  - The confirmed order's exam reason is used as the study's indication for the Assistant.
- The Assistant's study context now includes the patient's date of birth and the study date. See [What the Assistant sends](patient-and-study-information.md#what-the-assistant-sends).
- This changelog.

### Changed

- **Works with any OHIF 3.x from 3.13.** The installer (`install.mjs`, `install.sh`, `install.ps1`) accepts OHIF 3.13 and newer 3.x releases, up to but not including 4.0, so new OHIF minor releases install without waiting for an update here. Older versions and 4.0 or later still need `--force`. Tested on OHIF 3.13.18.
- **Measurement sync is on by default.** `reporting.measurementSync` is now on unless you set it to `false`, so findings can link to the measurements they describe. To keep the old behaviour, set `reporting: { measurementSync: false }` in your viewer config.
- The **Link…** measurement picker follows the Reporting panel's dark theme.
- The Assistant no longer pops up a "Generate report / Record a finding" suggestion after you type in Report data. The welcome suggestions in an empty chat and the help examples are unchanged.
- `@hartren/assistant-js` is now 3.0.1.
- The README has a quick start, a link to the demo video, and a refreshed layout.

### Fixed

- Opening a study for the first time on a desktop-size window no longer creates two report sessions and two empty draft reports.
- Starting a new report from Reporting now switches the Assistant chat to the new report, instead of keeping the previous report's messages.
- The Assistant panel's sign-in prompt is readable on the dark panel.
- The manual install steps in the README list the `@hartren/assistant-js` version the extensions actually use.

## 0.1.0 - 2026-12-01

### Added

- Initial public release: the Assistant extension, the Reporting extension and the Reporting Viewer mode for OHIF 3.13, with an installer for macOS, Linux and Windows.
