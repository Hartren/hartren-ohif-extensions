import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

// Review follow-ups: stale Report Check results, the suggestion Switch confirmation, and late
// template recommendations. Synthetic data only.

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => (resolve = res));
  return { promise, resolve };
}

const tick = () => new Promise(res => setTimeout(res, 0));

function makeApi(overrides: Record<string, any> = {}) {
  return {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate(), { ...rawTemplate(), templateId: 'tpl-2', name: 'Second synthetic template' }]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: 'N1', ...input })),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async (_s: string, _r: string, _action: string, letter: any) => ({
      reportID: 'r1',
      items: [],
      templateId: letter.templateId,
      letterHtml: letter.letterHtml,
      letterStatus: 'Draft',
      letterUpdatedAt: '2026-11-24T10:00:00Z',
    })),
    checkReport: jest.fn(async () => ({ checkedVersion: 'v1', items: [] })),
    recommendTemplates: jest.fn(async () => ({ recommendations: [] })),
    fetchImage: jest.fn(async () => new Blob()),
    ...overrides,
  } as any;
}

function makeEditor(initial = '<section><p>Synthetic letter.</p></section>') {
  const root = document.createElement('div');
  let html = initial;
  root.innerHTML = initial;
  return {
    setLetter(value: string) {
      html = value;
      root.innerHTML = value;
    },
    getRoot: jest.fn(() => root),
    getHtml: jest.fn(() => html),
    setHtml: jest.fn((value: string) => {
      html = value;
      root.innerHTML = value;
    }),
    hasContent: jest.fn(() => html.trim() !== ''),
    setLoading: jest.fn(),
    setLocked: jest.fn(),
    applyResults: jest.fn(() => ({ applied: 0, missing: 0, unplacedItemIds: [] })),
    showUnplacedFindings: jest.fn(() => true),
    setKeyImages: jest.fn(),
    setImageResolver: jest.fn(),
    insertImage: jest.fn(() => true),
    removeImage: jest.fn(),
    focusSection: jest.fn(() => true),
    clearSectionFocus: jest.fn(),
    getSectionRect: jest.fn(() => ({ top: 1, left: 2, width: 3, height: 4 })),
  } as any;
}

async function ready(api = makeApi(), editor = makeEditor()) {
  const service = new ReportingDataService({ api });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  service.attachEditor(editor);
  await service.initialize();
  return { service, api, editor };
}

const issue = { checkedVersion: 'v1', items: [{ id: 'c1', category: 'laterality', severity: 'warning', summary: 'Synthetic laterality issue.', quote: 'right', section: 'Findings' }] };

describe('Report Check staleness', () => {
  it('discards a result when the letter changed while the check ran, and checks again next time', async () => {
    const gate = deferred<unknown>();
    const api = makeApi({ checkReport: jest.fn(() => gate.promise) });
    const { service, editor } = await ready(api);
    const pending = service.checkReport();
    await tick();
    editor.setLetter('<section><p>Synthetic letter, edited.</p></section>');
    gate.resolve(issue);
    await expect(pending).resolves.toBeNull();
    expect(service.getReportCheckState().result).toBeNull();

    api.checkReport.mockImplementation(async () => issue);
    const again = await service.checkReport();
    expect(api.checkReport).toHaveBeenCalledTimes(2);
    expect(again?.items).toHaveLength(1);
    expect(service.getReportCheckState().result?.items).toHaveLength(1);
  });

  it('clears a shown result when the letter is edited afterwards, and keeps it through autosave', async () => {
    const api = makeApi({ checkReport: jest.fn(async () => issue) });
    const { service, editor } = await ready(api);
    await service.checkReport();
    expect(service.getReportCheckState().result?.items).toHaveLength(1);
    service.noteEdited();
    await service.flushAutosave();
    expect(service.getReportCheckState().result?.items).toHaveLength(1);
    editor.setLetter('<section><p>Synthetic letter, edited.</p></section>');
    service.noteEdited();
    expect(service.getReportCheckState().result).toBeNull();
  });
});

describe('suggestion Switch confirmation', () => {
  it('does not switch without confirmation when the report would be replaced', async () => {
    const { service } = await ready();
    await service.updateReport();
    expect(service.shouldWarnBeforeTemplateSwitch()).toBe(true);
    const before = service.getSelectedTemplate?.()?.templateId;
    await expect(service.switchToRecommendedTemplate('tpl-2')).resolves.toBe(false);
    expect(service.getSelectedTemplate?.()?.templateId).toBe(before);
  });

  it('switches and generates again when confirmed', async () => {
    const { service, api } = await ready();
    await service.updateReport();
    const renders = api.render.mock.calls.length;
    await expect(service.switchToRecommendedTemplate('tpl-2', { confirmed: true })).resolves.toBe(true);
    expect(service.getSelectedTemplate?.()?.templateId).toBe('tpl-2');
    expect(api.render.mock.calls.length).toBe(renders + 1);
  });
});

describe('late template recommendations', () => {
  it('ignores a recommendation that arrives after a manual template pick', async () => {
    const gate = deferred<unknown>();
    const api = makeApi({ recommendTemplates: jest.fn(() => gate.promise) });
    const { service } = await ready(api);
    const pending = service.triggerTemplateRecommendation();
    await tick();
    service.markManualTemplatePick();
    gate.resolve({ recommendations: [{ templateId: 'tpl-2', confidence: 'high' }] });
    await pending;
    expect(service.getTemplateRecommendations().recommendations).toHaveLength(0);
  });

  it('ignores a recommendation that arrives after Dismiss', async () => {
    const gate = deferred<unknown>();
    const api = makeApi({ recommendTemplates: jest.fn(() => gate.promise) });
    const { service } = await ready(api);
    const pending = service.triggerTemplateRecommendation();
    await tick();
    service.dismissTemplateRecommendations();
    gate.resolve({ recommendations: [{ templateId: 'tpl-2', confidence: 'high' }] });
    await pending;
    expect(service.getTemplateRecommendations().recommendations).toHaveLength(0);
  });
});
