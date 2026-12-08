/**
 * @jest-environment node
 */
import { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import type { OrderKey } from '../../../src/reporting/orders/orderMatch';
import { answer } from '../orders/fixtures';

type Call = { url: string; init: RequestInit };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeClient(respond: () => Response) {
  const calls: Call[] = [];
  const client = new ReportApiClient({
    baseUrl: () => 'https://api.test/api',
    getAccessToken: async () => 'token',
    fetchImpl: (async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return respond();
    }) as typeof fetch,
  });
  return { client, calls };
}

describe('ReportApiClient orders', () => {
  it('posts the identifiers in the body, never the URL, and never caches', async () => {
    const { client, calls } = makeClient(() => json(answer()));
    const match = await client.matchOrders({ reportId: 'rep1', studyInstanceUid: '2.25.1', accessionNumber: 'SIMACC1' });
    expect(match.status).toBe('matched');
    expect(calls[0].url).toBe('https://api.test/api/orders/match');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.cache).toBe('no-store');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ reportId: 'rep1', studyInstanceUid: '2.25.1', accessionNumber: 'SIMACC1' });
  });

  it('puts the confirm', async () => {
    const { client, calls } = makeClient(() => json(answer()));
    await client.confirmOrders({ reportId: 'rep1', orderKeys: ['o:k1'] as OrderKey[] });
    expect(calls[0].url).toBe('https://api.test/api/orders/links');
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ reportId: 'rep1', orderKeys: ['o:k1'] });
  });

  it('throws on an unexpected answer or an error status', async () => {
    await expect(makeClient(() => json({ status: 'weird' })).client.matchOrders({ reportId: 'r', studyInstanceUid: null, accessionNumber: null })).rejects.toBeInstanceOf(ReportApiError);
    await expect(makeClient(() => json('down', 503)).client.matchOrders({ reportId: 'r', studyInstanceUid: null, accessionNumber: null })).rejects.toMatchObject({ status: 503 });
  });

  it('reads the tenant HL7 switch from GET /orders/settings, never cached', async () => {
    const { client, calls } = makeClient(() => json({ status: 'disabled', isAdmin: false, defaultTab: 'reports' }));
    await expect(client.orderSettings()).resolves.toEqual({ status: 'disabled' });
    expect(calls[0].url).toBe('https://api.test/api/orders/settings');
    expect(calls[0].init.method).toBe('GET');
    expect(calls[0].init.cache).toBe('no-store');
    await expect(makeClient(() => json({ status: 'ok', isAdmin: true, defaultTab: 'orders' })).client.orderSettings()).resolves.toEqual({ status: 'ok' });
    await expect(makeClient(() => json({ status: 'weird' })).client.orderSettings()).rejects.toBeInstanceOf(ReportApiError);
  });
});
