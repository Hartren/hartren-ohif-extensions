jest.mock('../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../src/reporting/template/exportHtml'),
  downloadHtml: jest.fn(async () => 'downloaded'),
  downloadPdf: jest.fn(async () => 'downloaded'),
  printHtml: jest.fn(async () => undefined),
}));
jest.mock('../src/reporting/template/exportPdf', () => ({
  ...jest.requireActual('../src/reporting/template/exportPdf'),
  renderPdf: jest.fn(async (html: string) => html),
}));

import React from 'react';
import { render, screen } from '@testing-library/react';
import ReportingDataService from '../src/reporting/service/ReportingDataService';
import { downloadHtml, downloadPdf, printHtml } from '../src/reporting/template/exportHtml';
import type { EditorPort } from '../src/reporting/editor/EditorPort';
import type { ReportApiClient } from '../src/reporting/api/ReportApiClient';
import { rawTemplate } from './__fixtures__/templates';
import { resolveHartrenConfig } from '../src/sdk/hartrenConfig';
import { normalizeReportCheckResult, reportCheckCategoryLabel } from '../src/reporting/reportCheck';
import ReportCheckControls from '../src/reporting/ui/ReportCheckControls';

const REPORT_UID = '1.2.840.10008.1.1';
const PRIOR_UID = '1.2.840.10008.1.2';
const LETTER_HTML =
  '<section data-section-name="Findings"><h4>Findings</h4><p>Synthetic letter text</p></section>';

function makeEditor(): EditorPort {
  let html = '';
  return {
    getRoot: () => document.createElement('div'),
    getHtml: () => html,
    setHtml: (next: string) => {
      html = next;
    },
    hasContent: () => html.trim() !== '',
    setLoading: () => undefined,
    setLocked: () => undefined,
    setImageResolver: () => undefined,
    setKeyImages: () => undefined,
  } as unknown as EditorPort;
}

const template = rawTemplate();

function instance(uid: string, name: string, date: string, description: string) {
  return {
    StudyInstanceUID: uid,
    PatientName: name,
    PatientID: 'MRN-' + uid.slice(-1),
    StudyDate: date,
    AccessionNumber: 'ACC-' + uid.slice(-1),
    StudyDescription: description,
    Modality: 'CR',
  };
}

type ReportShape = {
  studyID?: string | null;
  header?: Record<string, string> | null;
  studyMetadata?: Record<string, string> | null;
};

async function ready(options: {
  report?: ReportShape;
  active?: { studyInstanceUID: string; instance: unknown } | null;
  displaySets?: unknown[];
  reloadReport?: ReportShape;
}) {
  let current: ReportShape = options.report ?? {};
  const api = {
    getReport: jest.fn(async () => ({
      reportID: 'r1',
      items: [{ itemID: 'f1', itemType: 'Finding', itemText: 'Synthetic finding' }],
      templateId: template.templateId,
      letterHtml: LETTER_HTML,
      letterStatus: 'Draft',
      studyID: current.studyID,
      header: current.header ?? null,
      studyMetadata: current.studyMetadata ?? null,
    })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [template]),
    getUserData: jest.fn(async () => ({})),
  } as unknown as ReportApiClient;
  const service = new ReportingDataService({
    api,
    now: () => new Date(2026, 11, 7, 15, 30),
    getStudyMetadata: () => options.active ?? null,
    getDisplaySets: () => options.displaySets ?? [],
  } as any);
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  service.attachEditor(makeEditor());
  await service.initialize();
  return {
    service,
    setReport(next: ReportShape) {
      current = next;
    },
  };
}

async function htmlOf(service: ReportingDataService, kind: 'html' | 'pdf' | 'print'): Promise<string> {
  if (kind === 'html') {
    await service.exportHtml();
    return String((downloadHtml as jest.Mock).mock.calls.at(-1)?.[0] ?? '');
  }
  if (kind === 'print') {
    await service.printReport();
    return String((printHtml as jest.Mock).mock.calls.at(-1)?.[0] ?? '');
  }
  await service.exportPdf();
  const rendered = (downloadPdf as jest.Mock).mock.calls.at(-1)?.[0];
  return typeof rendered === 'string' ? rendered : '';
}

