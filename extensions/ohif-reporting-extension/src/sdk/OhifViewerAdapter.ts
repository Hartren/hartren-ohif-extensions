/**
 * The OHIF viewer behind the Hartren Reporting SDK's ViewerAdapter contract. Runs in the browser,
 * inside the OHIF viewer. It reads what the OHIF services already know and changes nothing about how
 * the viewer behaves: the study comes from the same place as the Assistant's session key (the
 * address's StudyInstanceUIDs, else the active viewport), measurements from the measurement service,
 * focus uses jumpToMeasurement, capture uses the existing viewport capture (no overlays).
 */
import { captureActiveViewport } from '../reporting/assistant/captureViewport';
import { subscribeToActiveViewportImage } from '../reporting/currentImage';
import { readOhifLaunchContext } from './ohifLaunchContext';
import type {
  AdapterCapabilities,
  CaptureOptions,
  ExternalAiGeometry,
  ImageRef,
  LaunchContext,
  RefinementHook,
  SegRef,
  StudyContext,
  Unsubscribe,
  ViewerAdapter,
  ViewerMeasurement,
} from './viewerAdapterContract';

type Subscription = { unsubscribe: () => void } | (() => void) | undefined;

interface PubSub {
  EVENTS?: Readonly<Record<string, string>>;
  subscribe?(event: string, callback: () => void): Subscription;
}

interface OhifMeasurement {
  uid?: unknown;
  toolName?: unknown;
  label?: unknown;
  referenceStudyUID?: unknown;
  referenceSeriesUID?: unknown;
  SOPInstanceUID?: unknown;
  frameNumber?: unknown;
}

interface OhifInstance {
  StudyInstanceUID?: unknown;
  AccessionNumber?: unknown;
  Modality?: unknown;
  ModalitiesInStudy?: unknown;
  StudyDescription?: unknown;
  BodyPartExamined?: unknown;
  SOPInstanceUID?: unknown;
}

interface OhifDisplaySet {
  displaySetInstanceUID?: unknown;
  StudyInstanceUID?: unknown;
  SeriesInstanceUID?: unknown;
  instances?: OhifInstance[];
  instance?: OhifInstance;
}

interface OhifSegment {
  segmentIndex?: unknown;
  label?: unknown;
  active?: unknown;
  locked?: unknown;
  trackingId?: unknown;
  trackingUniqueIdentifier?: unknown;
  TrackingID?: unknown;
  TrackingUniqueIdentifier?: unknown;
}

interface OhifSegmentation {
  segmentationId?: unknown;
  displaySetInstanceUID?: unknown;
  SeriesInstanceUID?: unknown;
  seriesInstanceUid?: unknown;
  SOPInstanceUID?: unknown;
  sopInstanceUid?: unknown;
  trackingId?: unknown;
  trackingUniqueIdentifier?: unknown;
  TrackingID?: unknown;
  TrackingUniqueIdentifier?: unknown;
  label?: unknown;
  segments?: Record<string, OhifSegment | undefined>;
}

interface OhifSegmentationRepresentation {
  segmentationId?: unknown;
  type?: unknown;
  active?: unknown;
  /** Per-segment representation state, keyed by segment index; OHIF reports each segment's visibility here. */
  segments?: unknown;
}

interface OhifSegmentationService extends PubSub {
  getSegmentations?(): OhifSegmentation[];
  getSegmentation?(segmentationId: string): OhifSegmentation | undefined;
  getSegmentationRepresentations?(viewportId: string): OhifSegmentationRepresentation[];
  addSegmentationRepresentation?(viewportId: string, config: { segmentationId: string; type?: string }): Promise<void> | void;
  removeRepresentationsFromViewport?(viewportId: string, specifier: { segmentationId?: string; type?: string }): void;
  getActiveSegmentation?(viewportId: string): { segmentationId?: unknown } | null | undefined;
  getActiveSegment?(viewportId: string): { segmentIndex?: unknown } | null | undefined;
  setActiveSegmentation?(viewportId: string, segmentationId: string): void;
  setActiveSegment?(segmentationId: string, segmentIndex: number): void;
  setSegmentVisibility?(viewportId: string, segmentationId: string, segmentIndex: number, visible: boolean, type?: string): void;
  getSegmentVisibility?(viewportId: string, segmentationId: string, segmentIndex: number, type?: string): boolean;
  /** OHIF order: alpha, animationLength, then hideOthers (defaults to true, which throws on labelmaps). */
  highlightSegment?(
    segmentationId: string,
    segmentIndex: number,
    viewportId?: string,
    alpha?: number,
    animationLength?: number,
    hideOthers?: boolean,
  ): void;
  jumpToSegmentCenter?(
    segmentationId: string,
    segmentIndex: number,
    viewportId?: string,
    highlightAlpha?: number,
    highlightSegment?: boolean,
  ): void;
}

