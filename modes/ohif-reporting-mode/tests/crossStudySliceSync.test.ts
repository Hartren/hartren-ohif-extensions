import { watchCrossStudySliceSync, IMAGE_SLICE_SYNC_ID } from '../src/crossStudySliceSync';

const STACK_NEW_IMAGE = 'CORNERSTONE_STACK_NEW_IMAGE';
const WRAPPED = '__hartrenCrossStudySliceSyncWrapped';

type VpSpec = {
  id: string;
  study: string;
  frame: string;
  slices: number;
  index: number;
  modality?: string;
};

/** A stack viewport whose slice changes fire STACK_NEW_IMAGE like Cornerstone (event before index stored). */
class FakeViewport {
  element = document.createElement('div');
  index: number;
  constructor(public spec: VpSpec) {
    this.index = spec.index;
  }
  getRenderingEngine() {
    return { id: 'engine' };
  }
  getImageIds() {
    return Array.from({ length: this.spec.slices }, (_, i) => 'img-' + this.spec.id + '-' + i);
  }
  getCurrentImageIdIndex() {
    return this.index;
  }
  getFrameOfReferenceUID() {
    return this.spec.frame;
  }
  setImageIdIndex(next: number) {
    this.element.dispatchEvent(
      new CustomEvent(STACK_NEW_IMAGE, { detail: { imageIdIndex: next, viewportId: this.spec.id } })
    );
    this.index = next;
    return Promise.resolve();
  }
  /** User scroll: marks the viewport as acted on, then changes the slice. */
  userScrollTo(next: number) {
    this.element.dispatchEvent(new Event('wheel'));
    void this.setImageIdIndex(next);
  }
}

class FakeSynchronizer {
  _enabled = true;
  _eventHandler: (...args: any[]) => unknown;
  members = new Set<string>();
  calls: Array<[string, string]> = [];
  initialHandler: (...args: any[]) => unknown;
  constructor() {
    this._eventHandler = (_sync, source, target) => {
      this.calls.push([source.viewportId, target.viewportId]);
    };
    this.initialHandler = this._eventHandler;
  }
  isDisabled() {
    return !this._enabled;
  }
  setEnabled(enabled: boolean) {
    this._enabled = enabled;
  }
  hasTargetViewport(_engine: string, viewportId: string) {
    return this.members.has(viewportId);
  }
  getSourceViewports() {
    return [...this.members].map(viewportId => ({ viewportId, renderingEngineId: 'engine' }));
  }
  getTargetViewports() {
    return [...this.members, ...this.targetsOnly].map(viewportId => ({ viewportId, renderingEngineId: 'engine' }));
  }
  /** Cornerstone fires the handler for every other target of the source. */
  fire(sourceId: string) {
    if (this.isDisabled() || !this.members.has(sourceId)) {
      return;
    }
    for (const target of this.members) {
      if (target !== sourceId) {
        this._eventHandler(this, { viewportId: sourceId, renderingEngineId: 'engine' }, { viewportId: target, renderingEngineId: 'engine' });
      }
    }
  }
}

function createPubSub() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    subscribe(name: string, cb: () => void) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(cb);
      return { unsubscribe: () => listeners.get(name)!.delete(cb) };
    },
    emit(name: string) {
      for (const cb of listeners.get(name) ?? []) cb();
    },
    count() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
  };
}

