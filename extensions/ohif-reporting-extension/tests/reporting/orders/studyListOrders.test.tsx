import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { createOrderLookup } from '../../../src/reporting/orders/orderLookup';
import { OrderBadge, withOrderBadge } from '../../../src/reporting/orders/OrderBadgeColumn';
import { badgeFor, parseOrderQuery } from '../../../src/reporting/orders/orderQuery';
import type { OrderQueryResult } from '../../../src/reporting/orders/orderQuery';
import OrderStatusCard from '../../../src/reporting/orders/OrderStatusCard';
import { OrderStatus } from '../../../src/reporting/orders/OrderStatus';
import { parseOrderMatch } from '../../../src/reporting/orders/orderMatch';
import { answer } from './fixtures';

afterEach(() => cleanup());

const ok = (rows: Array<{ accession: string; status: string }>): OrderQueryResult =>
  parseOrderQuery({ status: 'ok', rows }) as OrderQueryResult;

describe('order query answer', () => {
  it('reads rows, HL7 off, and refuses an unknown shape', () => {
    expect(parseOrderQuery({ status: 'disabled', rows: [] })).toEqual({ kind: 'disabled' });
    expect(parseOrderQuery({ status: 'ok' })).toBeNull();
    expect(parseOrderQuery({ status: 'ok', rows: [{ status: 'resultSent', accession: 'SIMACC1', images: 'x' }, { status: 'bogus' }] })).toEqual({
      kind: 'ok',
      rows: [{ status: 'resultSent', accession: 'SIMACC1', studyInstanceUid: null, images: 'unknown' }],
    });
  });

  it('shows Ordered for an open order, the result state after Sign, and nothing for a cancelled one', () => {
    expect(badgeFor('new')).toBe('Ordered');
    expect(badgeFor('inProgress')).toBe('Ordered');
    expect(badgeFor('resultFailed')).toBe('Result failed');
    expect(badgeFor('cancelled')).toBeNull();
    expect(badgeFor(null)).toBeNull();
  });
});

describe('batched order lookup', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('asks once for every accession on the page and keeps the answers', async () => {
    const query = jest.fn().mockResolvedValue(ok([{ accession: 'SIMACC1', status: 'new' }]));
    const lookup = createOrderLookup({ query });
    expect(lookup.get('SIMACC1')).toEqual({ kind: 'pending' });
    expect(lookup.get('SIMACC2')).toEqual({ kind: 'pending' });
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(['SIMACC1', 'SIMACC2']);
    expect(lookup.get('SIMACC1')).toEqual({ kind: 'order', status: 'new' });
    expect(lookup.get('SIMACC2')).toEqual({ kind: 'none' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('hides badges on a failure and asks again a few seconds later', async () => {
    let now = 0;
    const query = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(ok([{ accession: 'SIMACC1', status: 'resultSent' }]));
    const lookup = createOrderLookup({ query, now: () => now });
    lookup.get('SIMACC1');
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(lookup.get('SIMACC1')).toEqual({ kind: 'none' });
    now = 11_000;
    lookup.get('SIMACC1');
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(lookup.get('SIMACC1')).toEqual({ kind: 'order', status: 'resultSent' });
  });

  it('stops asking while HL7 is off', async () => {
    const query = jest.fn().mockResolvedValue({ kind: 'disabled' });
    const lookup = createOrderLookup({ query });
    lookup.get('SIMACC1');
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(lookup.get('SIMACC9')).toEqual({ kind: 'none' });
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('puts the badge in the Accession cell and leaves other columns alone', async () => {
    const query = jest.fn().mockResolvedValue(ok([{ accession: 'SIMACC1', status: 'new' }]));
    const lookup = createOrderLookup({ query });
    const patient = { id: 'patient', cell: () => 'p' };
    const columns = withOrderBadge([patient, { id: 'accession', cell: () => 'old' }], lookup) as Array<{ id: string; cell: (c: unknown) => React.ReactNode }>;
    expect(columns[0]).toBe(patient);
    render(<>{columns[1].cell({ row: { original: { accession: 'SIMACC1' } } })}</>);
    expect(screen.getByText('SIMACC1')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(screen.getByText('Ordered')).toBeTruthy();
    expect(withOrderBadge('not a list', lookup)).toBe('not a list');
  });

  it('renders nothing for a row without an order', async () => {
    const lookup = createOrderLookup({ query: jest.fn().mockResolvedValue(ok([])) });
    const { container } = render(<OrderBadge lookup={lookup} accession="SIMACC5" />);
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(container.innerHTML).toBe('');
  });
});

describe('order status card', () => {
  it('shows only once the report is ready', () => {
    const api = { matchOrders: jest.fn().mockResolvedValue(parseOrderMatch(answer())), confirmOrders: jest.fn() };
    const orders = new OrderStatus({ api, getReportId: () => 'rep1' });
    let state = 'loading';
    const service = {
      getInitState: () => state,
      getOrders: () => orders,
      getReportId: () => 'rep1',
      subscribe: () => ({ unsubscribe: () => {} }),
    };
    const { container, rerender } = render(<OrderStatusCard service={service as any} />);
    expect(container.innerHTML).toBe('');
    state = 'ready';
    rerender(<OrderStatusCard service={{ ...service } as any} />);
    expect(container.querySelector('.rpt-notice')).not.toBeNull();
  });
});
