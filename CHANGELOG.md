# Changelog

All notable changes to the Hartren Assistant and Reporting extensions for OHIF are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The two extensions and the mode share one version number.

## [0.4.1] - 2026-12-30

### Added
- **Expandable per-category Report Check breakdown:** Added a `Show categories` / `Hide categories` toggle in the Report Check panel showing every category's status (`flagged` with item details, check with `"No issues flagged"`, or muted `"Not applicable"`), plus `missing-indication`, `unanswered-indication`, and `missing-comparison` category support.
- **Export header on PDF, HTML, and print:** Added optional `window.config.hartren.reporting.exportHeader` (`enabled`, `fields`, `labels`, `whenNoOrder`) and wired the shared `@hartren/reporting` export header renderer into PDF, HTML, and print exports using confirmed order metadata, typed report study metadata, and Study-Instance-UID-matched DICOM fallback.
- **Interactive embed host bridge:** Added an opt-in v1 `postMessage` host bridge (gated behind `playgroundBridge` configuration), a passive spotlight ring overlay, and `data-tour` landmarks across the Reporting and Assistant panels.

### Changed
- Depends on `@hartren/reporting` `0.4.1` and `@hartren/reporting-ui` `0.5.1`.

### Fixed
- Split-button chevron indicator: removed the corner dot badge from the shared split-button chevron on Generate/Update and Check report menus; checked auto-action states remain inside their dropdown menus and accessible labels.
- Report preview: each section's Copy button stays at the right end of its heading row when the panel is resized, expanded, docked, or switched between Single and Split view, and is centred on its heading so it does not reach into the field below.
- Report preview: the formatting toolbar appears only while a rich-text field is being edited, not when the empty space of a section heading row, a label or a plain field is clicked.
- Report preview: Backspace, Delete and word deletion work in plain input and textarea fields whatever the selection elsewhere in the report. Section headings and field labels stay protected.
- The Generate button shows no pending indicator on a new report that only holds study details added automatically, and it clears after Generate completes. Data added or changed while Generate is running keeps the pending indicator until the next Generate.
- Linked measurement card: shows the Key image of the linked measurement when that image was added or replaced after the link was made, updates while the card is open, and shows a loading state while the picture loads. The close button stays at the top right of the card.

## [0.4.0] - 2026-12-29

### Added
- **Reporting panel presentation:** optional choices under `window.config.hartren.reporting.presentation` (formatting toolbar placement, expanded layout, layout controls, notice row, template picker, Report Check results placement, signed presentation, and theme overrides). See "Panel presentation" in the README.
- Single view and Split view controls in the expanded Reporting header. Expanding Reporting keeps the current view at full width; Split view shows Report data and Report preview side by side.
- **Report Check:** flags for synced measurements that no finding references in the Sign dialog, an on-demand **Check report** action with an advisory results panel and jump-to-section links, an optional **Auto-check before Sign** toggle (off by default), and Assistant `checkReport` routing.
- **Template recommendation:** a **Suggested** section in the template picker and a dismissible suggestion banner on new reports, with confirmation before switching.
- **AI content highlights** in the report preview, with a visibility toggle.
- Measurement geometry is stored with synced measurements for DICOM SR export.
- OHIF Viewer 3.14 compatibility: `@ohif/*` peer dependencies `>=3.13.0 <3.15.0`, `react-router` / `react-router-dom` `^6.8.1 || ^7.0.0`, `ModalitiesInStudy` array handling for dcmjs 1.0, and a guard for hosts without the `SegmentationDisplay` tool name.

### Changed
- The formatting toolbar appears beside the report field being edited. Alt+F10 or Shift+Tab moves into it and Escape dismisses it.
- Orders, FHIRcast warnings, template suggestions, save conflicts and the host notice share one notice row, with further notices behind +N.
- The header, template picker, view row and footer are more compact. Report Check results open in a drawer over the report.
- For a signed report, a lock replaces the microphone in the Assistant bar and opens the signed message with Start new report. The Assistant chat shows the same message in place of its input, and the Reporting footer shows the signed time, Download and Start new report.
- Panel controls, notices, menus and form controls share one set of colors, sizes and spacing.
- Depends on `@hartren/reporting` `0.4.0` and `@hartren/reporting-ui` `0.5.0`.

### Fixed
- Escape in an open Font or Size list of the formatting toolbar closes only the list. Two Escapes close the toolbar after the text colour picker.
- The Report Check results header offers Try again when a check fails.
- The Report Check results drawer and popover are shown above the floating Assistant bar, and the template picker, Check report options, notice details and Download menu stay above the results.
- Exporting DICOM SR or signing a report no longer crashes the OHIF 3.14 viewer. The generated SR is no longer added to OHIF's display sets.
- Viewer measurement sync keeps a measurement's structured Finding Site code.
- DICOM SR import reads Comment findings from exports with the Device Observer UID under the registered Hartren OID root (`1.3.6.1.4.1.68283.1.2`).