function setup(specs: VpSpec[], options: { rendered?: boolean } = {}) {
  const viewports = new Map(specs.map(s => [s.id, new FakeViewport(s)]));
  let rendered = options.rendered ?? true;
  const notReady = new Set<string>();
  const grid = new Map(
    specs.map(s => [s.id, { viewportId: s.id, displaySetInstanceUIDs: ['ds-' + s.id] }])
  );
  const gridPubSub = createPubSub();
  const csPubSub = createPubSub();
  const hpPubSub = createPubSub();
  let synchronizer: FakeSynchronizer | null = null;
  let addSpy: jest.Mock;

  const syncGroupService = {
    addViewportToSyncGroup: jest.fn((viewportId: string, _engine: string, group: any) => {
      if (group.id !== IMAGE_SLICE_SYNC_ID) return;
      if (!synchronizer) synchronizer = new FakeSynchronizer();
      synchronizer.members.add(viewportId);
    }),
    getSynchronizer: (id: string) => (id === IMAGE_SLICE_SYNC_ID && synchronizer ? synchronizer : undefined),
  };
  addSpy = syncGroupService.addViewportToSyncGroup;
  const servicesManager = {
    services: {
      hangingProtocolService: {
        ...hpPubSub,
        EVENTS: { PROTOCOL_CHANGED: 'protocol' },
        getActiveProtocol: () => ({ protocol: { id: '@ohif/hpCompare' } }),
      },
      viewportGridService: {
        ...gridPubSub,
        EVENTS: { GRID_STATE_CHANGED: 'grid', LAYOUT_CHANGED: 'layout', VIEWPORTS_READY: 'ready' },
        getState: () => ({ viewports: grid, activeViewportId: specs[0]?.id }),
      },
      displaySetService: {
        getDisplaySetByUID: (uid: string) => {
          const spec = specs.find(s => 'ds-' + s.id === uid);
          return spec
            ? { isReconstructable: true, StudyInstanceUID: spec.study, FrameOfReferenceUID: spec.frame, Modality: spec.modality ?? 'CT' }
            : undefined;
        },
      },
      cornerstoneViewportService: {
        ...csPubSub,
        EVENTS: { VIEWPORT_DATA_CHANGED: 'data' },
        getCornerstoneViewport: (id: string) => (rendered && !notReady.has(id) ? viewports.get(id) : undefined),
      },
      syncGroupService,
    },
  };
  // Cornerstone's synchronizer runs on slice events of its source viewports.
  for (const vp of viewports.values()) {
    vp.element.addEventListener(STACK_NEW_IMAGE, () => synchronizer?.fire(vp.spec.id));
  }
  return {
    servicesManager,
    viewports,
    syncGroupService,
    addSpy,
    gridPubSub,
    csPubSub,
    hpPubSub,
    get synchronizer() {
      return synchronizer;
    },
    setRendered(value: boolean) {
      rendered = value;
    },
    setViewportReady(id: string, ready: boolean) {
      if (ready) notReady.delete(id);
      else notReady.add(id);
    },
    /** Toolbar toggle-off: removes every viewport from IMAGE_SLICE_SYNC and destroys the empty synchronizer. */
    toolbarToggleOff() {
      if (synchronizer) synchronizer.members.clear();
      synchronizer = null;
    },
    addedIds() {
      return addSpy.mock.calls.map(c => c[0]).sort();
    },
    index(id: string) {
      return viewports.get(id)!.index;
    },
  };
}

const COMPARE_2X2: VpSpec[] = [
  { id: 'fu-ct', study: 'study-followup', frame: 'for-followup', slices: 200, index: 100, modality: 'CT' },
  { id: 'bl-ct', study: 'study-baseline', frame: 'for-baseline', slices: 200, index: 100, modality: 'CT' },
  { id: 'fu-pet', study: 'study-followup', frame: 'for-followup', slices: 200, index: 100, modality: 'PT' },
  { id: 'bl-pet', study: 'study-baseline', frame: 'for-baseline', slices: 200, index: 100, modality: 'PT' },
];

