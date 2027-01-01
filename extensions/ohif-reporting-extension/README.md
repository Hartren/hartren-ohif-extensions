# @hartren/ohif-reporting-extension

## Description

Reports are drafts: the radiologist reviews, edits and signs them.

Adds **structured reporting** to the OHIF viewer as a **Reporting panel**: a column beside the image (rail, docked about 440px, or expanded to fill the viewer), where the report is drafted while the study stays on screen. The radiologist signs.

The assistant's captured data (findings, impression, history, recommendations ...) is written to the Hartren API as it is dictated and shown live in the **Report data** view. The rendered report (the **Report preview** view) updates only on **Generate / Update report**. An asterisk on the Report preview tab means captured data is newer than the rendered report. The panel opens on **Report data** until the study has a report (a saved one, or right after Generate); after that, on Report preview, unless the radiologist picked a view. The template picker sits above both views. Generate asks before it replaces a report that may hold hand-typed text: after any edit since the last Generate (saving does not clear this), and for a saved report loaded back.

<img src="https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/images/reporting-panel/report-data-first.png" alt="The Reporting panel on the public ReMIND-086 brain MRI demo study with the MRI Brain Mass template: template picker, Report data and Report preview tabs, Report data open on the findings, and the footer with Update, Download, Prelim and Sign." width="440">

