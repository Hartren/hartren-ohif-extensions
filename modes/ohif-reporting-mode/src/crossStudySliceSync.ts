/**
 * Cross-study slice scroll sync for multi-study comparison layouts.
 *
 * OHIF's built-in imageSlice synchronizer (the "Image Slice Sync" toolbar button, sync group
 * IMAGE_SLICE_SYNC) lines viewports up by patient position. That works for viewports that share a
 * FrameOfReferenceUID (for example CT and PET of the same study), but two studies acquired at
 * different times have different frames of reference, so scrolling one study does not move the other.
 *
 * This module keeps OHIF's synchronizer and its toolbar button, and adds two things:
 *  - Auto-enable: once the viewports of a layout that shows two or more studies are rendered and
 *    have image data, every reconstructable viewport joins IMAGE_SLICE_SYNC, once per mode session.
 *    PROTOCOL_CHANGED, LAYOUT_CHANGED and GRID_STATE_CHANGED can fire before the Cornerstone
 *    viewports exist, so VIEWPORTS_READY and the Cornerstone viewport service's
 *    VIEWPORT_DATA_CHANGED are watched as well.
 *  - Relative slice sync across frames of reference: the synchronizer's handler is wrapped so a
 *    target in a different frame of reference (or a different study) moves by the same slice index
 *    delta as the source, clamped to its own slice range. Targets in the same frame of reference
 *    keep OHIF's position-based sync.
 *
 * Turning Image Slice Sync off on the toolbar disables the synchronizer (or removes its viewports),
 * which stops both kinds of sync; turning it back on resumes them.
 */

export const IMAGE_SLICE_SYNC_ID = 'IMAGE_SLICE_SYNC';

const CROSS_STUDY_SYNC_STATE_KEY = Symbol.for('hartren.reporting.crossStudySyncState');

function getCrossStudySyncState(): { depth: number } {
  const g = globalThis as Record<symbol, { depth: number } | undefined>;
  if (!g[CROSS_STUDY_SYNC_STATE_KEY]) {
    g[CROSS_STUDY_SYNC_STATE_KEY] = { depth: 0 };
  }
  return g[CROSS_STUDY_SYNC_STATE_KEY]!;
}

/** Returns true while a programmatic matched-lesion jump is overriding cross-study slice sync. */
export function isCrossStudySyncSuppressed(): boolean {
  return getCrossStudySyncState().depth > 0;
}

/**
 * Runs a programmatic current+prior lesion jump without relative cross-study scroll sync fighting it.
 * Keeps suppression active until async callbacks settle.
 */
export function runWithoutCrossStudySync<T>(fn: () => T): T {
  const state = getCrossStudySyncState();
  state.depth += 1;
  let result: T;
  try {
    result = fn();
  } catch (err) {
    state.depth = Math.max(0, state.depth - 1);
    throw err;
  }
  if (result && typeof (result as unknown as PromiseLike<unknown>).then === 'function') {
    return Promise.resolve(result).finally(() => {
      state.depth = Math.max(0, state.depth - 1);
    }) as unknown as T;
  }
  state.depth = Math.max(0, state.depth - 1);
  return result;
}

const STACK_NEW_IMAGE = 'CORNERSTONE_STACK_NEW_IMAGE';
const VOLUME_NEW_IMAGE = 'CORNERSTONE_VOLUME_NEW_IMAGE';

type AnyRecord = Record<string, any>;

type ViewportInfo = { viewportId: string; renderingEngineId: string };

type TrackedViewport = ViewportInfo & {
  studyInstanceUID: string | null;
  frameOfReferenceUID: string | null;
  element: EventTarget | null;
  viewport: AnyRecord;
};

type SliceState = { index: number; count: number; volume: boolean };

const WRAPPED = '__hartrenCrossStudySliceSyncWrapped';

