# Patient and study information: what is shown and sent

What the viewer and the Reporting panel show about the patient and the study, where each value comes from, how it is formatted, and what the Assistant sends to the Hartren API.

## At a glance

| Where | Shows |
| --- | --- |
| Viewer **header** | Patient name, ID, sex, **date of birth** |
| **Image overlay** | Study date, series description, window/level, zoom, instance number. No patient identifiers |
| **Reporting panel** column header | Patient name · ID · **study date** |
| The report | What the template pulls in with [placeholders](#placeholders-in-the-report) |
| **Order status card** and study list **Accession** badge (only when your account receives HL7 orders) | The matched order: order numbers, accession, procedure, ordering provider and status. Shown to the signed-in user, never logged |
| Sent with the Assistant's session (not on screen) | Age, sex, date of birth, study date and a few other study values (see [What the Assistant sends](#what-the-assistant-sends)), and the session's name |

The date in the Reporting panel is the **study date**, not the date of birth.

<img src="https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/images/patient-and-study-information/viewer-overview.png" alt="The viewer on a public lung CT demo study (R_259) with the Reporting panel docked on the CT Chest Pulmonary Nodule template and the Assistant open. Numbers 1 to 3 mark the header, the image overlay and the Reporting panel header." width="800">

**1** Viewer header · **2** Image overlay · **3** Reporting panel header (the study line).

*The overview and the header screenshot show `R_259`, a de-identified public study from the LungCT-Diagnosis collection (see [Image credits](#image-credits)). The overlay and Reporting panel close-ups below use a synthetic study and an example template. None of them contain real patient data.*

## Viewer header

The patient block in the title bar is OHIF's own (`extensions/default/.../HeaderPatientInfo`). The Assistant layout reuses OHIF's header, so the Reporting Viewer and `/viewer` look the same.

<img src="https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/images/patient-and-study-information/viewer-header.png" alt="The patient block in the viewer header for the demo study: R_259; R_259; O. This study has no date of birth, so none is shown." width="280">

| Field | DICOM attribute | Shown as |
| --- | --- | --- |
| Name | `PatientName` | `LAST^FIRST^M` becomes `LAST, FIRST M`. Cut to 27 characters with `...` |
| ID | `PatientID` | As stored. Cut to 15 characters with `...` |
| Sex | `PatientSex` | As stored (`F`, `M`, ...) |
| Date of birth | `PatientBirthDate` | `DD-MMM-YYYY`, e.g. `15-Jan-1980` (OHIF's `localDateFormat`, localised). Left out when the study has none |

- The values come from the first instance of the first display set added to the viewer.
- If display sets of more than one `PatientID` are open, the block reads **Multiple Patients** and does not expand.
- `showPatientInfo` in the app config controls it: `visible` (open), `visibleCollapsed` (a click opens it), `visibleReadOnly` (open, no collapse), `disabled`. Collapsed, the block only says **Patient**.

## Viewport overlay

Text on the image itself. It is OHIF's default (`viewportOverlay.*` customizations in the cornerstone extension), and the Reporting Viewer mode does not change it.

<img src="https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/images/patient-and-study-information/viewer-overlay.png" alt="The top-left corner of the image: 02-Mar-2026 and HEAD AXIAL (SYNTHETIC)." width="520">

| Corner | Shows |
| --- | --- |
| Top left | Study date (`DD-MMM-YYYY`), series description |
| Top right | nothing |
| Bottom left | Window/level (`W: 100  L: 40`), zoom (only while the Zoom tool is active) |
| Bottom right | Instance number and position in the stack (`I: 5 (1/5)`) |

## Reporting panel

### The study line

One line identifies the study: `patient name · patient ID · study date`.

| Part | DICOM attribute | Shown as |
| --- | --- | --- |
| Name | `PatientName` | `LAST^FIRST^^` becomes `LAST, FIRST` (empty parts dropped, joined with `, `) |
| ID | `PatientID` | As stored, trimmed |
| Date | `StudyDate` | `20260302` becomes `2026-03-02`. Anything that is not `YYYYMMDD` is shown as stored |

Example, for the demo study in the overview: `R_259 · R_259 · 1996-01-31`.

<img src="https://raw.githubusercontent.com/Hartren/hartren-ohif-extensions/main/images/patient-and-study-information/reporting-panel.png" alt="The Reporting column: the study line under the title, and a Details section filled from placeholders." width="440">

The study line appears under the panel title. The report does not start with it: patient details reach the report only through the template's own fields ([placeholders](#placeholders-in-the-report)), like the example template's **Details** section. Reports saved by older versions keep the bold line they were saved with.

- The name is not formatted exactly like the header's: for `LAST^FIRST^M` the header reads `LAST, FIRST M` and this line `LAST, FIRST, M`. The date format differs too (`2026-03-02` here, `02-Mar-2026` in the header and on the image).
- A part the study does not carry is left out. If it carries none of them, there is no line.
- The values are read from the first instance of the first display set of the **active viewport**, not of the whole viewer. With two patients open, the header may show one and the panel the other.
- It is text: it is escaped and never read as markup.

It appears only in the column header, with the full line as the tooltip. The saved, printed and downloaded report holds what the template's placeholders pulled in, nothing else from this line.

The download is named `Report-YYYY-MM-DD-HHmm.html`, without patient data, and the document title is `Report`.

### Placeholders in the report

A template can pull values into its fields. They are filled in when the template is shown. A placeholder that cannot be resolved stays as written, and every value is escaped.

| Placeholder | Gives | Example |
| --- | --- | --- |
| `{{D:<tag path>}}` | A value of the open study, from the same instance as the study line | `{{D:PatientID}}`, `{{D:PatientBirthDate}}`, `{{D:PatientName.Alphabetic}}` |
| `{{U:<field path>}}` | A value from the user's own data (`GET /userData/`) | `{{U:Radiologist.Name}}` |
| `{{DateTime.Now}}` | The current date and time, `YYYY-MM-DD HH:mm:ss` | `2026-10-14 10:30:00` |

Placeholder values are **not reformatted**: `{{D:PatientBirthDate}}` shows `19800115`, not `15-Jan-1980` (see "Date of birth" in the screenshot above). This is the only way the Reporting panel can show the date of birth.

## What the Assistant sends

The Assistant does not read the viewer's screen and has no viewer commands. Apart from what you dictate or type, and the report items it records (including an image you ask it to add to the report), it sends:

**Study context**, once per session and again when the report's confirmed order changes: `POST /api/StructuredReport/StudyContext` for the session's report (query `session` and `structuredReportId`, body `{ fields }`) with these values of the open study's DICOM header, read from one instance and its series (each value at most 120 characters, at most 6 series descriptions):

| Field | DICOM attribute (first one with a value) |
| --- | --- |
| `patientAge` | `PatientAge` |
| `patientSex` | `PatientSex` |
| `patientBirthDate` | `PatientBirthDate` |
| `studyDate` | `StudyDate` |
| `modality` | `ModalitiesInStudy`, `Modality` |
| `studyDescription` | `StudyDescription` |
| `seriesDescriptions` | `SeriesDescription` of the study's image series |
| `series` | Image series only, each as `{ modality, description }` from `Modality` and `SeriesDescription`; excludes SR, KO, SEG, PR, REG, RTSTRUCT, DOC, OT and synthesized key-object display sets |
| `bodyPart` | `BodyPartExamined` |
| `contrast` | `ContrastBolusAgent` |
| `indication` | `ReasonForTheRequestedProcedure`, `RequestedProcedureDescription` |
| `patientWeight` | `PatientWeight` |
| `admittingDiagnoses` | `AdmittingDiagnosesDescription` |
| `patientHistory` | `AdditionalPatientHistory` |
| `patientComments` | `PatientComments` |
| `anatomicRegion` | `CodeMeaning` of the first `AnatomicRegionSequence` item |
| `viewPosition` | `ViewPosition` |
| `laterality` | `Laterality`, `ImageLaterality` |
| `protocolName` | `ProtocolName` |

Patient name, patient ID, other patient IDs, accession number, institution and physician names are never read for it. The viewer sends DICOM values only. The server merges them with the report's confirmed HL7 order (the order's exam reason wins over the DICOM indication; other order values only fill blanks), turns them into one statement the Assistant reads (the birth date included: it is patient info), and saves them in the report as Patient info, Indication and Technique items tagged **DICOM** or **Order**. Those items are listed in Report data like any other item: edit one and it becomes yours (the tag goes away and it is not refilled), delete one and it is not added again, and a dictated item of the same kind replaces it. When the Assistant reads the report items, it gets them in full, birth date included.

**CSV and JSON export**: the header's patient name, patient ID and accession number come from the report's confirmed HL7 order when it has one (several accession numbers are joined with `; `), and from the open study's DICOM header otherwise.

**Report generated**: after each successful Generate, `POST /api/Assistant/Context` with `{ session, kind: "reportGenerated" }`, so the Assistant knows a report exists. No report text is sent with it.

**The session's name**: when a session is created, `PUT /api/sessions/{id}/name` names it `patient name · study description · study date` (for example `LAST, FIRST · CT CHEST W CONTRAST · 2026-03-02`), so you can recognise it later in your session list. This is the one place the patient name is sent by the Assistant.

**The study's identifier**: the session is tied to the study by its `StudyInstanceUID` (the session's `clientId`).

## Image credits

- `R_259` (overview and header screenshots): LungCT-Diagnosis collection. Grove O, Berglund AE, Schabath MB, Aerts HJWL, Dekker A, Wang H, Velazquez ER, Lambin P, Gu Y, Balagurunathan Y, Eikman E, Gatenby RA, Eschrich S, Gillies RJ. (2015). Data from: Quantitative computed tomographic descriptors associate tumor shape complexity and intratumor heterogeneity with prognosis in lung adenocarcinoma. The Cancer Imaging Archive. https://doi.org/10.7937/K9/TCIA.2015.A6V7JIWX. CC BY 3.0.
- `ReMIND-086` (the Reporting panel screenshot in the [Reporting extension README](extensions/ohif-reporting-extension/README.md)): Juvekar P, et al. ReMIND (Version 1), The Cancer Imaging Archive, 2023. https://doi.org/10.7937/3RAG-D070. CC BY 4.0.

Both are used under the [TCIA Data Usage Policy](https://www.cancerimagingarchive.net/data-usage-policies-and-restrictions/).