interface OhifServices {
  measurementService?: PubSub & {
    getMeasurements?(filter?: (m: OhifMeasurement) => boolean): OhifMeasurement[];
    getMeasurement?(uid: string): OhifMeasurement | undefined;
    jumpToMeasurement?(viewportId: string, uid: string): void;
  };
  displaySetService?: PubSub & {
    getActiveDisplaySets?(): OhifDisplaySet[];
    getDisplaySetByUID?(uid: string): OhifDisplaySet | undefined;
  };
  viewportGridService?: PubSub & {
    getState?(): { activeViewportId?: string | null; viewports?: Map<string, { displaySetInstanceUIDs?: string[] }> };
    getActiveViewportId?(): string | null | undefined;
    setDisplaySetsForViewport?(update: ViewportDisplaySetsUpdate): void;
    /** The multi-viewport form, which (unlike setDisplaySetsForViewport) returns the loading promise. */
    setDisplaySetsForViewports?(updates: ViewportDisplaySetsUpdate[]): Promise<void> | void;
  };
  cornerstoneViewportService?: PubSub & {
    getCornerstoneViewport?(viewportId: string): {
      getCurrentImageIdIndex?(): number;
      setImageIdIndex?(index: number): unknown;
      render?(): void;
    } | null | undefined;
  };
  segmentationService?: OhifSegmentationService;
  ohifAssistantService?: { getClientId?(): string };
}

export interface OhifServicesManager {
  services: OhifServices;
}

interface ViewportDisplaySetsUpdate {
  viewportId: string;
  displaySetInstanceUIDs: string[];
  viewportOptions?: { initialImageOptions?: { index: number } };
}

/** What the adapter changed in the viewer for a SEG overlay, so clearOverlay can undo exactly that. */
interface SegOverlayChange {
  readonly segmentationId: string;
  readonly segmentIndex?: number;
  readonly viewportId?: string;
  /** The representation was not attached before and this adapter added it. */
  addedRepresentation: boolean;
  /** The overlay revealed a segment that was hidden on a representation that was already attached. */
  readonly revealedHiddenSegment?: boolean;
  /** Active segmentation of the viewport before the overlay, when it differed. */
  readonly previousActiveSegmentationId?: string;
  /** Active segment before the overlay, when the overlay changed it. */
  readonly previousActiveSegment?: { readonly segmentationId: string; readonly segmentIndex: number };
}

type ActiveOverlayState =
  | ({ readonly kind: 'seg' } & SegOverlayChange)
  | { readonly kind: 'box'; readonly overlay: Extract<ExternalAiGeometry, { kind: 'box' }> }
  | { readonly kind: 'slice-range'; readonly overlay: Extract<ExternalAiGeometry, { kind: 'slice-range' }> };

const UID = /^[0-9]+(\.[0-9]+)*$/;
const isUid = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && UID.test(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

function parseSegmentIndex(candidate: unknown, fallbackKey?: string): number | undefined {
  if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) {
    return candidate;
  }
  if (typeof fallbackKey === 'string' && /^[1-9][0-9]*$/.test(fallbackKey)) {
    return Number(fallbackKey);
  }
  return undefined;
}

function stop(subscription: Subscription): void {
  try {
    if (typeof subscription === 'function') {
      subscription();
    } else {
      subscription?.unsubscribe();
    }
  } catch {
    // The service may already have gone away with the study.
  }
}

function listen(service: PubSub | undefined, names: readonly string[], onChange: () => void): Unsubscribe[] {
  const events = service?.EVENTS ?? {};
  return names
    .filter(name => events[name] && typeof service?.subscribe === 'function')
    .map(name => {
      const subscription = service?.subscribe?.(events[name] as string, onChange);
      return () => stop(subscription);
    });
}

const MEASUREMENT_EVENTS = ['MEASUREMENT_ADDED', 'RAW_MEASUREMENT_ADDED', 'MEASUREMENT_UPDATED', 'MEASUREMENT_REMOVED', 'MEASUREMENTS_CLEARED'] as const;
const STUDY_EVENTS = ['ACTIVE_VIEWPORT_ID_CHANGED', 'GRID_STATE_CHANGED', 'DISPLAY_SETS_ADDED', 'DISPLAY_SETS_CHANGED', 'DISPLAY_SETS_REMOVED'] as const;

