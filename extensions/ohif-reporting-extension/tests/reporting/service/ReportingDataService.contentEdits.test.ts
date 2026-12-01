import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import type { ApplyOutcome, GenerateReportResult } from '../../../src/reporting/types';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

// Content edits stay saved and apply on every Generate, like style. After a
// successful Generate the Assistant is told a report exists.
const EVENTS = ReportingDataService.EVENTS;
const EDIT = { itemID: 'E1', itemType: 'ContentInstruction', itemText: 'Remove the second sentence of the findings.' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => (resolve = res));
  return { promise, resolve };
}

function makeApi(overrides: Record<string, any> = {}) {
  let sequence = 0;
  return {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: [...fixtureItems.map(item => ({ ...item })), { ...EDIT }] })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: `N${++sequence}`, ...input })),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => [] as GenerateReportResult[]),
    saveLetter: jest.fn(async (_s: string, _r: string, _action: string, letter: any) => ({
      reportID: 'r1',
      items: [],
      templateId: letter.templateId,
      letterHtml: letter.letterHtml,
      letterStatus: 'Draft',
      letterUpdatedAt: '2026-11-24T10:00:00Z',
    })),
    askReportExpert: jest.fn(async () => 'An answer.'),
    fetchImage: jest.fn(async () => new Blob()),
    ...overrides,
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
      root.innerHTML = value;
    }),
    hasContent: jest.fn(() => html.trim() !== ''),
    setLoading: jest.fn(),
    setLocked: jest.fn(),
    applyResults: jest.fn((): ApplyOutcome => ({ applied: 0, missing: 0, unplacedItemIds: [] })),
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

async function ready(api = makeApi()) {
  const service = new ReportingDataService({ api });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  service.attachEditor(makeEditor());
  await service.initialize();
  return { service, api };
}

describe('content edits stay after Generate, like style', () => {
  it('deletes no edit after a successful Generate; the draft is saved, the report is not out of date, the Assistant is told', async () => {
    const { service, api } = await ready();
    const generated = jest.fn();
    service.subscribe(EVENTS.REPORT_GENERATED, generated);
    await expect(service.updateReport()).resolves.toBe(true);
    expect(api.saveLetter).toHaveBeenCalled();
    expect(api.deleteItem).not.toHaveBeenCalled();
    expect(service.getItems().some(item => item.itemID === 'E1')).toBe(true);
    expect(service.isReportStale()).toBe(false);
    expect(generated).toHaveBeenCalledTimes(1);
  });

  it('sends the same edit again on the next Generate', async () => {
    const { service, api } = await ready();
    await service.updateReport();
    await service.updateReport();
    expect(api.deleteItem).not.toHaveBeenCalled();
    expect(service.getItems().filter(item => item.itemID === 'E1')).toHaveLength(1);
    expect(api.render).toHaveBeenCalledTimes(2);
  });

  it('keeps an edit recorded while Generate runs, and the earlier one', async () => {
    const gate = deferred<GenerateReportResult[]>();
    const { service, api } = await ready(makeApi({ render: jest.fn(() => gate.promise) }));
    const pending = service.updateReport();
    await Promise.resolve();
    const late = await service.createItem({ itemType: 'ContentInstruction', itemText: 'Shorten the impression.' });
    gate.resolve([]);
    await pending;
    expect(api.deleteItem).not.toHaveBeenCalled();
    expect(service.getItems().some(item => item.itemID === 'E1')).toBe(true);
    expect(service.getItems().some(item => item.itemID === late.itemID)).toBe(true);
    expect(service.isReportStale()).toBe(true);
  });

  it('says nothing when Generate fails', async () => {
    const { service, api } = await ready(makeApi({ render: jest.fn(async () => { throw new Error('500'); }) }));
    const generated = jest.fn();
    service.subscribe(EVENTS.REPORT_GENERATED, generated);
    await service.updateReport();
    expect(api.deleteItem).not.toHaveBeenCalled();
    expect(generated).not.toHaveBeenCalled();
  });
});

describe('the data revision', () => {
  it('changes with captured data, not with a Generate', async () => {
    const { service } = await ready();
    const start = service.getDataRevision();
    await service.createItem({ itemType: 'Finding', itemText: 'New.' });
    const afterWrite = service.getDataRevision();
    expect(afterWrite).not.toBe(start);
    await service.updateReport();
    expect(service.getDataRevision()).toBe(afterWrite);
  });
});

describe('askReportExpert', () => {
  it('saves the letter first, then asks the server about this report', async () => {
    const { service, api } = await ready();
    const flush = jest.spyOn(service, 'flushAutosave');
    await expect(service.askReportExpert('Is there a nodule?')).resolves.toBe('An answer.');
    expect(flush).toHaveBeenCalled();
    expect(api.askReportExpert).toHaveBeenCalledWith('s1', 'r1', 'Is there a nodule?');
  });
});