describe('cross-study slice scroll sync', () => {
  it('auto-enables once multi-study viewports are rendered, not before', () => {
    const env = setup(COMPARE_2X2, { rendered: false });
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.gridPubSub.emit('grid');
    env.hpPubSub.emit('protocol');
    expect(env.addSpy).not.toHaveBeenCalled();

    env.setRendered(true);
    env.csPubSub.emit('data');
    expect(env.addSpy).toHaveBeenCalledTimes(4);
    const added = env.addSpy.mock.calls.map(c => c[0]).sort();
    expect(added).toEqual(['bl-ct', 'bl-pet', 'fu-ct', 'fu-pet']);
    expect(env.addSpy.mock.calls[0][2]).toMatchObject({
      type: 'imageSlice',
      id: IMAGE_SLICE_SYNC_ID,
    });
    stop();
  });

  it('auto-enables on VIEWPORTS_READY when the grid events fired too early', () => {
    const env = setup(COMPARE_2X2, { rendered: false });
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.gridPubSub.emit('layout');
    expect(env.addSpy).not.toHaveBeenCalled();
    env.setRendered(true);
    env.gridPubSub.emit('ready');
    expect(env.addSpy).toHaveBeenCalledTimes(4);
    stop();
  });

  it('does not auto-enable on a single-study layout', () => {
    const env = setup([
      { id: 'a', study: 'study-1', frame: 'for-1', slices: 50, index: 10 },
      { id: 'b', study: 'study-1', frame: 'for-1', slices: 50, index: 10, modality: 'PT' },
    ]);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.csPubSub.emit('data');
    env.gridPubSub.emit('ready');
    expect(env.addSpy).not.toHaveBeenCalled();
    stop();
  });

  it('syncs different frames of reference by relative slice delta, both ways', () => {
    const env = setup(COMPARE_2X2);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.viewports.get('fu-ct')!.userScrollTo(105);
    expect(env.index('bl-ct')).toBe(105);
    expect(env.index('bl-pet')).toBe(105);

    // OHIF moves the same-study PET with the follow-up CT.
    env.viewports.get('fu-pet')!.setImageIdIndex(105);

    env.viewports.get('bl-ct')!.userScrollTo(95);
    expect(env.index('fu-ct')).toBe(95);
    expect(env.index('fu-pet')).toBe(95);
    stop();
  });

  it('keeps a manual offset between studies (delta, not absolute index)', () => {
    const specs = COMPARE_2X2.map(s => ({ ...s }));
    specs[1].index = 80;
    specs[3].index = 80;
    const env = setup(specs);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.viewports.get('fu-ct')!.userScrollTo(103);
    expect(env.index('bl-ct')).toBe(83);
    stop();
  });

  it('clamps when the other study has fewer slices', () => {
    const specs = COMPARE_2X2.map(s => ({ ...s }));
    specs[1].slices = 60;
    specs[1].index = 55;
    specs[3].slices = 60;
    specs[3].index = 55;
    const env = setup(specs);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.viewports.get('fu-ct')!.userScrollTo(110);
    expect(env.index('bl-ct')).toBe(59);
    expect(env.index('bl-pet')).toBe(59);
    env.viewports.get('fu-ct')!.userScrollTo(0);
    expect(env.index('bl-ct')).toBe(0);
    stop();
  });

  it('leaves same-frame viewports to OHIF and does not loop back through them', () => {
    const env = setup(COMPARE_2X2);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    const sync = env.synchronizer!;
    const originalCalls = sync.calls;

    env.viewports.get('fu-ct')!.userScrollTo(104);
    // OHIF's handler still runs for the same-frame PET of the same study.
    expect(originalCalls).toContainEqual(['fu-ct', 'fu-pet']);
    // ...but not for the other study, which the relative sync moved instead.
    expect(originalCalls).not.toContainEqual(['fu-ct', 'bl-ct']);
    expect(originalCalls).not.toContainEqual(['fu-ct', 'bl-pet']);

    // Simulate OHIF moving the same-study PET to the matching position.
    env.viewports.get('fu-pet')!.setImageIdIndex(104);
    // The other study moved once (+4), not twice.
    expect(env.index('bl-ct')).toBe(104);
    expect(env.index('bl-pet')).toBe(104);
    expect(env.index('fu-ct')).toBe(104);
    stop();
  });

  it('does not feed programmatic target moves back to the source', () => {
    const env = setup(COMPARE_2X2);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.viewports.get('fu-ct')!.userScrollTo(90);
    expect(env.index('fu-ct')).toBe(90);
    expect(env.index('bl-ct')).toBe(90);
    expect(env.index('fu-pet')).toBe(100);
    stop();
  });

  it('stops cross-study sync when Image Slice Sync is toggled off and resumes when toggled on', () => {
    const env = setup(COMPARE_2X2);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    const sync = env.synchronizer!;

    sync.setEnabled(false); // toolbar toggleSynchronizer
    env.viewports.get('fu-ct')!.userScrollTo(110);
    expect(env.index('bl-ct')).toBe(100);

    sync.setEnabled(true);
    env.viewports.get('fu-ct')!.userScrollTo(112);
    expect(env.index('bl-ct')).toBe(102);
    stop();
  });

  it('does not turn sync back on after the user turned it off', () => {
    const env = setup(COMPARE_2X2);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.synchronizer!.setEnabled(false);
    env.csPubSub.emit('data');
    env.gridPubSub.emit('grid');
    expect(env.synchronizer!.isDisabled()).toBe(true);
    expect(env.addSpy).toHaveBeenCalledTimes(4);
    stop();
  });

  it('adds late-loading PET viewports in a 4-viewport CT + PET comparison once they finish loading', () => {
    const env = setup(COMPARE_2X2);
    env.setViewportReady('fu-pet', false);
    env.setViewportReady('bl-pet', false);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.csPubSub.emit('data');
    expect(env.addedIds()).toEqual(['bl-ct', 'fu-ct']);

    env.setViewportReady('fu-pet', true);
    env.csPubSub.emit('data');
    expect(env.addedIds()).toEqual(['bl-ct', 'fu-ct', 'fu-pet']);

    env.setViewportReady('bl-pet', true);
    env.gridPubSub.emit('ready');
    expect(env.addedIds()).toEqual(['bl-ct', 'bl-pet', 'fu-ct', 'fu-pet']);
    expect([...env.synchronizer!.members].sort()).toEqual(['bl-ct', 'bl-pet', 'fu-ct', 'fu-pet']);

    // Further events do not add the same viewports again.
    env.csPubSub.emit('data');
    env.gridPubSub.emit('ready');
    expect(env.addSpy).toHaveBeenCalledTimes(4);

    // The late PET follows a scroll of the other study.
    env.viewports.get('fu-ct')!.userScrollTo(106);
    expect(env.index('bl-pet')).toBe(106);
    stop();
  });

  it('does not add a late viewport after the user turned Image Slice Sync off on the toolbar', () => {
    const env = setup(COMPARE_2X2);
    env.setViewportReady('fu-pet', false);
    env.setViewportReady('bl-pet', false);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    expect(env.addedIds()).toEqual(['bl-ct', 'fu-ct']);

    env.toolbarToggleOff();
    env.setViewportReady('fu-pet', true);
    env.setViewportReady('bl-pet', true);
    env.csPubSub.emit('data');
    env.gridPubSub.emit('ready');
    expect(env.addSpy).toHaveBeenCalledTimes(2);
    expect(env.synchronizer).toBeNull();
    stop();
  });

  it('does not add a late viewport while Image Slice Sync is disabled', () => {
    const env = setup(COMPARE_2X2);
    env.setViewportReady('fu-pet', false);
    env.setViewportReady('bl-pet', false);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.synchronizer!.setEnabled(false);
    env.setViewportReady('fu-pet', true);
    env.setViewportReady('bl-pet', true);
    env.csPubSub.emit('data');
    expect(env.addSpy).toHaveBeenCalledTimes(2);
    expect(env.synchronizer!.isDisabled()).toBe(true);
    stop();
  });

  it('does not add a late viewport when no viewport is left in the sync group', () => {
    const env = setup(COMPARE_2X2);
    env.setViewportReady('fu-pet', false);
    env.setViewportReady('bl-pet', false);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    env.synchronizer!.members.clear();
    env.setViewportReady('fu-pet', true);
    env.setViewportReady('bl-pet', true);
    env.csPubSub.emit('data');
    expect(env.addSpy).toHaveBeenCalledTimes(2);
    stop();
  });

  it('restores the synchronizer handler on mode exit and re-wraps cleanly on re-entry', () => {
    const env = setup(COMPARE_2X2);
    const stop = watchCrossStudySliceSync(env.servicesManager);
    const sync = env.synchronizer!;
    const original = sync.initialHandler;
    expect(sync[WRAPPED]).toBe(true);
    const firstWrapper = sync._eventHandler;
    expect(firstWrapper).not.toBe(original);

    stop();
    expect(sync._eventHandler).toBe(original);
    expect(sync[WRAPPED]).toBeUndefined();

    const stopAgain = watchCrossStudySliceSync(env.servicesManager);
    expect(sync[WRAPPED]).toBe(true);
    expect(sync._eventHandler).not.toBe(original);
    expect(sync._eventHandler).not.toBe(firstWrapper);

    // The new wrapper uses the new session's viewports: same-frame pairs reach OHIF, cross-study pairs do not.
    sync.calls.length = 0;
    env.viewports.get('fu-ct')!.userScrollTo(104);
    expect(sync.calls).toContainEqual(['fu-ct', 'fu-pet']);
    expect(sync.calls).not.toContainEqual(['fu-ct', 'bl-ct']);
    expect(env.index('bl-ct')).toBe(104);
    // Moved once, not twice.
    expect(env.index('bl-pet')).toBe(104);

    stopAgain();
    expect(sync._eventHandler).toBe(original);
    expect(sync[WRAPPED]).toBeUndefined();
  });

  it('cleans up listeners, subscriptions and the wrapped add on mode exit', () => {
    const env = setup(COMPARE_2X2);
    const originalAdd = env.syncGroupService.addViewportToSyncGroup;
    const stop = watchCrossStudySliceSync(env.servicesManager);
    expect(env.gridPubSub.count() + env.csPubSub.count() + env.hpPubSub.count()).toBeGreaterThan(0);
    stop();
    expect(env.gridPubSub.count() + env.csPubSub.count() + env.hpPubSub.count()).toBe(0);
    expect(env.syncGroupService.addViewportToSyncGroup).toBe(originalAdd);

    env.viewports.get('fu-ct')!.userScrollTo(120);
    expect(env.index('bl-ct')).toBe(100);

    env.csPubSub.emit('data');
    expect(env.addSpy).toHaveBeenCalledTimes(4);
  });
});