export interface OhifViewerAdapterOptions {
  /** The viewer's address, read on every call. Defaults to window.location.href. */
  readonly href?: () => string;
  /** The viewer's window, for hashchange. Defaults to window. */
  readonly window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

export class OhifViewerAdapter implements ViewerAdapter {
  readonly id = 'ohif';
  readonly capabilities: AdapterCapabilities = {
    measurements: true,
    focusMeasurement: true,
    captureImage: true,
    keyImages: false,
    launchContext: true,
    showImage: true,
    showOverlay: true,
    // Interactive refinement is not executed yet: registered hooks are stored for a later milestone.
    refinement: false,
  };
  private readonly servicesManager: OhifServicesManager;
  private readonly href: () => string;
  private readonly win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined;
  private readonly refinementHooks = new Set<RefinementHook>();
  private activeOverlay: ActiveOverlayState | null = null;
  /** Bumped by every showOverlay/clearOverlay so a SEG load that finishes late does not re-apply. */
  private overlayToken = 0;
  /**
   * A representation an outdated SEG load added and left in place for a newer SEG load of the same
   * segmentation that is still running. That newer load takes ownership of removing it.
   */
  private handedOverRepresentation: { token: number; segmentationId: string; viewportId: string } | null = null;
  /** Token of the latest overlay request while that request is a SEG overlay still in flight, otherwise null. */
  private segOverlayInFlight: number | null = null;

  constructor(servicesManager: OhifServicesManager, options: OhifViewerAdapterOptions = {}) {
    this.servicesManager = servicesManager;
    this.href = options.href ?? (() => window.location.href);
    this.win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  }

  private get services(): OhifServices {
    return this.servicesManager.services ?? {};
  }

  getLaunchContext(): LaunchContext | null {
    try {
      return readOhifLaunchContext(this.href());
    } catch {
      return null;
    }
  }

  /** The study the report is for: the Assistant's session key when it is a UID, else the address, else the active viewport. */
  private studyUid(): string | null {
    const fromAssistant = this.services.ohifAssistantService?.getClientId?.();
    if (isUid(fromAssistant)) {
      return fromAssistant;
    }
    const launch = this.getLaunchContext()?.study.studyInstanceUid;
    if (isUid(launch)) {
      return launch;
    }
    const active = this.activeDisplaySet()?.StudyInstanceUID;
    return isUid(active) ? active : null;
  }

  private activeDisplaySet(): OhifDisplaySet | undefined {
    try {
      const grid = this.services.viewportGridService?.getState?.();
      const viewportId = grid?.activeViewportId;
      const uid = viewportId ? grid?.viewports?.get(viewportId)?.displaySetInstanceUIDs?.[0] : undefined;
      return uid ? this.services.displaySetService?.getDisplaySetByUID?.(uid) : undefined;
    } catch {
      return undefined;
    }
  }

  private activeViewportId(): string | undefined {
    const grid = this.services.viewportGridService;
    return text(grid?.getActiveViewportId?.() ?? grid?.getState?.()?.activeViewportId);
  }

  async getStudyContext(): Promise<StudyContext | null> {
    const studyInstanceUid = this.studyUid();
    if (!studyInstanceUid) {
      return null;
    }
    const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
    const set = sets.find(ds => ds?.StudyInstanceUID === studyInstanceUid);
    const instance = set?.instances?.[0] ?? set?.instance;
    const accessionNumber = text(instance?.AccessionNumber) ?? this.getLaunchContext()?.study.accessionNumber;
    const modality = text(instance?.ModalitiesInStudy) ?? text(instance?.Modality);
    const description = text(instance?.StudyDescription);
    const bodyPart = text(instance?.BodyPartExamined);
    return {
      studyInstanceUid,
      ...(accessionNumber ? { accessionNumber } : {}),
      ...(modality ? { modality } : {}),
      ...(description ? { description } : {}),
      ...(bodyPart ? { bodyPart } : {}),
    };
  }

  subscribeStudy(onChange: (study: StudyContext | null) => void): Unsubscribe {
    let last: string | null = this.studyUid();
    const check = () => {
      const now = this.studyUid();
      if (now !== last) {
        last = now;
        void this.getStudyContext().then(onChange);
      }
    };
    const stops = [
      ...listen(this.services.viewportGridService, STUDY_EVENTS, check),
      ...listen(this.services.displaySetService, STUDY_EVENTS, check),
    ];
    this.win?.addEventListener('hashchange', check);
    return () => {
      stops.forEach(fn => fn());
      this.win?.removeEventListener('hashchange', check);
    };
  }

