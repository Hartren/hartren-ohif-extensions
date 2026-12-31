import { camelizeKeys } from '../utils/camelizeKeys';
import { resolveReportingWebUrl } from '../../sdk/hartrenConfig';

/**
 * The report's HL7 order(s), as `POST /api/orders/match` and `PUT /api/orders/links` answer.
 *
 * Order values (order numbers, accession, procedure, ordering provider) are PHI: show them to the signed-in radiologist,
 * never log them. Only `examReason` may go to the Assistant, as the Study context indication.
 */

export const MATCH_STATUSES = ['matched', 'ambiguous', 'noOrder', 'missingIdentifiers', 'cancelled', 'mismatch', 'disabled'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const MATCH_SOURCES = ['uid', 'accession', 'none'] as const;
export type MatchSource = (typeof MATCH_SOURCES)[number];

export const ORDER_STATUSES = ['Active', 'Changed', 'Cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** The order's Orders-tab (worklist) status. Older APIs leave it out. */
export const WORKLIST_STATUSES = ['new', 'inProgress', 'signed', 'resultSent', 'resultFailed', 'cancelled'] as const;
export type WorklistStatus = (typeof WORKLIST_STATUSES)[number];

/** The server's opaque key for one order. Sent back as-is in a confirm; never shown. */
export type OrderKey = string & { readonly __brand: 'OrderKey' };

export interface OrderSummary {
  orderKey: OrderKey;
  placerOrderNumber: string | null;
  fillerOrderNumber: string | null;
  accession: string | null;
  procedureCode: string | null;
  procedureCodingSystem: string | null;
  procedureText: string | null;
  orderingProviderName: string | null;
  orderedUtc: string | null;
  orderStatus: OrderStatus;
  confirmed: boolean;
  /** Null when the API did not say (older API, or it could not read it): the order is then treated as before. */
  worklistStatus: WorklistStatus | null;
  /** The signed-in user's own signed report that answered this order, and its session; null otherwise. */
  signedReportId: string | null;
  signedSessionId: string | null;
}

export interface OrderMatch {
  status: MatchStatus;
  source: MatchSource;
  /** The report is signed: its orders can no longer change. */
  frozen: boolean;
  /** The radiologist can (or must) choose the orders this report answers. */
  canConfirm: boolean;
  examReason: string | null;
  orders: OrderSummary[];
}

/** A key as the server sent it: a non-empty string. */
export const isOrderKey = (value: unknown): value is OrderKey => typeof value === 'string' && value.length > 0;

export const isActiveOrder = (order: OrderSummary): boolean => order.orderStatus !== 'Cancelled' && order.worklistStatus !== 'cancelled';

/** The order already has its signed result: this report cannot answer it again (only an addendum could). */
export const isResultSent = (order: OrderSummary): boolean => isActiveOrder(order) && order.worklistStatus === 'resultSent';

/** Why an order cannot be attached to this report, or null when it can. */
export function lockedLabel(order: OrderSummary): 'Result sent' | 'Cancelled' | null {
  if (!isActiveOrder(order)) {
    return 'Cancelled';
  }
  return isResultSent(order) ? 'Result sent' : null;
}

/** The radiologist can still attach the order to this report: not cancelled and no result sent yet. */
export const isAttachable = (order: OrderSummary): boolean => lockedLabel(order) === null;

/** Every order that is not cancelled already has a result sent (and there is at least one). */
export function allResultsSent(match: OrderMatch): boolean {
  const active = match.orders.filter(isActiveOrder);
  return active.length > 0 && active.every(isResultSent);
}

const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value);

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

function parseOrder(raw: unknown): OrderSummary | null {
  if (!isRecord(raw) || !isOrderKey(raw.orderKey) || !oneOf(ORDER_STATUSES, raw.orderStatus)) {
    return null;
  }
  return {
    orderKey: raw.orderKey,
    placerOrderNumber: textOrNull(raw.placerOrderNumber),
    fillerOrderNumber: textOrNull(raw.fillerOrderNumber),
    accession: textOrNull(raw.accession),
    procedureCode: textOrNull(raw.procedureCode),
    procedureCodingSystem: textOrNull(raw.procedureCodingSystem),
    procedureText: textOrNull(raw.procedureText),
    orderingProviderName: textOrNull(raw.orderingProviderName),
    orderedUtc: textOrNull(raw.orderedUtc),
    orderStatus: raw.orderStatus,
    confirmed: raw.confirmed === true,
    // Optional and additive: an unknown value is dropped, never a reason to refuse the whole answer.
    worklistStatus: oneOf(WORKLIST_STATUSES, raw.worklistStatus) ? raw.worklistStatus : null,
    signedReportId: textOrNull(raw.signedReportId),
    signedSessionId: textOrNull(raw.signedSessionId),
  };
}

/** The answer, validated; null when it is not the shape above (the caller shows "unavailable"). */
export function parseOrderMatch(raw: unknown): OrderMatch | null {
  const data: unknown = camelizeKeys(raw);
  if (!isRecord(data) || !oneOf(MATCH_STATUSES, data.status) || !oneOf(MATCH_SOURCES, data.source) || !Array.isArray(data.orders)) {
    return null;
  }
  const orders: OrderSummary[] = [];
  for (const entry of data.orders) {
    const order = parseOrder(entry);
    if (!order) {
      return null;
    }
    orders.push(order);
  }
  return {
    status: data.status,
    source: data.source,
    frozen: data.frozen === true,
    canConfirm: data.canConfirm === true,
    examReason: data.status === 'matched' ? textOrNull(data.examReason) : null,
    orders,
  };
}

/** The study's DICOM AccessionNumber (0008,0050) from a naturalised instance, or null. */
export function accessionOf(instance: unknown): string | null {
  if (!isRecord(instance)) {
    return null;
  }
  const value = instance.AccessionNumber;
  const text = Array.isArray(value) ? value.find(part => typeof part === 'string') : value;
  return typeof text === 'string' && text.trim() ? text.trim() : null;
}

/**
 * The orders the confirm list starts with: the confirmed ones, or every attachable one when none is confirmed yet.
 * Never a cancelled order or one that already has a result sent.
 */
export function preChecked(match: OrderMatch): Set<OrderKey> {
  const open = match.orders.filter(isAttachable);
  const confirmed = open.filter(order => order.confirmed);
  return new Set((confirmed.length ? confirmed : open).map(order => order.orderKey));
}

/** Where the signed report opens in Reporting on the web: the configured Reporting web URL. */
export function signedReportUrl(order: Pick<OrderSummary, 'signedReportId' | 'signedSessionId'>): string | null {
  if (!order.signedReportId || !order.signedSessionId) {
    return null;
  }
  return `${resolveReportingWebUrl()}?session=${encodeURIComponent(order.signedSessionId)}&report=${encodeURIComponent(order.signedReportId)}`;
}

/** One of the signed-in user's signed reports, with the orders on this accession it answered. */
export interface SignedReportLink {
  url: string;
  orders: OrderSummary[];
}

/**
 * The signed-in user's signed reports behind the orders, one entry per distinct report, in the order the
 * orders list them. When different reports answered different orders, each is listed, so none is picked silently.
 */
export function signedReportLinks(orders: readonly OrderSummary[]): SignedReportLink[] {
  const links: SignedReportLink[] = [];
  const byReport = new Map<string, SignedReportLink>();
  for (const order of orders) {
    const url = signedReportUrl(order);
    if (!url || !order.signedReportId) {
      continue;
    }
    const existing = byReport.get(order.signedReportId);
    if (existing) {
      existing.orders.push(order);
      continue;
    }
    const link = { url, orders: [order] };
    byReport.set(order.signedReportId, link);
    links.push(link);
  }
  return links;
}
