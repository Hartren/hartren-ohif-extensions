import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import ReportingDataService, { REMOVAL_QUESTION_TIMEOUT_MS } from '../../../src/reporting/service/ReportingDataService';

// The Assistant's delete question: one at a time, answered once, dropped with the
// report it was asked on, and kept (answered no) when nobody answers. Synthetic data only.

const EVENTS = ReportingDataService.EVENTS;
const finding = fixtureItems.find(item => item.itemID === 'F1')!;
const impression = fixtureItems.find(item => item.itemID === 'I1')!;

async function makeService() {
  const api: any = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    deleteItem: jest.fn(async () => undefined),
    createItem: jest.fn(async () => ({ itemID: 'N1', itemType: 'Finding', itemText: 'x' })),
  };
  const service = new ReportingDataService({ api });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  await service.initialize();
  return { service, api };
}

afterEach(() => jest.useRealTimers());

describe('askToRemove', () => {
  it('holds the item until answered, tells listeners, and resolves with the answer', async () => {
    const { service, api } = await makeService();
    const heard: unknown[] = [];
    service.subscribe(EVENTS.REMOVAL_QUESTION_CHANGED, (payload: unknown) => heard.push(payload));

    const yes = service.askToRemove(finding);
    expect(service.getRemovalQuestion()).toEqual(finding);
    service.answerRemoval(true);
    await expect(yes).resolves.toBe(true);
    expect(service.getRemovalQuestion()).toBeNull();
    expect(heard).toEqual([{ item: finding }, { item: null }]);
    expect(api.deleteItem).not.toHaveBeenCalled(); // asking never deletes

    const no = service.askToRemove(finding);
    service.answerRemoval(false);
    await expect(no).resolves.toBe(false);
  });

  it('a newer question answers the older one no', async () => {
    const { service } = await makeService();
    const first = service.askToRemove(finding);
    const second = service.askToRemove(impression);
    await expect(first).resolves.toBe(false);
    expect(service.getRemovalQuestion()).toEqual(impression);
    service.answerRemoval(true);
    await expect(second).resolves.toBe(true);
  });

  it('a second answer changes nothing', async () => {
    const { service } = await makeService();
    const asked = service.askToRemove(finding);
    service.answerRemoval(false);
    service.answerRemoval(true);
    await expect(asked).resolves.toBe(false);
  });

  it('no answer in time keeps the item', async () => {
    jest.useFakeTimers();
    const { service } = await makeService();
    const asked = service.askToRemove(finding);
    jest.advanceTimersByTime(REMOVAL_QUESTION_TIMEOUT_MS - 1);
    expect(service.getRemovalQuestion()).toEqual(finding);
    jest.advanceTimersByTime(1);
    await expect(asked).resolves.toBe(false);
    expect(service.getRemovalQuestion()).toBeNull();
  });

  it('another session (another study or report) drops the question', async () => {
    const { service } = await makeService();
    const asked = service.askToRemove(finding);
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    await expect(asked).resolves.toBe(false);
    expect(service.getRemovalQuestion()).toBeNull();
  });

  it('the item gone (deleted elsewhere, or by a reload) answers no and deletes nothing', async () => {
    const { service, api } = await makeService();
    const asked = service.askToRemove(finding);
    api.getReport.mockResolvedValueOnce({ reportID: 'r1', items: fixtureItems.filter(item => item.itemID !== 'F1').map(item => ({ ...item })) });
    await service.reloadItems();
    await expect(asked).resolves.toBe(false);
    expect(service.getRemovalQuestion()).toBeNull();
    expect(api.deleteItem).not.toHaveBeenCalled();
  });

  it('the report signed elsewhere (a 409 on any write) answers no and deletes nothing', async () => {
    const { service, api } = await makeService();
    const asked = service.askToRemove(finding);
    api.createItem.mockRejectedValueOnce(new ReportApiError('Report is already signed.', 409, 'Conflict', ['Report is already signed.']));
    await expect(service.createItem({ itemType: 'Finding', itemText: 'x' })).rejects.toMatchObject({ status: 409 });
    expect(service.isLocked()).toBe(true);
    await expect(asked).resolves.toBe(false);
    expect(api.deleteItem).not.toHaveBeenCalled();
  });
});