function renderingEngineIdOf(viewport: AnyRecord): string | null {
  const id = viewport?.getRenderingEngine?.()?.id ?? viewport?.renderingEngineId;
  return typeof id === 'string' && id ? id : null;
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Slice index and slice count of a stack or volume viewport, in the viewport's own scroll order. */
export function readSliceState(viewport: AnyRecord): SliceState | null {
  if (!viewport) {
    return null;
  }
  const isVolume = typeof viewport.getNumberOfSlices === 'function' && typeof viewport.setVolumes === 'function';
  if (
    !isVolume &&
    typeof viewport.getImageIds === 'function' &&
    typeof viewport.getCurrentImageIdIndex === 'function'
  ) {
    let ids;
    let index;
    try {
      ids = viewport.getImageIds();
      index = viewport.getCurrentImageIdIndex();
    } catch {
      ids = null;
    }
    if (Array.isArray(ids) && ids.length > 0 && Number.isInteger(index)) {
      return { index, count: ids.length, volume: false };
    }
  }
  if (typeof viewport.getNumberOfSlices === 'function' && typeof viewport.getSliceIndex === 'function') {
    try {
      const count = viewport.getNumberOfSlices();
      const index = viewport.getSliceIndex();
      if (Number.isInteger(count) && count > 0 && Number.isInteger(index)) {
        return { index, count, volume: true };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function frameOfReferenceOf(viewport: AnyRecord, displaySet: AnyRecord): string | null {
  try {
    const fromViewport = textOf(viewport?.getFrameOfReferenceUID?.());
    if (fromViewport) {
      return fromViewport;
    }
  } catch {
    // Fall back to the display set.
  }
  return textOf(displaySet?.FrameOfReferenceUID);
}

/**
 * True when two viewports share a frame of reference, so OHIF's position-based sync applies.
 * When either frame of reference is unknown, viewports of the same study count as shared.
 */
export function sharesFrameOfReference(a: TrackedViewport, b: TrackedViewport): boolean {
  if (a.frameOfReferenceUID && b.frameOfReferenceUID) {
    return a.frameOfReferenceUID === b.frameOfReferenceUID;
  }
  return !!a.studyInstanceUID && a.studyInstanceUID === b.studyInstanceUID;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function moveToSlice(viewport: AnyRecord, state: SliceState, target: number): unknown {
  if (target === state.index) {
    return undefined;
  }
  if (!state.volume && typeof viewport.setImageIdIndex === 'function') {
    return viewport.setImageIdIndex(target);
  }
  if (typeof viewport.scroll === 'function') {
    return viewport.scroll(target - state.index);
  }
  return undefined;
}

export function watchCrossStudySliceSync(servicesManager: AnyRecord): () => void {
  const {
    viewportGridService,
    displaySetService,
    cornerstoneViewportService,
    syncGroupService,
  } = servicesManager?.services ?? {};
  if (!viewportGridService || !displaySetService || !cornerstoneViewportService || !syncGroupService) {
    return () => undefined;
  }

  let stopped = false;
  let autoEnabled = false;
  /** Viewport IDs auto-enable has already considered, so each viewport is added at most once. */
  const autoAddedViewportIds = new Set<string>();
  /** Synchronizers this session wrapped, with the handler to restore on mode exit. */
  const wrappedSynchronizers = new Map<AnyRecord, (...args: any[]) => unknown>();
  /** Last slice index seen per viewport, used for the source delta. */
  const lastIndex = new Map<string, number>();
  /** Slice an echo (a change this module or OHIF's sync caused) is expected to land on. */
  const expectedEcho = new Map<string, number>();
  /** Viewports the user acted on directly (wheel, pointer, touch, keys) since their last slice event. */
  const userActed = new Set<string>();
  const elementCleanups = new Map<string, { element: EventTarget; cleanup: () => void }>();
  let tracked: TrackedViewport[] = [];
  let applying = false;

  const getCornerstoneViewport = (viewportId: string): AnyRecord | null => {
    try {
      return cornerstoneViewportService.getCornerstoneViewport?.(viewportId) ?? null;
    } catch {
      return null;
    }
  };

  /** Reconstructable grid viewports whose Cornerstone viewport exists and has slices. */
  const readTrackedViewports = (): TrackedViewport[] => {
    const viewportsMap: Map<string, AnyRecord> | undefined = viewportGridService.getState?.()?.viewports;
    const result: TrackedViewport[] = [];
    if (!viewportsMap || typeof viewportsMap.entries !== 'function') {
      return result;
    }
    for (const [viewportId, vpState] of viewportsMap.entries()) {
      const uids: string[] = vpState?.displaySetInstanceUIDs ?? [];
      if (!uids.length) {
        continue;
      }
      const displaySets = uids.map(uid => displaySetService.getDisplaySetByUID?.(uid)).filter(Boolean);
      const displaySet = displaySets.find(ds => ds?.isReconstructable);
      if (!displaySet) {
        continue;
      }
      const viewport = getCornerstoneViewport(viewportId);
      const renderingEngineId = renderingEngineIdOf(viewport ?? {});
      if (!viewport || !renderingEngineId || !readSliceState(viewport)) {
        continue;
      }
      result.push({
        viewportId,
        renderingEngineId,
        studyInstanceUID: textOf(displaySet.StudyInstanceUID),
        frameOfReferenceUID: frameOfReferenceOf(viewport, displaySet),
        element: (viewport.element as EventTarget) ?? null,
        viewport,
      });
    }
    return result;
  };

  const spansMultipleStudies = (viewports: TrackedViewport[]): boolean => {
    const studies = new Set(viewports.map(v => v.studyInstanceUID).filter(Boolean));
    if (studies.size >= 2) {
      return true;
    }
    if (studies.size === 0) {
      const frames = new Set(viewports.map(v => v.frameOfReferenceUID).filter(Boolean));
      return frames.size >= 2;
    }
    return false;
  };

  const getSynchronizer = (): AnyRecord | null => {
    const sync = syncGroupService.getSynchronizer?.(IMAGE_SLICE_SYNC_ID);
    return sync && typeof sync === 'object' ? sync : null;
  };

  const isSyncOn = (): boolean => {
    const sync = getSynchronizer();
    if (!sync) {
      return false;
    }
    if (typeof sync.isDisabled === 'function') {
      return !sync.isDisabled();
    }
    return sync._enabled !== false;
  };

  const findTracked = (viewportId: string) => tracked.find(v => v.viewportId === viewportId);

  const refreshTracked = () => {
    tracked = readTrackedViewports();
    attachElementListeners();
    for (const v of tracked) {
      if (!lastIndex.has(v.viewportId)) {
        const state = readSliceState(v.viewport ?? {});
        if (state) {
          lastIndex.set(v.viewportId, state.index);
        }
      }
    }
  };

  /** Moves every synced viewport in a different frame of reference by the source's slice delta. */
  const applyCrossStudyDelta = (sourceId: string, delta: number) => {
    if (delta === 0 || applying) {
      return;
    }
    const source = findTracked(sourceId);
    const sync = getSynchronizer();
    if (!source || !sync || !isSyncOn()) {
      return;
    }
    const inGroup = (v: TrackedViewport) =>
      typeof sync.hasTargetViewport === 'function'
        ? !!sync.hasTargetViewport(v.renderingEngineId, v.viewportId)
        : true;
    if (!inGroup(source)) {
      return;
    }
    applying = true;
    try {
      for (const target of tracked) {
        if (target.viewportId === sourceId || !inGroup(target) || sharesFrameOfReference(source, target)) {
          continue;
        }
        const viewport = getCornerstoneViewport(target.viewportId) ?? target.viewport;
        const state = readSliceState(viewport);
        if (!state) {
          continue;
        }
        const next = clamp(state.index + delta, 0, state.count - 1);
        lastIndex.set(target.viewportId, next);
        if (next === state.index) {
          continue;
        }
        expectedEcho.set(target.viewportId, next);
        userActed.delete(target.viewportId);
        try {
          moveToSlice(viewport, state, next);
        } catch {
          expectedEcho.delete(target.viewportId);
        }
      }
    } finally {
      applying = false;
    }
  };

  /**
   * Wraps the synchronizer handler: same frame of reference goes to OHIF unchanged; a different
   * frame of reference is left to the relative slice sync, so OHIF's registration cannot also move it.
   */
  const wrapSynchronizer = () => {
    const sync = getSynchronizer();
    if (!sync || sync[WRAPPED] || typeof sync._eventHandler !== 'function') {
      return;
    }
    const original = sync._eventHandler;
    wrappedSynchronizers.set(sync, original);
    sync._eventHandler = function (synchronizer: AnyRecord, source: ViewportInfo, target: ViewportInfo, ...rest: unknown[]) {
      if (isCrossStudySyncSuppressed()) { return; }
      const s = findTracked(source?.viewportId);
      const t = findTracked(target?.viewportId);
      if (s && t && !sharesFrameOfReference(s, t)) {
        return undefined;
      }
      return original.call(this, synchronizer, source, target, ...rest);
    };
    sync[WRAPPED] = true;
  };

  const onSliceEvent = (viewportId: string, eventIndex: number | null) => {
    if (stopped) {
      return;
    }
    wrapSynchronizer();
    const entry = findTracked(viewportId);
    const viewport = getCornerstoneViewport(viewportId) ?? entry?.viewport;
    const state = viewport ? readSliceState(viewport) : null;
    // Stack events fire before the viewport stores the new index, so prefer the event's index.
    const newIndex = eventIndex !== null ? eventIndex : state?.index;
    if (newIndex === undefined || newIndex === null) {
      return;
    }
    const previous = lastIndex.get(viewportId);
    lastIndex.set(viewportId, newIndex);

    const echo = expectedEcho.get(viewportId);
    if (echo !== undefined) {
      expectedEcho.delete(viewportId);
      if (echo === newIndex) {
        return;
      }
    }
    if (previous === undefined || previous === newIndex) {
      return;
    }
    if (applying) {
      return;
    }
    // A change on a viewport the user did not act on, right after another viewport moved, is a
    // follower moved by OHIF's same-frame sync; it must not drive the other study again.
    const cascade = cascadeSource ? findTracked(cascadeSource) : undefined;
    if (
      !userActed.has(viewportId) &&
      cascade &&
      entry &&
      cascadeSource !== viewportId &&
      sharesFrameOfReference(cascade, entry)
    ) {
      return;
    }
    userActed.delete(viewportId);
    cascadeSource = viewportId;
    applyCrossStudyDelta(viewportId, newIndex - previous);
  };

  let cascadeSource: string | null = null;

  function attachElementListeners() {
    const live = new Set(tracked.map(v => v.viewportId));
    for (const [viewportId, bound] of elementCleanups.entries()) {
      const current = tracked.find(v => v.viewportId === viewportId);
      if (!live.has(viewportId) || !current || current.element !== bound.element) {
        bound.cleanup();
        elementCleanups.delete(viewportId);
      }
    }
    for (const v of tracked) {
      if (!v.element || elementCleanups.has(v.viewportId)) {
        continue;
      }
      const element = v.element;
      const viewportId = v.viewportId;
      const sliceListener = (evt: Event) => {
        const detail: AnyRecord = (evt as CustomEvent).detail ?? {};
        const index = Number.isInteger(detail.imageIdIndex)
          ? detail.imageIdIndex
          : Number.isInteger(detail.imageIndex)
            ? detail.imageIndex
            : null;
        onSliceEvent(viewportId, index);
      };
      const userListener = () => {
        userActed.add(viewportId);
      };
      const keyListener = (evt: Event) => {
        const active = viewportGridService.getState?.()?.activeViewportId;
        if (!active || active === viewportId) {
          userActed.add(viewportId);
        }
        void evt;
      };
      element.addEventListener(STACK_NEW_IMAGE, sliceListener);
      element.addEventListener(VOLUME_NEW_IMAGE, sliceListener);
      element.addEventListener('wheel', userListener, true);
      element.addEventListener('pointerdown', userListener, true);
      element.addEventListener('touchstart', userListener, true);
      element.addEventListener('keydown', keyListener, true);
      elementCleanups.set(viewportId, {
        element,
        cleanup: () => {
          element.removeEventListener(STACK_NEW_IMAGE, sliceListener);
          element.removeEventListener(VOLUME_NEW_IMAGE, sliceListener);
          element.removeEventListener('wheel', userListener, true);
          element.removeEventListener('pointerdown', userListener, true);
          element.removeEventListener('touchstart', userListener, true);
          element.removeEventListener('keydown', keyListener, true);
        },
      });
    }
  }

  const addToImageSliceSync = ({ viewportId, renderingEngineId }: TrackedViewport) => {
    autoAddedViewportIds.add(viewportId);
    syncGroupService.addViewportToSyncGroup(viewportId, renderingEngineId, {
      type: 'imageSlice',
      id: IMAGE_SLICE_SYNC_ID,
      source: true,
      target: true,
    });
  };

  /** True when at least one viewport is still a source or target of the synchronizer. */
  const hasSyncedViewport = (sync: AnyRecord): boolean => {
    const listed: unknown[] = [];
    let canList = false;
    for (const list of [sync.getSourceViewports, sync.getTargetViewports]) {
      if (typeof list === 'function') {
        canList = true;
        try {
          const viewports = list.call(sync);
          if (Array.isArray(viewports)) {
            listed.push(...viewports);
          }
        } catch {
          // Treat an unreadable list as empty.
        }
      }
    }
    if (canList) {
      return listed.length > 0;
    }
    if (typeof sync.hasSourceViewport === 'function' || typeof sync.hasTargetViewport === 'function') {
      return tracked.some(
        v =>
          !!sync.hasSourceViewport?.(v.renderingEngineId, v.viewportId) ||
          !!sync.hasTargetViewport?.(v.renderingEngineId, v.viewportId)
      );
    }
    return true;
  };

  /**
   * Image Slice Sync is active when its synchronizer exists, is not disabled, and still holds at
   * least one viewport. The toolbar button turns sync off by removing its viewports (which destroys
   * an emptied synchronizer), so this stays false after a manual toggle-off.
   */
  const isImageSliceSyncActive = (): boolean => {
    const sync = getSynchronizer();
    return !!sync && isSyncOn() && hasSyncedViewport(sync);
  };

  const tryAutoEnable = () => {
    if (stopped) {
      return;
    }
    refreshTracked();
    wrapSynchronizer();
    if (autoEnabled) {
      // Viewports of a comparison layout can finish loading at different times. Keep adding the
      // ones that become ready later, unless the user has turned Image Slice Sync off.
      if (!isImageSliceSyncActive()) {
        return;
      }
      for (const viewport of tracked) {
        if (!autoAddedViewportIds.has(viewport.viewportId)) {
          addToImageSliceSync(viewport);
        }
      }
      wrapSynchronizer();
      return;
    }
    if (tracked.length < 2 || !spansMultipleStudies(tracked)) {
      return;
    }
    // The user may already have turned Image Slice Sync on by hand; keep it and just wrap it.
    if (!getSynchronizer()) {
      for (const viewport of tracked) {
        addToImageSliceSync(viewport);
      }
    } else {
      for (const { viewportId } of tracked) {
        autoAddedViewportIds.add(viewportId);
      }
    }
    autoEnabled = true;
    wrapSynchronizer();
  };

  const subs: Array<{ unsubscribe?: () => void }> = [];
  // Wrap IMAGE_SLICE_SYNC whenever any caller (auto-enable or the toolbar button) adds a viewport to it.
  const originalAdd = syncGroupService.addViewportToSyncGroup;
  let patchedAdd = false;
  if (typeof originalAdd === 'function') {
    syncGroupService.addViewportToSyncGroup = function (...args: unknown[]) {
      const result = originalAdd.apply(this, args);
      if (!stopped) {
        refreshTracked();
        wrapSynchronizer();
      }
      return result;
    };
    patchedAdd = true;
  }

  const subscribe = (service: AnyRecord, eventName: string | undefined) => {
    if (service && eventName && typeof service.subscribe === 'function') {
      subs.push(service.subscribe(eventName, tryAutoEnable));
    }
  };
  const hangingProtocolService = servicesManager?.services?.hangingProtocolService;
  subscribe(hangingProtocolService, hangingProtocolService?.EVENTS?.PROTOCOL_CHANGED);
  subscribe(viewportGridService, viewportGridService.EVENTS?.GRID_STATE_CHANGED);
  subscribe(viewportGridService, viewportGridService.EVENTS?.LAYOUT_CHANGED);
  subscribe(viewportGridService, viewportGridService.EVENTS?.VIEWPORTS_READY);
  subscribe(cornerstoneViewportService, cornerstoneViewportService.EVENTS?.VIEWPORT_DATA_CHANGED);
  tryAutoEnable();

  return () => {
    stopped = true;
    if (patchedAdd) {
      syncGroupService.addViewportToSyncGroup = originalAdd;
    }
    for (const sub of subs) {
      sub?.unsubscribe?.();
    }
    subs.length = 0;
    for (const bound of elementCleanups.values()) {
      bound.cleanup();
    }
    elementCleanups.clear();
    for (const [sync, original] of wrappedSynchronizers) {
      // Only unwrap a synchronizer that still carries this session's wrapper.
      if (sync[WRAPPED]) {
        sync._eventHandler = original;
        delete sync[WRAPPED];
      }
    }
    wrappedSynchronizers.clear();
    autoAddedViewportIds.clear();
    lastIndex.clear();
    expectedEcho.clear();
    userActed.clear();
    tracked = [];
  };
}