beforeEach(() => {
  for (const mock of [downloadHtml, downloadPdf, printHtml]) {
    (mock as jest.Mock).mockClear();
  }
  (window as any).config = {};
});

describe('viewer exportHeader config and missing-comparison check category', () => {
  it('parses window.config.hartren.reporting.exportHeader cleanly', () => {
    const resolved = resolveHartrenConfig({
      config: {
        hartren: {
          reporting: {
            exportHeader: {
              enabled: true,
              fields: ['patientName', 'accessionNumber', 'invalidField' as any],
              labels: { accessionNumber: 'Acc #' },
              whenNoOrder: 'hide',
            },
          },
        },
      },
    } as any);

    expect(resolved.reporting.exportHeader).toEqual({
      enabled: true,
      fields: ['patientName', 'accessionNumber'],
      labels: { accessionNumber: 'Acc #' },
      whenNoOrder: 'hide',
    });
  });

  it('normalizes missing-comparison items and formats the display label', () => {
    const res = normalizeReportCheckResult({
      checkedVersion: 'v3',
      items: [
        {
          id: 'mc-1',
          category: 'missing-comparison',
          severity: 'warning',
          summary: 'Findings describes stability with no comparison listed.',
          quote: 'Cardiomediastinal silhouette is stable.',
          section: 'Findings',
        },
      ],
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0].category).toBe('missing-comparison');
    expect(reportCheckCategoryLabel('missing-comparison')).toBe('Missing comparison');
  });
});

