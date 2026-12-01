# @hartren/ohif-reporting-mode

## Description

The **Reporting Viewer** mode (id `@hartren/ohif-reporting-mode`, route `/hartren`). It is OHIF's basic viewer with measurement tracking, plus the Assistant (chat panel, floating control and toolbar button) and the **Reporting** button. It appears in the study list as **Reporting Viewer**.

The mode builds on `@ohif/mode-basic` and reuses its layout, route, toolbar buttons and sections, so it follows OHIF upgrades. It adds only what is specific to the assistant.

For setup and how the viewer loads this package, see the [repository README](../../README.md).

## Summary

| Property | Value |
| --- | --- |
| Mode ID | `@hartren/ohif-reporting-mode` |
| Route | `/hartren?StudyInstanceUIDs=<uid>` |
| Display name | `Reporting Viewer` (`Modes:Reporting Viewer`) |
| Layout template | `@hartren/ohif-assistant-extension.layoutTemplateModule.assistantViewerLayout` |
| Not available for | `SM`, `ECG`, `SR`, `SEG`, `RTSTRUCT` |

## Extension dependencies

| Extension | Why |
| --- | --- |
| Everything `@ohif/mode-basic` depends on | Default viewer, Cornerstone, DICOM SR/SEG/RT/PDF/video and others |
| `@ohif/extension-measurement-tracking` | Tracked viewport, series list and measurements panel |
| `@hartren/ohif-assistant-extension` | Assistant panel, layout with voice widget, `toggleAssistant`, `evaluate.assistant` |
| `@hartren/ohif-reporting-extension` | Reporting panel and state, `toggleReporting`, `evaluate.reporting`. The layout renders the panel from this extension, so it must also stay registered in the viewer's `pluginConfig.json` |

## How the mode is put together

```mermaid
flowchart TD
  BASIC["@ohif/mode-basic<br/>layout, route, toolbar, tool groups"] --> MODE["@hartren/ohif-reporting-mode"]
  MT["@ohif/extension-measurement-tracking<br/>tracked viewport, series list, measurements"] --> MODE
  CE["@hartren/ohif-assistant-extension<br/>assistantViewerLayout, assistantPanel,<br/>toggleAssistant, evaluate.assistant"] --> MODE
  SR["@hartren/ohif-reporting-extension<br/>toggleReporting, evaluate.reporting,<br/>Reporting panel and state"] --> MODE

  MODE --> ROUTE["Route /hartren"]
  ROUTE --> LAYOUT["assistantViewerLayout<br/>default OHIF layout + floating Assistant widget"]
  LAYOUT --> PANELS["Panels chosen by screen size"]
  LAYOUT --> VP["Viewports: tracked Cornerstone + basic viewports"]
  MODE --> TB["Toolbar: basic buttons + Assistant + Reporting"]
```

### Panels

The panel layout is built each time the mode is entered, from the current screen size (`src/utils.ts`).

| Screen | Left panels | Right panels | Initially |
| --- | --- | --- | --- |
| Desktop and tablet | Series list | Segmentation, Measurements, Assistant | Left closed; right open on the Assistant tab |
| Phone (≤ 767 px), or landscape ≤ 991 px | Series list, Segmentation, Measurements, Assistant | — | Both closed |

### Toolbar

The mode keeps the basic mode's buttons and adds:

| Button | Command | Evaluator | From |
| --- | --- | --- | --- |
| Assistant | `toggleAssistant` | `evaluate.assistant` | `@hartren/ohif-assistant-extension` |
| Reporting | `toggleReporting` | `evaluate.reporting` | `@hartren/ohif-reporting-extension` |

Primary section order: `MeasurementTools`, `Zoom`, `Pan`, `TrackballRotate`, `WindowLevel`, `Capture`, `Layout`, `Crosshairs`, `Assistant`, `GenerateReport`, `MoreTools`. The visible labels are Assistant and Reporting. `Assistant` in that list is the toolbar button id, not the label.

On a phone the toolbar keeps four tools plus More, so it fits a 360 px screen (`PHONE_PRIMARY` in `src/utils.ts`): `WindowLevel`, `MeasurementTools`, `Assistant`, `GenerateReport` and `MoreTools`. The rest of the desktop toolbar moves to More, except the tools a single small viewport cannot use (`PHONE_LEFT_OUT`).

### Tool groups

`src/initToolGroups.js` creates the `default`, `SRToolGroup`, `mpr` and `volume3d` tool groups, using the tool names from `@ohif/extension-cornerstone`. Mouse bindings: left (primary) stays as it is (Window Level, or Trackball Rotate in 3D), right pans, middle zooms, and the wheel scrolls the stack (`StackScroll` on `Wheel`). Touch: two fingers pinch to zoom (and pan) in every group, with any tool selected (`PinchZoom`, a second Zoom bound to two touch points). With the Zoom tool selected, a one-finger drag zooms, as a mouse drag does (Zoom has `pinchToZoom` off; with it on, a one-finger drag pans). Otherwise a one-finger drag runs the selected tool. The browser context menu is already blocked on the viewport; a right-click on a measurement still opens the measurement menu.

The toolbar **Assistant** button (id `Assistant`) shows or hides the floating Assistant widget.

## Opening the mode

With the viewer running (see the [repository README](../../README.md#step-3-run-the-viewer-and-sign-in)):

```text
http://localhost:3000/hartren?StudyInstanceUIDs=<StudyInstanceUID>
```

### Local studies

A study on the radiologist's own computer can be reported on too. The mode names no data source and has no `isValidMode` check, so it opens with the viewer's `dicomlocal` source (if your app config defines it):

1. In a tab where you are already signed in with Hartren, go to `/local`.
2. Drop the DICOM files or folder. They are read in the browser and not uploaded.
3. In the study list, open the study with **Reporting Viewer**. The address becomes `/hartren?StudyInstanceUIDs=<uid>&datasources=dicomlocal`.

The session and the report are keyed by the StudyInstanceUID, like a study from the archive. The files stay loaded only in that tab: after a reload, drop them again.

## Source layout

```text
src/
├── index.tsx          # Mode definition: route, layout, toolbar, dependencies
├── utils.ts           # Panel layout by screen size
├── initToolGroups.js  # Tool group setup
└── id.js              # Mode ID from package.json
```
