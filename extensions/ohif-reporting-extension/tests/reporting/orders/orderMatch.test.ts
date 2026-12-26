/**
 * @jest-environment node
 */
import { accessionOf, allResultsSent, lockedLabel, parseOrderMatch, preChecked, signedReportLinks, signedReportUrl } from '../../../src/reporting/orders/orderMatch';
import { answer, order, twoOrders } from './fixtures';

describe('parseOrderMatch', () => {
  it('reads a matched answer', () => {
    const match = parseOrderMatch(answer());
    expect(match?.status).toBe('matched');
    expect(match?.examReason).toBe('Fictional follow-up');
    expect(match?.orders[0].procedureText).toBe('CT CHEST WITHOUT CONTRAST');
  });

  it('accepts PascalCase keys', () => {
    expect(parseOrderMatch({ Status: 'noOrder', Source: 'none', Orders: [] })?.status).toBe('noOrder');
  });

  it('drops an exam reason unless the status is matched', () => {
    expect(parseOrderMatch(answer({ status: 'ambiguous', examReason: 'x' }))?.examReason).toBeNull();
  });

  it.each([
    ['not an object', 'x'],
    ['an unknown status', answer({ status: 'maybe' })],
    ['an unknown source', answer({ source: 'fax' })],
    ['no orders array', answer({ orders: null })],
    ['an order without a key', answer({ orders: [order({ orderKey: '' })] })],
    ['an order with an unknown status', answer({ orders: [order({ orderStatus: 'Lost' })] })],
  ])('refuses %s', (_name, raw) => {
    expect(parseOrderMatch(raw)).toBeNull();
  });
});

describe('preChecked', () => {
  it('pre-checks every active order when none is confirmed yet', () => {
    expect([...preChecked(parseOrderMatch(twoOrders())!)]).toEqual(['o:k1', 'o:k2']);
  });

  it('pre-checks the confirmed ones once there is a confirm, and never a cancelled one', () => {
    const match = parseOrderMatch(
      twoOrders({ status: 'matched', orders: [order(), order({ orderKey: 'o:k2', confirmed: false }), order({ orderKey: 'o:k3', orderStatus: 'Cancelled', confirmed: true })] })
    )!;
    expect([...preChecked(match)]).toEqual(['o:k1']);
  });
});

describe('worklist status', () => {
  it('reads the worklist status and the signed report, and treats an unknown or missing status as unknown', () => {
    const match = parseOrderMatch(
      twoOrders({
        orders: [
          order({ worklistStatus: 'resultSent', signedReportId: 'rep-s', signedSessionId: 'ses-s' }),
          order({ orderKey: 'o:k2', worklistStatus: 'later' }),
          order({ orderKey: 'o:k3' }),
        ],
      })
    )!;
    expect(match.orders.map(o => o.worklistStatus)).toEqual(['resultSent', null, null]);
    expect(match.orders[0].signedReportId).toBe('rep-s');
    expect(match.orders[1].signedReportId).toBeNull();
  });

  it('never pre-checks a Result sent or Cancelled order; only the new one', () => {
    const match = parseOrderMatch(
      twoOrders({
        orders: [
          order({ confirmed: false, worklistStatus: 'resultSent' }),
          order({ orderKey: 'o:k2', confirmed: false, worklistStatus: 'new' }),
          order({ orderKey: 'o:k3', confirmed: false, worklistStatus: 'cancelled' }),
          order({ orderKey: 'o:k4', confirmed: false, orderStatus: 'Cancelled' }),
        ],
      })
    )!;
    expect([...preChecked(match)]).toEqual(['o:k2']);
    expect(match.orders.map(lockedLabel)).toEqual(['Result sent', null, 'Cancelled', 'Cancelled']);
    expect(allResultsSent(match)).toBe(false);
  });

  it('a confirmed order that has since had its result sent is not pre-checked either', () => {
    const match = parseOrderMatch(answer({ orders: [order({ confirmed: true, worklistStatus: 'resultSent' })] }))!;
    expect([...preChecked(match)]).toEqual([]);
  });

  it('knows when every order (cancelled aside) already has a result sent', () => {
    const sent = parseOrderMatch(
      twoOrders({
        orders: [order({ worklistStatus: 'resultSent' }), order({ orderKey: 'o:k2', worklistStatus: 'resultSent' }), order({ orderKey: 'o:k3', orderStatus: 'Cancelled' })],
      })
    )!;
    expect(allResultsSent(sent)).toBe(true);
    expect(allResultsSent(parseOrderMatch(twoOrders({ orders: [order({ orderStatus: 'Cancelled' })] }))!)).toBe(false);
  });

  it('links to the signed report only with both its session and id', () => {
    expect(signedReportUrl({ signedReportId: 'rep 1', signedSessionId: 'ses&1' })).toBe(
      'https://www.hartren.com/user/reportCreator?session=ses%261&report=rep%201'
    );
    expect(signedReportUrl({ signedReportId: 'rep1', signedSessionId: null })).toBeNull();
  });

  it('uses the configured Reporting web URL for the signed-report link', () => {
    const before = (globalThis as any).window;
    try {
      (globalThis as any).window = { config: { hartren: { webUrl: 'https://portal.example.org' } } };
      expect(signedReportUrl({ signedReportId: 'rep1', signedSessionId: 'ses1' })).toBe(
        'https://portal.example.org/user/reportCreator?session=ses1&report=rep1'
      );
    } finally {
      (globalThis as any).window = before;
    }
  });

  it('lists each distinct signed report once, in order, instead of picking the first', () => {
    const match = parseOrderMatch(
      twoOrders({
        orders: [
          order({ worklistStatus: 'resultSent', signedReportId: 'rep-a', signedSessionId: 'ses-a' }),
          order({ orderKey: 'o:k2', procedureText: 'CT ABDOMEN', worklistStatus: 'resultSent', signedReportId: 'rep-b', signedSessionId: 'ses-b' }),
          order({ orderKey: 'o:k3', procedureText: 'CT PELVIS', worklistStatus: 'resultSent', signedReportId: 'rep-a', signedSessionId: 'ses-a' }),
          order({ orderKey: 'o:k4', procedureText: 'CT HEAD', worklistStatus: 'resultSent' }),
        ],
      })
    )!;
    const links = signedReportLinks(match.orders);
    expect(links.map(link => link.url)).toEqual([
      'https://www.hartren.com/user/reportCreator?session=ses-a&report=rep-a',
      'https://www.hartren.com/user/reportCreator?session=ses-b&report=rep-b',
    ]);
    expect(links[0].orders.map(o => o.orderKey)).toEqual(['o:k1', 'o:k3']);
    expect(signedReportLinks([])).toEqual([]);
  });
});

describe('accessionOf', () => {
  it('reads AccessionNumber from the instance', () => {
    expect(accessionOf({ AccessionNumber: ' SIMACC1 ' })).toBe('SIMACC1');
    expect(accessionOf({ AccessionNumber: ['SIMACC2'] })).toBe('SIMACC2');
    expect(accessionOf({ AccessionNumber: '' })).toBeNull();
    expect(accessionOf(null)).toBeNull();
  });
});