  async getCurrentImage(): Promise<ImageRef | null> {
    try {
      const set = this.activeDisplaySet();
      const viewportId = this.services.viewportGridService?.getState?.()?.activeViewportId;
      const viewport = viewportId ? this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId) : null;
      const index = viewport?.getCurrentImageIdIndex?.() ?? 0;
      const instance = set?.instances?.[index] ?? set?.instance;
      const studyInstanceUid = set?.StudyInstanceUID;
      const seriesInstanceUid = set?.SeriesInstanceUID;
      const sopInstanceUid = instance?.SOPInstanceUID;
      if (!isUid(studyInstanceUid) || !isUid(seriesInstanceUid) || !isUid(sopInstanceUid)) {
        return null;
      }
      return { studyInstanceUid, seriesInstanceUid, sopInstanceUid };
    } catch {
      return null;
    }
  }

  subscribeCurrentImage(onChange: (image: ImageRef | null) => void): Unsubscribe {
    return subscribeToActiveViewportImage(this.servicesManager, () => {
      void this.getCurrentImage().then(onChange);
    });
  }

  async listMeasurements(): Promise<readonly ViewerMeasurement[]> {
    const study = this.studyUid();
    const all = this.services.measurementService?.getMeasurements?.() ?? [];
    return all
      .filter(m => !study || m?.referenceStudyUID === study)
      .map(toViewerMeasurement)
      .filter((m): m is ViewerMeasurement => m !== null);
  }

  subscribeMeasurements(onChange: (measurements: readonly ViewerMeasurement[]) => void): Unsubscribe {
    const stops = listen(this.services.measurementService, MEASUREMENT_EVENTS, () => {
      void this.listMeasurements().then(onChange);
    });
    return () => stops.forEach(fn => fn());
  }

  /**
   * Shows an image in the active viewport: the series' display set, scrolled to the instance (and frame of a multi-frame
   * instance). Used when another app selects a finding over FHIRcast. An image this viewer does not have is ignored.
   */
  showImage(image: Partial<ImageRef>): Promise<void> | void {
    try {
      const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
      const inStudy = (set: OhifDisplaySet) => !image.studyInstanceUid || !isUid(set.StudyInstanceUID) || set.StudyInstanceUID === image.studyInstanceUid;
      const hasInstance = (set: OhifDisplaySet) => !!image.sopInstanceUid && (set.instances ?? []).some(i => i.SOPInstanceUID === image.sopInstanceUid);
      const set =
        sets.find(s => inStudy(s) && image.seriesInstanceUid !== undefined && s.SeriesInstanceUID === image.seriesInstanceUid) ??
        sets.find(s => inStudy(s) && hasInstance(s));
      const uid = text(set?.displaySetInstanceUID);
      if (!set || !uid) {
        return;
      }
      const instances = set.instances ?? [];
      const at = image.sopInstanceUid ? instances.findIndex(i => i.SOPInstanceUID === image.sopInstanceUid) : 0;
      // The series is here but the named instance is not: an image this viewer does not have, ignored.
      if (image.sopInstanceUid && at < 0) {
        return;
      }
      // A single multi-frame instance: the frame is the image index.
      const frameIndex = instances.length <= 1 && image.frame && image.frame > 1 ? image.frame - 1 : 0;
      const index = Math.max(0, at) + frameIndex;
      const grid = this.services.viewportGridService;
      const viewportId = this.activeViewportId();
      if (!viewportId) {
        return;
      }
      const shown = grid?.getState?.()?.viewports?.get(viewportId)?.displaySetInstanceUIDs ?? [];
      const viewport = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
      if (shown.includes(uid) && viewport?.setImageIdIndex) {
        // Cornerstone3D can return a Promise; a rejection is ignored like any other failure here.
        return settle(viewport.setImageIdIndex(index));
      }
      const update: ViewportDisplaySetsUpdate = {
        viewportId,
        displaySetInstanceUIDs: [uid],
        viewportOptions: { initialImageOptions: { index } },
      };
      if (grid?.setDisplaySetsForViewports) {
        return settle(grid.setDisplaySetsForViewports([update]));
      }
      grid?.setDisplaySetsForViewport?.(update);
    } catch {
      // Ignored, as the contract says.
    }
  }

