/**
 * Draws locked, visible Cornerstone Length annotations from DICOM SR SCOORD POLYLINE axes
 * (`srGeometry`) directly in Cornerstone annotation state (per FrameOfReferenceUID, without
 * an element) so they render on CT, PET, and fused axial viewports without routing through
 * OHIF's measurementService (avoiding tracking prompts and duplicate report rows).
 *
 * SDK option lifecycle: overlay options are settable at init and updatable at runtime via
 * `setOptions` / `getOptions` with a documented `options:changed` event.
 */
import type { SrGeometry } from '@hartren/reporting-ui';

export type Point3 = [number, number, number];

export interface SrAxisOverlayOptions {
  /** When true (default), draws locked Length annotations for loaded SR measurements. */
  readonly enabled: boolean;
}

export interface SrAxisItemInput {
  readonly itemId: string;
  readonly srKey?: string;
  readonly sopInstanceUid?: string;
  readonly seriesInstanceUid?: string;
  readonly studyInstanceUid?: string;
  readonly frame?: number;
  readonly label?: string;
  readonly srGeometry?: SrGeometry;
}

export interface ResolvedImageContext {
  readonly imageId: string;
  readonly frameOfReferenceUID: string;
  readonly viewPlaneNormal?: Point3;
  readonly viewUp?: Point3;
}

export interface CornerstoneAnnotationApi {
  readonly addAnnotation: (annotation: Record<string, unknown>, element?: HTMLElement) => string | void;
  readonly removeAnnotation: (annotationUID: string) => void;
  readonly getAnnotation?: (annotationUID: string) => Record<string, unknown> | undefined;
  readonly setAnnotationLocked?: (annotationUID: string, locked: boolean) => void;
  readonly imageToWorldCoords: (imageId: string, canvasPos: [number, number]) => Point3 | undefined;
  readonly renderAllViewports?: () => void;
  /** False while the underlying Cornerstone annotation API is not loaded yet. Omit when always available. */
  readonly isAvailable?: () => boolean;
}

export interface SrAxisSyncResult {
  readonly addedIds: readonly string[];
  readonly pendingItemIds: readonly string[];
  readonly errors: readonly { readonly itemId: string; readonly message: string }[];
}

export type SrAxisEventMap = {
  'options:changed': SrAxisOverlayOptions;
  'error': { readonly itemId: string; readonly message: string };
};

export type SrAxisEventName = keyof SrAxisEventMap;

const DEFAULT_NORMAL: Point3 = [0, 0, 1];
const DEFAULT_VIEW_UP: Point3 = [0, -1, 0];

/** Builds deterministic stable annotation UIDs per SR document, measurement item, and axis index. */
export function buildSrAxisAnnotationUid(srKey: string, itemId: string, axisIndex: number): string {
  return `hartren-sr-axis:${srKey || 'sr'}:${itemId}:${axisIndex}`;
}

/** Extracts 2-point polyline segments (in image [col, row] coordinates) from SrGeometry. */
export function extractAxisSegmentsFromSrGeometry(geometry: SrGeometry | undefined): Array<[[number, number], [number, number]]> {
  if (!geometry) return [];
  const raw = geometry as unknown as Record<string, unknown>;
  const segments: Array<[[number, number], [number, number]]> = [];

  const pushPoints = (pts: unknown) => {
    if (!Array.isArray(pts)) return;
    // Flat [c1, r1, c2, r2] array (DICOM GraphicData)
    if (pts.length >= 4 && typeof pts[0] === 'number' && typeof pts[1] === 'number' && typeof pts[2] === 'number' && typeof pts[3] === 'number') {
      segments.push([[pts[0], pts[1]], [pts[2], pts[3]]]);
      return;
    }
    // Array of [col, row] tuples
    if (pts.length >= 2 && Array.isArray(pts[0]) && Array.isArray(pts[1])) {
      const p0 = pts[0];
      const p1 = pts[1];
      if (typeof p0[0] === 'number' && typeof p0[1] === 'number' && typeof p1[0] === 'number' && typeof p1[1] === 'number') {
        segments.push([[p0[0], p0[1]], [p1[0], p1[1]]]);
      }
    }
  };

  if (Array.isArray(raw.points)) {
    pushPoints(raw.points);
  }
  if (Array.isArray(raw.graphicData)) {
    pushPoints(raw.graphicData);
  }
  if (Array.isArray(raw.axes)) {
    for (const axis of raw.axes) {
      if (axis && typeof axis === 'object') {
        const a = axis as Record<string, unknown>;
        pushPoints(a.points ?? a.graphicData);
      }
    }
  }
  return segments;
}

