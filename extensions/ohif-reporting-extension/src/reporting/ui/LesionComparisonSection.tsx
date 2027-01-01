import React from 'react';
import {
  LesionComparisonRowsTable,
  type MeasurementImagePositionResolver,
} from '@hartren/reporting-ui';
import type {
  PriorComparisonRow,
  PriorLesionLinkRequest,
} from '../priorComparison';

/** Records a reader's prior-link decision; resolves with the updated comparison response. */
export type PriorLinkHandler = (request: PriorLesionLinkRequest) => Promise<unknown>;

export interface LesionComparisonSectionProps {
  rows: readonly PriorComparisonRow[];
  onJump: (row: PriorComparisonRow) => void;
  /** Current report id, sent with link decisions. */
  reportId?: string | null;
  /** Records a link decision (linked, notAMatch, unlink, new). When omitted or locked, read-only. */
  onPriorLink?: PriorLinkHandler;
  /** Called with the link response after a decision is saved, so the rows can be updated. */
  onPriorLinkSaved?: (response: unknown, request: PriorLesionLinkRequest) => void;
  /** True when the report has at least one prior study so "New lesion" is available. */
  hasPriorStudy?: boolean;
  /** Resolves a row's typed image reference to "Image N of M". */
  resolveImagePosition?: MeasurementImagePositionResolver;
  locked?: boolean;
}

/**
 * Prior lesion comparison section in the OHIF viewer Reporting panel.
 * Mounts the shared @hartren/reporting-ui LesionComparisonRowsTable so both surfaces match.
 */
export default function LesionComparisonSection({
  rows,
  onJump,
  reportId,
  onPriorLink,
  onPriorLinkSaved,
  hasPriorStudy = false,
  resolveImagePosition,
  locked = false,
}: LesionComparisonSectionProps) {
  if (rows.length === 0) return null;

  return (
    <section className="rr-group lesion-comparison" data-testid="lesion-comparison" aria-label="Prior lesion comparison">
      <h3 className="rr-group-title">
        Prior lesion comparison <span className="rr-group-hint">Matched by tracking ID</span>
      </h3>
      <LesionComparisonRowsTable
        rows={rows}
        reportId={reportId ?? ''}
        onSelectRow={onJump}
        onPriorLink={onPriorLink}
        onPriorLinkSaved={onPriorLinkSaved}
        hasPriorStudy={hasPriorStudy}
        resolveImagePosition={resolveImagePosition}
        readOnly={locked}
      />
    </section>
  );
}
