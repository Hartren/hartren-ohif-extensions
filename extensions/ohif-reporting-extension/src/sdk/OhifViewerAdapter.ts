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
import type { MeasurementImagePosition, MeasurementImageReference } from '../reporting/measurementDisplay';
import type {
  AdapterCapabilities,
  BoundingBox,
  CaptureOptions,
  ExternalAiGeometry,
  ImageRef,
  LaunchContext,
  RefinementHook,
  RefinementPrompt,
  RefinementRequest,
  RefinementResult,
  SegRef,
  SliceRange,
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
  InstanceNumber?: unknown;
}

interface OhifDisplaySet {
  displaySetInstanceUID?: unknown;
  StudyInstanceUID?: unknown;
  SeriesInstanceUID?: unknown;
  Modality?: unknown;
  FrameOfReferenceUID?: unknown;
  referencedDisplaySetInstanceUID?: unknown;
  instances?: OhifInstance[];
  instance?: OhifInstance;
  load?(options?: { headers?: Record<string, string> }): Promise<void> | void;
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
    setActiveViewportId?(viewportId: string): void;
    setDisplaySetsForViewport?(update: ViewportDisplaySetsUpdate): void;
    /** The multi-viewport form, which (unlike setDisplaySetsForViewport) returns the loading promise. */
    setDisplaySetsForViewports?(updates: ViewportDisplaySetsUpdate[]): Promise<void> | void;
  };
  cornerstoneViewportService?: PubSub & {
    getCornerstoneViewport?(viewportId: string): {
      getCurrentImageIdIndex?(): number;
      setImageIdIndex?(index: number): unknown;
      setVolumes?(...args: unknown[]): unknown;
      jumpToWorld?(world: [number, number, number]): unknown;
      setViewReference?(ref: Record<string, unknown>): unknown;
      getFrameOfReferenceUID?(): string | undefined;
      getImageIds?(): string[];
      render?(): void;
      element?: HTMLElement | null;
      /** Cornerstone3D: world (patient) coordinates to canvas CSS pixels. */
      worldToCanvas?(world: [number, number, number]): ArrayLike<number>;
      getImageData?(): unknown;
      getCanvas?(): HTMLCanvasElement | null | undefined;
      canvas?: HTMLCanvasElement | null;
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

interface BoxOverlayChange {
  readonly kind: 'box';
  readonly overlay: BoundingBox;
  readonly viewportId?: string;
  readonly cleanup?: () => void;
}

interface SliceRangeOverlayChange {
  readonly kind: 'slice-range';
  readonly overlay: SliceRange;
  readonly viewportId?: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly currentIndex: number;
  readonly cleanup?: () => void;
}

type ActiveOverlayState =
  | ({ readonly kind: 'seg' } & SegOverlayChange)
  | BoxOverlayChange
  | SliceRangeOverlayChange;

/** Optional custom overlay renderer for box and slice-range geometry highlights. */
export interface OhifOverlayRenderer {
  showBox?(viewportId: string, box: BoundingBox): (() => void) | void;
  showSliceRange?(
    viewportId: string,
    range: SliceRange,
    resolved: { readonly startIndex: number; readonly endIndex: number; readonly currentIndex: number },
  ): (() => void) | void;
}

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

export interface SegOverlayOptions {
  /** When true (default), preloads and overlays matching SEG segments on study viewports. */
  readonly enabled: boolean;
  /** Filter selecting which segments are shown (default: lesion/nodule/tumor/target segments only). */
  readonly segmentFilter: (segment: OhifSegment) => boolean;
}

const LESION_SEGMENT_KEYWORDS = ['lesion', 'nodule', 'tumor', 'tumour', 'mass', 'target', 'metastasis'];

/** Default segment filter: shows lesion/nodule/tumor/target segments and hides background organs. */
export function isLesionSegment(segment: OhifSegment | null | undefined): boolean {
  if (!segment) return false;
  if (text(segment.trackingUniqueIdentifier) || text(segment.TrackingUniqueIdentifier) || text(segment.trackingId) || text(segment.TrackingID)) {
    return true;
  }
  const label = (text(segment.label) ?? '').toLowerCase();
  if (!label) return false;
  return LESION_SEGMENT_KEYWORDS.some((kw) => label.includes(kw));
}

export interface OhifViewerAdapterOptions {
  /** Optional initial SEG overlay options; also updatable at runtime via setSegOverlayOptions. */
  segOverlay?: Partial<SegOverlayOptions>;
  /** The viewer's address, read on every call. Defaults to window.location.href. */
  readonly href?: () => string;
  /** The viewer's window, for hashchange. Defaults to window. */
  readonly window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** Optional custom renderer for bounding-box and slice-range overlays. */
  readonly overlayRenderer?: OhifOverlayRenderer;
  /**
   * Enables execution of registered refinement hooks (e.g. an Apache-2.0 MedSAM2-compatible provider).
   * Off by default so refinement stays disabled unless explicitly opted in and a provider is registered.
   */
  readonly enableRefinement?: boolean;
}

const AUXILIARY_MODALITIES = new Set(['SR', 'PR', 'KO', 'SEG', 'DOC', 'OT']);

function modalityText(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const items = value
      .map(v => text(v))
      .filter((v): v is string => Boolean(v));
    if (items.length === 0) return undefined;
    const primary = items.find(m => !AUXILIARY_MODALITIES.has(m.toUpperCase()));
    return primary ?? items[0];
  }
  return text(value);
}

export class OhifViewerAdapter implements ViewerAdapter {
  readonly id = 'ohif';
  get capabilities(): AdapterCapabilities {
    return {
      measurements: true,
      focusMeasurement: true,
      captureImage: true,
      keyImages: false,
      launchContext: true,
      showImage: true,
      showOverlay: true,
      refinement: this.refinementEnabled && this.refinementHooks.size > 0,
    };
  }
  private readonly servicesManager: OhifServicesManager;
  private readonly href: () => string;
  private readonly win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined;
  private readonly overlayRenderer: OhifOverlayRenderer | undefined;
  private readonly refinementEnabled: boolean;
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
    this.overlayRenderer = options.overlayRenderer;
    this.refinementEnabled = options.enableRefinement === true;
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
    const modality = modalityText(instance?.ModalitiesInStudy) ?? modalityText(instance?.Modality);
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
    const shown = this.navigateToImage(image);
    return typeof shown === 'boolean' ? undefined : shown.then(() => undefined);
  }

  /**
   * Navigates the active viewport to an image and reports whether the target series (and SOP instance, when named)
   * was found in this viewer and requested on the active viewport. False means nothing was changed.
   */
  /**
   * Finds the open viewport that already displays the target displaySet or study (preferring CT),
   * falling back to the currently active viewport only when no open viewport shows that study.
   */
  /**
   * Selects a viewport for navigation:
   * 1. Keep the currently active viewport if it already shows the target study or display set.
   * 2. Otherwise pick a viewport of the target study, preferring a fused viewport (>1 display sets), then CT.
   * Never switches away from an active fused viewport of the same study.
   */
  private findTargetViewportId(displaySetUid?: string, studyInstanceUid?: string): string | undefined {
    const grid = this.services.viewportGridService;
    const viewports = grid?.getState?.()?.viewports;
    const activeId = this.activeViewportId();
    if (viewports && viewports.size > 0) {
      const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
      const byUid = new Map<string, OhifDisplaySet>();
      for (const s of sets) {
        const u = text(s.displaySetInstanceUID);
        if (u) byUid.set(u, s);
      }
      const resolveDs = (u: string) => byUid.get(u) ?? this.services.displaySetService?.getDisplaySetByUID?.(u);
      const viewportShowsStudy = (uids: readonly string[], studyUid: string) =>
        uids.some((u) => text(resolveDs(u)?.StudyInstanceUID) === studyUid);

      // 1. Keep active viewport if it shows the item's study or display set
      if (activeId && viewports.has(activeId)) {
        const activeUids = viewports.get(activeId)?.displaySetInstanceUIDs ?? [];
        if (
          (displaySetUid && activeUids.includes(displaySetUid)) ||
          (studyInstanceUid && viewportShowsStudy(activeUids, studyInstanceUid))
        ) {
          return activeId;
        }
      }

      // 2. Prefer a fused viewport (>1 displaySetInstanceUIDs) showing the target study or display set
      let fusedMatch: string | undefined;
      let ctMatch: string | undefined;
      let directDsMatch: string | undefined;
      let firstStudyMatch: string | undefined;

      for (const [vpId, vpState] of viewports.entries()) {
        const uids = vpState?.displaySetInstanceUIDs ?? [];
        const hasDs = !!displaySetUid && uids.includes(displaySetUid);
        const hasStudy = !!studyInstanceUid && viewportShowsStudy(uids, studyInstanceUid);
        if (!hasDs && !hasStudy) continue;

        if (uids.length > 1 && !fusedMatch) fusedMatch = vpId;
        if (hasDs && !directDsMatch) directDsMatch = vpId;
        if (!firstStudyMatch) firstStudyMatch = vpId;
        if (!ctMatch && uids.some((u) => text(resolveDs(u)?.Modality)?.toUpperCase() === 'CT')) {
          ctMatch = vpId;
        }
      }

      if (fusedMatch) return fusedMatch;
      if (directDsMatch) return directDsMatch;
      if (ctMatch) return ctMatch;
      if (firstStudyMatch) return firstStudyMatch;
    }
    return activeId;
  }

  private navigateToImage(image: Partial<ImageRef>): boolean | Promise<boolean> {
    try {
      const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
      const inStudy = (set: OhifDisplaySet) => !image.studyInstanceUid || !isUid(set.StudyInstanceUID) || set.StudyInstanceUID === image.studyInstanceUid;
      const hasInstance = (set: OhifDisplaySet) => !!image.sopInstanceUid && (set.instances ?? []).some(i => i.SOPInstanceUID === image.sopInstanceUid);
      const set =
        sets.find(s => inStudy(s) && image.seriesInstanceUid !== undefined && s.SeriesInstanceUID === image.seriesInstanceUid) ??
        sets.find(s => inStudy(s) && hasInstance(s));
      const uid = text(set?.displaySetInstanceUID);
      if (!set || !uid) {
        return false;
      }
      const instances = set.instances ?? [];
      const at = image.sopInstanceUid ? instances.findIndex(i => i.SOPInstanceUID === image.sopInstanceUid) : 0;
      // The series is here but the named instance is not: an image this viewer does not have, ignored.
      if (image.sopInstanceUid && at < 0) {
        return false;
      }
      // A single multi-frame instance: the frame is the image index.
      const frameIndex = instances.length <= 1 && image.frame && image.frame > 1 ? image.frame - 1 : 0;
      const index = Math.max(0, at) + frameIndex;
      const grid = this.services.viewportGridService;
      const targetStudyUid = text(set.StudyInstanceUID) ?? image.studyInstanceUid;
      const viewportId = this.findTargetViewportId(uid, targetStudyUid);
      if (!viewportId) {
        return false;
      }
      const shown = grid?.getState?.()?.viewports?.get(viewportId)?.displaySetInstanceUIDs ?? [];
      const viewport = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
      const targetInstance = instances[Math.max(0, at)] as Record<string, unknown> | undefined;
      const ipp = targetInstance?.ImagePositionPatient;
      const worldPoint: [number, number, number] | undefined =
        Array.isArray(ipp) && ipp.length >= 3 && ipp.every((n) => typeof n === 'number' && Number.isFinite(n))
          ? [ipp[0], ipp[1], ipp[2]]
          : undefined;
      const targetForUid = text(targetInstance?.FrameOfReferenceUID ?? set.FrameOfReferenceUID);
      const viewportForUid = viewport?.getFrameOfReferenceUID?.();
      const frameOfRefCompatible = !targetForUid || !viewportForUid || targetForUid === viewportForUid;

      const isVolumeViewport = typeof viewport?.setVolumes === 'function';
      // 1. Stack viewport in-place slice jump: keep stack viewports on setImageIdIndex and activate target
      if (!isVolumeViewport && shown.includes(uid) && viewport?.setImageIdIndex) {
        if (viewportId !== this.activeViewportId()) {
          grid?.setActiveViewportId?.(viewportId);
        }
        const settled = settle(viewport.setImageIdIndex(index));
        return settled ? settled.then(() => true) : true;
      }
      // 2. Prefer jumpToWorld on volume/fused viewports when frame of reference matches
      if (viewport?.jumpToWorld && worldPoint && frameOfRefCompatible) {
        if (viewportId !== this.activeViewportId()) {
          grid?.setActiveViewportId?.(viewportId);
        }
        const settled = settle(viewport.jumpToWorld(worldPoint));
        viewport.render?.();
        return settled ? settled.then(() => true) : true;
      }
      // 3. Fallback to setViewReference for planar/volume viewports without replacing fused display sets
      if (viewport?.setViewReference && frameOfRefCompatible) {
        if (viewportId !== this.activeViewportId()) {
          grid?.setActiveViewportId?.(viewportId);
        }
        const refImageId = text(targetInstance?.imageId);
        const settled = settle(
          viewport.setViewReference({
            ...(targetForUid ? { FrameOfReferenceUID: targetForUid } : {}),
            ...(refImageId ? { referencedImageId: refImageId } : {}),
            sliceIndex: index,
          }),
        );
        viewport.render?.();
        return settled ? settled.then(() => true) : true;
      }
      // Never replace a fused viewport's display sets by default.
      if (shown.length > 1) {
        return false;
      }
      if (viewportId !== this.activeViewportId()) {
        grid?.setActiveViewportId?.(viewportId);
      }
      const update: ViewportDisplaySetsUpdate = {
        viewportId,
        displaySetInstanceUIDs: [uid],
        viewportOptions: { initialImageOptions: { index } },
      };
      if (grid?.setDisplaySetsForViewports) {
        const settled = settle(grid.setDisplaySetsForViewports([update]));
        return settled ? settled.then(() => true) : true;
      }
      if (grid?.setDisplaySetsForViewport) {
        grid.setDisplaySetsForViewport(update);
        return true;
      }
      return false;
    } catch {
      // Ignored, as the contract says.
      return false;
    }
  }

  /**
   * True when the active viewport shows the overlay's series and, when the viewport reports its current image
   * index, that index is the overlay's SOP instance (and frame of a single multi-frame instance).
   */
  private isBoxTargetDisplayed(overlay: BoundingBox, viewportId: string): boolean {
    try {
      const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
      const set =
        sets.find(s => s.SeriesInstanceUID === overlay.seriesInstanceUid) ??
        sets.find(s => (s.instances ?? []).some(i => i.SOPInstanceUID === overlay.sopInstanceUid));
      const uid = text(set?.displaySetInstanceUID);
      if (!set || !uid) {
        return false;
      }
      const shown = this.services.viewportGridService?.getState?.()?.viewports?.get(viewportId)?.displaySetInstanceUIDs;
      if (shown && !shown.includes(uid)) {
        return false;
      }
      const instances = set.instances ?? [];
      const at = instances.findIndex(i => i.SOPInstanceUID === overlay.sopInstanceUid);
      if (at < 0) {
        return false;
      }
      const frameIndex = instances.length <= 1 && overlay.frameNumber && overlay.frameNumber > 1 ? overlay.frameNumber - 1 : 0;
      const expected = at + frameIndex;
      const current = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId)?.getCurrentImageIdIndex?.();
      return typeof current !== 'number' || current === expected;
    } catch {
      return false;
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
      if (this.activeOverlay) {
        this.restoreActiveOverlay(this.activeOverlay);
      }
      this.activeOverlay = null;
      switch (overlay.kind) {
        case 'seg': {
          await this.showSegOverlay(overlay, token);
          return;
        }
        case 'box': {
          await this.showBoxOverlay(overlay, token);
          return;
        }
        case 'slice-range': {
          await this.showSliceRangeOverlay(overlay, token);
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
      if (active) {
        this.restoreActiveOverlay(active);
      }
    } catch {
      // Ignored, as the contract says.
    }
  }

  /** Drops a handover meant for this SEG load when it ends without showing an overlay. */

  private segOverlayOptions: SegOverlayOptions = {
    enabled: true,
    segmentFilter: isLesionSegment,
  };
  private readonly segOverlayListeners = new Set<(opts: SegOverlayOptions) => void>();
  private readonly preloadedSegs = new Map<string, { segmentationId: string; studyUid: string; frameOfReferenceUid?: string }>();
  private layoutReattachUnsub: Subscription = undefined;

  getSegOverlayOptions(): SegOverlayOptions {
    return { ...this.segOverlayOptions };
  }

  setSegOverlayOptions(next: Partial<SegOverlayOptions>): void {
    this.segOverlayOptions = {
      enabled: next.enabled ?? this.segOverlayOptions.enabled,
      segmentFilter: next.segmentFilter ?? this.segOverlayOptions.segmentFilter,
    };
    for (const listener of this.segOverlayListeners) {
      listener(this.getSegOverlayOptions());
    }
    if (!this.segOverlayOptions.enabled) {
      this.detachPreloadedSegOverlays();
    } else {
      this.reapplyPreloadedSegOverlays();
    }
  }

  onSegOverlayOptionsChanged(listener: (opts: SegOverlayOptions) => void): Unsubscribe {
    this.segOverlayListeners.add(listener);
    return () => {
      this.segOverlayListeners.delete(listener);
    };
  }

  /**
   * Resolves a measurement's typed image reference against the referenced display set's instances
   * in spatial/InstanceNumber order, returning 1-based { index, total } for "Image N of M".
   * Never treats ReferencedFrameNumber as a slice number for multi-instance series.
   */
  resolveImagePosition(ref: MeasurementImageReference | null | undefined): MeasurementImagePosition | null {
    if (!ref || (!ref.seriesUid && !ref.sopUid)) return null;
    const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
    const matchingSet =
      sets.find((s) => (!ref.studyUid || text(s.StudyInstanceUID) === ref.studyUid) && ref.seriesUid && text(s.SeriesInstanceUID) === ref.seriesUid) ??
      sets.find((s) => (!ref.studyUid || text(s.StudyInstanceUID) === ref.studyUid) && ref.sopUid && (s.instances ?? []).some((i) => text(i.SOPInstanceUID) === ref.sopUid));
    if (!matchingSet) return null;
    const instances = matchingSet.instances ?? [];
    if (instances.length === 0) return null;
    // Multi-frame single-instance series: frame is the 1-based position.
    if (instances.length === 1 && typeof ref.frame === 'number' && ref.frame >= 1) {
      const numFrames = Number((instances[0] as Record<string, unknown>)?.NumberOfFrames ?? 0);
      if (Number.isFinite(numFrames) && numFrames >= ref.frame) {
        return { index: Math.floor(ref.frame), total: Math.floor(numFrames) };
      }
    }
    // Reconcile spatial/InstanceNumber order for multi-instance series.
    const sorted = [...instances].sort((a, b) => {
      const ai = Number(a.InstanceNumber);
      const bi = Number(b.InstanceNumber);
      if (Number.isFinite(ai) && Number.isFinite(bi) && ai !== bi) return ai - bi;
      return 0;
    });
    const idx = ref.sopUid ? sorted.findIndex((i) => text(i.SOPInstanceUID) === ref.sopUid) : -1;
    if (idx < 0) return null;
    return { index: idx + 1, total: sorted.length };
  }

  /**
   * Jumps to a current lesion in place and, when matched to a prior lesion, also moves the
   * prior-study viewport to the prior lesion without replacing fused viewports.
   */
  async jumpToComparisonLesion(target: {
    current: Partial<ImageRef>;
    prior?: Partial<ImageRef> | null;
    runWithoutSync?: <T>(fn: () => T) => T;
  }): Promise<{ currentJumped: boolean; priorJumped: boolean }> {
    const run = async () => {
      const currentJumped = await Promise.resolve(this.navigateToImage(target.current));
      let priorJumped = false;
      if (target.prior && (target.prior.studyInstanceUid || target.prior.seriesInstanceUid || target.prior.sopInstanceUid)) {
        // Strictly separate prior study navigation from current study frame of reference.
        priorJumped = await Promise.resolve(this.navigateToImage(target.prior));
      }
      return { currentJumped, priorJumped };
    };
    if (target.runWithoutSync) {
      return target.runWithoutSync(run);
    }
    return runWithSuppressedCrossStudySync(run);
  }

  /**
   * Preloads a lesion SEG display set and overlays only matching lesion segments across
   * every CT, PET, and fused viewport of the same study and frame of reference.
   */
  async preloadAndOverlaySeg(
    segDisplaySet: OhifDisplaySet,
    options?: { headers?: Record<string, string> },
  ): Promise<{ segmentationId: string; attachedViewportIds: string[] } | null> {
    if (!this.segOverlayOptions.enabled) return null;
    const segService = this.services.segmentationService;
    if (!segService) return null;

    if (typeof segDisplaySet.load === 'function') {
      await segDisplaySet.load(options?.headers ? { headers: options.headers } : undefined);
    }

    const segmentationId =
      text(segDisplaySet.displaySetInstanceUID) ??
      text(segDisplaySet.SeriesInstanceUID);
    const studyUid = text(segDisplaySet.StudyInstanceUID);
    if (!segmentationId || !studyUid) return null;
    const frameOfReferenceUid = text(segDisplaySet.FrameOfReferenceUID);

    this.preloadedSegs.set(segmentationId, {
      segmentationId,
      studyUid,
      ...(frameOfReferenceUid ? { frameOfReferenceUid } : {}),
    });

    this.ensureLayoutReattachSubscription();
    const attachedViewportIds = await this.attachSegToStudyViewports(segmentationId, studyUid, frameOfReferenceUid);
    return { segmentationId, attachedViewportIds };
  }

  private ensureLayoutReattachSubscription(): void {
    if (this.layoutReattachUnsub) return;
    const grid = this.services.viewportGridService;
    const layoutEvent = grid?.EVENTS?.LAYOUT_CHANGED ?? grid?.EVENTS?.GRID_STATE_CHANGED;
    if (grid?.subscribe && layoutEvent) {
      this.layoutReattachUnsub = grid.subscribe(layoutEvent, () => {
        this.reapplyPreloadedSegOverlays();
      });
    }
  }

  private reapplyPreloadedSegOverlays(): void {
    if (!this.segOverlayOptions.enabled) {
      this.detachPreloadedSegOverlays();
      return;
    }
    for (const entry of this.preloadedSegs.values()) {
      void this.attachSegToStudyViewports(entry.segmentationId, entry.studyUid, entry.frameOfReferenceUid);
    }
  }

  private detachPreloadedSegOverlays(): void {
    const segService = this.services.segmentationService;
    const grid = this.services.viewportGridService;
    const viewports = grid?.getState?.()?.viewports;
    if (!segService || !viewports) return;
    for (const entry of this.preloadedSegs.values()) {
      for (const [vpId] of viewports.entries()) {
        try {
          segService.removeRepresentationsFromViewport?.(vpId, { segmentationId: entry.segmentationId });
        } catch {
          // Ignored on teardown/detach.
        }
        const vp = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(vpId);
        vp?.render?.();
      }
    }
  }

  /** Detaches one preloaded SEG overlay from every viewport and stops tracking it. */
  removePreloadedSeg(segmentationId: string): void {
    const entry = this.preloadedSegs.get(segmentationId);
    if (!entry) return;
    const segService = this.services.segmentationService;
    const viewports = this.services.viewportGridService?.getState?.()?.viewports;
    if (segService && viewports) {
      for (const [vpId] of viewports.entries()) {
        try {
          segService.removeRepresentationsFromViewport?.(vpId, { segmentationId: entry.segmentationId });
        } catch {
          // Ignored on detach.
        }
        this.services.cornerstoneViewportService?.getCornerstoneViewport?.(vpId)?.render?.();
      }
    }
    this.preloadedSegs.delete(segmentationId);
  }

  /** Detaches all preloaded SEG overlays, clears tracked SEGs, and unsubscribes layout re-attach. */
  clearPreloadedSegs(): void {
    this.detachPreloadedSegOverlays();
    this.preloadedSegs.clear();
    if (this.layoutReattachUnsub) {
      if (typeof this.layoutReattachUnsub === 'function') {
        this.layoutReattachUnsub();
      } else {
        this.layoutReattachUnsub.unsubscribe?.();
      }
      this.layoutReattachUnsub = undefined;
    }
  }

  /** Cleans up all adapter subscriptions and preloaded overlays (report switch or mode exit). */
  dispose(): void {
    this.clearPreloadedSegs();
    void this.clearOverlay();
  }

  private async attachSegToStudyViewports(
    segmentationId: string,
    studyUid: string,
    frameOfReferenceUid?: string,
  ): Promise<string[]> {
    const segService = this.services.segmentationService;
    const grid = this.services.viewportGridService;
    const viewports = grid?.getState?.()?.viewports;
    if (!segService || !viewports) return [];

    const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
    const byUid = new Map<string, OhifDisplaySet>();
    for (const s of sets) {
      const u = text(s.displaySetInstanceUID);
      if (u) byUid.set(u, s);
    }

    const segmentation = segService.getSegmentation?.(segmentationId) ??
      (segService.getSegmentations?.() ?? []).find((s) => text(s.segmentationId) === segmentationId);

    const attached: string[] = [];
    for (const [vpId, vpState] of viewports.entries()) {
      const uids = vpState?.displaySetInstanceUIDs ?? [];
      const matchingStudy = uids.some((u) => {
        const ds = byUid.get(u) ?? this.services.displaySetService?.getDisplaySetByUID?.(u);
        if (!ds || text(ds.StudyInstanceUID) !== studyUid) return false;
        const mod = text(ds.Modality)?.toUpperCase();
        return !mod || mod === 'CT' || mod === 'PT' || mod === 'MR';
      });
      if (!matchingStudy) continue;

      const vp = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(vpId);
      const vpFor = vp?.getFrameOfReferenceUID?.();
      if (frameOfReferenceUid && vpFor && vpFor !== frameOfReferenceUid) continue;

      const existing = segService.getSegmentationRepresentations?.(vpId) ?? [];
      if (!existing.some((rep) => text(rep?.segmentationId) === segmentationId)) {
        const adding = segService.addSegmentationRepresentation?.(vpId, { segmentationId });
        if (isThenable(adding)) await adding;
      }

      // Show only lesion segments matching the configured filter
      if (segmentation?.segments && segService.setSegmentVisibility) {
        for (const [idxKey, seg] of Object.entries(segmentation.segments)) {
          const segIdx = Number(seg?.segmentIndex ?? idxKey);
          if (!Number.isFinite(segIdx) || segIdx < 1) continue;
          const visible = this.segOverlayOptions.enabled && this.segOverlayOptions.segmentFilter(seg ?? {});
          segService.setSegmentVisibility(vpId, segmentationId, segIdx, visible);
        }
      }
      vp?.render?.();
      attached.push(vpId);
    }
    return attached;
  }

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

  /**
   * Invokes registered refinement providers when refinement is config-enabled and at least one
   * provider is registered. Returns the first non-null RefinementResult, or null otherwise.
   */
  async invokeRefinement(
    candidate: Pick<RefinementRequest, 'candidateId' | 'geometry' | 'image'>,
    prompt?: RefinementPrompt,
  ): Promise<RefinementResult | null> {
    if (!this.refinementEnabled || this.refinementHooks.size === 0) {
      return null;
    }
    const request: RefinementRequest = {
      candidateId: candidate.candidateId,
      geometry: candidate.geometry,
      ...(candidate.image ? { image: candidate.image } : {}),
      ...(prompt ? { prompt } : {}),
    };
    for (const hook of Array.from(this.refinementHooks)) {
      try {
        const result = await hook(request);
        if (result !== null && result !== undefined) {
          return result;
        }
      } catch {
        // A failing provider never crashes the viewer or blocks other providers.
      }
    }
    return null;
  }

  private restoreActiveOverlay(active: ActiveOverlayState): void {
    switch (active.kind) {
      case 'seg':
        this.restoreSegOverlay(active);
        return;
      case 'box':
      case 'slice-range': {
        try {
          active.cleanup?.();
        } catch {
          // Ignored.
        }
        const renderViewportId = active.viewportId ?? this.activeViewportId();
        if (renderViewportId) {
          this.services.cornerstoneViewportService?.getCornerstoneViewport?.(renderViewportId)?.render?.();
        }
        return;
      }
      default: {
        const _exhaustive: never = active;
        void _exhaustive;
      }
    }
  }

  private async showBoxOverlay(overlay: BoundingBox, token: number): Promise<void> {
    if (
      !Number.isFinite(overlay.x) ||
      !Number.isFinite(overlay.y) ||
      !Number.isFinite(overlay.width) ||
      !Number.isFinite(overlay.height) ||
      overlay.x < 0 ||
      overlay.y < 0 ||
      overlay.width <= 0 ||
      overlay.height <= 0
    ) {
      return;
    }
    const navigated = await this.navigateToImage({
      seriesInstanceUid: overlay.seriesInstanceUid,
      sopInstanceUid: overlay.sopInstanceUid,
      ...(overlay.frameNumber !== undefined ? { frame: overlay.frameNumber } : {}),
    });
    if (token !== this.overlayToken) {
      return;
    }
    const viewportId = this.activeViewportId();
    // Never draw the box over whatever image happens to be displayed when the target is missing.
    if (!navigated || !viewportId || !this.isBoxTargetDisplayed(overlay, viewportId)) {
      return;
    }
    let cleanup: (() => void) | undefined;
    if (this.overlayRenderer?.showBox) {
      const dispose = this.overlayRenderer.showBox(viewportId, overlay);
      if (typeof dispose === 'function') {
        cleanup = dispose;
      }
    } else {
      const viewport = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
      cleanup = attachDomBoxOverlay(viewport, overlay, () => this.isBoxTargetDisplayed(overlay, viewportId));
    }
    if (viewportId) {
      this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId)?.render?.();
    }
    this.activeOverlay = {
      kind: 'box',
      overlay,
      ...(viewportId ? { viewportId } : {}),
      ...(cleanup ? { cleanup } : {}),
    };
  }

  private async showSliceRangeOverlay(overlay: SliceRange, token: number): Promise<void> {
    if (
      !Number.isInteger(overlay.startInstanceNumber) ||
      !Number.isInteger(overlay.endInstanceNumber) ||
      overlay.startInstanceNumber < 1 ||
      overlay.endInstanceNumber < overlay.startInstanceNumber
    ) {
      return;
    }
    const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
    const set = sets.find(s => s.SeriesInstanceUID === overlay.seriesInstanceUid);
    const uid = text(set?.displaySetInstanceUID);
    const viewportId = this.activeViewportId();
    if (!set || !uid || !viewportId) {
      return;
    }
    const instances = set.instances ?? [];
    const { startIndex, endIndex } = resolveSliceRangeIndices(instances, overlay.startInstanceNumber, overlay.endInstanceNumber);
    const targetIndex = Math.floor((startIndex + endIndex) / 2);

    const grid = this.services.viewportGridService;
    const shown = grid?.getState?.()?.viewports?.get(viewportId)?.displaySetInstanceUIDs ?? [];
    const viewport = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
    if (shown.includes(uid) && viewport?.setImageIdIndex) {
      await settle(viewport.setImageIdIndex(targetIndex));
    } else {
      const update: ViewportDisplaySetsUpdate = {
        viewportId,
        displaySetInstanceUIDs: [uid],
        viewportOptions: { initialImageOptions: { index: targetIndex } },
      };
      if (grid?.setDisplaySetsForViewports) {
        await settle(grid.setDisplaySetsForViewports([update]));
      } else {
        grid?.setDisplaySetsForViewport?.(update);
      }
    }
    if (token !== this.overlayToken) {
      return;
    }

    let cleanup: (() => void) | undefined;
    if (this.overlayRenderer?.showSliceRange) {
      const dispose = this.overlayRenderer.showSliceRange(viewportId, overlay, {
        startIndex,
        endIndex,
        currentIndex: targetIndex,
      });
      if (typeof dispose === 'function') {
        cleanup = dispose;
      }
    } else {
      const currentViewport = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
      cleanup = attachDomSliceRangeOverlay(currentViewport?.element, overlay);
    }
    this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId)?.render?.();
    this.activeOverlay = {
      kind: 'slice-range',
      overlay,
      viewportId,
      startIndex,
      endIndex,
      currentIndex: targetIndex,
      ...(cleanup ? { cleanup } : {}),
    };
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
    const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
    const segDs = sets.find(
      s =>
        (overlay.seriesInstanceUid && text(s.SeriesInstanceUID) === overlay.seriesInstanceUid) ||
        text(s.displaySetInstanceUID) === match.segmentationId,
    );
    const refDisplaySetUid = text((segDs as Record<string, unknown> | undefined)?.referencedDisplaySetInstanceUID);
    const segStudyUid = text(segDs?.StudyInstanceUID);
    const viewportId = this.findTargetViewportId(refDisplaySetUid, segStudyUid);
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

function parseInstanceNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && /^-?[0-9]+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return undefined;
}

