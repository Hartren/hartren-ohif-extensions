/**
 * @jest-environment node
 */
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { parseOrderMatch } from '../../../src/reporting/orders/orderMatch';
import type { OrderKey, OrderMatch } from '../../../src/reporting/orders/orderMatch';
import { OrderStatus } from '../../../src/reporting/orders/OrderStatus';
import { answer, twoOrders } from './fixtures';

const parsed = (raw: unknown): OrderMatch => {
  const match = parseOrderMatch(raw);
  if (!match) throw new Error('bad fixture');
  return match;
};
const keys = (...k: string[]) => k as OrderKey[];

function setup(reportId: string | null = 'rep1') {
  let report = reportId;
  const api = { matchOrders: jest.fn(), confirmOrders: jest.fn() };
  const reasons: Array<string | null> = [];
  const calls: Array<[string | null, string | null]> = [];
  const orders = new OrderStatus({
    api,
    getReportId: () => report,
    getStudyMetadata: () => ({ studyInstanceUID: '2.25.1', instance: { AccessionNumber: 'SIMACC1' } }),
    onExamReason: (reason, reportId) => {
      reasons.push(reason);
      calls.push([reason, reportId]);
    },
  });
  return { api, orders, reasons, calls, open: (id: string | null) => (report = id) };
}

