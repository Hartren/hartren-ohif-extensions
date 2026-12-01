import { KeyboardEvent, useEffect, useState } from 'react';
import { REPORTING_EVENTS } from '../reporting/service/events';

/*
 * Report data items are written to the backend one request at a time (create or update on Enter,
 * the check or leaving the box; delete on the bin). The data service counts the requests in flight;
 * this hook turns that into what the column shows: a progress bar while any write runs, and a spinner in the "add item"
 * row while a new item is being created.
 */

export interface ReportItemBusy {
  /** A new item is being created: the "add item" row shows a spinner and ignores Enter. */
  isCreating: boolean;
  /** Any item write (create, update, delete) is in flight: the content shows a progress bar. */
  isBusy: boolean;
}

const IDLE = { creating: false, writing: false };

export function useReportItemBusy(service: any): ReportItemBusy {
  const [busy, setBusy] = useState<{ creating: boolean; writing: boolean }>(() => service?.getBusy?.() ?? IDLE);

  useEffect(() => {
    if (!service) {
      setBusy(IDLE);
      return undefined;
    }
    setBusy(service.getBusy());
    const { unsubscribe } = service.subscribe(REPORTING_EVENTS.BUSY_CHANGED, (next: typeof IDLE) => setBusy(next));
    return unsubscribe;
  }, [service]);

  return { isCreating: busy.creating, isBusy: busy.writing };
}

/**
 * Capture-phase key handler for the content area. While an "add item" box is saving its own text,
 * Enter in it is swallowed so the same text cannot be submitted twice. A create run by someone else
 * (the assistant adding a dictated finding) does not block it: Enter in a box that is not saving
 * always reaches the box, which saves (the box itself also writes once per text).
 */
export function blockEnterWhileCreating(isCreating: boolean) {
  return (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (
      isCreating &&
      event.key === 'Enter' &&
      target.matches?.('textarea.rr-new-item-input') &&
      target.closest?.('.rr-add-row[aria-busy="true"]')
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}
