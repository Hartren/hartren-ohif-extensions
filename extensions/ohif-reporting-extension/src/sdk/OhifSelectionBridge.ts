/**
 * The OHIF side of FHIRcast content sharing (browser): when another app selects a finding or measurement on the
 * shared report (DiagnosticReport-select), show it in the viewer. A measurement made in this viewer is focused by its
 * id; anything else is shown by its image (series, instance, frame). The Report data rows that mirror the selection
 * are passed to highlight, when the host gives one. Like OhifStudyNavigator, this is the thin viewer side: the hub, the
 * selection and the Report data rows come from the Reporting SDK's FhircastContentSync.
 */
import type { ImageRef, Unsubscribe, ViewerAdapter } from './viewerAdapterContract';

/** The part of the SDK's ContentSelection the viewer uses. */
export interface ContentSelectionLike {
  readonly itemIds: readonly string[];
  readonly viewerMeasurementIds: readonly string[];
  readonly images: readonly Partial<ImageRef>[];
}

/** The part of the SDK's FhircastContentSync the viewer uses. */
export interface ContentSelectionSourceLike {
  onSelect(listener: (selection: ContentSelectionLike) => void): Unsubscribe;
}

export interface OhifSelectionBridgeDeps {
  readonly source: ContentSelectionSourceLike;
  readonly adapter: Pick<ViewerAdapter, 'focusMeasurement' | 'showImage'>;
  /** Highlights the Report data rows (for example by scrolling to and marking them). Optional. */
  readonly highlight?: (itemIds: readonly string[]) => void;
}

/** Starts following selections. Returns the stop function. */
export function startOhifSelectionBridge(deps: OhifSelectionBridgeDeps): Unsubscribe {
  return deps.source.onSelect(selection => {
    if (selection.itemIds.length > 0) {
      try {
        deps.highlight?.(selection.itemIds);
      } catch {
        // A highlight failure never stops the viewer from following.
      }
    }
    // Only the first viewer measurement and the first image of a selection are used.
    const own = selection.viewerMeasurementIds[0];
    if (own !== undefined && deps.adapter.focusMeasurement) {
      deps.adapter.focusMeasurement(own);
      return;
    }
    const image = selection.images[0];
    if (image && deps.adapter.showImage) {
      deps.adapter.showImage(image);
    }
  });
}
