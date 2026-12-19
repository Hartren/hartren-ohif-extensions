/**
 * FHIRcast content sharing in the OHIF viewer's Reporting column (browser). While the column follows a hub:
 *
 *   - measurements another app shares on the report the hub has open (DiagnosticReport-update) are added to the
 *     viewer's Report data as Measurement items, marked as from the hub (shown with a From PACS tag), and updated or
 *     removed when the hub changes them. A signed report is never changed.
 *   - a selection another app makes (DiagnosticReport-select) highlights the matching Report data rows and shows the
 *     measurement or its image in the viewer (OhifSelectionBridge).
 *
 * The rules live in the Reporting SDK's FhircastContentSync; this file only connects it to the viewer's
 * ReportingDataService (the open report and its items) and to the viewer adapter.
 */
import { parseItem } from '@hartren/reporting';
import type { ItemsApi, LaunchStudy, NewReportItem, ReportItem as SdkReportItem, ReportItemPatch } from '@hartren/reporting';
import { FhircastContentSync } from '@hartren/reporting/fhircast';
import type { ContentSyncReport, FhircastSession } from '@hartren/reporting/fhircast';
import type { ReportItem } from '../reporting/types';
import { startOhifSelectionBridge } from './OhifSelectionBridge';
import type { Unsubscribe, ViewerAdapter } from './viewerAdapterContract';

/** The part of ReportingDataService content sharing uses. */
export interface ContentSharingHost {
  getReportId(): string | null;
  isLocked(): boolean;
  getItems(): ReportItem[];
  createItem(input: {
    itemType: string;
    itemText: string;
    organ?: string;
    imageId?: string;
    source?: string;
    toolName?: string;
  }): Promise<ReportItem>;
  updateItem(itemID: string, changes: { itemText?: string; itemType?: string; organ?: string }): Promise<ReportItem>;
  deleteItem(itemID: string): Promise<void>;
}

export interface OhifContentSharingDeps {
  readonly session: Pick<FhircastSession, 'onContent' | 'readContent' | 'anchor'>;
  readonly host: ContentSharingHost;
  readonly adapter: Pick<ViewerAdapter, 'focusMeasurement' | 'showImage' | 'getLaunchContext'>;
  /** Highlights Report data rows. Default: the session's own highlighter, whose timers stop with the session. */
  readonly highlight?: (itemIds: readonly string[]) => void;
}

function toSdkItem(item: ReportItem): SdkReportItem {
  const parsed = parseItem(item);
  if (!parsed) {
    throw new Error('The saved item could not be read.');
  }
  return parsed;
}

/** The items API the content sync writes through: the host's own create, update and delete, on the report it has open. */
export function contentItemsFor(host: ContentSharingHost): Pick<ItemsApi, 'create' | 'list' | 'update' | 'delete'> {
  const sameReport = (reportId: string): void => {
    if (host.getReportId() !== reportId) {
      throw new Error('Another report is open.');
    }
  };
  return {
    async create(reportId: string, item: NewReportItem) {
      sameReport(reportId);
      const extra =
        item.itemType === 'Measurement'
          ? { ...(item.imageId ? { imageId: item.imageId } : {}), ...(item.toolName ? { toolName: item.toolName } : {}) }
          : item.itemType === 'Finding'
            ? { organ: item.organ }
            : {};
      const created = await host.createItem({
        itemType: item.itemType,
        itemText: item.itemText,
        ...extra,
        ...(item.source ? { source: item.source } : {}),
      });
      return toSdkItem(created);
    },
    async list(reportId: string) {
      if (host.getReportId() !== reportId) {
        return [];
      }
      return host.getItems().flatMap(item => {
        const parsed = parseItem(item);
        return parsed ? [parsed] : [];
      });
    },
    async update(reportId: string, itemId: string, changes: ReportItemPatch) {
      sameReport(reportId);
      const updated = await host.updateItem(itemId, {
        ...(changes.itemText !== undefined ? { itemText: changes.itemText } : {}),
        ...(changes.itemType !== undefined ? { itemType: changes.itemType } : {}),
        ...(changes.organ !== undefined ? { organ: changes.organ } : {}),
      });
      return toSdkItem(updated);
    },
    async delete(reportId: string, itemId: string) {
      sameReport(reportId);
      await host.deleteItem(itemId);
    },
  };
}

/** The open report for the content sync: the host's report, signed when locked, for the viewer's study when known. */
export function openReportFor(host: ContentSharingHost, adapter: Pick<ViewerAdapter, 'getLaunchContext'>): ContentSyncReport | null {
  const reportId = host.getReportId();
  if (!reportId) {
    return null;
  }
  let study: LaunchStudy | null = null;
  try {
    study = adapter.getLaunchContext?.()?.study ?? null;
  } catch {
    study = null;
  }
  return { reportId, signed: host.isLocked(), study };
}

/** How long a highlighted row stays marked. */
export const HIGHLIGHT_MS = 4000;

export interface ReportRowHighlighter {
  highlight(itemIds: readonly string[], root?: ParentNode): void;
  clear(): void;
}

/** Creates an isolated row highlighter whose timers are scoped to a single caller or session. */
export function createReportRowHighlighter(): ReportRowHighlighter {
  const timers = new Map<ReturnType<typeof setTimeout>, HTMLElement>();
  return {
    highlight(itemIds: readonly string[], root: ParentNode = document): void {
      const wanted = new Set(itemIds);
      const rows = Array.from(root.querySelectorAll('[data-item-id]')).filter(
        (row): row is HTMLElement => row instanceof HTMLElement && wanted.has(row.getAttribute('data-item-id') ?? '')
      );
      rows[0]?.scrollIntoView?.({ block: 'nearest' });
      for (const row of rows) {
        row.classList.add('rr-item--selected');
        const timer = setTimeout(() => {
          row.classList.remove('rr-item--selected');
          timers.delete(timer);
        }, HIGHLIGHT_MS);
        timers.set(timer, row);
      }
    },
    clear(): void {
      for (const [timer, row] of timers) {
        clearTimeout(timer);
        row.classList.remove('rr-item--selected');
      }
      timers.clear();
    },
  };
}

const defaultHighlighter = createReportRowHighlighter();

/** Clears the pending highlight timers and unmarks the rows they would have unmarked. */
export function clearReportRowHighlights(): void {
  defaultHighlighter.clear();
}

/** Scrolls to the first Report data row with one of the ids and marks the rows for a few seconds. */
export function highlightReportRows(itemIds: readonly string[], root: ParentNode = document): void {
  defaultHighlighter.highlight(itemIds, root);
}

/** Starts content sharing for the followed hub session. Returns the stop function. */
export function startOhifContentSharing(deps: OhifContentSharingDeps): Unsubscribe {
  const content = new FhircastContentSync({
    session: deps.session,
    items: contentItemsFor(deps.host),
    report: () => openReportFor(deps.host, deps.adapter),
  });
  const sessionHighlighter = deps.highlight ? null : createReportRowHighlighter();
  const stopContent = content.start();
  const stopBridge = startOhifSelectionBridge({
    source: content,
    adapter: deps.adapter,
    highlight: deps.highlight ?? (ids => sessionHighlighter?.highlight(ids)),
  });
  return () => {
    stopBridge();
    stopContent();
    sessionHighlighter?.clear();
  };
}
