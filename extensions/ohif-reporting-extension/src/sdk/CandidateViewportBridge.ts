/**
 * Bridges Reporting candidate navigation and overlay events to a ViewerAdapter.
 *
 * When a clinician selects or jumps to an external-AI / DICOM SR candidate in Reporting,
 * `onJump` navigates to the candidate's image (when present) and highlights its geometry overlay
 * (when present and supported by the adapter). `onOverlay` toggles or clears the overlay independently.
 */
import type { ExternalAiGeometry, ImageRef, RefinementPrompt, RefinementRequest, RefinementResult, ViewerAdapter } from './viewerAdapterContract';

/** Minimal candidate shape required to navigate to an image and display an overlay in the viewer. */
export interface CandidateViewportTarget {
  readonly image?: Partial<ImageRef>;
  readonly geometry?: ExternalAiGeometry | null;
}

export interface CandidateImageReference {
  readonly studyUid?: string;
  readonly seriesUid?: string;
  readonly sopUid?: string;
  readonly frame?: number;
}

export interface CandidateImagePosition {
  readonly index: number;
  readonly total: number;
}

export interface ComparisonLesionJumpTarget {
  readonly current: Partial<ImageRef>;
  readonly currentGeometry?: ExternalAiGeometry | null;
  readonly prior?: Partial<ImageRef> | null;
  readonly runWithoutSync?: <T>(fn: () => T) => T;
}

export type CandidateViewportAdapter = Pick<ViewerAdapter, 'showImage' | 'showOverlay' | 'clearOverlay' | 'invokeRefinement'> & {
  readonly capabilities?: Partial<Pick<ViewerAdapter['capabilities'], 'showImage' | 'showOverlay' | 'refinement'>>;
  resolveImagePosition?(ref: CandidateImageReference | null | undefined): CandidateImagePosition | null;
  jumpToComparisonLesion?(target: {
    current: Partial<ImageRef>;
    prior?: Partial<ImageRef> | null;
    runWithoutSync?: <T>(fn: () => T) => T;
  }): Promise<{ currentJumped: boolean; priorJumped: boolean }>;
  preloadAndOverlaySeg?(
    segDisplaySet: Record<string, unknown>,
    options?: { headers?: Record<string, string> },
  ): Promise<{ segmentationId: string; attachedViewportIds: string[] } | null>;
  clearPreloadedSegs?(): void;
  removePreloadedSeg?(segmentationId: string): void;
  dispose?(): void;
};

export class CandidateViewportBridge {
  private readonly adapter: CandidateViewportAdapter;

  constructor(adapter: CandidateViewportAdapter) {
    this.adapter = adapter;
  }

  /**
   * Navigates to the candidate image (when present) and highlights its geometry overlay (when supported).
   * The overlay is applied only after the image navigation has finished, so a series that is still
   * loading is not highlighted too early. Resolves when both steps are done; failures are swallowed.
   */
  async onJump(candidate: CandidateViewportTarget): Promise<void> {
    if (candidate.image && this.canShowImage()) {
      try {
        await this.adapter.showImage?.(candidate.image);
      } catch {
        // Navigation failure never prevents overlay highlight or crashes the UI.
      }
    }
    if (candidate.geometry && this.canShowOverlay()) {
      try {
        await this.adapter.showOverlay?.(candidate.geometry);
      } catch {
        // Overlay failure is swallowed so candidate interaction stays resilient.
      }
    }
  }

  /** Highlights the candidate's geometry overlay, or clears the active overlay when absent. */
  onOverlay(candidate: CandidateViewportTarget | null | undefined): void {
    if (!candidate?.geometry) {
      if (this.canClearOverlay()) {
        try {
          void Promise.resolve(this.adapter.clearOverlay?.()).catch(() => {});
        } catch {
          // Ignored.
        }
      }
      return;
    }
    if (this.canShowOverlay()) {
      try {
        void Promise.resolve(this.adapter.showOverlay?.(candidate.geometry)).catch(() => {});
      } catch {
        // Ignored.
      }
    }
  }