The entries below record the dev prereleases that make up this release.

## [0.3.3-dev.8] - 2026-12-29

Dev prerelease.

### Fixed

- Escape in an open Font or Size list of the formatting toolbar closes only the list, including when focus is on an option of a customizable select. The Escape after the one that closes the text colour picker closes the toolbar, so two Escapes are enough.
- The Report Check results header no longer offers Check again, which could not run a new check while results were shown. When a check fails, the header offers Try again, which runs the check again.
- The open Report Check results drawer and popover are shown above the floating Assistant bar, on desktop, narrow stages and phones. While the results are open, the viewport grid becomes its own stacking context, so the viewport's layered elements stay under the report and the Assistant bar, and the Assistant bar sits above the grid and behind the results. The results keep their original level inside the panel, so the template picker, Check report options, notice details and Download menu stay above the results. The Reporting column keeps its own level, so on a narrow stage or phone it still covers the grid. Dialogs stay on top.
- The @hartren/reporting-ui dependency is 0.5.0-dev.6, so DICOM SR import reads Comment findings from exports with the Device Observer UID under the registered Hartren OID root (1.3.6.1.4.1.68283.1.2).

## [0.3.3-dev.7] - 2026-12-29

Dev prerelease.

### Added

- Single view and Split view controls in the expanded Reporting header.
- `reporting.presentation` options to choose the panel's presentation and override its shared styles. See the README.

### Changed

- The formatting toolbar appears beside the report field being edited instead of taking a row above the report. Alt+F10 or Shift+Tab moves into it and Escape dismisses it. It is not shown on read-only reports.
- Expanding Reporting keeps the current view at full width. Split view shows Report data and Report preview side by side.
- Orders, FHIRcast warnings, template suggestions, save conflicts and the host notice share one notice row, with further notices behind +N. Order details open in a popover, and normal FHIRcast status is an indicator in the header.
- An ordinary autosave failure shows only in the header's Not saved control, which now carries the failure details.
- The header, template picker, view row and footer are more compact. The save state sits in the status chip, the template picker is a popover with its filter inside, Check report and AI highlights sit beside the view tabs, and Auto-generate and Auto-check are in menus beside their buttons.
- An out-of-date preview is shown on the Generate or Update button.
- The optional Report data jump bar and the DICOM SR banner each take one line. Loaded DICOM SR entries leave the banner after a few seconds, and a failed load keeps its error beside the entry.
- Report Check results open in a drawer over the report. Collapsing it leaves the number of results on Check report. A Check again action in the results header runs a new check, while the collapsed count reopens the existing results.
- A save conflict stays in the notice row until it is resolved.
- For a signed report, a lock replaces the microphone in the Assistant bar and opens the signed message with Start new report. The Assistant chat shows the same message in place of its input, and the Reporting footer shows the signed time, Download and Start new report.
- Panel controls, notices, menus and form controls share one set of colors, sizes and spacing. Downloaded and printed reports are unchanged.
- The @hartren/reporting dependency is 0.4.0-dev.1.
- The @hartren/reporting-ui dependency is 0.5.0-dev.5, so the Assistant chat shows the signed message in place of its input.
- Shift+Tab from the first control of the formatting toolbar moves to the control before the toolbar instead of alternating with the report field.
- The template picker closes when it becomes disabled and stays closed when it is enabled again.

## [0.3.3-dev.6] - 2026-12-29

Dev prerelease.

### Added

- Viewer measurement sync stores the geometry a DICOM SR export needs: 2D pixel coordinates on the source image, the graphic type, the frame of a multi-frame image, and the SOP Class UID and Frame of Reference UID of the measurement's own series. Measurements that are not on one image keep 3D patient coordinates. The geometry survives edits and resyncs, and the existing 3D points are unchanged.
- DICOM SR export requests include the series and Frame of Reference of each loaded image.

### Fixed

- DICOM SR import uses the geometry helpers exported by @hartren/reporting-ui instead of a copied file.
- DICOM SR import reads finding text that Hartren exports now write as a Comment item, and still reads earlier exports. It takes each image's series from the evidence sequence and keeps the measurement geometry so it can be exported again.
- Stored measurement geometry reads the frame from the measurement metadata when the measurement itself has none, the same way the synced frame is read.
- A DICOM SR download that fails because the report has no DICOM study says so, instead of showing the generic export failure message.
- The Reporting UI dependency is 0.5.0-dev.4, which exports the shared DICOM SR geometry helpers.

## [0.3.3-dev.5] - 2026-12-29

Dev prerelease.

### Fixed

