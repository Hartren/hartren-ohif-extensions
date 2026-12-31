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

describe('order-based template recommendation context', () => {
  it('passes confirmed order procedure code and coding scheme into recommendTemplates when order match settles', async () => {
    const recommendTemplates = jest.fn(async () => ({
      recommendations: [{ templateId: 'tpl-2', confidence: 'high' }],
    }));
    const matchOrders = jest.fn(async () => ({
      status: 'matched',
      source: 'accession',
      frozen: false,
      canConfirm: false,
      examReason: 'Persistent cough',
      orders: [
        {
          orderKey: 'ord-1',
          placerOrderNumber: 'PL-1',
          fillerOrderNumber: null,
          accession: 'ACC-1',
          procedureCode: '71260',
          procedureCodingSystem: 'CPT',
          procedureText: 'CT CHEST WITH CONTRAST',
          orderingProviderName: null,
          orderedUtc: '2026-12-31T00:00:00Z',
          orderStatus: 'Active',
          confirmed: true,
          worklistStatus: 'new',
          signedReportId: null,
          signedSessionId: null,
        },
      ],
    }));
    const api = makeApi({ recommendTemplates, matchOrders });
    const { service } = await ready(api);

    await service.getOrders().check();
    await tick();

    const callsWithOrder = recommendTemplates.mock.calls.filter(
      ([payload]: [Record<string, unknown>]) => Boolean(payload?.orderContext),
    );
    expect(callsWithOrder.length).toBeGreaterThanOrEqual(1);
    expect(callsWithOrder[0][0].orderContext).toEqual({
      procedureCodes: [{ code: '71260', scheme: 'CPT' }],
    });
    expect(service.getTemplateRecommendations().recommendations[0]?.templateId).toBe('tpl-2');
  });

  it('omits orderContext when order match is ambiguous (no confirmed order) and falls back to DICOM metadata', async () => {
    const recommendTemplates = jest.fn(async () => ({
      recommendations: [{ templateId: 'tpl-1', confidence: 'medium' }],
    }));
    const matchOrders = jest.fn(async () => ({
      status: 'ambiguous',
      source: 'accession',
      frozen: false,
      canConfirm: true,
      examReason: null,
      orders: [
        {
          orderKey: 'ord-1',
          placerOrderNumber: 'PL-1',
          fillerOrderNumber: null,
          accession: 'ACC-1',
          procedureCode: '71260',
          procedureCodingSystem: 'CPT',
          procedureText: 'CT CHEST WITH CONTRAST',
          orderingProviderName: null,
          orderedUtc: '2026-12-31T00:00:00Z',
          orderStatus: 'Active',
          confirmed: false,
          worklistStatus: 'new',
          signedReportId: null,
          signedSessionId: null,
        },
      ],
    }));
    const api = makeApi({ recommendTemplates, matchOrders });
    const service = new ReportingDataService({
      api: api as any,
      getStudyMetadata: () => ({ studyInstanceUID: '1.2.3', instance: { Modality: 'CT' } }),
    });
    await service.setSession({ sessionId: 's1', reportId: 'r1' });
    await service.initialize();

    await service.getOrders().check();
    await tick();

    expect(recommendTemplates).toHaveBeenCalled();
    for (const [payload] of recommendTemplates.mock.calls as [Record<string, unknown>][]) {
      expect(payload.orderContext).toBeUndefined();
    }
  });
});

