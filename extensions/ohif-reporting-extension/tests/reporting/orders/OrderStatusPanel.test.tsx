import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { parseOrderMatch } from '../../../src/reporting/orders/orderMatch';
import { OrderStatus } from '../../../src/reporting/orders/OrderStatus';
import OrderStatusPanel, { ALL_SENT_TEXT } from '../../../src/reporting/orders/OrderStatusPanel';
import { answer, order, twoOrders } from './fixtures';

afterEach(() => cleanup());

function panel(first: unknown) {
  const api = { matchOrders: jest.fn().mockResolvedValue(parseOrderMatch(first)), confirmOrders: jest.fn() };
  const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
  return { api, orders, view: () => render(<OrderStatusPanel orders={orders} reportId="rep1" />) };
}

/** Lets the answer arrive, then opens the details from the one-line summary. */
const flush = async () => {
  await act(async () => {});
  const closed = document.querySelector('[data-cy="order-status"][data-status] button[aria-expanded="false"]');
  if (closed) fireEvent.click(closed);
};

describe('OrderStatusPanel', () => {
  it('shows nothing when HL7 is off for the tenant', async () => {
    const { view } = panel(answer({ status: 'disabled', orders: [], examReason: null }));
    const { container } = view();
    await flush();
    expect(container.innerHTML).toBe('');
  });

  it('shows the matched order and its exam reason', async () => {
    const { view } = panel(answer());
    view();
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Order matched');
    expect(screen.getByText('CT CHEST WITHOUT CONTRAST')).toBeTruthy();
    expect(screen.getByText('Accession SIMACC1 · ORDERING DEMO')).toBeTruthy();
    expect(screen.getByText('Fictional follow-up')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('lists several orders pre-checked and confirms the ones left checked', async () => {
    const { api, view } = panel(twoOrders());
    api.confirmOrders.mockResolvedValue(parseOrderMatch(answer()));
    view();
    await flush();
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map(b => b.checked)).toEqual([true, true]);

    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await flush();
    expect(api.confirmOrders).toHaveBeenCalledWith({ reportId: 'rep1', orderKeys: ['o:k1'] });
    expect(screen.getByRole('status').textContent).toContain('Order matched');
  });

  it('greys out Result sent and Cancelled orders, labels them, and confirms only the new one', async () => {
    const { api, view } = panel(
      twoOrders({
        orders: [
          order({ confirmed: false, worklistStatus: 'resultSent' }),
          order({ orderKey: 'o:k2', procedureText: 'CT ABDOMEN', confirmed: false, worklistStatus: 'new' }),
          order({ orderKey: 'o:k3', procedureText: 'CT PELVIS', confirmed: false, orderStatus: 'Cancelled', worklistStatus: 'cancelled' }),
        ],
      })
    );
    api.confirmOrders.mockResolvedValue(parseOrderMatch(answer()));
    const { container } = view();
    await flush();
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map(b => [b.checked, b.disabled])).toEqual([
      [false, true],
      [true, false],
      [false, true],
    ]);
    const options = Array.from(container.querySelectorAll('.rr-orders-option'));
    expect(options.map(o => o.getAttribute('data-locked'))).toEqual(['Result sent', null, 'Cancelled']);
    expect(options[0].textContent).toContain('Result sent');
    expect(options[2].textContent).toContain('Cancelled');
    fireEvent.click(boxes[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await flush();
    expect(api.confirmOrders).toHaveBeenCalledWith({ reportId: 'rep1', orderKeys: ['o:k2'] });
  });

  it('when every order already has a result sent: says so, links the signed report, offers Addendum, no Confirm', async () => {
    const { view } = panel(
      twoOrders({
        orders: [
          order({ confirmed: false, worklistStatus: 'resultSent', signedReportId: 'rep-s', signedSessionId: 'ses-s' }),
          order({ orderKey: 'o:k2', procedureText: 'CT ABDOMEN', confirmed: false, worklistStatus: 'resultSent' }),
        ],
      })
    );
    view();
    await flush();
    expect(screen.getByText(ALL_SENT_TEXT)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Open the signed report' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://www.hartren.com/user/reportCreator?session=ses-s&report=rep-s');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect((screen.getByRole('button', { name: 'Addendum' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('CT ABDOMEN').closest('li')!.textContent).toContain('Result sent');
  });

  it('several signed reports answered the orders: links each one, none picked silently', async () => {
    const { view } = panel(
      twoOrders({
        orders: [
          order({ confirmed: false, worklistStatus: 'resultSent', signedReportId: 'rep-a', signedSessionId: 'ses-a' }),
          order({ orderKey: 'o:k2', procedureText: 'CT ABDOMEN', confirmed: false, worklistStatus: 'resultSent', signedReportId: 'rep-b', signedSessionId: 'ses-b' }),
        ],
      })
    );
    view();
    await flush();
    const links = screen.getAllByRole('link') as HTMLAnchorElement[];
    expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Open the signed report (CT CHEST WITHOUT CONTRAST)', 'https://www.hartren.com/user/reportCreator?session=ses-a&report=rep-a'],
      ['Open the signed report (CT ABDOMEN)', 'https://www.hartren.com/user/reportCreator?session=ses-b&report=rep-b'],
    ]);
  });

  it('gives the disabled Addendum button one description, not a repeated tooltip', async () => {
    const { view } = panel(answer({ canConfirm: true, orders: [order({ worklistStatus: 'resultSent' })] }));
    const { container } = view();
    await flush();
    const button = screen.getByRole('button', { name: 'Addendum' });
    expect(button.getAttribute('aria-describedby')).toBe('rr-addendum-why');
    expect(button.hasAttribute('title')).toBe(false);
    const reason = "Addendum isn't available here yet.";
    expect(Array.from(container.querySelectorAll('*')).filter(el => el.children.length === 0 && el.textContent === reason)).toHaveLength(1);
  });

  it('all sent by someone else: no link, still Addendum', async () => {
    const { view } = panel(answer({ canConfirm: true, orders: [order({ worklistStatus: 'resultSent' })] }));
    view();
    await flush();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'Addendum' })).toBeTruthy();
  });

  it('will not confirm with nothing checked', async () => {
    const { view } = panel(twoOrders());
    view();
    await flush();
    screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
    expect((screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Choose at least one order.')).toBeTruthy();
  });

  it('offers Update only after the choice changes, for a matched multi-order report', async () => {
    const { view } = panel(
      answer({ canConfirm: true, orders: [order(), order({ orderKey: 'o:k2', procedureText: 'CT ABDOMEN', confirmed: true })] })
    );
    view();
    await flush();
    const update = screen.getByRole('button', { name: 'Update' }) as HTMLButtonElement;
    expect(update.disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    expect(update.disabled).toBe(false);
  });

  it('after Sign, shows the orders without controls', async () => {
    const { view } = panel(answer({ frozen: true, orders: [order(), order({ orderKey: 'o:k2', procedureText: 'CT ABDOMEN' })] }));
    view();
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Signed with orders');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.querySelector('[data-cy="order-details"] button')).toBeNull();
  });

  it('shows a failure with Try again', async () => {
    const api = { matchOrders: jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(parseOrderMatch(answer())), confirmOrders: jest.fn() };
    const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
    render(<OrderStatusPanel orders={orders} reportId="rep1" />);
    await flush();
    expect(screen.getByText('Order status is unavailable.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Order matched');
  });

  it.each([
    ['noOrder', 'No order has arrived for this study yet.'],
    ['mismatch', 'The order with this accession belongs to a different study. Check the study before you sign.'],
  ])('explains %s and offers Check again', async (status, text) => {
    const { api, view } = panel(answer({ status, orders: [], examReason: null }));
    view();
    await flush();
    expect(screen.getByText(text)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    expect(api.matchOrders).toHaveBeenCalledTimes(2);
  });

  it('puts the live region on the status chip and its text only, not on the whole form', async () => {
    const { view } = panel(twoOrders());
    view();
    await flush();
    const live = screen.getAllByRole('status');
    expect(live).toHaveLength(1);
    expect(live[0].textContent).toContain('Choose orders');
    expect(live[0].contains(screen.getAllByRole('checkbox')[0])).toBe(false);
    expect(live[0].contains(screen.getByRole('button', { name: 'Confirm' }))).toBe(false);
  });

  it('never shows an answer that belongs to another report, while the new report is being checked', async () => {
    let report = 'rep1';
    const api = {
      matchOrders: jest.fn().mockResolvedValueOnce(parseOrderMatch(answer())).mockReturnValue(new Promise(() => {})),
      confirmOrders: jest.fn(),
    };
    const orders = new OrderStatus({ api, getReportId: () => report });
    await orders.check();
    expect(orders.getState()).toMatchObject({ kind: 'ready', reportId: 'rep1' });

    report = 'rep2';
    const { container } = render(<OrderStatusPanel orders={orders} reportId="rep2" />);
    await flush();
    expect(api.matchOrders).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-cy="order-status"]')).toBeNull();
    expect(container.textContent).not.toContain('Fictional follow-up');
  });

  describe('tenant HL7 switch', () => {
    it('with HL7 off for the tenant: no banner, and no order lookup at all', async () => {
      const api = {
        orderSettings: jest.fn().mockResolvedValue({ status: 'disabled' }),
        matchOrders: jest.fn(),
        confirmOrders: jest.fn(),
      };
      const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
      const { container } = render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      expect(api.orderSettings).toHaveBeenCalledTimes(1);
      expect(api.matchOrders).not.toHaveBeenCalled();
      expect(container.innerHTML).toBe('');
      expect(orders.getState()).toEqual({ kind: 'hidden' });
    });

    it('with HL7 on: looks the order up and reads the switch once per report, not on Check again', async () => {
      const api = {
        orderSettings: jest.fn().mockResolvedValue({ status: 'ok' }),
        matchOrders: jest.fn().mockResolvedValue(parseOrderMatch(answer({ status: 'noOrder', orders: [], examReason: null }))),
        confirmOrders: jest.fn(),
      };
      const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
      render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      expect(screen.getByRole('status').textContent).toContain('No order yet');
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      await flush();
      expect(api.matchOrders).toHaveBeenCalledTimes(2);
      expect(api.orderSettings).toHaveBeenCalledTimes(1);
    });

    it('a failed settings read is not "off": the lookup still runs and decides', async () => {
      const api = {
        orderSettings: jest.fn().mockRejectedValue(new Error('down')),
        matchOrders: jest.fn().mockResolvedValue(parseOrderMatch(answer())),
        confirmOrders: jest.fn(),
      };
      const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
      render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      expect(api.matchOrders).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status').textContent).toContain('Order matched');
    });
  });

  describe('closing the banner', () => {
    const noOrder = () => parseOrderMatch(answer({ status: 'noOrder', orders: [], examReason: null }));

    function studyPanel(study: { uid: string }) {
      const api = { matchOrders: jest.fn().mockResolvedValue(noOrder()), confirmOrders: jest.fn() };
      const orders = new OrderStatus({
        api,
        getReportId: () => 'rep1',
        getStudyMetadata: () => ({ studyInstanceUID: study.uid, instance: { AccessionNumber: 'SIMACC1' } }),
      });
      return { api, orders };
    }

    it('× hides "No order yet" for this study, and it stays hidden while there is still no order', async () => {
      const { api, orders } = studyPanel({ uid: '2.25.1' });
      const { container } = render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      expect(screen.getByText('No order has arrived for this study yet.')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Hide the order status for this study' }));
      expect(container.querySelector('[data-cy="order-status"]')).toBeNull();

      await act(() => orders.refreshIfShown());
      expect(api.matchOrders).toHaveBeenCalledTimes(2);
      expect(container.querySelector('[data-cy="order-status"]')).toBeNull();
    });

    it('shows again when an order arrives later', async () => {
      const { api, orders } = studyPanel({ uid: '2.25.1' });
      const { container } = render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      fireEvent.click(screen.getByRole('button', { name: 'Hide the order status for this study' }));
      expect(container.querySelector('[data-cy="order-status"]')).toBeNull();

      api.matchOrders.mockResolvedValue(parseOrderMatch(answer()));
      await act(() => orders.refreshIfShown());
      expect(screen.getByRole('status').textContent).toContain('Order matched');
    });

    it('is per study: another study still shows its banner', async () => {
      const study = { uid: '2.25.1' };
      const { orders } = studyPanel(study);
      const { container } = render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      fireEvent.click(screen.getByRole('button', { name: 'Hide the order status for this study' }));
      expect(container.querySelector('[data-cy="order-status"]')).toBeNull();

      study.uid = '2.25.2';
      orders.reset();
      await act(() => orders.check());
      await flush();
      expect(screen.getByText('No order has arrived for this study yet.')).toBeTruthy();
    });

    it('a closed study that later answers "No order yet" frozen shows its banner again, without ×', async () => {
      const { api, orders } = studyPanel({ uid: '2.25.1' });
      const { container } = render(<OrderStatusPanel orders={orders} reportId="rep1" />);
      await flush();
      fireEvent.click(screen.getByRole('button', { name: 'Hide the order status for this study' }));
      expect(container.querySelector('[data-cy="order-status"]')).toBeNull();
      expect(orders.isDismissed()).toBe(true);

      api.matchOrders.mockResolvedValue(
        parseOrderMatch(answer({ status: 'noOrder', orders: [], examReason: null, frozen: true }))
      );
      await act(() => orders.refreshIfShown());

      expect(orders.isDismissed()).toBe(false);
      expect(container.querySelector('[data-cy="order-status"]')).not.toBeNull();
      expect(screen.queryByRole('button', { name: 'Hide the order status for this study' })).toBeNull();
    });

    it('is offered only on "No order yet": a mismatch or a choice to make cannot be closed', async () => {
      for (const raw of [answer({ status: 'mismatch', orders: [], examReason: null }), twoOrders(), answer()]) {
        const { view } = panel(raw);
        const { unmount } = view();
        await flush();
        expect(screen.queryByRole('button', { name: 'Hide the order status for this study' })).toBeNull();
        unmount();
      }
    });
  });
});

describe('compact order line', () => {
  const settle = () => act(async () => {});
  const line = () => document.querySelector('[data-cy="order-status"]') as HTMLElement;
  const details = () => document.querySelector('[data-cy="order-details"]') as HTMLElement | null;
  const toggle = () => line().querySelector('button.rpt-notice-text') as HTMLButtonElement;
  afterEach(() => delete (window as any).config);

  it.each([
    ['matched', 'Order matched · CT CHEST WITHOUT CONTRAST', false],
    ['ambiguous', 'Choose orders · 1 order', true],
    ['noOrder', 'No order yet', false],
    ['missingIdentifiers', 'No order identifiers', false],
    ['cancelled', 'Order cancelled', true],
    ['mismatch', 'Order mismatch', true],
  ])('%s: one line, details open by themselves only when needed', async (status, text, opens) => {
    const { view } = panel(answer({ status }));
    view();
    await settle();
    expect(toggle().textContent).toContain(text);
    expect(!!details()).toBe(opens);
    fireEvent.click(toggle());
    expect(!!details()).toBe(!opens);
  });

  it('shows Checking while the answer is on its way', async () => {
    const { api, view } = panel(answer());
    api.matchOrders.mockReturnValue(new Promise(() => {}));
    view();
    await settle();
    expect(line().textContent).toContain('Checking the order…');
  });

  it('does not reopen closed details for the same state, and opens again when the state changes', async () => {
    const { api, orders, view } = panel(twoOrders());
    view();
    await settle();
    expect(toggle().textContent).toBe('Choose orders · 2 ordersReview');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(details()).toBeNull();
    expect(document.activeElement).toBe(toggle());
    await act(() => orders.check());
    expect(details()).toBeNull();
    api.matchOrders.mockResolvedValue(parseOrderMatch(answer({ status: 'mismatch' })));
    await act(() => orders.check());
    expect(details()).not.toBeNull();
  });

  it('never opens by itself for a signed report or when configured off', async () => {
    const first = panel(twoOrders());
    const view = render(<OrderStatusPanel orders={first.orders} reportId="rep1" signed />);
    await settle();
    expect(details()).toBeNull();
    view.unmount();
    (window as any).config = { hartren: { reporting: { presentation: { autoOpenOrderDetails: false } } } };
    panel(twoOrders()).view();
    await settle();
    expect(details()).toBeNull();
  });

  it('keeps details and the error after a failed Confirm, and closes after a successful one', async () => {
    const { api, view } = panel(twoOrders());
    api.confirmOrders.mockRejectedValueOnce(new Error('down')).mockResolvedValue(parseOrderMatch(answer()));
    view();
    await settle();
    expect(screen.getByRole('group', { name: 'Orders this report answers' })).toBeTruthy();
    expect(details()!.querySelector('legend')).toBeNull();
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    expect(confirm.parentElement!.querySelector('.rr-orders-text')).toBeTruthy();
    fireEvent.click(confirm);
    await settle();
    expect(details()!.querySelector('[role="alert"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await settle();
    expect(details()).toBeNull();
  });
});