  /**
   * Highlights or renders an external-AI geometry overlay in the active viewport.
   *
   * - `'seg'`: locates the matching loaded segmentation in OHIF's `segmentationService`, activates
   *   and highlights the matching segment, and triggers a viewport render. Missing segmentations are
   *   ignored without throwing. Resolves once the segmentation representation is attached.
   * - `'box'` and `'slice-range'`: accepted cleanly as safe no-op hook points without throwing.
   *
   * A SEG overlay that is already active is cleared first, so its highlight is always undone.
   */
  async showOverlay(overlay: ExternalAiGeometry): Promise<void> {
    const token = ++this.overlayToken;
    this.segOverlayInFlight = overlay.kind === 'seg' ? token : null;
    this.dropHandedOverRepresentation();
    try {
      if (this.activeOverlay?.kind === 'seg') {
        this.restoreSegOverlay(this.activeOverlay);
      }
      this.activeOverlay = null;
      switch (overlay.kind) {
        case 'seg': {
          await this.showSegOverlay(overlay, token);
          return;
        }
        case 'box': {
          this.activeOverlay = { kind: 'box', overlay };
          return;
        }
        case 'slice-range': {
          this.activeOverlay = { kind: 'slice-range', overlay };
          return;
        }
        default: {
          const _exhaustive: never = overlay;
          void _exhaustive;
        }
      }
    } catch {
      // Ignored, as the contract says.
    } finally {
      if (token === this.overlayToken) {
        // This request is the latest and has settled: nothing is loading that could claim a handover.
        this.segOverlayInFlight = null;
        if (this.activeOverlay === null) {
          this.dropUnclaimedHandover(token);
        }
      }
    }
  }

  /** Clears any active external-AI overlay and undoes only what showOverlay changed in the viewer. */
  clearOverlay(): void {
    this.overlayToken++;
    this.segOverlayInFlight = null;
    this.dropHandedOverRepresentation();
    try {
      const active = this.activeOverlay;
      this.activeOverlay = null;
      if (active?.kind === 'seg') {
        this.restoreSegOverlay(active);
      }
    } catch {
      // Ignored, as the contract says.
    }
  }

  /** Drops a handover meant for this SEG load when it ends without showing an overlay. */
  private dropUnclaimedHandover(token: number): void {
    if (token === this.overlayToken && this.handedOverRepresentation?.token === token) {
      this.dropHandedOverRepresentation();
    }
  }

  /** Removes a representation handed to a newer SEG load that was replaced before it claimed it. */
  private dropHandedOverRepresentation(): void {
    const handedOver = this.handedOverRepresentation;
    this.handedOverRepresentation = null;
    if (handedOver) {
      try {
        this.services.segmentationService?.removeRepresentationsFromViewport?.(handedOver.viewportId, {
          segmentationId: handedOver.segmentationId,
        });
      } catch {
        // Ignored, as the contract says.
      }
    }
  }

  private restoreSegOverlay(active: SegOverlayChange): void {
    const segService = this.services.segmentationService;
    const viewportId = active.viewportId;
    if (viewportId && active.addedRepresentation) {
      // The overlay put this representation on the viewport: take only that one off again.
      segService?.removeRepresentationsFromViewport?.(viewportId, { segmentationId: active.segmentationId });
    }
    if (viewportId && !active.addedRepresentation && active.revealedHiddenSegment && active.segmentIndex !== undefined) {
      // The user had hidden this segment before the overlay revealed it: hide it again.
      segService?.setSegmentVisibility?.(viewportId, active.segmentationId, active.segmentIndex, false);
    }
    if (viewportId && active.previousActiveSegmentationId && active.previousActiveSegmentationId !== active.segmentationId) {
      segService?.setActiveSegmentation?.(viewportId, active.previousActiveSegmentationId);
    }
    const previous = active.previousActiveSegment;
    if (previous && (previous.segmentationId !== active.segmentationId || previous.segmentIndex !== active.segmentIndex)) {
      segService?.setActiveSegment?.(previous.segmentationId, previous.segmentIndex);
    }
    const renderViewportId = viewportId ?? this.activeViewportId();
    if (renderViewportId) {
      this.services.cornerstoneViewportService?.getCornerstoneViewport?.(renderViewportId)?.render?.();
    }
  }

  /** Registers an interactive refinement hook and returns an idempotent unsubscribe function. */
  registerRefinementHook(hook: RefinementHook): Unsubscribe {
    this.refinementHooks.add(hook);
    return () => {
      this.refinementHooks.delete(hook);
    };
  }

  /** Returns currently registered refinement hooks (read-only snapshot). */
  getRefinementHooks(): readonly RefinementHook[] {
    return Array.from(this.refinementHooks);
  }