- Exporting DICOM SR or signing a report no longer crashes the OHIF 3.14 viewer when the study browser opens or the series changes. The generated SR is no longer added to OHIF's display sets, where no viewport could show it. The DICOM SR download is unchanged, and `reportingDataService.exportDicomSr` still returns its `displaySet`.
- Signing a report no longer generates a DICOM SR that nothing used. When STOW-RS write-back is configured, it still runs after Sign, and it no longer depends on a separate export succeeding first.

## [0.3.3-dev.4] - 2026-12-29

Dev prerelease.

### Fixed
- Viewer measurement sync keeps a measurement's structured Finding Site code (scheme, code, meaning), so DICOM SR export can include it. Editing or resyncing a measurement without a new code keeps the code already saved.

## [0.3.3-dev.3] - 2026-12-29

Dev prerelease.

### Changed
- Both extension packages pin `@hartren/reporting-ui` to exactly `0.5.0-dev.3`.
- The confirmation for switching to a suggested template says that dictated findings are kept. Switching from the template dropdown keeps its existing confirmation.

### Fixed
- AI highlights in the report preview no longer nest inside generated fields, cover the first word of new list items, and fade unchanged words steadily. Editing a highlighted passage clears it and keeps the caret in place.

## [0.3.3-dev.2] - 2026-12-28

Dev prerelease.

### Changed
- Both extension packages pin `@hartren/reporting-ui` to exactly `0.5.0-dev.2`.

### Fixed
- Report Check results, shown and cached, are cleared when a measurement review, a finding link, or other report data used by the check changes.
- Sign warns about unreferenced measurements only when they were synced, and leaves out rejected measurements and external candidates that have not been accepted. Both reporting interfaces use the same rule.
- Template recommendations send only user-entered or dictated Technique items, leaving out auto-created study context by its source.
- The suggestion banner is not shown when the top-ranked suggestion is already the selected template; that template remains under **Suggested**.
- A check result that finishes while the Sign dialog is open now appears in that dialog.
- The suggestion banner uses the full template list, so filtering the template dropdown by owner does not change which suggestion ranks first.

## [0.3.3-dev.1] - 2026-12-28

Dev prerelease.

### Added

- Viewer Report Check: Layer 1 flags unreferenced synced measurements in the Sign dialog. A measurement is synced when its stored JSON has a non-empty `sourceUid`, and measurements from another study are ignored. Linked finding links count as referenced.
- An on-demand **Check report** action shows the advisory **Possible issues for your review** panel with jump-to-section links.
- A per-browser **Auto-check before Sign** option, default off. It never blocks Sign.
- The Assistant `checkReport` command uses the same check.
- Template recommendation on new reports uses the non-PHI study context (`Modality`, `ModalitiesInStudy`, `BodyPartExamined`, `StudyDescription`, `SeriesDescription`, and `RequestedProcedureDescription`) and Technique text. The template dropdown shows a **Suggested** section first, and a dismissible suggestion offers Switch and Dismiss.
- AI content highlighting in the viewer editor. Highlights decay across later Generates, and a span clears when it is edited. Highlight markup is stripped from saved drafts, copy, print/PDF, HTML export, structured export, FHIRcast, and signed reports.
- `extractNonPhiStudyContext` in `studyMetadata.ts` returns only the whitelisted non-PHI DICOM fields used for template recommendation.

### Changed

- The viewer Reporting panel imports Report Check, template recommendation, and AI highlight logic from `@hartren/reporting-ui`. Both extension packages pin `@hartren/reporting-ui` to exactly `0.5.0-dev.1`.
- `@ohif/*` peer dependencies across the three packages are `>=3.13.0 <3.15.0`. `react-router` and `react-router-dom` peers are `^6.8.1 || ^7.0.0`.
- The Reporting extension `@cornerstonejs/tools` peer is `>=5.6.8 <=5.29.8`.
- Hartren libraries, including `@hartren/auth`, stay external in the UMD build.
- The shared package version is `0.3.3-dev.1`.

### Fixed

- A failed **Check report** response, including a non-2xx status such as 502, shows "Couldn't check the report right now." It is not shown as no issues and is not cached.
- The suggestion **Switch** asks for the same confirmation as the template dropdown before replacing a generated, loaded, or edited report. Cancelling leaves the report unchanged. Confirming switches and generates again, keeping the report data.
- A **Check report** result is discarded when the letter or report data changed while the check ran, and a shown result is cleared once the report is edited, so a stale result does not appear in the Sign dialog.
- Switching to a suggested template regenerates only when the report has already been generated.
- `OhifViewerAdapter.getStudyContext()` handles array values for `ModalitiesInStudy` and uses the primary imaging modality.
- `initToolGroups` does not register `toolNames.SegmentationDisplay` when an OHIF 3.14 host does not define that passive tool. OHIF 3.13 behavior is unchanged.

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