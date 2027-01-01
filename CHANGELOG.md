# Changelog

All notable changes to the Hartren Assistant and Reporting extensions for OHIF are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The two extensions and the mode share one version number.

## [0.4.2-dev.5] - 2026-12-31

Dev prerelease.

### Added
- **DICOM SR lesion grouping:** Measurement candidates from DICOM SR are grouped by lesion using the typed tracking identifier, with headings from the tracking ID, finding site, laterality and location. Untracked items stay ungrouped.
- **Per-SR bulk review:** Accept all and Reject all controls act on the pending candidates of one DICOM SR. `ReportingDataService` publishes `CANDIDATES_BULK_REVIEWED` when at least one item changes, and restores candidates to pending if a write fails.
- **DICOM SR prior summary:** TID 1500 SR priors carry a deterministic summary line, shown as the prior report label. Narrative priors are unchanged.
- **Shared measurement rounding and readable units:** Display rounding comes from `@hartren/reporting-ui` (whole mm, 1-decimal SUV, rounded volume with `mm³`). Stored values keep full precision. DICOM SR candidates show "From DICOM SR", with model provenance in the tooltip.
- **Prior lesion comparison:** The Reporting panel shows one row per current lesion with top-suggestion previews and Confirm, Different prior lesion and New lesion actions. Prior lesions are saved with the prior exam name and metadata on DICOM SR import, and existing text-only priors are enriched without duplicates. Prior exam names come from the prior study's image modalities and radiopharmaceuticals.
- **Readable lesion labels:** Lesions are labelled by timepoint and site (for example `Lesion 1 · Left upper lobe`), with raw tracking IDs only in accessible tooltips.
- **Locked SR axis overlays:** Measurement axes from DICOM SR are drawn as locked length annotations per frame of reference. Hosts can set the overlay options at init and update them at runtime.
- **Image position:** Measurement and comparison rows show "Image N of M".
- **Lesion SEG overlays:** Lesion-only SEG segments are preloaded and overlaid on the study's viewports and reattached when the layout changes. Hosts can set the overlay options at init and update them at runtime.
- **Fused PET/CT hanging protocol:** The reporting mode registers a fused PET/CT axial volume hanging protocol.

### Changed
- The report header study line shows the report's own bound study, falling back to the active viewport study only when the report is unbound, and wraps instead of truncating.
- The Assistant study context sends modalities and series descriptions from image series only, excluding SR, KO, SEG, PR, REG, RTSTRUCT, DOC, OT and synthesized key-object display sets.
- Jumping to a measurement or comparison row moves the camera and slice in place, keeps the active or fused viewport, syncs prior viewports on comparison clicks, and does not trigger cross-study slice sync.
- Both extensions and the CI test install now use `@hartren/reporting-ui` 0.5.1-dev.6.

### Fixed
- The prior-lesion selector uses scoped dark-theme styling.

## [0.4.2-dev.4] - 2026-12-31

Dev prerelease.

### Fixed
- **Template save indicator:** The Reporting panel shows Saved after saving a draft's template choice, and Not saved with a retry if that save fails.

### Changed
- Both extensions and the CI test install now use @hartren/reporting-ui 0.5.1-dev.5, which saves the selected draft template and restores it when the report is reopened.

## [0.4.2-dev.3] - 2026-12-31

Dev prerelease.

### Changed
- Both extensions and the CI test install now use @hartren/reporting-ui 0.5.1-dev.4 for the current template metadata format and order-based recommendations.

### Added
- **Draft template persistence and configurable fallback template:** The viewer Reporting panel saves each draft's selected template and how it was chosen, and restores that choice when the draft is reopened. Writes are serialized per report so an automatic choice cannot overwrite an explicit pick. Hosts can set `reporting.fallbackTemplateId` to choose the template used when no other template applies. Only explicit template picks carry over to subsequent reports.
- **Order-based template recommendations:** When a confirmed order belongs to the current report, its coded procedure is sent as structured `orderContext.procedureCodes` for template recommendation. Responses from superseded requests are discarded. Without a confirmed order, recommendations continue to use DICOM metadata.

## [0.4.2-dev.2] - 2026-12-31

Dev prerelease.

### Fixed
- **Findings written to a legacy MRRT Findings textarea repeated under Other:** The viewer Reporting panel now counts a finding as placed when it was written (non-empty, accepted) into a legacy MRRT `<textarea>` whose `data-content-type` names a finding, so findings already in the Findings textarea are no longer listed again under Other. Impression-only, recommendation-only, uncited findings and empty or rejected writes still go under Other. Same behaviour as the standalone Reporting page.
- **Stale indicator after Generate:** Automatic study-context items no longer mark a report stale when report items reload, and items already cited by the render that just finished are excluded during the post-Generate finding-link refresh, so freshly generated reports do not immediately show "Update · new dictation".