function resolveSliceRangeIndices(
  instances: readonly OhifInstance[],
  startInstanceNumber: number,
  endInstanceNumber: number,
): { startIndex: number; endIndex: number } {
  if (instances.length === 0) {
    return { startIndex: 0, endIndex: 0 };
  }
  const matching: number[] = [];
  for (let i = 0; i < instances.length; i++) {
    const num = parseInstanceNumber(instances[i]?.InstanceNumber);
    if (num !== undefined && num >= startInstanceNumber && num <= endInstanceNumber) {
      matching.push(i);
    }
  }
  if (matching.length > 0) {
    return { startIndex: matching[0], endIndex: matching[matching.length - 1] };
  }
  const maxIndex = instances.length - 1;
  const startIndex = Math.max(0, Math.min(maxIndex, startInstanceNumber - 1));
  const endIndex = Math.max(startIndex, Math.min(maxIndex, endInstanceNumber - 1));
  return { startIndex, endIndex };
}

type CornerstoneViewportLike = NonNullable<
  ReturnType<NonNullable<NonNullable<OhifServices['cornerstoneViewportService']>['getCornerstoneViewport']>>
>;

type Point3Tuple = [number, number, number];

const BOX_REPOSITION_EVENTS = [
  'CORNERSTONE_CAMERA_MODIFIED',
  'CAMERA_MODIFIED',
  'CORNERSTONE_IMAGE_RENDERED',
  'IMAGE_RENDERED',
] as const;

