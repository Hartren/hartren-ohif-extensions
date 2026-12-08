# Contributing

Thanks for your interest in Hartren's OHIF extensions.

## Setup

This repository is compiled from source by an OHIF 3.13 viewer. Clone it **inside** the viewer and add `hartren-ohif-extensions/` to the viewer's `.gitignore`:

```text
OHIF/                          # your OHIF 3.13 viewer
└── hartren-ohif-extensions/   # this repository
```

OHIF 3.13 needs Node.js 24+ and the pnpm version pinned by the viewer (run `corepack enable` in the viewer folder first).

Point the viewer's `pluginConfig.json` at the directories under `extensions/` and `modes/` in this repo (add the entries to the existing `extensions` and `modes` arrays; do not replace the whole file), add the Hartren client libraries to the viewer app, then install and start the viewer as you normally would. See the [README](README.md#step-2-install) for the full steps.

Run each package's tests with the viewer's jest, from the viewer root, for example:

```bash
npx jest -c hartren-ohif-extensions/extensions/ohif-assistant-extension/tests/jest.config.js
```

## Names

Public names are **Assistant**, **Reporting**, and **Template Builder**. Package and folder names in this repository use the `@hartren/` scope and the names above. Do not introduce new public labels that imply the product diagnoses or signs reports.

## Pull requests

- Open a pull request against `main`.
- Keep changes focused.
- Do not commit secrets, tokens, or patient data.
- Describe the product plainly: it drafts reports, and the radiologist reviews, edits and signs them.

Questions: support@hartren.com