## [0.4.2-dev.1] - 2026-12-30

Dev prerelease.

### Changed
- The optional v1 `postMessage` host bridge is now a generic, opt-in parent-application bridge. It is enabled only by `window.config.hartren.hostBridge` and no longer reads any URL query parameter. Host commands and viewer events use the `hartren-host` / `hartren-viewer` envelope, and highlight targets use passive `data-hartren-slot` attributes.
- Queued host text insertions are cleared when the signed-in account changes locally, and host messages are accepted only from an allowed parent origin.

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
- **Prior lesion comparison.** Report data shows a **Prior lesion comparison** table when the report has a prior (a prior report or prior-timepoint candidates) and reviewed current lesions. Rows come from the prior-comparison endpoint and show the lesion, prior and current measurements (including SUVmax), the change, and the match status; unmatched lesions show "No prior match, confirm". Selecting a row (click, Enter or Space) jumps the viewport to that lesion and highlights its overlay through the candidate viewport bridge, and scrolls to its Report data row. Generate sends the rows as comparison facts so the draft follows the matched deltas.
- Prior lesion comparison rows are cleared when another session opens, a response for a previous report or an older refresh is dropped, and Generate sends comparison facts only when the rows were loaded for the open report from its current report data (after a review edit, the rows are sent again once the comparison is reloaded).
- **Candidate review in Report data.** External image-AI and DICOM SR candidates show a provenance badge (for example "From external AI" or "From DICOM SR" with the model name and version) and Accept / Reject controls. Rejected candidates move to a collapsed Rejected candidates section with Restore.
- **Candidate jump and overlay.** `CandidateViewportBridge` and `OhifViewerAdapter` are wired into the Reporting panel, so clicking a candidate jumps the active viewport to its series, instance and frame and highlights its geometry overlay (`box`, `seg` or `slice-range`). The overlay is removed on unmount and when a candidate is rejected.
- **Box and slice-range overlays.** `OhifViewerAdapter.showOverlay` and `clearOverlay` support `BoundingBox` (`kind: 'box'`) and `SliceRange` (`kind: 'slice-range'`) overlays alongside `SegRef`, navigating to the target image or the middle slice of the range. The default box overlay projects image-space box corners to viewport canvas coordinates and re-projects on camera, image and resize changes. A box whose image is not the one displayed is not drawn. An optional `overlayRenderer` can draw the overlay instead.
- **Optional refinement hook.** `invokeRefinement(candidate, prompt?)` and `CandidateViewportBridge.onRefine` run a registered refinement provider. Refinement is off by default and does nothing when it is disabled or no provider is registered.
- **External image-AI viewer bridge and SEG overlay support.** `OhifViewerAdapter` now advertises the `showOverlay` capability (`refinement` stays `false` until interactive refinement runs) and implements `showOverlay` (highlighting loaded DICOM SEG segmentations via `segmentationService` by series, SOP instance, segment number, or tracking identifier, with graceful no-op handling for bounding-box and slice-range overlays), `clearOverlay`, and `registerRefinementHook`. Added `CandidateViewportBridge` to connect candidate jump and overlay actions to `ViewerAdapter`.
- **Automatic prior reports.** Prior reports from the matching HL7 order, and FHIR priors for an active SMART on FHIR launch, load into Report data's Prior reports when a study or order opens. `reporting.autoLoadPriors` turns this off. `reporting.priorLookbackYears` sets how far back the FHIR lookup searches, and `reporting.getSmartPriorsContext` lets the host supply the SMART launch credentials.
- **Assistant safety-filter message.** A turn that fails because the AI service's safety filter blocked it shows that message in the chat instead of the generic failure line.

- **Configurable Assistant suggestion chips.** `hartren.reporting.suggestions` (or top-level `hartren.suggestions`) sets the suggestion chips under the greeting in the empty Assistant chat. No chips are configured by default, so the chip row is hidden. A `suggestions=<JSON array of strings>` value in the viewer address fragment takes precedence over the configuration and is read again when the fragment changes (at most 12 chips, 200 characters each).
- **Confirmation before Generate with no findings.** Clicking Generate when Report data holds no dictated clinical findings asks for confirmation first ("No findings dictated"). Cancel, Escape, or a backdrop click leaves the report unchanged; confirming generates the report with the template defaults, which are labeled as template defaults.