function finitePoint(value: ArrayLike<number> | undefined | null): [number, number] | null {
  if (!value || value.length < 2) {
    return null;
  }
  const x = Number(value[0]);
  const y = Number(value[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

/** Maps image pixel coordinates (column, row) of the displayed image to world coordinates. */
function imageToWorldMapper(viewport: CornerstoneViewportLike): ((i: number, j: number) => Point3Tuple | null) | null {
  let data: Record<string, unknown> | undefined;
  try {
    const raw = viewport.getImageData?.();
    data = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
  } catch {
    data = undefined;
  }
  if (!data) {
    return null;
  }
  const nested = data.imageData as { indexToWorld?: unknown } | undefined;
  const indexToWorld =
    typeof data.indexToWorld === 'function'
      ? (data.indexToWorld as (p: Point3Tuple) => ArrayLike<number>)
      : nested && typeof nested.indexToWorld === 'function'
        ? (nested.indexToWorld as (p: Point3Tuple) => ArrayLike<number>)
        : undefined;
  if (indexToWorld) {
    return (i, j) => {
      const w = indexToWorld([i, j, 0]);
      if (!w || w.length < 3) {
        return null;
      }
      const out: Point3Tuple = [Number(w[0]), Number(w[1]), Number(w[2])];
      return out.every(Number.isFinite) ? out : null;
    };
  }
  const origin = data.origin as ArrayLike<number> | undefined;
  const spacing = data.spacing as ArrayLike<number> | undefined;
  const direction = data.direction as ArrayLike<number> | undefined;
  if (!origin || origin.length < 3 || !spacing || spacing.length < 2 || !direction || direction.length < 6) {
    return null;
  }
  const o = [Number(origin[0]), Number(origin[1]), Number(origin[2])];
  const sx = Number(spacing[0]);
  const sy = Number(spacing[1]);
  const dir = Array.from({ length: 6 }, (_, k) => Number(direction[k]));
  if (![...o, sx, sy, ...dir].every(Number.isFinite)) {
    return null;
  }
  return (i, j) => [
    o[0] + i * sx * dir[0] + j * sy * dir[3],
    o[1] + i * sx * dir[1] + j * sy * dir[4],
    o[2] + i * sx * dir[2] + j * sy * dir[5],
  ];
}

/**
 * Projects an image-space box to CSS pixels on the viewport element through Cornerstone's
 * image-to-world and worldToCanvas transforms. Returns null when the viewport has no transform API.
 */
function projectBoxToCanvas(
  viewport: CornerstoneViewportLike,
  element: HTMLElement,
  box: BoundingBox,
): { left: number; top: number; width: number; height: number } | null {
  if (typeof viewport.worldToCanvas !== 'function') {
    return null;
  }
  const toWorld = imageToWorldMapper(viewport);
  if (!toWorld) {
    return null;
  }
  const corners: Array<[number, number]> = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ];
  const projected: Array<[number, number]> = [];
  for (const [i, j] of corners) {
    const world = toWorld(i, j);
    if (!world) {
      return null;
    }
    const canvas = finitePoint(viewport.worldToCanvas(world));
    if (!canvas) {
      return null;
    }
    projected.push(canvas);
  }
  // worldToCanvas yields canvas CSS pixels; offset by the canvas position inside the viewport element.
  let offsetX = 0;
  let offsetY = 0;
  try {
    const canvasEl = viewport.getCanvas?.() ?? viewport.canvas ?? element.querySelector?.('canvas') ?? null;
    if (canvasEl && canvasEl !== (element as unknown) && typeof canvasEl.getBoundingClientRect === 'function') {
      const c = canvasEl.getBoundingClientRect();
      const e = element.getBoundingClientRect();
      offsetX = c.left - e.left - (element.clientLeft || 0);
      offsetY = c.top - e.top - (element.clientTop || 0);
    }
  } catch {
    offsetX = 0;
    offsetY = 0;
  }
  const xs = projected.map(p => p[0] + offsetX);
  const ys = projected.map(p => p[1] + offsetY);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

function attachDomBoxOverlay(
  viewport: CornerstoneViewportLike | null | undefined,
  box: BoundingBox,
  isTargetDisplayed: () => boolean,
): (() => void) | undefined {
  const element = viewport?.element;
  if (!viewport || !element || typeof document === 'undefined') {
    return undefined;
  }
  // Without a coordinate transform the box cannot be placed correctly; draw nothing rather than misaligned pixels.
  if (!projectBoxToCanvas(viewport, element, box)) {
    return undefined;
  }
  const node = document.createElement('div');
  node.setAttribute('data-hartren-overlay', 'box');
  node.style.position = 'absolute';
  node.style.pointerEvents = 'none';
  node.style.border = '2px solid rgb(56, 189, 248)';
  node.style.boxSizing = 'border-box';
  element.appendChild(node);

  const reposition = () => {
    try {
      const rect = isTargetDisplayed() ? projectBoxToCanvas(viewport, element, box) : null;
      if (!rect) {
        node.style.display = 'none';
        return;
      }
      node.style.display = '';
      node.style.left = `${rect.left}px`;
      node.style.top = `${rect.top}px`;
      node.style.width = `${rect.width}px`;
      node.style.height = `${rect.height}px`;
    } catch {
      node.style.display = 'none';
    }
  };
  reposition();

  for (const name of BOX_REPOSITION_EVENTS) {
    element.addEventListener(name, reposition);
  }
  const view = element.ownerDocument?.defaultView;
  view?.addEventListener?.('resize', reposition);
  let observer: { disconnect(): void } | undefined;
  const ResizeObserverCtor = (view as unknown as { ResizeObserver?: new (cb: () => void) => { observe(t: Element): void; disconnect(): void } } | null | undefined)
    ?.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
  if (ResizeObserverCtor) {
    try {
      const ro = new ResizeObserverCtor(reposition);
      ro.observe(element);
      observer = ro;
    } catch {
      observer = undefined;
    }
  }

  return () => {
    for (const name of BOX_REPOSITION_EVENTS) {
      element.removeEventListener(name, reposition);
    }
    view?.removeEventListener?.('resize', reposition);
    observer?.disconnect();
    node.remove();
  };
}

function attachDomSliceRangeOverlay(element: HTMLElement | null | undefined, range: SliceRange): (() => void) | undefined {
  if (!element || typeof document === 'undefined') {
    return undefined;
  }
  const node = document.createElement('div');
  node.setAttribute('data-hartren-overlay', 'slice-range');
  node.style.position = 'absolute';
  node.style.pointerEvents = 'none';
  node.style.top = '8px';
  node.style.right = '8px';
  node.style.padding = '2px 8px';
  node.style.borderRadius = '4px';
  node.style.background = 'rgba(15, 23, 42, 0.75)';
  node.style.color = 'rgb(248, 250, 252)';
  node.style.fontSize = '12px';
  node.textContent = `Slices ${range.startInstanceNumber}–${range.endInstanceNumber}`;
  element.appendChild(node);
  return () => {
    node.remove();
  };
}

const CROSS_STUDY_SYNC_STATE_KEY = Symbol.for('hartren.reporting.crossStudySyncState');

function runWithSuppressedCrossStudySync<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as Record<symbol, { depth: number } | undefined>;
  if (!g[CROSS_STUDY_SYNC_STATE_KEY]) {
    g[CROSS_STUDY_SYNC_STATE_KEY] = { depth: 0 };
  }
  const state = g[CROSS_STUDY_SYNC_STATE_KEY]!;
  state.depth += 1;
  try {
    return Promise.resolve(fn()).finally(() => {
      state.depth = Math.max(0, state.depth - 1);
    });
  } catch (err) {
    state.depth = Math.max(0, state.depth - 1);
    return Promise.reject(err);
  }
}
