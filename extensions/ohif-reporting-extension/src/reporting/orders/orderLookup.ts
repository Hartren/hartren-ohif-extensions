import type { OrderQueryResult, OrderQueryStatus } from './orderQuery';

/**
 * Batched order lookups for the study list: every badge asks for its accession, and the asks made in the same
 * moment go out as one request (up to 100 accessions). Answers are kept for a minute. A failed lookup hides the
 * badges and is kept only a few seconds, so a later view asks again. Nothing here logs an identifier.
 */
export type LookupState = { kind: 'pending' } | { kind: 'none' } | { kind: 'order'; status: OrderQueryStatus };

type Query = (accessions: string[]) => Promise<OrderQueryResult>;

const MAX_BATCH = 100;
const PRIORITY: Record<OrderQueryStatus, number> = {
  resultFailed: 0,
  new: 1,
  inProgress: 2,
  signed: 3,
  resultSent: 4,
  cancelled: 5,
};

export interface OrderLookup {
  get(accession: string): LookupState;
  subscribe(listener: () => void): () => void;
}

export function createOrderLookup({
  query,
  ttlMs = 60_000,
  failureTtlMs = 10_000,
  delayMs = 25,
  now = () => Date.now(),
}: {
  query: Query;
  ttlMs?: number;
  failureTtlMs?: number;
  delayMs?: number;
  now?: () => number;
}): OrderLookup {
  const cache = new Map<string, { state: LookupState; at: number }>();
  const queued = new Set<string>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disabledAt: number | null = null;

  const notify = () => listeners.forEach(listener => listener());

  async function flush() {
    timer = null;
    const batch = [...queued].slice(0, MAX_BATCH);
    batch.forEach(accession => queued.delete(accession));
    if (queued.size) schedule();
    try {
      const result = await query(batch);
      const at = now();
      if (result.kind === 'disabled') {
        disabledAt = at;
        batch.forEach(accession => cache.set(accession, { state: { kind: 'none' }, at }));
      } else {
        // One accession can carry several orders: show the one that needs attention first.
        const best = new Map<string, OrderQueryStatus>();
        for (const row of result.rows) {
          const key = row.accession?.toUpperCase();
          if (!key) continue;
          const current = best.get(key);
          if (!current || PRIORITY[row.status] < PRIORITY[current]) best.set(key, row.status);
        }
        batch.forEach(accession => {
          const status = best.get(accession.toUpperCase());
          cache.set(accession, { state: status ? { kind: 'order', status } : { kind: 'none' }, at });
        });
      }
    } catch {
      // Hidden, and asked again after a few seconds: a failure is never kept like an answer.
      const at = now() - ttlMs + failureTtlMs;
      batch.forEach(accession => cache.set(accession, { state: { kind: 'none' }, at }));
    }
    notify();
  }

  function schedule() {
    if (!timer) timer = setTimeout(() => void flush(), delayMs);
  }

  return {
    get(accession) {
      const key = accession.trim();
      if (!key) return { kind: 'none' };
      if (disabledAt !== null && now() - disabledAt < ttlMs) return { kind: 'none' };
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.state;
      if (!queued.has(key)) {
        queued.add(key);
        cache.set(key, { state: { kind: 'pending' }, at: now() });
        schedule();
      }
      return { kind: 'pending' };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