### Changed
- The Reporting extension and the CI test install use `@hartren/reporting` 0.3.0 and `@hartren/reporting-ui` 0.4.0. `@hartren/reporting-ui` 0.4.0 adds the Prior lesion comparison table in Report data and `--hartren-*` theming with a built-in light preset and `theme-tokens` overrides, custom branding (`brand-logo`, `brand-name` and a `brand` slot) for `<hartren-reporting>`, the admin-only batch `.zip` template import, and the fix for the reporting panel header date overlapping the status pill at narrow container widths.

- Uses `@hartren/reporting-ui` 0.2.2.
- The report preview formatting toolbar is hidden unless the host sets `hartren.reporting.showFormattingToolbar: true` (or top-level `hartren.showFormattingToolbar: true`).
- **+ New** in the Assistant chat asks "Start a new report?" when the open report has data. Cancel keeps the report as it is.

- **Viewer configuration under `window.config.hartren`.** Host options (`preset`, `webUrl`, `templateBuilderUrl`, `reportingWebUrl`, `reportApiUrl`, `hostOrigins`, `showInvestigationalUseDialog`, `hostMicControl`, `layout`, `reporting`, `labels`) are read from `window.config.hartren`, with backward-compatible fallbacks for the legacy top-level keys. `preset: 'playground'` replaces `?playground=1`, which still works as a deprecated alias. `webUrl`, `templateBuilderUrl` and `reportingWebUrl` accept only `https:` URLs, `http:` on localhost or 127.0.0.1, or root-relative paths; other values fall back to the default.
- **Session, FHIRcast and Sign options.** `hartren.sessionStartMode`, `hartren.fhircast` and `hartren.allowSign` configure when a report session starts, whether the viewer follows FHIRcast, and whether Sign is offered.
- **Report merge fields.** Template placeholders are filled from the report's merge context (study, order and report fields), the merge context is fetched with the report, and stale merge context is dropped after a report switch. Report fields stay live after Prelim.

- **DICOM SR import.** Dropping a TID 1500 measurement report or a TID 2000 text report DICOM SR (.dcm) in Report data adds its measurements as findings, or its text as a prior report. TID 1500 and TID 2000 structured reports already in the study are detected and offered the same way.
- **DICOM SR export.** A report can be downloaded as a DICOM SR (.dcm).
- **Finding-measurement links in the draft and exports.** Measurement links on findings are kept in the generated draft, a link whose measurement value was edited is flagged, and the links are carried into the exports.
- **HTML prior reports.** Prior report uploads accept HTML files (.html, .htm), with HTML-specific messages when a file cannot be read.

### Changed

- Uses `@hartren/reporting-ui` 0.1.3 and `@hartren/assistant-js` 4.0.0-sdk.2.
- Uses `@hartren/reporting-ui` 0.2.1.
- OHIF 3.14 support alongside OHIF 3.13. The installer no longer writes a "version" into its `pluginConfig.json` entries, because OHIF 3.14 rejects that field; running the installer again updates entries an older installer wrote. The chatbot, speaker, muted speaker and generate-report icons are inline React components instead of named `ReactComponent` SVG imports, which OHIF 3.14 cannot load. The two extensions accept React 18 and React 19 (`react`/`react-dom` peer range `>=18.3.1 <20`).

### Fixed
- **Typing in the report document no longer triggers viewer shortcuts.** The viewer binds its shortcuts on the document and skips keys whose target is an editable element. A key whose target is a non-editable node inside the report document (`.rr-doc`, for example a section title marked `contenteditable="false"`), or a target inside a closed shadow root, was treated as a viewport key, so letters such as `r`, `l` or `c` ran viewport commands and were cancelled instead of being typed. The Reporting extension now checks the whole composed path of each key event and pauses the viewer's shortcuts for that key when it starts in `.rr-doc` or in an editable field of the Reporting panel, including editable content inside a shadow root. The key event is not stopped or cancelled, so the editor and its own shortcuts keep working, and viewport shortcuts work again for keys pressed outside editable areas.
- Switching the active report or study now clears the previous candidate overlay from the viewport. The Reporting panel stays mounted across session changes, so the overlay is cleared whenever the session changes, not only on unmount or candidate rejection.
- Candidate finding text is no longer wrapped in a jump button, so the markup has no nested button and clicking "Show more" expands the text without jumping the viewport. The candidate provenance badge (or a "Show in viewer" link when there is no badge) jumps to the candidate.
- **External image-AI SEG overlay.** When two SEG overlay requests overlap while the segmentation representation is loading, the older request no longer removes a representation that the newer overlay on the same segmentation is using, and `clearOverlay` still removes it afterwards. When an overlay reveals a segment that was hidden on a representation that was already on the viewport, `clearOverlay` hides that segment again.
- **Generate with no usable session.** Generate tells the user why nothing happened when there is no usable report session.
- **Automatic microphone start.** When the host starts the microphone on load, a failure of that start no longer shows a dictation error toast.

