import { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { rawTemplate } from '../../__fixtures__/templates';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import { formatSignedAtIso } from '../../../src/reporting/template/placeholders';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
}

const tick = () => new Promise(res => setTimeout(res, 0));

function mergeTemplate() {
  const template = rawTemplate();
  template.sections[0].fields[0].template =
    '<p>Patient: {{patient.id}} / {{report.status}} / {{report.signedAt}}</p>' + template.sections[0].fields[0].template;
  return template;
}

function makeApi(overrides: Record<string, any> = {}) {
  const api: any = {
    getReport: jest.fn(async (_s: string, r: string) => ({
      reportID: r,
      items: [],
      templateId: 'user/brain',
      letterHtml: '<p>Patient: {{patient.id}} / {{report.status}} / {{report.signedAt}}</p><p>Saved synthetic letter.</p>',
      letterStatus: 'Draft',
    })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [mergeTemplate()]),
    getUserData: jest.fn(async () => ({})),
    saveLetter: jest.fn(async (_s: string, r: string, action: string, letter: any) => ({
      reportID: r,
      items: [],
      templateId: letter.templateId,
      letterHtml: letter.letterHtml,
      letterStatus: { SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' }[action],
      letterUpdatedAt: '2026-12-20T10:00:00Z',
    })),
    ...overrides,
  };
  return api as ReportApiClient & Record<string, jest.Mock>;
}

function makeEditor() {
  const root = document.createElement('div');
  let html = '';
  const editor: any = {
    getRoot: jest.fn(() => root),
    getHtml: jest.fn(() => html),
    setHtml: jest.fn((value: string) => {
      html = value;
      root.innerHTML = value;
    }),
    hasContent: jest.fn(() => html.trim() !== ''),
    setLoading: jest.fn(),
    setLocked: jest.fn(),
    setReadOnly: jest.fn(),
    applyResults: jest.fn(() => ({ applied: 0, missing: 0, unplacedItemIds: [] })),
    showUnplacedFindings: jest.fn(() => true),
    setKeyImages: jest.fn(),
    setImageResolver: jest.fn(),
    insertImage: jest.fn(() => true),
    removeImage: jest.fn(),
    focusSection: jest.fn(() => true),
    clearSectionFocus: jest.fn(),
    getSectionRect: jest.fn(() => ({ top: 0, left: 0, width: 0, height: 0 })),
  };
  return editor as EditorPort & Record<string, jest.Mock>;
}

describe('merge context across report switches', () => {
  it('drops a late merge-context response from the previous report', async () => {
    const slowA = deferred<Record<string, unknown>>();
    const api = makeApi({
      getReportMergeContext: jest.fn((reportId: string) =>
        reportId === 'rA' ? slowA.promise : Promise.resolve({ patient: { id: 'MRN-B' } })
      ),
    });
    const service = new ReportingDataService({ api });
    const editor = makeEditor();
    service.attachEditor(editor);

    service.setSession({ sessionId: 'sA', reportId: 'rA' });
    const loadingA = service.initialize();
    await tick();
    await tick();
    expect(api.getReportMergeContext).toHaveBeenCalledWith('rA');

    service.setSession({ sessionId: 'sB', reportId: 'rB' });
    await service.initialize();
    expect(editor.getHtml()).toContain('Saved synthetic letter.');

    slowA.resolve({ patient: { id: 'MRN-A' } });
    await loadingA;
    await tick();
    expect(editor.getHtml()).not.toContain('MRN-A');

    await service.issuePrelim();
    const prelim = api.saveLetter.mock.calls.find(call => call[2] === 'Prelim');
    expect(prelim![1]).toBe('rB');
    expect(prelim![3].letterHtml).toContain('MRN-B');
    expect(prelim![3].letterHtml).not.toContain('MRN-A');
  });

  it('updates report.status and report.signedAt from Prelim to Sign', async () => {
    let clock = new Date(2026, 11, 20, 9, 0, 0);
    const api = makeApi({ getReportMergeContext: jest.fn(async () => ({ patient: { id: 'MRN-1' } })) });
    const service = new ReportingDataService({ api, now: () => clock });
    const editor = makeEditor();
    service.attachEditor(editor);
    service.setSession({ sessionId: 's1', reportId: 'r1' });
    await service.initialize();

    await service.issuePrelim();
    const prelim = api.saveLetter.mock.calls.find(call => call[2] === 'Prelim')![3].letterHtml as string;
    expect(prelim).toContain('data-report-merge-token="{{report.status}}">Preliminary<');
    // The stored preliminary letter is what the editor shows next.
    expect(editor.getHtml()).toContain('Preliminary');

    clock = new Date(2026, 11, 20, 10, 30, 0);
    await service.sign();
    const signed = api.saveLetter.mock.calls.find(call => call[2] === 'Sign')![3].letterHtml as string;
    expect(signed).toContain(`Patient: MRN-1 / Signed / ${formatSignedAtIso(clock)}`);
    expect(signed).not.toContain('Preliminary');
    expect(signed).not.toContain('data-report-merge-token');
  });
});
