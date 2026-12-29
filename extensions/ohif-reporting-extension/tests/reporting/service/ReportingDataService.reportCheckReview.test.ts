import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

// Report Check invalidation after measurement review and finding link changes. Synthetic data only.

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


describe('Report Check review and link changes', () => {
  it('immediately clears shown and cached results when a measurement is rejected or restored or a link changes', async () => {
    const stored: any[] = [
      { itemID: 'f1', itemType: 'Finding', itemText: 'Synthetic nodule.', links: [{ linkId: 'l1', measurementItemId: 'm1', state: 'suggested' }] },
      { itemID: 'm1', itemType: 'Measurement', itemText: '{"name":"Nodule","value":"8","unit":"mm"}', source: 'ExternalAi', review: { state: 'accepted' } },
    ];
    const api = makeApi({
      getReport: jest.fn(async () => ({ reportID: 'r1', items: stored.map(item => ({ ...item })) })),
      checkReport: jest.fn(async () => issue),
      updateItem: jest.fn(async (_s: string, _r: string, item: any) => {
        if (item.itemID === 'f1') return { ...item, links: [{ linkId: 'l1', measurementItemId: 'm1', state: 'linked' }] };
        return item;
      }),
    });
    const { service } = await ready(api);
    const changes: string[] = [];
    service.subscribe(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, () => {
      changes.push(service.getReportCheckState().result ? 'result' : 'cleared');
    });

    await service.checkReport();
    await service.checkReport();
    assertChecks(1);

    changes.length = 0;
    await service.updateItem('m1', { review: { state: 'rejected' } });
    expect(changes).toContain('cleared');
    expect(service.getReportCheckState().result).toBeNull();

    await service.checkReport();
    assertChecks(2);
    changes.length = 0;
    await service.updateItem('m1', { review: { state: 'accepted' } });
    expect(changes).toContain('cleared');
    expect(service.getReportCheckState().result).toBeNull();

    await service.checkReport();
    assertChecks(3);
    changes.length = 0;
    await service.changeFindingLinks('f1', [{ linkId: 'l1', state: 'linked' }]);
    expect(changes).toContain('cleared');
    expect(service.getReportCheckState().result).toBeNull();

    await service.checkReport();
    assertChecks(4);

    function assertChecks(count: number) {
      expect(api.checkReport).toHaveBeenCalledTimes(count);
    }
  });
});