describe('export header on HTML, PDF, and print', () => {
  const reportStudy = instance(REPORT_UID, 'REPORT^PATIENT', '20261229', 'PORTABLE CHEST');
  const priorStudy = instance(PRIOR_UID, 'PRIOR^PATIENT', '20250101', 'PRIOR CHEST');

  it.each(['html', 'pdf', 'print'] as const)('adds the configured header to %s export', async kind => {
    const { service } = await ready({
      report: {
        studyID: REPORT_UID,
        header: { patientName: 'ORDER, PATIENT', patientId: 'MRN-ORDER', accessionNumber: 'ACC-ORDER' },
        studyMetadata: { studyDate: '2026-12-29', modality: 'CR', studyDescription: 'PORTABLE CHEST' },
      },
      active: { studyInstanceUID: REPORT_UID, instance: reportStudy },
    });
    const html = await htmlOf(service, kind);
    expect(html).toContain('hartren-export-header');
    expect(html).toContain('ORDER, PATIENT');
    expect(html).toContain('ACC-ORDER');
    expect(html).toContain('2026-12-29');
  });

  it('omits the header when exportHeader.enabled is false', async () => {
    (window as any).config = { hartren: { reporting: { exportHeader: { enabled: false } } } };
    const { service } = await ready({
      report: {
        studyID: REPORT_UID,
        header: { patientName: 'ORDER, PATIENT', accessionNumber: 'ACC-ORDER' },
      },
      active: { studyInstanceUID: REPORT_UID, instance: reportStudy },
    });
    const html = await htmlOf(service, 'html');
    expect(html).not.toContain('data-hartren-export-header');
    expect(html).not.toContain('ORDER, PATIENT');
  });

  it('prefers order values over typed study metadata and DICOM', async () => {
    const { service } = await ready({
      report: {
        studyID: REPORT_UID,
        header: {
          patientName: 'ORDER, PATIENT',
          studyDate: '2026-12-20',
          modality: 'DX',
          studyDescription: 'ORDER CHEST',
        },
        studyMetadata: { studyDate: '2026-12-29', modality: 'CR', studyDescription: 'PORTABLE CHEST' },
      },
      active: { studyInstanceUID: REPORT_UID, instance: reportStudy },
    });
    const html = await htmlOf(service, 'html');
    expect(html).toContain('ORDER, PATIENT');
    expect(html).toContain('2026-12-20');
    expect(html).toContain('ORDER CHEST');
    expect(html).not.toContain('PORTABLE CHEST');
    expect(html).not.toContain('2026-12-29');
  });

  it('uses the report study from loaded display sets when a prior study is active', async () => {
    const { service } = await ready({
      report: { studyID: REPORT_UID },
      active: { studyInstanceUID: PRIOR_UID, instance: priorStudy },
      displaySets: [
        { StudyInstanceUID: PRIOR_UID, instances: [priorStudy] },
        { StudyInstanceUID: REPORT_UID, instances: [reportStudy] },
      ],
    });
    const html = await htmlOf(service, 'html');
    expect(html).toContain('REPORT, PATIENT');
    expect(html).toContain('PORTABLE CHEST');
    expect(html).not.toContain('PRIOR, PATIENT');
  });

  it('does not use a mismatched active study when the report study is not loaded', async () => {
    const { service } = await ready({
      report: { studyID: REPORT_UID },
      active: { studyInstanceUID: PRIOR_UID, instance: priorStudy },
      displaySets: [{ StudyInstanceUID: PRIOR_UID, instances: [priorStudy] }],
    });
    const html = await htmlOf(service, 'html');
    expect(html).not.toContain('PRIOR, PATIENT');
    expect(html).not.toContain('PRIOR CHEST');
  });

  it('does not use DICOM values when the report has no Study Instance UID', async () => {
    const { service } = await ready({
      report: { studyID: null },
      active: { studyInstanceUID: REPORT_UID, instance: reportStudy },
      displaySets: [{ StudyInstanceUID: REPORT_UID, instances: [reportStudy] }],
    });
    const html = await htmlOf(service, 'html');
    expect(html).not.toContain('REPORT, PATIENT');
    expect(html).not.toContain('PORTABLE CHEST');
  });

  it('picks up study metadata saved after the report was opened when items reload', async () => {
    const ctx = await ready({
      report: { studyID: REPORT_UID },
      active: { studyInstanceUID: PRIOR_UID, instance: priorStudy },
      displaySets: [],
    });
    const before = await htmlOf(ctx.service, 'html');
    expect(before).not.toContain('2026-12-29');
    ctx.setReport({
      studyID: REPORT_UID,
      studyMetadata: { studyDate: '2026-12-29', modality: 'CR', studyDescription: 'PORTABLE CHEST' },
    });
    await ctx.service.reloadItems();
    const after = await htmlOf(ctx.service, 'html');
    expect(after).toContain('2026-12-29');
    expect(after).toContain('PORTABLE CHEST');
  });

  it('clears export metadata when the session changes', async () => {
    const { service } = await ready({
      report: {
        studyID: REPORT_UID,
        header: { patientName: 'ORDER, PATIENT', accessionNumber: 'ACC-ORDER' },
        studyMetadata: { studyDate: '2026-12-29', studyDescription: 'PORTABLE CHEST' },
      },
    });
    expect(await htmlOf(service, 'html')).toContain('ORDER, PATIENT');
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    service.attachEditor(makeEditor());
    const editor = makeEditor();
    service.attachEditor(editor);
    editor.setHtml(LETTER_HTML);
    const html = await htmlOf(service, 'html');
    expect(html).not.toContain('ORDER, PATIENT');
    expect(html).not.toContain('ACC-ORDER');
  });

  it('resets uppercase header styling on the export header', async () => {
    const { service } = await ready({
      report: { studyID: REPORT_UID, header: { patientName: 'ORDER, PATIENT' } },
    });
    const html = await htmlOf(service, 'html');
    expect(html).toContain('header.hartren-export-header { font-weight: normal; letter-spacing: normal; text-transform: none; }');
  });
});

describe('Report Check missing-comparison label', () => {
  it('renders Missing comparison in the results panel', () => {
    const service = {
      getReportCheckState: () => ({
        result: {
          checkedVersion: 'v3',
          items: [
            {
              id: 'mc-1',
              category: 'missing-comparison',
              severity: 'warning',
              summary: 'Findings describes stability with no comparison listed.',
              quote: 'Cardiomediastinal silhouette is stable.',
              section: 'Findings',
            },
          ],
        },
        loading: false,
        dismissed: false,
        error: '',
      }),
      subscribe: () => ({ unsubscribe: () => undefined }),
    } as unknown as ReportingDataService;
    render(
      React.createElement(ReportCheckControls, {
        service,
        checkEnabled: true,
        highlightEnabled: false,
        highlightsVisible: false,
        onToggleHighlights: () => undefined,
        documentRef: { current: document.createElement('div') },
      })
    );
    expect(screen.getByText('Missing comparison')).toBeTruthy();
  });
});