  private async showSegOverlay(overlay: SegRef, token: number): Promise<void> {
    const segService = this.services.segmentationService;
    if (!segService?.getSegmentations) {
      this.dropUnclaimedHandover(token);
      return;
    }
    const match = this.findMatchingSegmentation(segService.getSegmentations() ?? [], overlay);
    if (!match) {
      this.dropUnclaimedHandover(token);
      return;
    }
    const viewportId = this.activeViewportId();
    const previousActiveSegmentationId = viewportId ? this.previousActiveSegmentationId(segService, viewportId) : undefined;
    const previousActiveSegment = viewportId ? this.previousActiveSegment(segService, viewportId) : undefined;
    let addedRepresentation = false;
    if (viewportId && segService.addSegmentationRepresentation) {
      const existing = segService.getSegmentationRepresentations?.(viewportId) ?? [];
      const hasRep = existing.some(rep => text(rep?.segmentationId) === match.segmentationId);
      if (!hasRep) {
        // Wait for the representation: highlighting before it is attached fails.
        const adding = segService.addSegmentationRepresentation(viewportId, { segmentationId: match.segmentationId });
        if (isThenable(adding)) {
          await adding;
        }
        addedRepresentation = true;
      }
    }
    if (token !== this.overlayToken) {
      // Cleared or replaced while the representation was loading: undo the attach and stop.
      if (addedRepresentation && viewportId) {
        const active = this.activeOverlay;
        if (
          active?.kind === 'seg' &&
          active.segmentationId === match.segmentationId &&
          active.viewportId === viewportId
        ) {
          // A newer overlay on the same segmentation found this representation already attached,
          // so it does not own it. Hand the ownership over, and clearOverlay removes it later.
          active.addedRepresentation = true;
        } else if (active === null && this.segOverlayInFlight === this.overlayToken) {
          // A newer SEG overlay is still loading, so it has not recorded itself yet. Leave the
          // representation for it: it keeps it when it shows the same segmentation, and removes
          // it otherwise.
          this.handedOverRepresentation = { token: this.overlayToken, segmentationId: match.segmentationId, viewportId };
        } else {
          segService.removeRepresentationsFromViewport?.(viewportId, { segmentationId: match.segmentationId });
        }
      }
      return;
    }
    const handedOver = this.handedOverRepresentation;
    if (handedOver?.token === token) {
      this.handedOverRepresentation = null;
      if (viewportId && handedOver.segmentationId === match.segmentationId && handedOver.viewportId === viewportId) {
        addedRepresentation = true;
      } else {
        segService.removeRepresentationsFromViewport?.(handedOver.viewportId, {
          segmentationId: handedOver.segmentationId,
        });
      }
    }
    if (viewportId) {
      segService.setActiveSegmentation?.(viewportId, match.segmentationId);
    }
    let revealedHiddenSegment = false;
    if (match.segmentIndex !== undefined) {
      segService.setActiveSegment?.(match.segmentationId, match.segmentIndex);
      if (viewportId) {
        revealedHiddenSegment =
          !addedRepresentation &&
          this.segmentVisibility(segService, viewportId, match.segmentationId, match.segmentIndex) === false;
        segService.setSegmentVisibility?.(viewportId, match.segmentationId, match.segmentIndex, true);
      }
      // Skip the highlight only when the service can tell us the representation is not attached.
      const attached =
        addedRepresentation ||
        !viewportId ||
        !segService.getSegmentationRepresentations ||
        (segService.getSegmentationRepresentations(viewportId) ?? []).some(
          rep => text(rep?.segmentationId) === match.segmentationId,
        );
      if (attached) {
        try {
          if (segService.highlightSegment) {
            // hideOthers must be false: OHIF's labelmap highlight (DICOM SEG) throws otherwise.
            segService.highlightSegment(match.segmentationId, match.segmentIndex, viewportId, 0.9, 750, false);
          } else if (segService.jumpToSegmentCenter) {
            segService.jumpToSegmentCenter(match.segmentationId, match.segmentIndex, viewportId, undefined, true);
          }
        } catch {
          // A failed highlight still leaves the overlay active, so clearOverlay can undo the rest.
        }
      }
    }
    if (viewportId) {
      this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId)?.render?.();
    }
    this.activeOverlay = {
      kind: 'seg',
      segmentationId: match.segmentationId,
      addedRepresentation,
      ...(revealedHiddenSegment ? { revealedHiddenSegment } : {}),
      ...(match.segmentIndex !== undefined ? { segmentIndex: match.segmentIndex } : {}),
      ...(viewportId ? { viewportId } : {}),
      ...(previousActiveSegmentationId && previousActiveSegmentationId !== match.segmentationId
        ? { previousActiveSegmentationId }
        : {}),
      ...(previousActiveSegment ? { previousActiveSegment } : {}),
    };
  }

  /**
   * Visibility of one segment on a viewport, or undefined when the service cannot tell.
   * Uses getSegmentVisibility when the service has it, otherwise the segment's visible flag
   * on the viewport's representation, which OHIF reports.
   */
  private segmentVisibility(
    segService: OhifSegmentationService,
    viewportId: string,
    segmentationId: string,
    segmentIndex: number,
  ): boolean | undefined {
    try {
      if (segService.getSegmentVisibility) {
        const visible = segService.getSegmentVisibility(viewportId, segmentationId, segmentIndex);
        return typeof visible === 'boolean' ? visible : undefined;
      }
      const representation = (segService.getSegmentationRepresentations?.(viewportId) ?? []).find(
        rep => text(rep?.segmentationId) === segmentationId,
      );
      const segments = representation?.segments;
      if (typeof segments !== 'object' || segments === null) {
        return undefined;
      }
      const segment: unknown = Object.entries(segments).find(([key]) => key === String(segmentIndex))?.[1];
      if (typeof segment !== 'object' || segment === null || !('visible' in segment)) {
        return undefined;
      }
      return typeof segment.visible === 'boolean' ? segment.visible : undefined;
    } catch {
      return undefined;
    }
  }

  private previousActiveSegmentationId(segService: OhifSegmentationService, viewportId: string): string | undefined {
    try {
      return text(segService.getActiveSegmentation?.(viewportId)?.segmentationId);
    } catch {
      return undefined;
    }
  }

  private previousActiveSegment(
    segService: OhifSegmentationService,
    viewportId: string,
  ): { segmentationId: string; segmentIndex: number } | undefined {
    try {
      const segmentationId = text(segService.getActiveSegmentation?.(viewportId)?.segmentationId);
      const segmentIndex = segService.getActiveSegment?.(viewportId)?.segmentIndex;
      if (!segmentationId || typeof segmentIndex !== 'number' || !Number.isInteger(segmentIndex)) {
        return undefined;
      }
      return { segmentationId, segmentIndex };
    } catch {
      return undefined;
    }
  }

  private findMatchingSegmentation(
    segmentations: readonly OhifSegmentation[],
    overlay: SegRef,
  ): { segmentationId: string; segmentIndex?: number } | null {
    const targetSeries = text(overlay.seriesInstanceUid);
    const targetSop = text(overlay.sopInstanceUid);
    const targetTrackingUid = text(overlay.trackingUniqueIdentifier);
    const targetTrackingId = text(overlay.trackingId);
    const targetSegmentNumber = parseSegmentIndex(overlay.segmentNumber);

    let trackingFallback: { segmentationId: string; segmentIndex?: number } | null = null;

    for (const seg of segmentations) {
      const segmentationId = text(seg?.segmentationId);
      if (!segmentationId) {
        continue;
      }
      const dsUid = text(seg.displaySetInstanceUID) ?? segmentationId;
      const ds = this.services.displaySetService?.getDisplaySetByUID?.(dsUid);
      const seriesUid = text(seg.SeriesInstanceUID) ?? text(seg.seriesInstanceUid) ?? text(ds?.SeriesInstanceUID);
      const sopUids = collectSopUids(seg, ds);

      const trackedSegmentIndex = findTrackedSegmentIndex(seg, targetTrackingUid, targetTrackingId);
      const segTrackingMatches =
        trackedSegmentIndex !== undefined ||
        (targetTrackingUid !== undefined &&
          (text(seg.trackingUniqueIdentifier) === targetTrackingUid || text(seg.TrackingUniqueIdentifier) === targetTrackingUid)) ||
        (targetTrackingId !== undefined &&
          (text(seg.trackingId) === targetTrackingId || text(seg.TrackingID) === targetTrackingId));

      const seriesMatches = targetSeries !== undefined && (seriesUid === targetSeries || segmentationId === targetSeries);
      // A segmentation whose SOP instance is unknown does not match a named SOP instance.
      const sopMatches = targetSop === undefined || sopUids.includes(targetSop) || segmentationId === targetSop;

      // No segment number and no tracking match: highlight no segment rather than an arbitrary one.
      const resolvedSegmentIndex = targetSegmentNumber ?? trackedSegmentIndex;

      if (seriesMatches && sopMatches) {
        return { segmentationId, ...(resolvedSegmentIndex !== undefined ? { segmentIndex: resolvedSegmentIndex } : {}) };
      }

      if (!trackingFallback && segTrackingMatches && seriesUid === undefined && sopMatches) {
        trackingFallback = { segmentationId, ...(resolvedSegmentIndex !== undefined ? { segmentIndex: resolvedSegmentIndex } : {}) };
      }
    }

    return trackingFallback;
  }

  /** Shows the measurement in the active viewport. An unknown id is ignored. */
  focusMeasurement(measurementId: string): void {
    try {
      const service = this.services.measurementService;
      const viewportId = this.activeViewportId();
      if (!viewportId || !service?.getMeasurement?.(measurementId) || !service.jumpToMeasurement) {
        return;
      }
      service.jumpToMeasurement(viewportId, measurementId);
    } catch {
      // Ignored, as the contract says.
    }
  }

  /**
   * The active viewport's picture (canvas and annotations only, never OHIF's overlays), in options.format
   * (JPEG by default) with its longer side at most options.maxSize pixels.
   */
  async captureImage(options: CaptureOptions = {}): Promise<Blob> {
    const capture = await captureActiveViewport(this.servicesManager, options);
    if (capture.kind !== 'image') {
      throw new Error(capture.kind === 'playing' ? 'A cine is playing: pause it to capture a frame.' : 'There is no picture to capture.');
    }
    const [header, data] = capture.dataUrl.split(',', 2);
    const type = /^data:(image\/(?:jpeg|png));base64$/.exec(header ?? '')?.[1] ?? 'image/jpeg';
    const bytes = Uint8Array.from(atob(data ?? ''), ch => ch.charCodeAt(0));
    return new Blob([bytes], { type });
  }
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return !!value && typeof (value as PromiseLike<unknown>).then === 'function';
}