*Demo study ReMIND-086 (ReMIND, The Cancer Imaging Archive, CC BY 4.0). See [Image credits](../../patient-and-study-information.md#image-credits).*

The report itself (the editor, the templates, the Report data list, stale tracking and the generate call) is implemented in this extension, in `src/reporting/`. It has no dependency on a separate report package. The active session and the access token come from `@hartren/ohif-assistant-extension` (`ohifAssistantService`), so **this extension requires `@hartren/ohif-assistant-extension`**. The column is rendered by the Assistant layout (`assistantViewerLayout`), which also hosts the floating Assistant widget.

For setup and how the viewer loads this package, see the [repository README](../../README.md).

## What it provides

| Module | Name | Description |
| --- | --- | --- |
| Service | `reportingStateService` | Width mode (`rail` / `docked` / `expanded`), active view, stale state, status (Draft / Signed), the assistant's pointer. PubSub. |
| Service | `reportingDataService` | The report of the active session: items, templates, the working template, the generate call, stale tracking, export. PubSub. See [How the report works](#how-the-report-works). |
| Panel module | `reporting`, `reportingPointer` | Component providers for the Assistant layout: the Reporting column and the assistant's pointer. **Not** for a mode's side panel lists: OHIF mounts only the active tab, which would lose the draft. |
| Commands | `toggleReporting`, `openReporting`, `dockReporting`, `expandReporting`, `collapseReporting` | Panel width |
| | `updateReport` | Generate / Update report. Also the voice command. |
| | `generateReport` | Same as `updateReport` (another name for it) |
| | `focusReportSection({ section })` | The assistant points at a template section |
| Toolbar | `evaluate.reporting` | Highlights the toolbar button while the panel is open |
| Icon | `generateReport` | Toolbar icon, 28 px, follows the button text colour |

No command signs. The Assistant's `signReport` only opens the panel's Sign confirmation; the radiologist presses **Sign**. Sign is refused on a stale or unrendered report.

Anything the assistant can call by voice must also be listed, with the same name, in the Hartren API's tool definitions: frontend commands carry no schema of their own.

### Lifecycle

| Hook | What it does |
| --- | --- |
| `preRegistration` | Registers `reportingStateService` and `reportingDataService`, adds the `generateReport` icon |
| `onModeEnter` | Points the data service at the active session (and follows session changes), keeps the panel state in step with it, refreshes the toolbar button on state changes, registers the panel commands and the assistant's report commands with the Assistant client |
| `onModeExit` | Unsubscribes what `onModeEnter` subscribed |

## How it works

```mermaid
flowchart TD
  BTN["Reporting button<br/>or Assistant request"] --> OPEN["openReporting"]
  OPEN --> AV{"Reporting available?<br/>(the Assistant client is signed in)"}
  AV -- no --> WARN["Sign in with Hartren"]
  AV -- yes --> DOCK["reportingStateService.open() -> docked"]
  DOCK --> SIGNED{"Viewer signed in?<br/>(or embedded, or no viewer sign-in)"}
  SIGNED -- no --> PROMPT["Panel prompt: sign in, pick a tenant,<br/>accept the Terms, or no access.<br/>No session, no error"]
  SIGNED -- yes --> START["assistant on, ensureSession()"]
  START --> UI["ReportContent<br/>keyed by session ID"]
  UI --> VIEWS["Report data view | Report preview view<br/>both stay mounted"]
  CAP["Assistant records an item"] --> STALE["Stale event -> asterisk on Reporting chip"]
  STALE --> GEN["Generate / Update report (button or voice)"]
  GEN --> RENDER["One POST /StructuredReport/Generate call, asterisk clears"]
```

- It opens the same way on every load and entry path, and nothing is remembered across a reload: docked (fully open) beside the image on a larger screen, the rail on a phone, where every panel starts closed. The Studies panel starts closed. Modes older versions stored in sessionStorage (`reporting:state:*`) are removed on load.
- The column stays mounted once opened, so the draft survives rail, docked and expanded.
- One `reportingDataService` serves every session. Switching sessions drops the previous session's state, cancels a request still running for it and ignores its answer, then loads the new session's report.
- **The report saves itself.** There is no Save button: the report is saved as a draft after Generate, about 1.5 s after every change (typing, picking, formatting, a placed image), and at once when the tab is hidden, the panel closes or another study is opened. Saves run one at a time. The header says Saving…, Saved, or, when a save failed, **Not saved · Try again**; a failed save is retried, and leaving the page with unsaved changes asks the browser to confirm.
- **A newer report is never overwritten.** Before saving over a report that may have changed elsewhere (another window, or after the viewer was hidden), the panel reads the server's copy. If it is newer, it is shown instead; when there are unsaved changes on screen, the panel asks whether to keep yours or show the newer one, and saves nothing until you choose. A report signed elsewhere is shown signed and locked.
- **Signing out drops unsaved changes kept for other studies;** they are never sent under the next sign-in. The server keeps every report to its own user and organization.
- *Limits:* a change made in the last moment before the page closes can be lost where the browser gives no reliable warning.
- **Prelim** and **Sign** save the report to the server (`ReportApiClient.saveLetter`, through `reportingDataService`). Prelim marks it preliminary. Sign stores it as signed, with the signer's name and the server's time, and locks the report: a later write is refused with a 409 and the panel locks as well, also when the report was signed in another window.
- When nobody is signed in, the panel shows **Sign in with Hartren**. It opens the Hartren sign-in window, where you also pick the organization; the panel then starts without a reload. The sign-in is shared with the Assistant. See the [repository README](../../README.md#configuration).

## Configuration

Reporting reads these `window.config` keys. Every one is optional; the [repository README](../../README.md#configuration) has the full table and [`examples/hartren.config.sample.js`](../../examples/hartren.config.sample.js) a commented sample.

| Key | Purpose | Default value |
| --- | --- | --- |
| `hartren` | `{ apiUrl, clientId, authorizeUrl }` for **Sign in with Hartren** | `apiUrl` `'https://api.hartren.com/api'`, `clientId` `'hartren-ohif'` |
| `hartrenApiUrl` | API for reports, sessions and chat | `hartren.apiUrl`, then `'https://api.hartren.com/api'` |
| `reporting.measurementSync` | Keeps Report data's measurements in step with the viewer's tracked measurements, so findings can link to them; `false` turns it off | `true` |
| `ohifBaseUrl` | Advanced: a different address for the report API only | `hartrenApiUrl` |
| `hartrenAuthHostOrigins` | Advanced: only when another page frames the viewer, the origins that may post `hartren:viewer-hidden`, `hartren:viewer-shown` and `hartren:viewer-account-changed` | `[]` |

## Release notes

**Measurement sync is on by default.** `reporting.measurementSync` is now on unless you set it to `false`. To opt out, set `reporting: { measurementSync: false }` in the viewer config (see the [repository README](../../README.md#release-notes)).

## How the report works

The report code is in `src/reporting/` and has three layers.

```mermaid
flowchart TD
  UI["ui/<br/>ReportContent, ReportView, ReportDataView,<br/>TemplateDropdown, RichEditor, ErrorDialog"] --> SVC["service/ReportingDataService<br/>items, templates, working template,<br/>generate, stale tracking, export"]
  SVC --> API["api/ReportApiClient<br/>fetch, bearer token, one retry on 401,<br/>timeouts, ReportApiError"]
  SVC --> ED["editor/EditorController<br/>contentEditable, undo history,<br/>paste, line breaks, skeleton"]
  SVC --> TPL["template/<br/>normalise, placeholders, build HTML,<br/>apply suggestions, sync edits, export"]
  CMD["assistant/commands"] --> SVC
  API --> SRV["Hartren API"]
```

| Folder | What is there |
| --- | --- |
| `api/` | `ReportApiClient`: every call the panel makes. A failed call is always thrown as a `ReportApiError` (title and messages ready to show); nothing returns a failed answer as if it were data. |
| `service/` | `ReportingDataService` (a PubSub service), `StaleTracker`, the event names. The service never touches the DOM: the editor is attached through the `EditorPort` interface. |
| `template/` | Pure functions: normalising templates, `{{D:}}` / `{{U:}}` / `{{DateTime.Now}}` placeholders, building the editor document, writing the server's suggestions into it, copying edits back into the template, HTML export. |
| `editor/` | `EditorController` (the editor, without React) and `sanitizeHtml`. |
| `assistant/` | The commands the chat and voice assistant call to write report data. |
| `ui/` | React components and `reporting.css`. |

Things to know when changing it:

- **The template a report opens in** is the one its saved report was written in. Without one, it is the template the address asks for (`template=<uid>` in the fragment or query, e.g. `#StudyInstanceUIDs=1.2.3&template=ct-chest-pulmonary-nodule`; the tenant template with that uid, else the user's own), then the last one used, then the flagged one, then the first. The `template` value is read when the viewer starts and on every hashchange, and only applies to the study it came with.
- **The template is the state.** What the radiologist types, ticks or picks, and the drafted text, is copied back into the working template. **Generate** sends that template, so each AI field's current text reaches the server as the field's existing content and **Update report** extends it instead of starting over. Field names are stable (`s<section>f<field>`), so a restored draft still maps to its fields.
- **A failed request is never a finished render.** Any error clears the skeleton, opens the error dialog and leaves the report stale.
- **Deleting asks first.** Every delete button in the Report data view (a finding or other text item, an instruction, a measurement, a prior report, an image) opens a confirmation with the start of the item in it, and nothing is removed until Delete is pressed. Cancel, Escape and a click outside the card all keep it. A prior report is shown by its title only, never its text.
- **Late answers are dropped.** A request that finishes after the session or the template changed is ignored. An item added while Generate runs keeps the report stale.
- **Drafted text is sanitised** before it enters the document (no scripts, handlers, forms, ids or classes). The editor lives in the viewer's own page, not in an iframe.
- **Findings that fit no AI field** are listed under the template's **Other** field (and in a notice when the template has none), so they do not silently drop out of the report.
- **Undo and redo** use the editor's own history, because the browser's cannot follow changes the app makes.
- **Findings link to measurements.** With the measurement sync on, the server links a finding to the synced measurement it names (a set label) and suggests one whose size matches; each finding in Report data shows its links as chips. A linked chip shows the measurement in the viewer, a suggestion can be accepted or rejected, and an unlinked finding can be linked by hand. Measurements of a prior study are never linked. Sign does not accept suggestions; the Sign dialog says how many are still open. The image identity (study, series and instance UIDs, frame, points) is stored hidden in the measurement row and is never shown. It is not sent to the model with a server that excludes these keys from prompts.
- **A field remembers its sources.** Generate writes the ids of the items a field was written from into `data-source-items` on that field. It is editor-only: HTML, PDF, print and copy strip it, and deleting an item takes its id out at once.
- **CSV and JSON export.** The Download menu builds both in the browser (`src/reporting/exportStructured.ts`) from the report items, the letter and the open study's header, and saves them like the PDF and HTML. No extra API call. JSON keeps raw values; CSV is RFC 4180 with a UTF-8 byte-order mark, and a text cell that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'` so a spreadsheet does not run it as a formula.

### Assistant commands

Registered once on the Assistant client: `recordFinding`, `recordReportItem`, `getReportItems`, `updateReportItem`, `recordImpression`, `recordRecommendation`, `includeImageInReport`, `deleteReportItem`, `recordReportInstruction` (with `recordStyleInstuction` and `recordContentUpdateInstruction` kept as aliases for the older prompt), `askReportExpert`, and `signReport` (opens the Sign confirmation, never signs). `addArticle` stays registered but answers that it is not supported. The names must match the Hartren API's tool definitions.

`getReportItems` returns the report items; key images come back as `{itemID, itemType: "Image", keyImage: n}` (n is the order among Key images, 1 = first) with no image data, so "delete key image 2" names the second one. The delete goes through the same on-screen question.

`deleteReportItem` (`{ itemID }`) asks first: Reporting opens on Report data and shows the same "Delete this finding?" dialog as the delete buttons, with Delete / Keep. Nothing is deleted until Delete is clicked. Keep, Escape, a newer question, another session, the item going away, the report being signed elsewhere, or no answer in 2 minutes closes the question and keeps the item. No open report, a signed report, or an unknown id deletes nothing. The Assistant gets one short sentence back, never the item's text.

**Voice edits of the generated report**:

- `recordReportInstruction` (`{ instructions }`) stores what the radiologist wants Generate to do with report text no item holds ("make the impression shorter", "always bold the organ names") as one `ReportInstruction` item, listed under **Report instructions** in Report data. It stays saved and every Generate follows it; nothing is deleted after a Generate. Older `Instruction` and `ContentInstruction` items show in the same group and never print. No open report or a signed report records nothing.
- `askReportExpert` (`{ question }`) saves the report on screen, then `POST /StructuredReport/AskReportExpert` returns a short answer about the report, which the Assistant gives back. It reads only the report text and changes nothing, so it also works on a signed report. In Silent mode it answers that the tool works only in normal or minimal mode.
- After each successful Generate the viewer posts `{ session, kind: "reportGenerated" }` to `/Assistant/Context`, so the Assistant knows a report exists. The server adds a fixed line; no report text is sent.
- **Auto-generate** (on by default) and **Warn before overwriting hand edits** (on by default) are checkboxes under the report preview, saved in this browser (`hartren.reporting.autoGenerate`, `hartren.reporting.warnHandEdits`, the same keys as the standalone report editor). With Auto-generate on, an Assistant turn that ran tools and itself changed Report data (the data revision differs between the turn's start, a typed send or a spoken line, and its end) is followed by one Update report. Not after a failed turn, a turn of another study or session, a question only (even when the report was already out of date from earlier edits), on a signed report or while generating.
- The "Generate may overwrite edits" warning has **Do not show this again**, checked by default. Confirming with it ticked turns the warning off; the preview option brings it back. An Assistant regenerate over hand edits shows the same warning while it is on.

`includeImageInReport` ("include image", "capture image", "add image") adds the picture in the active viewport to the report as one `Image` item, so it shows under **Key images** in Report data and can be placed on the report like an uploaded image. Rules:

- **Image, measurements and annotations; no overlays.** It reads the active cornerstone viewport's canvas and draws cornerstone's annotation layer (`svg.svg-layer` inside the viewport element: measurement lines, ROIs, arrows and their values) onto a copy of it, scaled from CSS pixels to canvas pixels. The SVG is cloned with its computed styles inlined, stripped of `<image>`, `<foreignObject>`, scripts, styles, links and external references, and loaded from a revoked `blob:` URL, so nothing is fetched and the canvas is never tainted. OHIF's overlays (patient name, MRN, date of birth, window/level, corner text) are DOM outside that layer and are never read, and html2canvas is never used. If the annotations can't be drawn, the plain canvas is taken. Cornerstone tools 5.6.8 write only measurement values and user-typed labels into the layer.
- **Key images, not a template field.** Hartren display sets carry no organ tags, so the image always goes to Key images.
- **Refused, writing nothing:** with no reporting session, on a signed report, while a cine or video is playing (a cine counts as playing when OHIF's cine state or cornerstone's cine tool state says so), while the viewport is still loading (no actors yet), when nothing could be captured, and over the shared 10 MB cap (the same as the Key images upload).
- **Same write path as the other commands:** `createItem` with `fromAssistant`. The server stores the picture and gives the item its address.
- **Answers in one short sentence.** Never the picture, its image id or the item, and nothing is logged.

## Bulk review of DICOM SR candidates

`ReportingDataService` provides `acceptAllCandidatesBySource(sourceId)` and `rejectAllCandidatesBySource(sourceId)`.
They act only on pending candidates belonging to that DICOM SR. If a write fails, the service restores every attempted
candidate to pending and does not publish a bulk-review event.

When at least one item changes successfully, the service publishes
`ReportingDataService.EVENTS.CANDIDATES_BULK_REVIEWED` (`event::ReportingDataService:candidatesBulkReviewed`)
with `{ sourceId, action, items, count }`, where `action` is `'accept'` or `'reject'`.

## Tests

Everything test related lives in one place, the [`tests/`](tests) folder. Nothing under `src/` is a test, a mock or a fixture, so the production code can be reviewed without them.

```text
tests/
├── jest.config.js                  # test runner configuration
├── __mocks__/                      # ohifCore.ts (stand-in for @ohif/core), fileMock.js (css / svg / png)
├── __fixtures__/templates.ts       # shared report template + findings used by several tests
├── hooks/                          # useWheelScrollX
├── reporting/                      # mirrors src/reporting, one <name>.test.ts per source file
│   ├── api/                        #   ReportApiClient
│   ├── assistant/                  #   commands, includeImageInReport (capture + command + Report data), annotationLayer
│   ├── editor/                     #   EditorController, sanitizeHtml
│   ├── service/                    #   ReportingDataService, StaleTracker
│   ├── template/                   #   applyAndSync, exportHtml, placeholders, templates
│   ├── ui/                         #   ReportContent, editorLayout (reads the stylesheets: one-row toolbar and footer, the paper, focus ring, item rows)
│   ├── utils/                      #   camelizeKeys
│   └── *.test.ts                   #   itemGroups, report, priorReport, studyMetadata, reportingFlow.integration
└── services/ReportingStateService/ # reportingState
```

A test for `src/<path>/<name>.ts` is `tests/<path>/<name>.test.ts`. The extension has no `node_modules`; run the tests with the viewer's jest from the **viewer repository root**:

```bash
npx jest -c hartren-ohif-extensions/extensions/ohif-reporting-extension/tests/jest.config.js
```

## Using it in a mode

The commands have no default context, so any mode can call them. Add a toolbar button:

```js
{
  id: 'GenerateReport',
  uiType: 'ohif.toolButton',
  props: {
    icon: 'generateReport',
    label: 'Reporting',
    tooltip: 'Reporting',
    commands: 'toggleReporting',
    evaluate: 'evaluate.reporting',
  },
}
```

Then add `'GenerateReport'` to a `toolbarSections` list. `@hartren/ohif-reporting-mode` includes this button. The layout must be `assistantViewerLayout` (the Reporting column lives in it); `@hartren/ohif-reporting-mode` uses it. To add it to the standard `/viewer` mode instead, use `customizationService` in the viewer's app config.

## Source layout

```text
src/
├── index.tsx                     # Extension definition, panel + toolbar modules, onModeEnter / onModeExit
├── commandsModule.tsx            # Reporting commands
├── reportingActions.ts           # open / update / focus, shared by buttons and commands; binds the data service to the session
├── getToolbarModule.tsx          # evaluate.reporting
├── services/ReportingStateService/
│   ├── reportingState.ts         # pure state rules (unit tested)
│   └── ReportingStateService.ts  # PubSub wrapper, per-study persistence
├── reporting/                    # the report itself, see "How the report works"
├── ReportingColumn/              # the column: rail, header, chips, footer (+ .css, mark, item-saving hook)
├── ReportingPointer/             # the assistant's pointer to a section
├── hooks/                        # useReportingState, useWheelScrollX (wheel scrolls a strip sideways)
└── assets/icons/                 # GenerateReportIcon.tsx
```

Tests, mocks and fixtures are not part of `src/`; they are all in [`tests/`](#tests).

## Dependencies

Imports resolve from the viewer's `node_modules` (see the [repository README](../../README.md#step-2-install)).

| Package | Version used by the viewer |
| --- | --- |
| `@hartren/ohif-assistant-extension` | Required at runtime |

## HL7 orders

When the signed-in user's tenant receives HL7 orders, three things use the orders API:

- **Order status card.** At the top of the Reporting panel, above Template, on both views: the matched order, or a choice when one accession has several orders.
- **Study list badge.** The Accession cell shows `Ordered`, `Signed`, `Result sent` or `Result failed` for a study with an order. All the accessions on the page are looked up in one request (`POST /api/orders/query`, accessions in the body). No badge when orders are off or the lookup fails.
- **Launch by accession.** `<viewer>/<mode>/<data-source>#accession=<value>` opens the study the order points to. The value is read from the fragment only, removed from the address at once, and resolved with the signed-in user's token. A Study Instance UID in the same address wins. If the case can't be opened, the viewer says so and stays on the study list.