export class SrAxisAnnotationManager {
  private options: SrAxisOverlayOptions;
  private readonly api: CornerstoneAnnotationApi;
  private readonly resolveImage: (item: SrAxisItemInput) => ResolvedImageContext | null;
  private readonly uidsByItem = new Map<string, string[]>();
  private readonly itemsBySr = new Map<string, Set<string>>();
  private readonly pendingItems = new Map<string, SrAxisItemInput>();
  private readonly listeners: { [K in SrAxisEventName]: Set<(payload: SrAxisEventMap[K]) => void> } = {
    'options:changed': new Set(),
    error: new Set(),
  };

  constructor(
    api: CornerstoneAnnotationApi,
    resolveImage: (item: SrAxisItemInput) => ResolvedImageContext | null,
    initialOptions: Partial<SrAxisOverlayOptions> = {},
  ) {
    this.api = api;
    this.resolveImage = resolveImage;
    this.options = { enabled: initialOptions.enabled ?? true };
  }

  on<K extends SrAxisEventName>(event: K, listener: (payload: SrAxisEventMap[K]) => void): () => void {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  private emit<K extends SrAxisEventName>(event: K, payload: SrAxisEventMap[K]): void {
    for (const listener of this.listeners[event]) {
      listener(payload);
    }
  }

  getOptions(): SrAxisOverlayOptions {
    return { ...this.options };
  }

  setOptions(next: Partial<SrAxisOverlayOptions>): void {
    const enabled = next.enabled ?? this.options.enabled;
    if (enabled === this.options.enabled) return;
    this.options = { enabled };
    if (!enabled) {
      this.removeAllActiveAnnotations();
    } else {
      this.retryPending();
    }
    this.emit('options:changed', this.getOptions());
  }

  /**
   * Draws locked Cornerstone Length annotations for SR measurement items.
   * Items whose referenced CT image is not yet loaded are queued for `retryPending()`.
   */
  syncItems(items: readonly SrAxisItemInput[]): SrAxisSyncResult {
    const addedIds: string[] = [];
    const pendingItemIds: string[] = [];
    const errors: Array<{ readonly itemId: string; readonly message: string }> = [];

    for (const item of items) {
      const segments = extractAxisSegmentsFromSrGeometry(item.srGeometry);
      if (segments.length === 0) continue;

      if (!this.options.enabled) {
        this.pendingItems.set(item.itemId, item);
        pendingItemIds.push(item.itemId);
        continue;
      }

      if (this.api.isAvailable && !this.api.isAvailable()) {
        // Cornerstone is not loaded yet: keep the item queued so retryPending() draws it later.
        this.pendingItems.set(item.itemId, item);
        pendingItemIds.push(item.itemId);
        continue;
      }

      const imgCtx = this.resolveImage(item);
      if (!imgCtx) {
        this.pendingItems.set(item.itemId, item);
        pendingItemIds.push(item.itemId);
        const message = `Referenced CT image is not loaded yet for measurement ${item.itemId}.`;
        errors.push({ itemId: item.itemId, message });
        this.emit('error', { itemId: item.itemId, message });
        continue;
      }

      this.pendingItems.delete(item.itemId);
      const srKey = item.srKey || 'sr';
      const itemUids: string[] = [];

      segments.forEach((seg, idx) => {
        const uid = buildSrAxisAnnotationUid(srKey, item.itemId, idx);
        if (this.api.getAnnotation?.(uid)) {
          itemUids.push(uid);
          return;
        }
        const p1 = this.api.imageToWorldCoords(imgCtx.imageId, seg[0]);
        const p2 = this.api.imageToWorldCoords(imgCtx.imageId, seg[1]);
        if (!p1 || !p2) {
          const message = `Could not map SR axis coordinates to 3D world space for measurement ${item.itemId}.`;
          errors.push({ itemId: item.itemId, message });
          this.emit('error', { itemId: item.itemId, message });
          return;
        }

        const annotation: Record<string, unknown> = {
          annotationUID: uid,
          highlighted: false,
          invalidated: false,
          isLocked: true,
          isVisible: true,
          metadata: {
            toolName: 'Length',
            referencedImageId: imgCtx.imageId,
            FrameOfReferenceUID: imgCtx.frameOfReferenceUID,
            viewPlaneNormal: imgCtx.viewPlaneNormal ?? DEFAULT_NORMAL,
            viewUp: imgCtx.viewUp ?? DEFAULT_VIEW_UP,
          },
          data: {
            label: item.label ?? '',
            handles: {
              points: [p1, p2],
              activeHandleIndex: null,
              textBox: { hasMoved: false },
            },
            cachedStats: {},
          },
        };

        // Add WITHOUT an element so Cornerstone stores it by FrameOfReferenceUID
        // and renders it across CT, PET, and fused axial viewports.
        this.api.addAnnotation(annotation);
        this.api.setAnnotationLocked?.(uid, true);
        itemUids.push(uid);
        addedIds.push(uid);
      });

      if (itemUids.length > 0) {
        this.uidsByItem.set(item.itemId, itemUids);
        const set = this.itemsBySr.get(srKey) ?? new Set<string>();
        set.add(item.itemId);
        this.itemsBySr.set(srKey, set);
      }
    }

    if (addedIds.length > 0) {
      this.api.renderAllViewports?.();
    }

    return { addedIds, pendingItemIds, errors };
  }

  /**
   * Reconciles active SR measurement items with drawn annotations:
   * removes annotations for items that were rejected, deleted, or belong to a previous report,
   * and draws any new or pending items.
   */
  reconcileItems(items: readonly SrAxisItemInput[]): SrAxisSyncResult {
    const activeIds = new Set(items.map((item) => item.itemId));
    for (const existingId of Array.from(this.uidsByItem.keys())) {
      if (!activeIds.has(existingId)) {
        this.removeForItem(existingId);
      }
    }
    for (const pendingId of Array.from(this.pendingItems.keys())) {
      if (!activeIds.has(pendingId)) {
        this.pendingItems.delete(pendingId);
      }
    }
    const toSync = items.filter((item) => !this.uidsByItem.has(item.itemId));
    if (toSync.length === 0) {
      return { addedIds: [], pendingItemIds: Array.from(this.pendingItems.keys()), errors: [] };
    }
    return this.syncItems(toSync);
  }

  /** Retries drawing any queued items once display sets finish loading. */
  retryPending(): SrAxisSyncResult {
    if (this.pendingItems.size === 0 || !this.options.enabled) {
      return { addedIds: [], pendingItemIds: Array.from(this.pendingItems.keys()), errors: [] };
    }
    const items = Array.from(this.pendingItems.values());
    return this.syncItems(items);
  }

  /** Removes annotations for one rejected or deleted measurement item. */
  removeForItem(itemId: string): void {
    this.pendingItems.delete(itemId);
    const uids = this.uidsByItem.get(itemId);
    if (!uids) return;
    for (const uid of uids) {
      this.api.removeAnnotation(uid);
    }
    this.uidsByItem.delete(itemId);
    for (const [, set] of this.itemsBySr) {
      set.delete(itemId);
    }
    this.api.renderAllViewports?.();
  }

  /** Removes all annotations belonging to one DICOM SR document. */
  removeForSr(srKey: string): void {
    const items = this.itemsBySr.get(srKey);
    if (!items) return;
    for (const itemId of Array.from(items)) {
      this.removeForItem(itemId);
    }
    this.itemsBySr.delete(srKey);
  }

  private removeAllActiveAnnotations(): void {
    for (const uids of this.uidsByItem.values()) {
      for (const uid of uids) {
        this.api.removeAnnotation(uid);
      }
    }
    this.uidsByItem.clear();
    this.api.renderAllViewports?.();
  }

  /** Clears all annotations and pending items (used on report switch or mode exit). */
  clearAll(): void {
    this.pendingItems.clear();
    this.itemsBySr.clear();
    this.removeAllActiveAnnotations();
  }
}

export interface OhifSrAxisServices {
  readonly displaySetService?: {
    getActiveDisplaySets?(): ReadonlyArray<{
      StudyInstanceUID?: unknown;
      SeriesInstanceUID?: unknown;
      FrameOfReferenceUID?: unknown;
      instances?: ReadonlyArray<{
        SOPInstanceUID?: unknown;
        FrameOfReferenceUID?: unknown;
        imageId?: unknown;
        ImageOrientationPatient?: unknown;
      }>;
    }>;
  };
  readonly cornerstoneViewportService?: {
    getCornerstoneViewport?(viewportId: string): {
      render?(): void;
      getFrameOfReferenceUID?(): string | undefined;
    } | null | undefined;
    getViewportIds?(): string[];
  };
  readonly viewportGridService?: {
    getState?(): { viewports?: Map<string, unknown> };
  };
  readonly srAxisAnnotationApi?: CornerstoneAnnotationApi;
}

/**
 * Creates a runtime SrAxisAnnotationManager wired to OHIF's displaySetService,
 * cornerstoneViewportService, and Cornerstone annotation state (when available).
 */
export function createOhifSrAxisAnnotationManager(
  servicesManager: { services?: OhifSrAxisServices } | null | undefined,
  initialOptions: Partial<SrAxisOverlayOptions> = {},
): SrAxisAnnotationManager {
  const services = servicesManager?.services;

  const renderAllViewports = () => {
    const cs = services?.cornerstoneViewportService;
    if (!cs?.getCornerstoneViewport) return;
    const ids = new Set<string>(cs.getViewportIds?.() ?? []);
    const gridVps = services?.viewportGridService?.getState?.()?.viewports;
    if (gridVps) {
      for (const id of gridVps.keys()) ids.add(id);
    }
    for (const id of ids) {
      cs.getCornerstoneViewport(id)?.render?.();
    }
  };

  // Looked up on every call, not once at creation: the Cornerstone globals may be set after the
  // Reporting panel mounts, and the axis overlays must still draw once they appear.
  const toolsGlobals = () => {
    const g = globalThis as Record<string, any>;
    return g?.cornerstoneTools ?? g?.['@cornerstonejs/tools'];
  };
  const coreGlobals = () => {
    const g = globalThis as Record<string, any>;
    return g?.cornerstone ?? g?.cornerstoneCore ?? g?.['@cornerstonejs/core'];
  };
  const annotationState = () => toolsGlobals()?.annotation?.state;
  const annotationLocking = () => toolsGlobals()?.annotation?.locking;
  const imageToWorldFn = () =>
    coreGlobals()?.utilities?.imageToWorldCoords ?? toolsGlobals()?.utilities?.imageToWorldCoords;

  const resolveCornerstoneApi = (): CornerstoneAnnotationApi => {
    if (services?.srAxisAnnotationApi) {
      return services.srAxisAnnotationApi;
    }

    return {
      addAnnotation(annotation: Record<string, unknown>, element?: HTMLElement) {
        return annotationState()?.addAnnotation?.(annotation, element);
      },
      removeAnnotation(annotationUID: string) {
        annotationState()?.removeAnnotation?.(annotationUID);
      },
      getAnnotation(annotationUID: string) {
        return annotationState()?.getAnnotation?.(annotationUID);
      },
      setAnnotationLocked(annotationUID: string, locked: boolean) {
        const locking = annotationLocking();
        if (typeof locking?.setAnnotationLocked === 'function') {
          locking.setAnnotationLocked(annotationUID, locked);
        }
      },
      imageToWorldCoords(imageId: string, canvasPos: [number, number]): Point3 | undefined {
        const imageToWorld = imageToWorldFn();
        if (typeof imageToWorld !== 'function') return undefined;
        const pt = imageToWorld(imageId, canvasPos);
        if (Array.isArray(pt) && pt.length >= 3 && pt.every((n) => typeof n === 'number' && Number.isFinite(n))) {
          return [pt[0], pt[1], pt[2]];
        }
        return undefined;
      },
      renderAllViewports,
      isAvailable() {
        return typeof annotationState()?.addAnnotation === 'function' && typeof imageToWorldFn() === 'function';
      },
    };
  };

  const resolveImage = (item: SrAxisItemInput): ResolvedImageContext | null => {
    const sets = services?.displaySetService?.getActiveDisplaySets?.() ?? [];
    for (const ds of sets) {
      if (item.studyInstanceUid && typeof ds.StudyInstanceUID === 'string' && ds.StudyInstanceUID !== item.studyInstanceUid) {
        continue;
      }
      if (item.seriesInstanceUid && typeof ds.SeriesInstanceUID === 'string' && ds.SeriesInstanceUID !== item.seriesInstanceUid) {
        continue;
      }
      const instances = ds.instances ?? [];
      const inst = item.sopInstanceUid
        ? instances.find((i) => i.SOPInstanceUID === item.sopInstanceUid)
        : instances[0];
      if (!inst) continue;
      const imageId = typeof inst.imageId === 'string' && inst.imageId ? inst.imageId : '';
      const frameOfReferenceUID =
        (typeof inst.FrameOfReferenceUID === 'string' && inst.FrameOfReferenceUID) ||
        (typeof ds.FrameOfReferenceUID === 'string' && ds.FrameOfReferenceUID) ||
        '';
      if (!imageId || !frameOfReferenceUID) continue;
      return { imageId, frameOfReferenceUID };
    }
    return null;
  };

  return new SrAxisAnnotationManager(resolveCornerstoneApi(), resolveImage, initialOptions);
}
