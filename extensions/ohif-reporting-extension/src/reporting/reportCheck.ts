import {
  findUnreferencedSyncedMeasurements as findSharedUnreferencedSyncedMeasurements,
  type UnreferencedMeasurement as SharedUnreferencedMeasurement,
} from '@hartren/reporting-ui';
import type { ReportItem } from './types';

export {
  AUTO_CHECK_BEFORE_SIGN_KEY,
  REPORT_CHECK_HEADING,
  UNREFERENCED_MEASUREMENTS_LABEL,
  isReportCheckPayload,
  isReportCheckResultCurrent,
  normalizeReportCheckResult,
  reportCheckItemsFingerprint,
  jumpToCheckSection,
  formatCheckItemsForAssistant,
  REPORT_CHECK_CATEGORIES,
  REPORT_CHECK_CATEGORY_LABELS,
  reportCheckCategoryLabel,
  summarizeReportCheckCategories,
} from '@hartren/reporting-ui';

export type {
  ReportCheckCategory,
  ReportCheckCategoryStatus,
  ReportCheckCategoryEntry,
  ReportCheckCategorySummary,
  ReportCheckSeverity,
  ReportCheckItem,
  ReportCheckResult,
} from '@hartren/reporting-ui';

/** Viewer sign-dialog row. The shared check names the measurement id measurementItemId. */
export interface UnreferencedMeasurement {
  itemId: string;
  label: string;
}

function letterRoot(letterHtml: string | null | undefined): ParentNode | null {
  if (!letterHtml || typeof DOMParser === 'undefined') return null;
  return new DOMParser().parseFromString(letterHtml, 'text/html');
}

/**
 * Viewer glue over the shared Layer 1 check.
 * Only measurements with a stored sourceUid are treated as synced viewer measurements.
 */
export function findUnreferencedSyncedMeasurements(
  items: readonly ReportItem[] | null | undefined,
  letterHtml: string | null | undefined,
  currentStudyUid?: string | null,
): UnreferencedMeasurement[] {
  const result = findSharedUnreferencedSyncedMeasurements(
    items as readonly Record<string, unknown>[] | null | undefined,
    letterRoot(letterHtml),
    currentStudyUid,
  );
  return result.items.map((item: SharedUnreferencedMeasurement) => ({
    itemId: item.measurementItemId,
    label: item.label,
  }));
}
