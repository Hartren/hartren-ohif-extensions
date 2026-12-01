# Third-party notices

This repository is MIT-licensed (see [LICENSE](LICENSE)). It includes code adapted from the projects
below and one bundled font. Their licenses follow.

## OHIF Viewer

- Used in: `extensions/ohif-assistant-extension/src/ViewerLayout/index.tsx`, a copy of the OHIF 3.13.0
  default viewer layout (`extensions/default/src/ViewerLayout/index.tsx`) with additions.
- Source: https://github.com/OHIF/Viewers
- License: MIT

```text
MIT License

Copyright (c) 2018 Open Health Imaging Foundation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## React ChatBotify (v1)

- Used in: the chat UI of the Assistant extension, adapted from React ChatBotify v1:
  `extensions/ohif-assistant-extension/src/ui/ChatBot*`, `src/ui/ChatButtons`, `src/ui/ChatHistoryLineBreak`,
  `src/ui/LoadingSpinner`, `src/context/`, and the
  helpers in `src/utils/` they use (`constants`, `types`, `configParser`, `displayChecker`,
  `markupParser`, `buttonBuilder`). Its `rcb-` CSS class prefix is kept.
- Source: https://github.com/tjtanjin/react-chatbotify
- License: MIT

```text
MIT License

Copyright (c) 2023 Tan Jin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Noto Sans

- Used in: `extensions/ohif-reporting-extension/src/reporting/template/fonts/notoSans.ts`, a subset of
  Noto Sans Regular and Bold (v2.015) embedded in exported PDFs. See the
  [fonts README](extensions/ohif-reporting-extension/src/reporting/template/fonts/README.md).
- Source: https://github.com/notofonts/latin-greek-cyrillic
- License: SIL Open Font License 1.1, full text in
  [`OFL-NotoSans.txt`](extensions/ohif-reporting-extension/src/reporting/template/fonts/OFL-NotoSans.txt).
  Copyright 2022 The Noto Project Authors.

## Demo images in the documentation

- Used in: `images/patient-and-study-information/viewer-overview.png`, `viewer-header.png` and
  `images/reporting-panel/report-data-first.png`, screenshots of de-identified public studies.
- LungCT-Diagnosis (study `R_259`): Grove O, et al. (2015). Data from: Quantitative computed tomographic
  descriptors associate tumor shape complexity and intratumor heterogeneity with prognosis in lung
  adenocarcinoma. The Cancer Imaging Archive. https://doi.org/10.7937/K9/TCIA.2015.A6V7JIWX. License: CC BY 3.0.
- ReMIND (study `ReMIND-086`): Juvekar P, et al. ReMIND (Version 1). The Cancer Imaging Archive, 2023.
  https://doi.org/10.7937/3RAG-D070. License: CC BY 4.0.
- Use follows the [TCIA Data Usage Policy](https://www.cancerimagingarchive.net/data-usage-policies-and-restrictions/).
