# Changelog

All notable changes to `@hartren/ohif-reporting-extension` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). This extension shares its version number with `@hartren/ohif-assistant-extension` and `@hartren/ohif-reporting-mode`; the repository [changelog](https://github.com/Hartren/hartren-ohif-extensions/blob/main/CHANGELOG.md) lists every change across the three packages.

## [0.4.1] - 2026-12-30

### Added
- **Expandable per-category Report Check breakdown:** Added a `Show categories` / `Hide categories` toggle in the Report Check panel showing every category's status (`flagged` with item details, subtle check with `"No issues flagged"`, or muted `"Not applicable"`), plus `missing-indication` and `unanswered-indication` category support.
- **Export header on PDF, HTML, and print:** Added optional `window.config.hartren.reporting.exportHeader` (`enabled`, `fields`, `labels`, `whenNoOrder`) and wired the shared `@hartren/reporting` export header renderer into PDF, HTML, and print exports using confirmed order metadata, typed report study metadata, and Study-Instance-UID-matched DICOM fallback.
- **Report Check `missing-comparison` category:** Added `missing-comparison` category support and display labels in the Report Check panel.

### Fixed
- **Split-button chevron indicator:** Removed the corner dot badge (`rpt-split-dot`) from the shared split-button chevron, so neither the Generate/Update menu nor the Check report menu (Auto-check before Sign) shows it. The checked Auto-generate and Auto-check states stay inside their dropdown menus and in the menu's accessible label.

## [0.3.2] - 2026-12-28

### Added

- Prior lesion comparison: unmatched rows in Report data now show the server's ranked suggested prior matches (prior lesion label, site, confidence and reasons, with an ambiguous marker when suggestions tie or compete) with **Link to prior** and **Not a match** actions, and a manual **Link to prior…** picker built from the prior lesions the server offers. Rows matched by a confirmed link show **Unlink**. Decisions are saved with `POST /api/StructuredReport/prior-comparison/link`, and the table is updated from the returned comparison; a saving state and a clear message for refused decisions (including a signed report) are shown. Actions are hidden while the report is locked.
- DICOM SR TID 1500 import keeps the structured Finding Site coded concept (`{ scheme, code, meaning }`, read from the code sequence) as `findingSiteCode` on imported measurement items, with the site and laterality as separate fields.
- New helpers `findingSiteCodeOfItem`, `priorComparisonCandidateFromItem` and `priorComparisonCandidatesFromItems` build prior-comparison candidates from report items and forward `findingSiteCode` when an item carries it.
- Reporting panel: the docked column can be resized by dragging the handle on its left edge, or with the arrow keys while the handle has focus (Left widens, Right narrows, Home and End go to the minimum and maximum). The width stays between 320px and the smaller of 60% of the stage and the stage minus 320px for the image, and is remembered in the browser. Double-click resets the default 440px. Expand, Dock and the rail are unchanged, and the handle is hidden where the docked column covers the stage (narrow stage and phones).
- DICOM SR TID 1500 import now reads model provenance (`Algorithm Name` `111001`, `Algorithm Version` `111003`, and `Algorithm Manufacturer` `122405`, falling back to `ContributingEquipmentSequence` or `ManufacturerModelName`/`SoftwareVersions`) and shows it with `From DICOM SR` on candidate items. Every imported candidate starts as `pending`, so nothing is accepted automatically.
- DICOM SR import resolves referenced image slices and DICOM SEG segment references (`ReferencedSegmentNumber` through `PerFrameFunctionalGroupsSequence` / `DerivationImageSequence`) against loaded display sets, so selecting an SR candidate moves the viewer to its slice and highlights its segment.
- Optional `noticeBanner` string on `window.config.hartren` (also read from `reporting.noticeBanner`). A non-empty trimmed string is shown at the top of the Reporting panel; when it is omitted or blank, nothing is shown. The extension does not supply banner text and does not read URL query parameters for this notice.
- `ohif-reporting-mode` enables `@ohif/hpCompare` ahead of `default`, so opening two studies side by side (`StudyInstanceUIDs=<current>,<prior>`) uses the two-study compare layout, while single-study launches keep using `default`. Current and prior DICOM SR detection uses the open report's study UID, so selecting the prior viewport does not change SR classification.

### Changed

- The report preview formatting toolbar is shown by default. A host can still hide it with `showFormattingToolbar: false` (nested under `reporting` or at the top level of `window.config.hartren`). On a signed or read-only report the toolbar controls are disabled.
- DICOM SR measurement names use the plain concept meaning, and each measurement also carries its `conceptCode` (scheme, code, and meaning) when the SR provides one.

### Fixed

- Slice scrolling in a two-study comparison layout now links the studies. Once the viewports of a layout showing two or more studies are rendered, Image Slice Sync turns on automatically, and scrolling one study moves the other study by the same number of slices (kept within its slice range). Viewports that share a frame of reference, such as CT and PET of the same study, keep OHIF's position-based sync. The Image Slice Sync toolbar button still turns sync off and on, and a user who turns it off is not overridden.
- Field labels (the `<label>` field headers, such as Technique or the added Other findings label) are locked on screen like section titles: they get `contenteditable="false"` (never saved), and Backspace, Delete, typing, cut or paste that would remove, merge or overwrite a field label is refused. A label that wraps its own control is left alone. Field values stay editable while the report is unsigned, and section titles stay locked.
- Loading a DICOM SR into Priors or Report data skips an SR that is already loaded, and the SR list keeps showing its loaded state ("Loaded into Priors" or "Already loaded") after the panel re-renders.
- Selecting an SR candidate or SEG overlay targets the open viewport that already shows that display set or study (preferring CT) instead of whichever viewport is active, and keeps the other viewports as they are.

## [0.3.1] - 2026-12-26

### Fixed

- Assistant: a typed message dropped because the viewer is hidden now gets a visible Assistant line, "Not sent: the viewer was hidden.", so the user bubble left in the chat is not mistaken for a turn still waiting for a reply. The typing dots still clear as before.
- Assistant chat: the active session is recorded as soon as the active-session event arrives, so a second event before the next render compares against the session that just opened instead of a stale one.
- Reporting order card: when every order on the accession already has its result sent and different signed reports answered different orders, the card links each distinct signed report (labelled with its orders) instead of silently opening the first one. The signed-report link uses the configured Reporting web URL. The disabled Addendum button describes why it is unavailable once, through its description, without a repeated tooltip.
- Report preview: added a test that a paste of text together with an image inserts the text once.

## 0.3.0 - 2026-12-25

### Added
- **Prior lesion comparison.** Report data shows a **Prior lesion comparison** table when the report has a prior (a prior report or prior-timepoint candidates) and reviewed current lesions. Rows come from the prior-comparison endpoint and show the lesion, prior and current measurements (including SUVmax), the change, and the match status; unmatched lesions show "No prior match, confirm". Selecting a row (click, Enter or Space) jumps the viewport to that lesion and highlights its overlay through the candidate viewport bridge, and scrolls to its Report data row. Generate sends the rows as comparison facts so the draft follows the matched deltas.
- Prior lesion comparison rows are cleared when another session opens, a response for a previous report or an older refresh is dropped, and Generate sends comparison facts only when the rows were loaded for the open report from its current report data (after a review edit, the rows are sent again once the comparison is reloaded).
- **Candidate review in Report data.** External image-AI and DICOM SR candidates show a provenance badge (for example "From external AI" or "From DICOM SR" with the model name and version) and Accept / Reject controls. Rejected candidates move to a collapsed Rejected candidates section with Restore.
- **Candidate jump and overlay.** `CandidateViewportBridge` and `OhifViewerAdapter` are wired into the Reporting panel, so clicking a candidate jumps the active viewport to its series, instance and frame and highlights its geometry overlay (`box`, `seg` or `slice-range`). The overlay is removed on unmount and when a candidate is rejected.
- **Box and slice-range overlays.** `OhifViewerAdapter.showOverlay` and `clearOverlay` support `BoundingBox` (`kind: 'box'`) and `SliceRange` (`kind: 'slice-range'`) overlays alongside `SegRef`, navigating to the target image or the middle slice of the range. The default box overlay projects image-space box corners to viewport canvas coordinates and re-projects on camera, image and resize changes. A box whose image is not the one displayed is not drawn. An optional `overlayRenderer` can draw the overlay instead.
- **Optional refinement hook.** `invokeRefinement(candidate, prompt?)` and `CandidateViewportBridge.onRefine` run a registered refinement provider. Refinement is off by default and does nothing when it is disabled or no provider is registered.
- **External image-AI viewer bridge and SEG overlay support.** `OhifViewerAdapter` now advertises the `showOverlay` capability (`refinement` stays `false` until interactive refinement runs) and implements `showOverlay` (highlighting loaded DICOM SEG segmentations via `segmentationService` by series, SOP instance, segment number, or tracking identifier, with graceful no-op handling for bounding-box and slice-range overlays), `clearOverlay`, and `registerRefinementHook`. Added `CandidateViewportBridge` to connect candidate jump and overlay actions to `ViewerAdapter`.
- **Automatic prior reports.** Prior reports from the matching HL7 order, and FHIR priors for an active SMART on FHIR launch, load into Report data's Prior reports when a study or order opens. `reporting.autoLoadPriors` turns this off. `reporting.priorLookbackYears` sets how far back the FHIR lookup searches, and `reporting.getSmartPriorsContext` lets the host supply the SMART launch credentials.

- **Confirmation before Generate with no findings.** Clicking Generate when Report data holds no dictated clinical findings asks for confirmation first ("No findings dictated"). Cancel, Escape, or a backdrop click leaves the report unchanged; confirming generates the report with the template defaults, which are labeled as template defaults.
- **Report merge fields.** Template placeholders are filled from the report's merge context (study, order and report fields), the merge context is fetched with the report, and stale merge context is dropped after a report switch. Report fields stay live after Prelim.
- **DICOM SR import.** Dropping a TID 1500 measurement report or a TID 2000 text report DICOM SR (.dcm) in Report data adds its measurements as findings, or its text as a prior report. TID 1500 and TID 2000 structured reports already in the study are detected and offered the same way.
- **DICOM SR export.** A report can be downloaded as a DICOM SR (.dcm).
- **Finding-measurement links in the draft and exports.** Measurement links on findings are kept in the generated draft, a link whose measurement value was edited is flagged, and the links are carried into the exports.
- **HTML prior reports.** Prior report uploads accept HTML files (.html, .htm), with HTML-specific messages when a file cannot be read.
- **OHIF viewer adapter for the Reporting SDK.** `OhifViewerAdapter` gives the SDK the open study (identifiers only), the current image, the study's measurements, focus on a measurement and a capture of the active viewport, and reads the launch context from the viewer address (`StudyInstanceUIDs`, `accession`, `template`).
- Published to the npm registry as a prebuilt UMD bundle (`dist/umd/ohif-reporting-extension/index.umd.js`), with the extension styles bundled into it.

### Changed
- The Reporting extension and the CI test install use `@hartren/reporting` 0.3.0 and `@hartren/reporting-ui` 0.4.0. `@hartren/reporting-ui` 0.4.0 adds the Prior lesion comparison table in Report data and `--hartren-*` theming with a built-in light preset and `theme-tokens` overrides, custom branding (`brand-logo`, `brand-name` and a `brand` slot) for `<hartren-reporting>`, the admin-only batch `.zip` template import, and the fix for the reporting panel header date overlapping the status pill at narrow container widths.

- The report preview formatting toolbar is hidden unless the host sets `hartren.reporting.showFormattingToolbar: true` (or top-level `hartren.showFormattingToolbar: true`).
- Viewer configuration is read from `window.config.hartren`, with backward-compatible fallbacks for the legacy top-level keys.
- `hartren.sessionStartMode` and `hartren.allowSign` configure when a report session starts and whether Sign is offered.
- OHIF 3.14 is supported alongside OHIF 3.13, and the extension accepts React 18 and React 19 (`react`/`react-dom` peer range `>=18.3.1 <20`).
- The study context is sent to the report with `POST /api/StructuredReport/StudyContext`. Nothing is sent while a session has no report.
- Uses newer `@hartren/reporting-ui` releases.

### Fixed
- **Typing in the report document no longer triggers viewer shortcuts.** The viewer binds its shortcuts on the document and skips keys whose target is an editable element. A key whose target is a non-editable node inside the report document (`.rr-doc`, for example a section title marked `contenteditable="false"`), or a target inside a closed shadow root, was treated as a viewport key, so letters such as `r`, `l` or `c` ran viewport commands and were cancelled instead of being typed. The Reporting extension now checks the whole composed path of each key event and pauses the viewer's shortcuts for that key when it starts in `.rr-doc` or in an editable field of the Reporting panel, including editable content inside a shadow root. The key event is not stopped or cancelled, so the editor and its own shortcuts keep working, and viewport shortcuts work again for keys pressed outside editable areas.
- Switching the active report or study now clears the previous candidate overlay from the viewport. The Reporting panel stays mounted across session changes, so the overlay is cleared whenever the session changes, not only on unmount or candidate rejection.
- Candidate finding text is no longer wrapped in a jump button, so the markup has no nested button and clicking "Show more" expands the text without jumping the viewport. The candidate provenance badge (or a "Show in viewer" link when there is no badge) jumps to the candidate.
- **External image-AI SEG overlay.** When two SEG overlay requests overlap while the segmentation representation is loading, the older request no longer removes a representation that the newer overlay on the same segmentation is using, and `clearOverlay` still removes it afterwards. When an overlay reveals a segment that was hidden on a representation that was already on the viewport, `clearOverlay` hides that segment again.
- **Generate with no usable session.** Generate tells the user why nothing happened when there is no usable report session.

- Starting dictation with the mic button before the Reporting panel was opened now opens or resumes the session of the study on screen first, so the dictated turns attach to a session.
- The Reporting panel no longer shows "Order status is unavailable." with a Try again button when the signed-in token is not allowed to use orders (HTTP 403).
- Generated report measurement links match the right measurement more reliably, including values with decimals, and a mismatch between a link and its measurement is detected correctly.
- A measurement link on a finding now shows the live measurement, so editing the measurement in the viewer updates the link's label, and no longer shows the saved amount when the live measurement's value was cleared.

## 0.2.0 - 2026-12-08

### Added

- **CSV and JSON export.** Reporting's Download menu offers CSV and JSON next to PDF, HTML, Print and Copy. Both files are built in the browser from the report. The CSV opens cleanly in Excel (UTF-8 with a byte-order mark) and guards against spreadsheet formula injection.
- **Findings linked to measurements.** Each finding in Report data shows its measurement links as chips. Jump to the measurement in the viewer, accept or reject a suggested link, remove a link, or link a finding by hand with the **Link…** picker. A chip says when the measurement has changed since it was linked. Sign never accepts open suggestions, and the Sign dialog tells you how many are still open.
- **Fields remember their sources.** Generate records which report items each field was written from. This stays in the editor: HTML, PDF, print and copy leave it out, and deleting an item removes it at once.
- **HL7 orders** (when your Hartren account receives orders): an order status card at the top of the Reporting panel shows the matched order, or lets you choose when one accession has several orders. Launch by accession opens the study the order points to, and the confirmed order's exam reason is used as the study's indication.
- **Study information as report items.** The patient's age, sex, birth date and weight, the reason for the study and history, and the technique are filled in Report data from the study's DICOM header and the confirmed HL7 order.

### Changed

- **Measurement sync is on by default.** `reporting.measurementSync` is now on unless you set it to `false`. To keep the old behaviour, set `reporting: { measurementSync: false }` in your viewer config.
- The **Link…** measurement picker follows the Reporting panel's dark theme.
- Works with any OHIF 3.x from 3.13 up to, but not including, 4.0.

### Fixed

- Opening a study for the first time on a desktop-size window no longer creates two report sessions and two empty draft reports.
- Starting a new report from Reporting now switches the Assistant chat to the new report, instead of keeping the previous report's messages.

## 0.1.0 - 2026-12-01

### Added

- Initial release: the Reporting panel for OHIF 3.13, with Report data, Report preview, Generate and Update from a template, Prelim, Sign and export.
