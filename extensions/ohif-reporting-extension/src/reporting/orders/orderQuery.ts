/**
 * The tenant's orders by accession, as `POST /api/orders/query` answers: for the study list badge and for a
 * launch by accession. Identifiers go in the request body, never the URL.
 */
export type OrderQueryStatus = 'new' | 'inProgress' | 'signed' | 'resultSent' | 'resultFailed' | 'cancelled';
export type ImageAvailability = 'available' | 'missing' | 'unknown';

export interface OrderQueryRow {
  status: OrderQueryStatus;
  accession: string | null;
  studyInstanceUid: string | null;
  images: ImageAvailability;
}

/** `disabled`: HL7 is off for this tenant. */
export type OrderQueryResult = { kind: 'disabled' } | { kind: 'ok'; rows: OrderQueryRow[] };

const STATUSES: readonly OrderQueryStatus[] = ['new', 'inProgress', 'signed', 'resultSent', 'resultFailed', 'cancelled'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStatus = (v: unknown): v is OrderQueryStatus => typeof v === 'string' && (STATUSES as readonly string[]).includes(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Null for an answer that is not an orders list (the caller treats it as a failure, never as "no orders"). */
export function parseOrderQuery(raw: unknown): OrderQueryResult | null {
  if (!isRecord(raw)) return null;
  if (raw.status === 'disabled') return { kind: 'disabled' };
  if (raw.status !== 'ok' || !Array.isArray(raw.rows)) return null;
  const rows = raw.rows.flatMap((row): OrderQueryRow[] => {
    if (!isRecord(row) || !isStatus(row.status)) return [];
    const images = row.images === 'available' || row.images === 'missing' ? row.images : 'unknown';
    return [{ status: row.status, accession: text(row.accession), studyInstanceUid: text(row.studyInstanceUid), images }];
  });
  return { kind: 'ok', rows };
}

/** `GET /api/orders/settings`, reduced to what the viewer needs: is HL7 on (`ok`) or off (`disabled`) for this tenant. */
export type OrderSettings = { status: 'ok' | 'disabled' };

/** Null for an answer that is not the settings shape (the caller treats it as unknown, never as "off"). */
export function parseOrderSettings(raw: unknown): OrderSettings | null {
  if (!isRecord(raw)) return null;
  return raw.status === 'ok' || raw.status === 'disabled' ? { status: raw.status } : null;
}

/** The study list badge for an order status; null hides it (no order, or a cancelled one). */
export function badgeFor(status: OrderQueryStatus | null): string | null {
  switch (status) {
    case 'new':
    case 'inProgress':
      return 'Ordered';
    case 'signed':
      return 'Signed';
    case 'resultSent':
      return 'Result sent';
    case 'resultFailed':
      return 'Result failed';
    case 'cancelled':
    case null:
      return null;
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}