describe('OrderStatus', () => {
  it('sends the study UID and accession, and passes the exam reason on once', async () => {
    const { api, orders, reasons } = setup();
    api.matchOrders.mockResolvedValue(parsed(answer()));
    await orders.check();
    await orders.check();
    expect(api.matchOrders).toHaveBeenCalledWith({ reportId: 'rep1', studyInstanceUid: '2.25.1', accessionNumber: 'SIMACC1' });
    expect(orders.getState().kind).toBe('ready');
    expect(reasons).toEqual(['Fictional follow-up']);
  });

  it('hides itself when HL7 is off, or the API has no orders endpoint', async () => {
    const { api, orders } = setup();
    api.matchOrders.mockResolvedValueOnce(parsed(answer({ status: 'disabled', orders: [], examReason: null })));
    await orders.check();
    expect(orders.getState().kind).toBe('hidden');
    api.matchOrders.mockRejectedValueOnce(new ReportApiError('Not found', 404, 'Not found', []));
    await orders.check();
    expect(orders.getState().kind).toBe('hidden');
  });

  it('shows a failure as unavailable, never as "no order", and keeps the last reason', async () => {
    const { api, orders, reasons } = setup();
    api.matchOrders.mockResolvedValueOnce(parsed(answer()));
    await orders.check();
    api.matchOrders.mockRejectedValueOnce(ReportApiError.unreachable());
    await orders.check();
    expect(orders.getState().kind).toBe('unavailable');
    expect(reasons).toEqual(['Fictional follow-up']);
    orders.reset();
    api.matchOrders.mockRejectedValueOnce(new ReportApiError('Down', 503, 'Down', []));
    await orders.check();
    expect(orders.getState().kind).toBe('unavailable');
    expect(reasons).toEqual(['Fictional follow-up', null]);
  });

  it('hides itself when the token may not use orders (403 on the match), instead of "unavailable"', async () => {
    const { api, orders } = setup();
    api.matchOrders.mockRejectedValueOnce(new ReportApiError('Forbidden', 403, 'Forbidden', [], 'access_denied'));
    await orders.check();
    expect(orders.getState().kind).toBe('hidden');
  });

  it('hides itself and skips the match when the settings read answers 403', async () => {
    let report = 'rep1';
    const api = { matchOrders: jest.fn(), confirmOrders: jest.fn(), orderSettings: jest.fn() };
    const orders = new OrderStatus({ api, getReportId: () => report });
    api.orderSettings.mockRejectedValue(new ReportApiError('Forbidden', 403, 'Forbidden', [], 'access_denied'));
    await orders.check();
    expect(orders.getState().kind).toBe('hidden');
    expect(api.matchOrders).not.toHaveBeenCalled();
    report = 'rep1';
  });

  it('still shows unavailable for other settings failures followed by a failed match', async () => {
    const api = { matchOrders: jest.fn(), confirmOrders: jest.fn(), orderSettings: jest.fn() };
    const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
    api.orderSettings.mockRejectedValue(new ReportApiError('Down', 503, 'Down', []));
    api.matchOrders.mockRejectedValue(new ReportApiError('Down', 503, 'Down', []));
    await orders.check();
    expect(orders.getState().kind).toBe('unavailable');
  });

  it('names the report with every reason, and clears exactly that report when another opens', async () => {
    const { api, orders, calls, open } = setup();
    api.matchOrders.mockResolvedValueOnce(parsed(answer()));
    await orders.check();
    expect(calls).toEqual([['Fictional follow-up', 'rep1']]);

    open('rep2');
    orders.reset();
    expect(calls).toEqual([['Fictional follow-up', 'rep1'], [null, 'rep1']]);
    expect(orders.getState().kind).toBe('idle');
  });

  it('never passes on the reason of a report that was left while its answer was on the way', async () => {
    const { api, orders, calls, open } = setup();
    let resolve!: (m: OrderMatch) => void;
    api.matchOrders.mockReturnValueOnce(new Promise(r => (resolve = r)));
    const pending = orders.check();
    open('rep2');
    orders.reset();
    resolve(parsed(answer()));
    await pending;

    api.matchOrders.mockResolvedValueOnce(parsed(answer({ examReason: null, status: 'noOrder', orders: [] })));
    await orders.check();
    expect(calls).toEqual([]);
    expect(orders.getState()).toMatchObject({ kind: 'ready', reportId: 'rep2' });
  });

  it('refreshIfShown asks again only when an answer or a failure is on screen', async () => {
    const { api, orders } = setup();
    await orders.refreshIfShown();
    expect(api.matchOrders).not.toHaveBeenCalled();
    api.matchOrders.mockResolvedValue(parsed(answer()));
    await orders.check();
    await orders.refreshIfShown();
    expect(api.matchOrders).toHaveBeenCalledTimes(2);
    api.matchOrders.mockResolvedValueOnce(parsed(answer({ status: 'disabled', orders: [], examReason: null })));
    await orders.check();
    await orders.refreshIfShown();
    expect(api.matchOrders).toHaveBeenCalledTimes(3);
  });

  it('drops an answer for a report that is no longer open', async () => {
    const { api, orders, open } = setup();
    let resolve!: (m: OrderMatch) => void;
    api.matchOrders.mockReturnValueOnce(new Promise(r => (resolve = r)));
    const pending = orders.check();
    open('rep2');
    orders.reset();
    resolve(parsed(answer()));
    await pending;
    expect(orders.getState().kind).toBe('idle');
  });

  it('confirms the chosen orders, and reloads the list after a 409', async () => {
    const { api, orders, reasons } = setup();
    api.matchOrders.mockResolvedValue(parsed(twoOrders()));
    await orders.check();
    expect(reasons).toEqual([]);

    api.confirmOrders.mockResolvedValueOnce(parsed(answer({ examReason: 'Fictional one; Fictional two' })));
    await orders.confirm(keys('o:k1', 'o:k2'));
    expect(api.confirmOrders).toHaveBeenCalledWith({ reportId: 'rep1', orderKeys: ['o:k1', 'o:k2'] });
    expect(reasons).toEqual(['Fictional one; Fictional two']);

    api.confirmOrders.mockRejectedValueOnce(new ReportApiError('Changed', 409, 'Changed', []));
    await orders.confirm(keys('o:k1'));
    const state = orders.getState();
    expect(state.kind === 'ready' && state.confirmError).toMatch(/orders changed/);
    expect(api.matchOrders).toHaveBeenCalledTimes(2);
  });

  it('does not confirm an empty choice', async () => {
    const { api, orders } = setup();
    api.matchOrders.mockResolvedValue(parsed(twoOrders()));
    await orders.check();
    await orders.confirm([]);
    expect(api.confirmOrders).not.toHaveBeenCalled();
  });

  it('without a report, does nothing', async () => {
    const { api, orders } = setup(null);
    await orders.check();
    expect(api.matchOrders).not.toHaveBeenCalled();
  });
});
