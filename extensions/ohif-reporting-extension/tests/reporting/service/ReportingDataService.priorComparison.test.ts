/**
 * Prior lesion comparison rows belong to one report: switching sessions clears them and drops a
 * response still on its way, a late out-of-order response is ignored, and Generate only sends comparison
 * facts loaded for the open report from its current report data. Synthetic data only.
 */
import { rawTemplate } from '../../__fixtures__/templates';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

const SESSION = { sessionId: 's1', reportId: 'r1' };
const OTHER = { sessionId: 's2', reportId: 'r2' };

const candidate = (id: string, state: string, extra: Record<string, unknown> = {}) => ({
  itemID: id,
  itemType: 'Measurement',
  itemText: JSON.stringify({ name: 'Long axis', value: 12, unit: 'mm' }),
  source: 'ExternalAi',
  review: { state },
  tracking: { trackingId: 'L1', timepoint: 'current' },
  ...extra,
});

const itemsFor = (suffix: string, state = 'accepted') => [
  { itemID: 'PRIOR' + suffix, itemType: 'PriorReport', itemText: 'Prior CT chest: L1 8 mm.' },
  candidate('C-L1' + suffix, state),
];

const rowsFor = (id: string, current: number) => ({
  rows: [
    {
      currentCandidateId: id,
      label: 'L1',
      trackingId: 'L1',
      matchStatus: 'matched',
      matchLabel: 'Matched',
      measurements: [{ name: 'Long axis', unit: 'mm', priorValue: 8, currentValue: current, changeValue: current - 8 }],
    },
  ],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function makeApi(itemsByReport: Record<string, unknown[]>) {
  return {
    getReport: jest.fn(async (_s: string, reportId: string) => ({
      reportID: reportId,
      items: (itemsByReport[reportId] ?? []).map(item => ({ ...(item as object) })),
    })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async () => ({})),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
    comparePriorLesions: jest.fn(async () => rowsFor('C-L1', 12)),
  } as any;
}

function makeEditor() {
  const root = document.createElement('div');
  let html = '';
  return {
    getRoot: jest.fn(() => root),
    getHtml: jest.fn(() => html),
    setHtml: jest.fn((value: string) => {
      html = value;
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
    clearSectionFocus: jest.fn(() => undefined),
    getSectionRect: jest.fn(() => null),
  } as any;
}

async function open(api: any, session = SESSION) {
  const service = new ReportingDataService({ api, autosaveDelayMs: 20, createObjectUrl: () => 'blob:x' });
  service.setSession(session);
  service.attachEditor(makeEditor());
  await service.initialize();
  return service;
}

const renderOptions = (api: any) => (api.render as jest.Mock).mock.calls.map(call => call[5] ?? call[call.length - 1]);

describe('prior lesion comparison rows', () => {
  it('loads rows for the open report and sends them with Generate', async () => {
    const api = makeApi({ r1: itemsFor('') });
    const service = await open(api);
    await service.refreshPriorComparison();
    expect(service.getPriorComparisonRows().map(row => row.currentCandidateId)).toEqual(['C-L1']);

    await service.updateReport();
    const options = renderOptions(api);
    expect(options[options.length - 1]?.comparisonFacts?.join(' ')).toContain('12 mm');
  });

  it('setSession clears the rows, and a response for the previous report that arrives after the switch is dropped', async () => {
    const api = makeApi({ r1: itemsFor(''), r2: itemsFor('-B') });
    const service = await open(api);
    await service.refreshPriorComparison();
    expect(service.getPriorComparisonRows()).toHaveLength(1);

    const late = deferred<unknown>();
    api.comparePriorLesions.mockImplementationOnce(() => late.promise);
    const pending = service.refreshPriorComparison();

    service.setSession(OTHER);
    expect(service.getPriorComparisonRows()).toEqual([]);

    late.resolve(rowsFor('C-L1', 12));
    await pending;
    expect(service.getPriorComparisonRows()).toEqual([]);

    await service.initialize();
    await service.updateReport();
    const options = renderOptions(api);
    expect(options[options.length - 1]?.comparisonFacts).toBeUndefined();
  });

  it('drops a late out-of-order response from an older refresh', async () => {
    const api = makeApi({ r1: itemsFor('') });
    const service = await open(api);

    const older = deferred<unknown>();
    api.comparePriorLesions.mockImplementationOnce(() => older.promise);
    const first = service.refreshPriorComparison();
    api.comparePriorLesions.mockImplementationOnce(async () => rowsFor('C-L1', 15));
    await service.refreshPriorComparison();
    expect(service.getPriorComparisonRows()[0].measurements[0].currentValue).toBe(15);

    older.resolve(rowsFor('C-L1', 12));
    await first;
    expect(service.getPriorComparisonRows()[0].measurements[0].currentValue).toBe(15);
  });

  it('does not send rows with Generate after a review edit until the comparison is refreshed', async () => {
    const items = itemsFor('');
    const api = makeApi({ r1: items });
    const service = await open(api);
    await service.refreshPriorComparison();

    // A review change arrives with the report data (here through a reload of the report).
    api.getReport.mockImplementation(async (_s: string, reportId: string) => ({
      reportID: reportId,
      items: [...itemsFor('', 'accepted'), candidate('C-L2', 'accepted')],
    }));
    await service.reloadItems();
    if (JSON.stringify(service.getItems()).includes('C-L2')) {
      const refresh = deferred<unknown>();
      api.comparePriorLesions.mockImplementationOnce(() => refresh.promise);
      const pending = service.refreshPriorComparison();
      await service.updateReport();
      let options = renderOptions(api);
      expect(options[options.length - 1]?.comparisonFacts).toBeUndefined();
      refresh.resolve(rowsFor('C-L1', 15));
      await pending;
      await service.updateReport();
      options = renderOptions(api);
      expect(options[options.length - 1]?.comparisonFacts?.join(' ')).toContain('15 mm');
    } else {
      throw new Error('test setup: could not change report items');
    }
  });
});