- Starting dictation with the mic button before the Reporting panel or the Assistant chat panel was opened now opens or resumes the session of the study on screen first, so the dictated turns attach to a session. A stop, turning the Assistant off, or another study opened meanwhile cancels that pending start.
- The mic does not start dictation on a signed report.
- The Reporting panel no longer shows "Order status is unavailable." with a Try again button when the signed-in token is not allowed to use orders (HTTP 403). The order status stays hidden, as it does when orders are off for the tenant.
- Generated report measurement links match the right measurement more reliably, including values with decimals, and a mismatch between a link and its measurement is detected correctly.

- `OhifStudyNavigator` keeps a relative viewer address without a leading slash (`viewer?...`) relative when it drops a stale `?StudyInstanceUIDs=` query value, and treats any URL scheme as absolute.
- `OhifViewerAdapter.showImage` ignores an instance that is not in the matching series instead of showing the series' first image, and ignores a rejected scroll from the viewport.

### Added

- **Show what another app selects.** `OhifViewerAdapter.showImage` (capability `showImage`) shows an image in the active viewport: it scrolls the viewport when it already shows the series, or loads the series at that image (the frame, for a multi-frame instance); an image the viewer does not have is ignored. `startOhifSelectionBridge` follows FHIRcast selections from the Reporting SDK (`DiagnosticReport-select`): a measurement made in this viewer is focused, anything else is shown by its image, and the matching Report data rows go to an optional highlight callback.
- **Follow a FHIRcast hub in the viewer.** `OhifStudyNavigator` opens the study a launch context source names (for example a FHIRcast hub through the Reporting SDK): `?StudyInstanceUIDs=` for a known study, the accession launch for an accession-only one; it skips the study already open and leaves the viewer as it is on a close. When only the address fragment changes the page is reloaded so the viewer re-routes to the new study, and a stale `?StudyInstanceUIDs=` query value is dropped when it navigates by fragment.
- **OHIF viewer adapter for the Reporting SDK.** `OhifViewerAdapter` gives the SDK the open study (identifiers only), the current image, the study's measurements, focus on a measurement and a capture of the active viewport, and reads the launch context from the viewer address (`StudyInstanceUIDs`, `accession`, `template`). It passes the SDK's adapter conformance kit, which runs in this repo's tests. `captureImage` honors the `format` (PNG or JPEG) and `maxSize` (longer side, scaled down only) options.
- **Pull request checks.** A GitHub Actions workflow runs on pull requests into `dev` and `release/**`: both extensions' jest suites and a strict typecheck of the SDK adapter's contract files, from a small test install in `ci/`.
- **npm packages.** `@hartren/ohif-assistant-extension`, `@hartren/ohif-reporting-extension` and `@hartren/ohif-reporting-mode` are built as prebuilt UMD bundles (`dist/umd/<name>/index.umd.js`) by `npm ci --prefix ci && npm run build --prefix ci`, so they can be installed from the npm registry. The extension styles are bundled into `index.umd.js` and added to the page when it loads.

### Changed

- The study context is sent to the report: `POST /api/StructuredReport/StudyContext` with the session and report, the same call as the SDK's `reports.setStudyContext`. Nothing is sent while a session has no report. The values sent are unchanged.
- The report-generated note goes to `POST /api/Assistant/Context`.
- A session's study context is sent once its report id arrives (a session that opened without a report gets it when the report is bound).

### Fixed

- A measurement link on a finding no longer shows the saved amount when the live measurement's value was cleared.
- A measurement link on a finding (suggested or confirmed) now shows the live measurement, so editing the measurement in the viewer updates the link's label. The finding's text is not changed.

## Q2 release - 2026-12-10


### Added

- **Study information as report items.** The patient's age, sex, birth date and weight, the reason for the study and history, and the technique (modality, study date, study and series descriptions, body part, region, view, laterality, contrast, protocol) are filled in Report data from the study's DICOM header and the confirmed HL7 order. Each one shows a **DICOM** or **Order** tag, and can be edited or deleted like any other item. See [What the Assistant sends](patient-and-study-information.md#what-the-assistant-sends).
- The CSV and JSON export take the patient name, patient ID and accession number from the confirmed HL7 order when the report has one.

### Changed

- The Assistant reads the study information in full, birth date included.
- The viewer sends only DICOM values for the study context; the order is merged by the server. More general DICOM values are sent: weight, admitting diagnoses, additional history, patient comments, anatomic region, view position, laterality and protocol name.
- CSV download is a plain download on phones; JSON keeps the share sheet. The section Copy buttons work in every report state.

## Documentation updates - 2026-12-10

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
