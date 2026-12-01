# @hartren/ohif-assistant-extension

## Description

Reports are drafts: the radiologist reviews, edits and signs them.

An AI Assistant for the OHIF medical imaging viewer, built for radiologist reporting. While reviewing images in the viewer, the radiologist speaks (or types) what they find to the Assistant, from a side panel or a floating control. The Hartren API turns those findings into structured report items, which the radiologist then reviews and edits.

It also owns the chat session and report id that `@hartren/ohif-reporting-extension` reports on. It does not control the viewer: zoom, window/level, scrolling and the other viewer tools stay with OHIF.

A session belongs to one study: its `clientId` is the StudyInstanceUID. Opening a study resumes that study's latest session, or creates one if it has none. A session of another study is never carried over, also when a study is opened without reloading the page. The study is the first `StudyInstanceUIDs` of the address (fragment or query), else the one in the active viewport, so a prior dragged into the active viewport does not take the report away.

A reply or tool call that belongs to a study you have since left is not shown, and its tools do not run on the study now open.

For setup, configuration and how the viewer loads this package, see the [repository README](../../README.md).

## What it provides

| Module            | ID                                                                | Description                                                              |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Panel             | `@hartren/ohif-assistant-extension.panelModule.assistantPanel`                 | Chat panel with session history, text input, voice and audio-file upload |
| Layout template   | `@hartren/ohif-assistant-extension.layoutTemplateModule.assistantViewerLayout` | OHIF's default viewer layout plus the floating Assistant voice widget    |
| Toolbar evaluator | `evaluate.assistant`                                                | Highlights the Assistant toolbar button while the floating widget is shown |
| Commands          | `toggleAssistant`, `activateAssistant`                            | Show or hide the floating Assistant widget, open the chat panel           |
| Icons             | `chatbot`, `speaker`, `speakerMuted`                              | Toolbar and widget icons                                                 |




## How it is used

1. The radiologist opens a study and reviews the images.
2. They dictate or type their findings to the Assistant.
3. The Hartren API creates the report items from what was said, such as clinical history, findings, impression, recommendations and patient information.
4. The radiologist reviews and edits the items in the Reporting panel (opened with **Reporting** when `@hartren/ohif-reporting-extension` is installed) before the report is finalized.



## Configuration

Every key is optional: with none, the viewer connects to `https://api.hartren.com/api` and the chat panel shows **Sign in with Hartren** until you sign in. The [repository README](../../README.md#configuration) has the same table with examples, and [`examples/hartren.config.sample.js`](../../examples/hartren.config.sample.js) a commented sample.

| Key | Purpose | Required or optional | Default value | Example value |
| --- | --- | --- | --- | --- |
| `hartren.apiUrl` | Hartren API that **Sign in with Hartren** signs in against | Optional | `'https://api.hartren.com/api'` | `'https://api.hartren.com/api'` |
| `hartren.clientId` | Which Hartren sign-in client the viewer is | Optional | `'hartren-ohif'` | `'hartren-ohif'` |
| `hartren.authorizeUrl` | Address of the Hartren sign-in page | Optional | `'https://www.hartren.com/oauth/authorize'` | `'https://www.hartren.com/oauth/authorize'` |
| `hartrenApiUrl` | API the Assistant sends sessions and chat to | Optional | `hartren.apiUrl`, then `'https://api.hartren.com/api'` | `'https://api.hartren.com/api'` |
| `accessToken` | **Coming soon with paid plans.** A user's short-lived Hartren token, passed by a viewer with its own sign-in. Setting it turns the sign-in button off | Optional (leave unset) | Not set | `() => myBackend.getHartrenUserToken()` (coming soon) |

Advanced, most viewers never set these:

| Key | Purpose | Required or optional | Default value | Example value |
| --- | --- | --- | --- | --- |
| `ohifBaseUrl` | A different address for the report API only (Reporting) | Optional (leave unset) | `hartrenApiUrl` | `'https://api.hartren.com/api'` |
| `hartrenAuthHostOrigins` | Only when another page frames the viewer: the origins that may post `hartren:viewer-hidden`, `hartren:viewer-shown` and `hartren:viewer-account-changed` | Optional (leave unset) | `[]` | `['https://portal.example.org']` |

The sign-in code is in `src/utils/popupSignIn.ts` and `src/ui/PopupSignIn/`.