  /** Resolves a measurement's image reference to a 1-based { index, total } position for "Image N of M". */
  resolveImagePosition(ref: CandidateImageReference | null | undefined): CandidateImagePosition | null {
    if (typeof this.adapter.resolveImagePosition !== 'function') {
      return null;
    }
    try {
      return this.adapter.resolveImagePosition(ref) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Jumps to a current lesion in place and, when matched to a prior lesion, also moves the
   * prior-study viewport without replacing fused viewports or fighting cross-study scroll sync.
   */
  async jumpToComparisonLesion(target: ComparisonLesionJumpTarget): Promise<{ currentJumped: boolean; priorJumped: boolean }> {
    if (typeof this.adapter.jumpToComparisonLesion === 'function') {
      let result = { currentJumped: false, priorJumped: false };
      try {
        result = await this.adapter.jumpToComparisonLesion({
          current: target.current,
          prior: target.prior,
          runWithoutSync: target.runWithoutSync,
        });
      } catch {
        // Navigation failure never crashes the UI.
      }
      if (target.currentGeometry && this.canShowOverlay()) {
        try {
          await this.adapter.showOverlay?.(target.currentGeometry);
        } catch {
          // Overlay failure is swallowed.
        }
      }
      return result;
    }
    await this.onJump({ image: target.current, geometry: target.currentGeometry });
    return { currentJumped: Boolean(target.current), priorJumped: false };
  }

  /** Preloads a lesion SEG display set across matching study viewports when supported. */
  async preloadAndOverlaySeg(
    segDisplaySet: Record<string, unknown>,
    options?: { headers?: Record<string, string> },
  ): Promise<{ segmentationId: string; attachedViewportIds: string[] } | null> {
    if (typeof this.adapter.preloadAndOverlaySeg !== 'function') {
      return null;
    }
    try {
      return await this.adapter.preloadAndOverlaySeg(segDisplaySet, options);
    } catch {
      return null;
    }
  }

  /** Detaches one preloaded SEG overlay that is no longer referenced by the open report. */
  removePreloadedSeg(segmentationId: string): void {
    try {
      this.adapter.removePreloadedSeg?.(segmentationId);
    } catch {
      // Ignored.
    }
  }

  /** Clears preloaded SEG overlays and layout re-attach subscriptions when supported. */
  clearPreloadedSegs(): void {
    try {
      this.adapter.clearPreloadedSegs?.();
    } catch {
      // Ignored.
    }
  }

  /** Clears any active candidate overlay in the viewer. */
  clear(): void {
    this.onOverlay(null);
  }

  /** Cleans up overlays, preloaded SEGs, and adapter subscriptions on teardown. */
  dispose(): void {
    this.clear();
    try {
      this.adapter.dispose?.();
    } catch {
      // Ignored.
    }
  }

  /**
   * Invokes registered refinement providers when refinement is enabled on the adapter.
   * When refinement returns updated geometry, refreshes the active overlay automatically.
   */
  async onRefine(
    candidate: Pick<RefinementRequest, 'candidateId' | 'geometry' | 'image'>,
    prompt?: RefinementPrompt,
  ): Promise<RefinementResult | null> {
    if (!this.canRefine()) {
      return null;
    }
    try {
      const result = await this.adapter.invokeRefinement?.(candidate, prompt);
      if (result?.geometry && this.canShowOverlay()) {
        await this.adapter.showOverlay?.(result.geometry);
      }
      return result ?? null;
    } catch {
      return null;
    }
  }

  private canShowImage(): boolean {
    return typeof this.adapter.showImage === 'function' && this.adapter.capabilities?.showImage !== false;
  }

  private canShowOverlay(): boolean {
    return typeof this.adapter.showOverlay === 'function' && this.adapter.capabilities?.showOverlay !== false;
  }

  private canClearOverlay(): boolean {
    return typeof this.adapter.clearOverlay === 'function' && this.adapter.capabilities?.showOverlay !== false;
  }

  private canRefine(): boolean {
    return typeof this.adapter.invokeRefinement === 'function' && this.adapter.capabilities?.refinement === true;
  }
}