describe('draft template persistence, fallbackTemplateId, and automatic carry-over', () => {
  it('saves automatic template on draft open, uses fallbackTemplateId over library order, and does not carry automatic pick into next report', async () => {
    const saveTemplateChoice = jest.fn(async () => ({ items: [] }));
    const api = makeApi({ saveTemplateChoice });
    const service = new ReportingDataService({
      api: api as any,
      getFallbackTemplateId: () => 'tpl-2',
    });
    await service.setSession({ sessionId: 's1', reportId: 'r1' });
    await service.initialize();

    // Uses fallbackTemplateId ('tpl-2') instead of library-first ('tpl-1')
    expect(service.getSelectedTemplate()?.templateId).toBe('tpl-2');
    expect(saveTemplateChoice).toHaveBeenCalledWith('s1', 'r1', 'tpl-2', 'automatic');

    // Test within the SAME service instance when fallback clears on the next report:
    let fallback: string | null = 'tpl-2';
    const sameSvc = new ReportingDataService({
      api: makeApi({ saveTemplateChoice }) as any,
      getFallbackTemplateId: () => fallback,
    });
    await sameSvc.setSession({ sessionId: 's1', reportId: 'r1' });
    await sameSvc.initialize();
    expect(sameSvc.getSelectedTemplate()?.templateId).toBe('tpl-2');

    // Switch to a new report with no fallback: must land on library-first ('user/brain'), NOT carry over automatic 'tpl-2'
    fallback = null;
    await sameSvc.setSession({ sessionId: 's2', reportId: 'r2' });
    await sameSvc.initialize();
    expect(sameSvc.getSelectedTemplate()?.templateId).toBe('user/brain');
  });

  it('restores saved draft template on reload: manual pick sticks (suppresses banner), while unaccepted automatic keeps banner', async () => {
    // 1. Reload with persisted manual pick
    const recManual = jest.fn(async () => ({ recommendations: [{ templateId: 'tpl-1', confidence: 'high' }] }));
    const manualApi = makeApi({
      getReport: jest.fn(async () => ({
        reportID: 'r-manual',
        items: [],
        templateId: 'tpl-2',
        templateChoiceState: 'manual',
      })),
      recommendTemplates: recManual,
    });
    const manualSvc = new ReportingDataService({
      api: manualApi as any,
      getStudyMetadata: () => ({ studyInstanceUID: '1.2.3', instance: { Modality: 'CT' } }),
    });
    await manualSvc.setSession({ sessionId: 's1', reportId: 'r-manual' });
    await manualSvc.initialize();
    await tick();

    expect(manualSvc.getSelectedTemplate()?.templateId).toBe('tpl-2');
    expect(recManual).not.toHaveBeenCalled();
    expect(manualSvc.getTemplateRecommendations().dismissed).toBe(true);

    // 2. Reload with persisted automatic choice (unaccepted) -> restores template AND keeps recommendation banner
    const recAuto = jest.fn(async () => ({ recommendations: [{ templateId: 'tpl-1', confidence: 'high' }] }));
    const autoApi = makeApi({
      getReport: jest.fn(async () => ({
        reportID: 'r-auto',
        items: [],
        templateId: 'tpl-2',
        templateChoiceState: 'automatic',
      })),
      recommendTemplates: recAuto,
    });
    const autoSvc = new ReportingDataService({
      api: autoApi as any,
      getStudyMetadata: () => ({ studyInstanceUID: '1.2.3', instance: { Modality: 'CT' } }),
    });
    await autoSvc.setSession({ sessionId: 's1', reportId: 'r-auto' });
    await autoSvc.initialize();
    await tick();

    expect(autoSvc.getSelectedTemplate()?.templateId).toBe('tpl-2');
    expect(recAuto).toHaveBeenCalled();
    expect(autoSvc.getTemplateRecommendations().recommendations[0]?.templateId).toBe('tpl-1');
    expect(autoSvc.getTemplateRecommendations().dismissed).toBe(false);
  });

  it('persists manual pick and allows explicit manual pick to carry over to the next report', async () => {
    const saveTemplateChoice = jest.fn(async () => ({ items: [] }));
    const api = makeApi({ saveTemplateChoice });
    const svc = new ReportingDataService({ api: api as any });
    await svc.setSession({ sessionId: 's1', reportId: 'r1' });
    await svc.initialize();

    svc.selectTemplate('tpl-2');
    await tick();
    expect(saveTemplateChoice).toHaveBeenCalledWith('s1', 'r1', 'tpl-2', 'manual');

    // Explicit manual pick carries over to the next report when no default/saved/preferred applies
    await svc.setSession({ sessionId: 's2', reportId: 'r2' });
    await svc.initialize();
    expect(svc.getSelectedTemplate()?.templateId).toBe('tpl-2');
  });

  it('shows the save state of a template choice, retries a failure, and clears it for another report', async () => {
    let fail = false;
    const saveTemplateChoice = jest.fn(async () => {
      if (fail) throw new Error('Synthetic failure');
      return { items: [] };
    });
    const svc = new ReportingDataService({ api: makeApi({ saveTemplateChoice }) as any });
    await svc.setSession({ sessionId: 's1', reportId: 'r1' });
    await svc.initialize();
    await tick();
    expect(svc.getLetterState().templateSave).toBe('saved');

    fail = true;
    svc.selectTemplate('tpl-2');
    expect(svc.getLetterState().templateSave).toBe('saving');
    await tick();
    expect(svc.getLetterState().templateSave).toBe('failed');

    fail = false;
    await expect(svc.retrySave()).resolves.toBe(true);
    expect(saveTemplateChoice).toHaveBeenLastCalledWith('s1', 'r1', 'tpl-2', 'manual');
    expect(svc.getLetterState().templateSave).toBe('saved');

    await svc.setSession({ sessionId: 's2', reportId: 'r2' });
    expect(svc.getLetterState().templateSave).toBeUndefined();
  });

  it('serializes template-choice writes per report so a late automatic write never overwrites a manual pick', async () => {
    const order: string[] = [];
    let resolveAuto!: () => void;
    const saveTemplateChoice = jest.fn((_s: string, _r: string, tid: string | null | undefined, state: string) => {
      order.push(`${tid}:${state}`);
      if (state === 'automatic') {
        return new Promise<any>(r => { resolveAuto = () => r({ items: [] }); });
      }
      return Promise.resolve({ items: [] });
    });
    const api = makeApi({ saveTemplateChoice });
    const svc = new ReportingDataService({ api: api as any });
    await svc.setSession({ sessionId: 's1', reportId: 'r1' });
    await svc.initialize();
    // Automatic write is in flight; user immediately picks tpl-2 manually
    svc.markManualTemplatePick();
    svc.selectTemplate('tpl-2');
    // Manual write must wait for automatic write to finish rather than racing ahead and getting overwritten
    expect(order).toEqual(['user/brain:automatic']);
    resolveAuto();
    await tick();
    await tick();
    expect(order).toEqual(['user/brain:automatic', 'tpl-2:manual']);
  });

  it('manual switch via markManualTemplatePick + selectTemplate does not first persist the previous template as manual', async () => {
    const saveTemplateChoice = jest.fn(async () => ({ items: [] }));
    const api = makeApi({ saveTemplateChoice });
    const svc = new ReportingDataService({ api: api as any });
    await svc.setSession({ sessionId: 's1', reportId: 'r1' });
    await svc.initialize();
    await tick();
    saveTemplateChoice.mockClear();

    svc.markManualTemplatePick();
    svc.selectTemplate('tpl-2');
    await tick();

    expect(saveTemplateChoice).toHaveBeenCalledTimes(1);
    expect(saveTemplateChoice).toHaveBeenCalledWith('s1', 'r1', 'tpl-2', 'manual');
  });

  it('discards a late DICOM-only recommendation after an order-based recommendation and ignores mismatched order reportId', async () => {
    let resolveDicom!: (v: any) => void;
    const recommendTemplates = jest.fn((req: any) => {
      if (!req.orderContext) {
        return new Promise(r => { resolveDicom = r; });
      }
      return Promise.resolve({ recommendations: [{ templateId: 'tpl-2', confidence: 'high' }] });
    });
    const api = makeApi({ recommendTemplates });
    const svc = new ReportingDataService({
      api: api as any,
      getStudyMetadata: () => ({ studyInstanceUID: '1.2.3', instance: { Modality: 'CT' } }),
    });
    await svc.setSession({ sessionId: 's1', reportId: 'r1' });
    await svc.initialize();

    // Mismatched order reportId must NOT attach orderContext
    (svc as any).orders.getState = () => ({
      kind: 'ready',
      confirming: false,
      reportId: 'other-report',
      match: {
        status: 'matched',
        orders: [{ orderKey: 'k1', procedureCode: '71260', procedureCodingSystem: 'CPT', orderStatus: 'active', confirmed: true }],
      },
    });
    await svc.triggerTemplateRecommendation();
    expect(recommendTemplates).toHaveBeenCalledTimes(1);
    expect(recommendTemplates.mock.calls[0][0].orderContext).toBeUndefined();

    // Matching order reportId triggers order-based recommendation
    (svc as any).orders.getState = () => ({
      kind: 'ready',
      confirming: false,
      reportId: 'r1',
      match: {
        status: 'matched',
        orders: [{ orderKey: 'k1', procedureCode: '71260', procedureCodingSystem: 'CPT', orderStatus: 'active', confirmed: true }],
      },
    });
    await svc.triggerTemplateRecommendation();
    expect(svc.getTemplateRecommendations().recommendations[0]?.templateId).toBe('tpl-2');

    // Late DICOM-only response resolves afterwards and must be discarded
    resolveDicom({ recommendations: [{ templateId: 'tpl-1', confidence: 'medium' }] });
    await tick();
    expect(svc.getTemplateRecommendations().recommendations[0]?.templateId).toBe('tpl-2');
  });
});