/** Returns the promise when the viewer gives one (rejection ignored), otherwise nothing, so callers stay synchronous. */
function settle(value: unknown): Promise<void> | void {
  if (isThenable(value)) {
    return Promise.resolve(value).then(
      () => undefined,
      () => undefined,
    );
  }
  return undefined;
}

function collectSopUids(seg: OhifSegmentation, ds: OhifDisplaySet | undefined): string[] {
  const uids: string[] = [];
  for (const raw of [seg.SOPInstanceUID, seg.sopInstanceUid, ds?.instance?.SOPInstanceUID]) {
    const val = text(raw);
    if (val) {
      uids.push(val);
    }
  }
  for (const inst of ds?.instances ?? []) {
    const val = text(inst?.SOPInstanceUID);
    if (val) {
      uids.push(val);
    }
  }
  return uids;
}

function findTrackedSegmentIndex(
  seg: OhifSegmentation,
  targetTrackingUid: string | undefined,
  targetTrackingId: string | undefined,
): number | undefined {
  if (!seg.segments || (targetTrackingUid === undefined && targetTrackingId === undefined)) {
    return undefined;
  }
  for (const [key, segment] of Object.entries(seg.segments)) {
    if (!segment) {
      continue;
    }
    if (
      targetTrackingUid !== undefined &&
      (text(segment.trackingUniqueIdentifier) === targetTrackingUid ||
        text(segment.TrackingUniqueIdentifier) === targetTrackingUid)
    ) {
      return parseSegmentIndex(segment.segmentIndex, key);
    }
    if (
      targetTrackingId !== undefined &&
      (text(segment.trackingId) === targetTrackingId || text(segment.TrackingID) === targetTrackingId)
    ) {
      return parseSegmentIndex(segment.segmentIndex, key);
    }
  }
  return undefined;
}

function toViewerMeasurement(m: OhifMeasurement): ViewerMeasurement | null {
  const id = text(m?.uid);
  const kind = text(m?.toolName);
  const studyInstanceUid = m?.referenceStudyUID;
  const seriesInstanceUid = m?.referenceSeriesUID;
  const sopInstanceUid = m?.SOPInstanceUID;
  if (!id || !kind || !isUid(studyInstanceUid) || !isUid(seriesInstanceUid) || !isUid(sopInstanceUid)) {
    return null;
  }
  const frame = typeof m.frameNumber === 'number' && Number.isInteger(m.frameNumber) ? m.frameNumber : undefined;
  const label = text(m.label);
  return {
    id,
    image: { studyInstanceUid, seriesInstanceUid, sopInstanceUid, ...(frame !== undefined ? { frame } : {}) },
    kind,
    ...(label ? { label } : {}),
  };
}
