import {
  CandidateViewportBridge,
  OhifViewerAdapter,
  type BoundingBox,
  type ExternalAiGeometry,
  type RefinementHook,
  type SegRef,
  type SliceRange,
} from '../../src/sdk';

const STUDY = '1.2.840.113619.2.55.3.100';
const SERIES_CT = '1.2.840.113619.2.55.3.100.1';
const SERIES_SEG = '1.2.840.113619.2.55.3.100.9';
const SOP_CT_1 = '1.2.840.113619.2.55.3.100.1.1';
const SOP_SEG_1 = '1.2.840.113619.2.55.3.100.9.1';

function createSegViewer(options?: {
  segmentations?: any[];
  representations?: any[];
  withHighlightSegment?: boolean;
  withSegmentationService?: boolean;
  /** addSegmentationRepresentation returns a promise, as OHIF's does. */
  asyncAdd?: boolean;
  /** addSegmentationRepresentation stays pending until releaseAdds() attaches and resolves it. */
  manualAdd?: boolean;
  /** Adds getSegmentVisibility, reporting this value. */
  segmentVisible?: boolean;
  activeSegmentationId?: string;
  activeSegmentIndex?: number;
}) {
  const render = jest.fn();
  const setImageIdIndex = jest.fn();
  const setDisplaySetsForViewport = jest.fn();
  const setActiveSegmentation = jest.fn();
  const setActiveSegment = jest.fn();
  const setSegmentVisibility = jest.fn();
  // Representations attached to vp-1; addSegmentationRepresentation attaches, like OHIF.
  const attached: any[] = [...(options?.representations ?? [])];
  const pendingAdds: Array<() => void> = [];
  const addSegmentationRepresentation = jest.fn((_vp: string, config: { segmentationId: string }) => {
    const attach = () => {
      attached.push({ segmentationId: config.segmentationId, type: 'Labelmap' });
    };
    if (options?.manualAdd) {
      return new Promise<void>(resolve => {
        pendingAdds.push(() => {
          attach();
          resolve();
        });
      });
    }
    if (options?.asyncAdd) {
      return Promise.resolve().then(attach);
    }
    attach();
    return undefined;
  });
  const removeRepresentationsFromViewport = jest.fn((_vp: string, spec: { segmentationId?: string }) => {
    for (let i = attached.length - 1; i >= 0; i--) {
      if (attached[i].segmentationId === spec.segmentationId) {
        attached.splice(i, 1);
      }
    }
  });
  // Mirrors OHIF: throws when the representation is not attached, and on labelmaps unless hideOthers is false.
  const highlightSegment = jest.fn(
    (segmentationId: string, _segmentIndex: number, _vp?: string, _alpha?: number, _len?: number, hideOthers = true) => {
      if (!attached.some(rep => rep.segmentationId === segmentationId)) {
        throw new TypeError("Cannot read properties of undefined (reading 'type')");
      }
      if (hideOthers) {
        throw new Error('hideOthers is not working right now');
      }
    },
  );
  const jumpToSegmentCenter = jest.fn();
  const resetToGlobalStyle = jest.fn();
  const getActiveSegmentation = jest.fn(() =>
    options?.activeSegmentationId ? { segmentationId: options.activeSegmentationId } : null,
  );
  const getActiveSegment = jest.fn(() =>
    options?.activeSegmentIndex !== undefined ? { segmentIndex: options.activeSegmentIndex } : undefined,
  );

  const ctDisplaySet = {
    displaySetInstanceUID: 'ds-ct',
    StudyInstanceUID: STUDY,
    SeriesInstanceUID: SERIES_CT,
    instances: [{ SOPInstanceUID: SOP_CT_1 }],
  };
  const segDisplaySet = {
    displaySetInstanceUID: 'ds-seg-1',
    StudyInstanceUID: STUDY,
    SeriesInstanceUID: SERIES_SEG,
    instances: [{ SOPInstanceUID: SOP_SEG_1 }],
  };

  const segmentations = options?.segmentations ?? [
    {
      segmentationId: 'ds-seg-1',
      displaySetInstanceUID: 'ds-seg-1',
      segments: {
        '1': { segmentIndex: 1, label: 'Lesion 1', trackingId: 'lesion-1', trackingUniqueIdentifier: '1.2.3.4.5' },
        '2': { segmentIndex: 2, label: 'Lesion 2', trackingId: 'lesion-2', trackingUniqueIdentifier: '1.2.3.4.6' },
      },
    },
  ];

  const getSegmentVisibility = jest.fn(() => options?.segmentVisible);
  const segmentationService =
    options?.withSegmentationService === false
      ? undefined
      : {
          getSegmentations: jest.fn(() => segmentations),
          getSegmentationRepresentations: jest.fn(() => [...attached]),
          addSegmentationRepresentation,
          removeRepresentationsFromViewport,
          getActiveSegmentation,
          getActiveSegment,
          setActiveSegmentation,
          setActiveSegment,
          setSegmentVisibility,
          ...(options?.segmentVisible === undefined ? {} : { getSegmentVisibility }),
          ...(options?.withHighlightSegment === false ? {} : { highlightSegment }),
          jumpToSegmentCenter,
          resetToGlobalStyle,
        };

  const displaySets = [ctDisplaySet, segDisplaySet];
  const services = {
    displaySetService: {
      getActiveDisplaySets: () => displaySets,
      getDisplaySetByUID: (uid: string) => displaySets.find(ds => ds.displaySetInstanceUID === uid),
    },
    viewportGridService: {
      getActiveViewportId: () => 'vp-1',
      getState: () => ({
        activeViewportId: 'vp-1',
        viewports: new Map([['vp-1', { displaySetInstanceUIDs: ['ds-ct'] }]]),
      }),
      setDisplaySetsForViewport,
    },
    cornerstoneViewportService: {
      getCornerstoneViewport: () => ({
        getCurrentImageIdIndex: () => 0,
        setImageIdIndex,
        render,
      }),
    },
    ...(segmentationService ? { segmentationService } : {}),
  };

  const adapter = new OhifViewerAdapter({ services } as any, {
    href: () => 'https://viewer.example/viewer?StudyInstanceUIDs=' + STUDY,
    window,
  });

  /** Attaches and resolves every pending manual add, in call order. */
  const releaseAdds = () => {
    for (const release of pendingAdds.splice(0)) {
      release();
    }
  };

  return {
    adapter,
    services,
    releaseAdds,
    mocks: {
      render,
      setImageIdIndex,
      setDisplaySetsForViewport,
      addSegmentationRepresentation,
      removeRepresentationsFromViewport,
      attached,
      setActiveSegmentation,
      setActiveSegment,
      setSegmentVisibility,
      highlightSegment,
      jumpToSegmentCenter,
      resetToGlobalStyle,
    },
  };
}

describe('OhifViewerAdapter overlay and refinement support', () => {
  it('advertises showOverlay, and does not claim refinement until refinement is executed', () => {
    const { adapter } = createSegViewer();
    expect(adapter.capabilities.showOverlay).toBe(true);
    expect(adapter.capabilities.refinement).toBe(false);
  });

  it('activates, highlights, and clears a SEG overlay matched by seriesInstanceUid and segmentNumber', async () => {
    const { adapter, mocks } = createSegViewer();
    const segOverlay: SegRef = {
      kind: 'seg',
      seriesInstanceUid: SERIES_SEG,
      sopInstanceUid: SOP_SEG_1,
      segmentNumber: 2,
    };

    await adapter.showOverlay(segOverlay);

    expect(mocks.addSegmentationRepresentation).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.setActiveSegmentation).toHaveBeenCalledWith('vp-1', 'ds-seg-1');
    expect(mocks.setActiveSegment).toHaveBeenCalledWith('ds-seg-1', 2);
    expect(mocks.setSegmentVisibility).toHaveBeenCalledWith('vp-1', 'ds-seg-1', 2, true);
    // hideOthers is false: OHIF's labelmap highlight throws otherwise.
    expect(mocks.highlightSegment).toHaveBeenCalledWith('ds-seg-1', 2, 'vp-1', 0.9, 750, false);
    expect(mocks.highlightSegment).toHaveReturned();
    expect(mocks.render).toHaveBeenCalledTimes(1);

    adapter.clearOverlay();

    // Only the representation this overlay added is removed; no global style reset.
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.resetToGlobalStyle).not.toHaveBeenCalled();
    expect(mocks.render).toHaveBeenCalledTimes(2);

    // Second clearOverlay is a safe no-op.
    adapter.clearOverlay();
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledTimes(1);
  });

  it('does not re-add a segmentation representation when already attached to the viewport', async () => {
    const { adapter, mocks } = createSegViewer({
      representations: [{ segmentationId: 'ds-seg-1', active: true }],
    });

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });

    expect(mocks.addSegmentationRepresentation).not.toHaveBeenCalled();
    expect(mocks.setActiveSegmentation).toHaveBeenCalledWith('vp-1', 'ds-seg-1');
    expect(mocks.setActiveSegment).toHaveBeenCalledWith('ds-seg-1', 1);
  });

  it('matches segment index by trackingId or trackingUniqueIdentifier when segmentNumber is omitted', async () => {
    const { adapter, mocks } = createSegViewer();

    await adapter.showOverlay({
      kind: 'seg',
      seriesInstanceUid: SERIES_SEG,
      trackingId: 'lesion-2',
    });
    expect(mocks.setActiveSegment).toHaveBeenLastCalledWith('ds-seg-1', 2);

    await adapter.showOverlay({
      kind: 'seg',
      seriesInstanceUid: SERIES_SEG,
      trackingUniqueIdentifier: '1.2.3.4.5',
    });
    expect(mocks.setActiveSegment).toHaveBeenLastCalledWith('ds-seg-1', 1);
  });

  it('falls back to jumpToSegmentCenter when highlightSegment is unavailable', async () => {
    const { adapter, mocks } = createSegViewer({ withHighlightSegment: false });

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });

    expect(mocks.jumpToSegmentCenter).toHaveBeenCalledWith('ds-seg-1', 1, 'vp-1', undefined, true);
    expect(mocks.render).toHaveBeenCalledTimes(1);
  });

  it('returns cleanly without throwing when no matching segmentation is loaded or service is absent', () => {
    const { adapter, mocks } = createSegViewer({ segmentations: [] });

    expect(() =>
      adapter.showOverlay({
        kind: 'seg',
        seriesInstanceUid: '1.2.840.999999.1',
        segmentNumber: 1,
      }),
    ).not.toThrow();
    expect(mocks.setActiveSegmentation).not.toHaveBeenCalled();
    expect(mocks.render).not.toHaveBeenCalled();

    // Mismatched SOPInstanceUID is also ignored cleanly.
    const v2 = createSegViewer();
    expect(() =>
      v2.adapter.showOverlay({
        kind: 'seg',
        seriesInstanceUid: SERIES_SEG,
        sopInstanceUid: '1.2.840.999999.2',
        segmentNumber: 1,
      }),
    ).not.toThrow();
    expect(v2.mocks.setActiveSegmentation).not.toHaveBeenCalled();

    // Absent segmentationService does not throw.
    const v3 = createSegViewer({ withSegmentationService: false });
    expect(() =>
      v3.adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 }),
    ).not.toThrow();
    expect(() => v3.adapter.clearOverlay()).not.toThrow();
  });

  it('handles box and slice-range overlays gracefully as safe no-op hook points', () => {
    const { adapter, mocks } = createSegViewer();
    const box: BoundingBox = {
      kind: 'box',
      seriesInstanceUid: SERIES_CT,
      sopInstanceUid: SOP_CT_1,
      x: 10,
      y: 20,
      width: 30,
      height: 40,
    };
    const sliceRange: SliceRange = {
      kind: 'slice-range',
      seriesInstanceUid: SERIES_CT,
      startInstanceNumber: 12,
      endInstanceNumber: 24,
    };

    expect(() => adapter.showOverlay(box)).not.toThrow();
    expect(() => adapter.showOverlay(sliceRange)).not.toThrow();
    expect(() => adapter.clearOverlay()).not.toThrow();
    expect(mocks.setActiveSegmentation).not.toHaveBeenCalled();
  });

  it('registers and unregisters refinement hooks cleanly and idempotently', () => {
    const { adapter } = createSegViewer();
    const hookA: RefinementHook = () => null;
    const hookB: RefinementHook = () => null;

    const unsubscribeA = adapter.registerRefinementHook(hookA);
    const unsubscribeB = adapter.registerRefinementHook(hookB);
    expect(adapter.getRefinementHooks()).toEqual([hookA, hookB]);

    unsubscribeA();
    expect(adapter.getRefinementHooks()).toEqual([hookB]);

    // Calling unsubscribe twice does not affect other hooks.
    unsubscribeA();
    expect(adapter.getRefinementHooks()).toEqual([hookB]);

    unsubscribeB();
    expect(adapter.getRefinementHooks()).toEqual([]);
  });
  it('waits for an async addSegmentationRepresentation before highlighting, and records the overlay', async () => {
    const { adapter, mocks } = createSegViewer({ asyncAdd: true });

    const pending = adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 2 });
    expect(mocks.highlightSegment).not.toHaveBeenCalled();
    await pending;

    expect(mocks.addSegmentationRepresentation).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.highlightSegment).toHaveBeenCalledWith('ds-seg-1', 2, 'vp-1', 0.9, 750, false);
    expect(mocks.highlightSegment).toHaveReturned();

    adapter.clearOverlay();
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
  });

  it('keeps the overlay active when highlightSegment throws, so clearOverlay still undoes it', async () => {
    const { adapter, mocks } = createSegViewer();
    mocks.highlightSegment.mockImplementation(() => {
      throw new Error('highlight failed');
    });

    await expect(
      adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 }),
    ).resolves.toBeUndefined();

    adapter.clearOverlay();
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
  });

  it('records the overlay when highlightSegment is unavailable and there is no viewport jump fallback', async () => {
    const { adapter, mocks, services } = createSegViewer({ withHighlightSegment: false });
    delete (services.segmentationService as any).jumpToSegmentCenter;

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });
    adapter.clearOverlay();

    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
  });

  it('does not clear a SEG overlay that was already on the viewport, and restores the previous active segmentation and segment', async () => {
    const { adapter, mocks } = createSegViewer({
      representations: [{ segmentationId: 'ds-seg-1', type: 'Labelmap' }],
      activeSegmentationId: 'ds-user-seg',
      activeSegmentIndex: 3,
    });

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 2 });
    adapter.clearOverlay();

    expect(mocks.removeRepresentationsFromViewport).not.toHaveBeenCalled();
    expect(mocks.resetToGlobalStyle).not.toHaveBeenCalled();
    expect(mocks.setActiveSegmentation).toHaveBeenLastCalledWith('vp-1', 'ds-user-seg');
    expect(mocks.setActiveSegment).toHaveBeenLastCalledWith('ds-user-seg', 3);
  });

  it('clears the prior SEG overlay before showing a box or slice-range overlay', async () => {
    const box: BoundingBox = {
      kind: 'box',
      seriesInstanceUid: SERIES_CT,
      sopInstanceUid: SOP_CT_1,
      x: 10,
      y: 20,
      width: 30,
      height: 40,
    };
    const sliceRange: SliceRange = {
      kind: 'slice-range',
      seriesInstanceUid: SERIES_CT,
      startInstanceNumber: 12,
      endInstanceNumber: 24,
    };

    for (const next of [box, sliceRange] as ExternalAiGeometry[]) {
      const { adapter, mocks } = createSegViewer();
      await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });
      await adapter.showOverlay(next);

      expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });

      adapter.clearOverlay();
      expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledTimes(1);
      expect(mocks.resetToGlobalStyle).not.toHaveBeenCalled();
    }
  });

  it('clears the prior SEG overlay before switching to another SEG overlay', async () => {
    const { adapter, mocks } = createSegViewer({
      segmentations: [
        {
          segmentationId: 'ds-seg-1',
          displaySetInstanceUID: 'ds-seg-1',
          segments: { '1': { segmentIndex: 1 } },
        },
        {
          segmentationId: 'ds-seg-2',
          SeriesInstanceUID: '1.2.840.113619.2.55.3.100.8',
          segments: { '1': { segmentIndex: 1 } },
        },
      ],
    });

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });
    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: '1.2.840.113619.2.55.3.100.8', segmentNumber: 1 });

    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.setActiveSegmentation).toHaveBeenLastCalledWith('vp-1', 'ds-seg-2');

    adapter.clearOverlay();
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-2' });
  });

  it('does not undo a SEG load that finishes after clearOverlay', async () => {
    const { adapter, mocks } = createSegViewer({ asyncAdd: true });

    const pending = adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });
    adapter.clearOverlay();
    await pending;

    expect(mocks.highlightSegment).not.toHaveBeenCalled();
    expect(mocks.setActiveSegmentation).not.toHaveBeenCalled();
    expect(mocks.attached).toEqual([]);
  });

  it('keeps a representation that a newer overlay on the same segmentation already uses, and hands it the removal', async () => {
    const { adapter, mocks, releaseAdds } = createSegViewer({ manualAdd: true });
    const overlay: SegRef = { kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 };

    const older = adapter.showOverlay(overlay);
    expect(mocks.addSegmentationRepresentation).toHaveBeenCalledTimes(1);
    // The representation finishes attaching, but the older call has not resumed yet.
    releaseAdds();
    const newer = adapter.showOverlay(overlay);
    await newer;
    expect(mocks.addSegmentationRepresentation).toHaveBeenCalledTimes(1);
    expect(mocks.highlightSegment).toHaveBeenCalledTimes(1);

    await older;

    expect(mocks.removeRepresentationsFromViewport).not.toHaveBeenCalled();
    expect(mocks.attached).toEqual([{ segmentationId: 'ds-seg-1', type: 'Labelmap' }]);

    adapter.clearOverlay();
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.attached).toEqual([]);
  });

  it('removes its stale representation when the newer overlay shows a different segmentation', async () => {
    const { adapter, mocks, releaseAdds } = createSegViewer({
      manualAdd: true,
      segmentations: [
        {
          segmentationId: 'ds-seg-1',
          displaySetInstanceUID: 'ds-seg-1',
          segments: { '1': { segmentIndex: 1 } },
        },
        {
          segmentationId: 'ds-seg-2',
          SeriesInstanceUID: '1.2.840.113619.2.55.3.100.8',
          segments: { '1': { segmentIndex: 1 } },
        },
      ],
    });

    const older = adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });
    releaseAdds();
    const newer = adapter.showOverlay({ kind: 'seg', seriesInstanceUid: '1.2.840.113619.2.55.3.100.8', segmentNumber: 1 });
    releaseAdds();
    await newer;
    await older;

    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledTimes(1);
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.attached).toEqual([{ segmentationId: 'ds-seg-2', type: 'Labelmap' }]);

    adapter.clearOverlay();
    expect(mocks.attached).toEqual([]);
  });

  it('keeps the representation when a newer overlay on the same segmentation is still loading', async () => {
    const { adapter, mocks, releaseAdds } = createSegViewer({ manualAdd: true });
    const overlay: SegRef = { kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 };

    const older = adapter.showOverlay(overlay);
    adapter.clearOverlay();
    const newer = adapter.showOverlay(overlay);
    releaseAdds();
    await Promise.all([older, newer]);

    // Both calls asked for the representation, so the mock lists it twice; it must still be attached.
    expect(mocks.attached.length).toBeGreaterThan(0);
    expect(mocks.attached.every(rep => rep.segmentationId === 'ds-seg-1')).toBe(true);
    adapter.clearOverlay();
    expect(mocks.attached).toEqual([]);
  });

  it('removes its stale representation when a newer SEG request already settled without showing an overlay', async () => {
    const overlay: SegRef = { kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 };

    // The newer SEG request finds no matching segmentation.
    {
      const { adapter, mocks, releaseAdds } = createSegViewer({ manualAdd: true });
      const older = adapter.showOverlay(overlay);
      await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: '1.2.840.113619.2.55.3.100.7', segmentNumber: 1 });
      releaseAdds();
      await older;

      expect(mocks.attached).toEqual([]);
      adapter.clearOverlay();
      expect(mocks.attached).toEqual([]);
    }

    // The newer SEG request fails because addSegmentationRepresentation rejects.
    {
      const { adapter, mocks, services, releaseAdds } = createSegViewer({ manualAdd: true });
      const older = adapter.showOverlay(overlay);
      (services.segmentationService as any).addSegmentationRepresentation = jest.fn(() =>
        Promise.reject(new Error('representation failed')),
      );
      await adapter.showOverlay(overlay);
      releaseAdds();
      await older;

      expect(mocks.attached).toEqual([]);
    }
  });

  it('hides again a segment that was hidden before the overlay revealed it on an attached representation', async () => {
    const { adapter, mocks } = createSegViewer({
      representations: [{ segmentationId: 'ds-seg-1', type: 'Labelmap' }],
      segmentVisible: false,
    });

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 2 });
    expect(mocks.setSegmentVisibility).toHaveBeenLastCalledWith('vp-1', 'ds-seg-1', 2, true);

    adapter.clearOverlay();
    expect(mocks.setSegmentVisibility).toHaveBeenLastCalledWith('vp-1', 'ds-seg-1', 2, false);
    expect(mocks.removeRepresentationsFromViewport).not.toHaveBeenCalled();
  });

  it('reads a hidden segment from the representation when getSegmentVisibility is not available', async () => {
    const { adapter, mocks } = createSegViewer({
      representations: [
        {
          segmentationId: 'ds-seg-1',
          type: 'Labelmap',
          segments: { '1': { segmentIndex: 1, visible: true }, '2': { segmentIndex: 2, visible: false } },
        },
      ],
    });

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 2 });
    adapter.clearOverlay();

    expect(mocks.setSegmentVisibility).toHaveBeenLastCalledWith('vp-1', 'ds-seg-1', 2, false);
  });

  it('leaves a segment visible on clear when it was visible before, or when visibility is unknown', async () => {
    for (const options of [
      { representations: [{ segmentationId: 'ds-seg-1', type: 'Labelmap' }], segmentVisible: true },
      { representations: [{ segmentationId: 'ds-seg-1', type: 'Labelmap' }] },
      {},
    ]) {
      const { adapter, mocks } = createSegViewer(options);

      await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, segmentNumber: 1 });
      adapter.clearOverlay();

      expect(mocks.setSegmentVisibility).not.toHaveBeenCalledWith('vp-1', 'ds-seg-1', 1, false);
    }
  });

  it('highlights no segment when neither segmentNumber nor a tracking identifier resolves', async () => {
    const { adapter, mocks } = createSegViewer();

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG });
    expect(mocks.setActiveSegment).not.toHaveBeenCalled();
    expect(mocks.highlightSegment).not.toHaveBeenCalled();

    await adapter.showOverlay({ kind: 'seg', seriesInstanceUid: SERIES_SEG, trackingId: 'missing-lesion' });
    expect(mocks.setActiveSegment).not.toHaveBeenCalled();
    expect(mocks.highlightSegment).not.toHaveBeenCalled();
  });

  it('does not match a segmentation whose SOP instance is unknown against a named SOP instance', async () => {
    const { adapter, mocks } = createSegViewer({
      segmentations: [
        {
          segmentationId: 'ds-seg-unknown-sop',
          SeriesInstanceUID: SERIES_SEG,
          segments: { '1': { segmentIndex: 1 } },
        },
      ],
    });

    await adapter.showOverlay({
      kind: 'seg',
      seriesInstanceUid: SERIES_SEG,
      sopInstanceUid: SOP_SEG_1,
      segmentNumber: 1,
    });

    expect(mocks.setActiveSegmentation).not.toHaveBeenCalled();
    expect(mocks.highlightSegment).not.toHaveBeenCalled();
  });
});

describe('CandidateViewportBridge', () => {
  const image = { studyInstanceUid: STUDY, seriesInstanceUid: SERIES_CT, sopInstanceUid: SOP_CT_1 };
  const seg: ExternalAiGeometry = { kind: 'seg', seriesInstanceUid: SERIES_SEG, sopInstanceUid: SOP_SEG_1, segmentNumber: 1 };

  it('calls showImage and showOverlay on onJump when both are present', async () => {
    const showImage = jest.fn();
    const showOverlay = jest.fn();
    const clearOverlay = jest.fn();
    const bridge = new CandidateViewportBridge({
      capabilities: { showImage: true, showOverlay: true },
      showImage,
      showOverlay,
      clearOverlay,
    });

    await bridge.onJump({ image, geometry: seg });

    expect(showImage).toHaveBeenCalledTimes(1);
    expect(showImage).toHaveBeenCalledWith(image);
    expect(showOverlay).toHaveBeenCalledTimes(1);
    expect(showOverlay).toHaveBeenCalledWith(seg);
  });

  it('handles image-only, geometry-only, and unsupported overlay adapters on onJump', async () => {
    const showImage = jest.fn();
    const showOverlay = jest.fn();
    const bridge = new CandidateViewportBridge({
      capabilities: { showImage: true, showOverlay: true },
      showImage,
      showOverlay,
    });

    await bridge.onJump({ image });
    expect(showImage).toHaveBeenCalledTimes(1);
    expect(showOverlay).not.toHaveBeenCalled();

    await bridge.onJump({ geometry: seg });
    expect(showImage).toHaveBeenCalledTimes(1);
    expect(showOverlay).toHaveBeenCalledTimes(1);

    const noOverlayShow = jest.fn();
    const noOverlayBridge = new CandidateViewportBridge({
      capabilities: { showImage: true, showOverlay: false },
      showImage: jest.fn(),
      showOverlay: noOverlayShow,
    });
    await noOverlayBridge.onJump({ image, geometry: seg });
    expect(noOverlayShow).not.toHaveBeenCalled();
  });

  it('swallows adapter errors during onJump so navigation and overlay stay resilient', async () => {
    const showOverlay = jest.fn();
    const bridge = new CandidateViewportBridge({
      showImage: () => {
        throw new Error('scroll failed');
      },
      showOverlay,
    });

    await expect(bridge.onJump({ image, geometry: seg })).resolves.toBeUndefined();
    expect(showOverlay).toHaveBeenCalledWith(seg);
  });

  it('calls showOverlay when geometry is provided and clearOverlay when cleared', () => {
    const showOverlay = jest.fn();
    const clearOverlay = jest.fn();
    const bridge = new CandidateViewportBridge({ showOverlay, clearOverlay });

    bridge.onOverlay({ geometry: seg });
    expect(showOverlay).toHaveBeenCalledWith(seg);
    expect(clearOverlay).not.toHaveBeenCalled();

    bridge.onOverlay({ geometry: null });
    bridge.onOverlay(null);
    bridge.clear();
    expect(clearOverlay).toHaveBeenCalledTimes(3);
  });

  it('works end-to-end with OhifViewerAdapter', async () => {
    const { adapter, mocks } = createSegViewer();
    const bridge = new CandidateViewportBridge(adapter);

    await bridge.onJump({ image, geometry: seg });

    expect(mocks.setImageIdIndex).toHaveBeenCalledWith(0);
    expect(mocks.setActiveSegmentation).toHaveBeenCalledWith('vp-1', 'ds-seg-1');
    expect(mocks.setActiveSegment).toHaveBeenCalledWith('ds-seg-1', 1);
    expect(mocks.highlightSegment).toHaveBeenCalledWith('ds-seg-1', 1, 'vp-1', 0.9, 750, false);

    bridge.clear();
    expect(mocks.removeRepresentationsFromViewport).toHaveBeenCalledWith('vp-1', { segmentationId: 'ds-seg-1' });
    expect(mocks.resetToGlobalStyle).not.toHaveBeenCalled();
  });

  it('waits for showImage to finish loading before showing the overlay', async () => {
    const order: string[] = [];
    let finishLoad: () => void = () => {};
    const showImage = jest.fn(() => new Promise<void>(resolve => {
      finishLoad = () => {
        order.push('image');
        resolve();
      };
    }));
    const showOverlay = jest.fn(async () => {
      order.push('overlay');
    });
    const bridge = new CandidateViewportBridge({ showImage, showOverlay });

    const pending = bridge.onJump({ image, geometry: seg });
    await Promise.resolve();
    expect(showOverlay).not.toHaveBeenCalled();

    finishLoad();
    await pending;

    expect(order).toEqual(['image', 'overlay']);
  });

  it('still shows the overlay when the image navigation rejects', async () => {
    const showOverlay = jest.fn();
    const bridge = new CandidateViewportBridge({
      showImage: () => Promise.reject(new Error('load failed')),
      showOverlay,
    });

    await expect(bridge.onJump({ image, geometry: seg })).resolves.toBeUndefined();
    expect(showOverlay).toHaveBeenCalledWith(seg);
  });
});

describe('OhifViewerAdapter UID validation', () => {
  it('rejects identifiers whose separators are not dots', async () => {
    for (const bad of ['1x2x840', '1.2a3', '1.2.840x']) {
      const { adapter, services } = createSegViewer();
      (services.displaySetService as any).getDisplaySetByUID = () => ({
        displaySetInstanceUID: 'ds-ct',
        StudyInstanceUID: bad,
        SeriesInstanceUID: SERIES_CT,
        instances: [{ SOPInstanceUID: SOP_CT_1 }],
      });
      await expect(adapter.getCurrentImage()).resolves.toBeNull();
    }
    const { adapter } = createSegViewer();
    await expect(adapter.getCurrentImage()).resolves.toEqual({
      studyInstanceUid: STUDY,
      seriesInstanceUid: SERIES_CT,
      sopInstanceUid: SOP_CT_1,
    });
  });
});

describe('OhifViewerAdapter Box, SliceRange, and RefinementHook support', () => {
  function createRichViewer(options?: { enableRefinement?: boolean }) {
    const setImageIdIndex = jest.fn();
    const render = jest.fn();
    const showBoxDispose = jest.fn();
    const showRangeDispose = jest.fn();
    const showBox = jest.fn(() => showBoxDispose);
    const showSliceRange = jest.fn(() => showRangeDispose);

    const ctDisplaySet = {
      displaySetInstanceUID: 'ds-ct-1',
      StudyInstanceUID: STUDY,
      SeriesInstanceUID: SERIES_CT,
      instances: [
        { SOPInstanceUID: SOP_CT_1, InstanceNumber: 10 },
        { SOPInstanceUID: '1.2.840.113619.2.55.3.100.1.2', InstanceNumber: 11 },
        { SOPInstanceUID: '1.2.840.113619.2.55.3.100.1.3', InstanceNumber: 12 },
        { SOPInstanceUID: '1.2.840.113619.2.55.3.100.1.4', InstanceNumber: 13 },
        { SOPInstanceUID: '1.2.840.113619.2.55.3.100.1.5', InstanceNumber: 14 },
      ],
    };

    const viewports = new Map([['vp-1', { displaySetInstanceUIDs: ['ds-ct-1'] }]]);
    const services = {
      displaySetService: {
        getActiveDisplaySets: jest.fn(() => [ctDisplaySet]),
      },
      viewportGridService: {
        getActiveViewportId: jest.fn(() => 'vp-1'),
        getState: jest.fn(() => ({ activeViewportId: 'vp-1', viewports })),
        setDisplaySetsForViewports: jest.fn(),
      },
      cornerstoneViewportService: {
        getCornerstoneViewport: jest.fn(() => ({
          setImageIdIndex,
          render,
        })),
      },
    };

    const adapter = new OhifViewerAdapter(
      { services },
      {
        overlayRenderer: { showBox, showSliceRange },
        ...(options?.enableRefinement !== undefined ? { enableRefinement: options.enableRefinement } : {}),
      },
    );

    return {
      adapter,
      mocks: { setImageIdIndex, render, showBox, showBoxDispose, showSliceRange, showRangeDispose },
    };
  }

  it('renders and clears a Box overlay cleanly without breaking subsequent overlays', async () => {
    const { adapter, mocks } = createRichViewer();
    const box = {
      kind: 'box' as const,
      seriesInstanceUid: SERIES_CT,
      sopInstanceUid: '1.2.840.113619.2.55.3.100.1.2',
      x: 40,
      y: 60,
      width: 120,
      height: 90,
    };

    await adapter.showOverlay(box);
    expect(mocks.setImageIdIndex).toHaveBeenCalledWith(1);
    expect(mocks.showBox).toHaveBeenCalledWith('vp-1', box);
    expect(mocks.render).toHaveBeenCalled();

    adapter.clearOverlay();
    expect(mocks.showBoxDispose).toHaveBeenCalledTimes(1);
  });

  it('ignores Box overlays with invalid bounds', async () => {
    const { adapter, mocks } = createRichViewer();
    await adapter.showOverlay({
      kind: 'box',
      seriesInstanceUid: SERIES_CT,
      sopInstanceUid: SOP_CT_1,
      x: 10,
      y: 10,
      width: 0,
      height: 20,
    });
    expect(mocks.showBox).not.toHaveBeenCalled();
  });

  it('navigates to the midpoint of a SliceRange overlay and clears cleanly', async () => {
    const { adapter, mocks } = createRichViewer();
    const range = {
      kind: 'slice-range' as const,
      seriesInstanceUid: SERIES_CT,
      startInstanceNumber: 11,
      endInstanceNumber: 13,
    };

    await adapter.showOverlay(range);
    // Instance numbers 11..13 map to indices 1..3; midpoint is index 2.
    expect(mocks.setImageIdIndex).toHaveBeenCalledWith(2);
    expect(mocks.showSliceRange).toHaveBeenCalledWith('vp-1', range, {
      startIndex: 1,
      endIndex: 3,
      currentIndex: 2,
    });
    expect(mocks.render).toHaveBeenCalled();

    adapter.clearOverlay();
    expect(mocks.showRangeDispose).toHaveBeenCalledTimes(1);
  });

  it('keeps refinement disabled by default and invokes registered providers when config-enabled', async () => {
    // Off by default even if a hook is registered.
    {
      const { adapter } = createRichViewer();
      const hook = jest.fn(() => ({
        geometry: { kind: 'seg' as const, seriesInstanceUid: SERIES_SEG, segmentNumber: 1 },
      }));
      adapter.registerRefinementHook(hook);
      expect(adapter.capabilities.refinement).toBe(false);
      const res = await adapter.invokeRefinement(
        { candidateId: 'cand-1', geometry: { kind: 'box', seriesInstanceUid: SERIES_CT, sopInstanceUid: SOP_CT_1, x: 1, y: 1, width: 10, height: 10 } },
        { kind: 'point', x: 5, y: 5, label: 'positive' },
      );
      expect(res).toBeNull();
      expect(hook).not.toHaveBeenCalled();
    }

    // Enabled via config, off until a provider is registered, then active until unsubscribed.
    {
      const { adapter, mocks } = createRichViewer({ enableRefinement: true });
      expect(adapter.capabilities.refinement).toBe(false);

      const failingHook = jest.fn(() => {
        throw new Error('provider unavailable');
      });
      const refinedBox = {
        kind: 'box' as const,
        seriesInstanceUid: SERIES_CT,
        sopInstanceUid: SOP_CT_1,
        x: 12,
        y: 14,
        width: 55,
        height: 45,
      };
      const workingHook = jest.fn(async () => ({
        geometry: refinedBox,
        measurements: [{ name: 'Long axis', value: 14.2, unit: 'mm' }],
      }));

      const unsubFail = adapter.registerRefinementHook(failingHook);
      const unsubWork = adapter.registerRefinementHook(workingHook);
      expect(adapter.capabilities.refinement).toBe(true);

      const bridge = new CandidateViewportBridge(adapter);
      const prompt = { kind: 'box' as const, x: 10, y: 10, width: 60, height: 50 };
      const result = await bridge.onRefine(
        { candidateId: 'cand-2', geometry: { kind: 'box', seriesInstanceUid: SERIES_CT, sopInstanceUid: SOP_CT_1, x: 10, y: 10, width: 60, height: 50 } },
        prompt,
      );

      expect(failingHook).toHaveBeenCalledTimes(1);
      expect(workingHook).toHaveBeenCalledWith(
        expect.objectContaining({ candidateId: 'cand-2', prompt }),
      );
      expect(result?.geometry).toEqual(refinedBox);
      // CandidateViewportBridge refreshes the overlay with the refined geometry.
      expect(mocks.showBox).toHaveBeenCalledWith('vp-1', refinedBox);

      unsubFail();
      unsubWork();
      expect(adapter.capabilities.refinement).toBe(false);
      const afterUnsub = await adapter.invokeRefinement({
        candidateId: 'cand-2',
        geometry: refinedBox,
      });
      expect(afterUnsub).toBeNull();
    }
  });
});

describe('OhifViewerAdapter default Box overlay placement', () => {
  type Listener = (event: Event) => void;

  function createDomViewer(options?: { withTransform?: boolean; currentIndex?: number }) {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const state = { scale: 2, offsetX: 10, offsetY: 20, index: options?.currentIndex ?? 0 };
    const worldToCanvas = jest.fn((w: ArrayLike<number>) => [Number(w[0]) * state.scale + state.offsetX, Number(w[1]) * state.scale + state.offsetY]);
    const indexToWorld = jest.fn((p: ArrayLike<number>) => [Number(p[0]), Number(p[1]), 0]);
    const viewport: Record<string, unknown> = {
      element,
      setImageIdIndex: jest.fn((i: number) => {
        state.index = i;
      }),
      getCurrentImageIdIndex: jest.fn(() => state.index),
      render: jest.fn(),
    };
    if (options?.withTransform !== false) {
      viewport.worldToCanvas = worldToCanvas;
      viewport.getImageData = () => ({ imageData: { indexToWorld } });
    }
    const ctDisplaySet = {
      displaySetInstanceUID: 'ds-ct-1',
      StudyInstanceUID: STUDY,
      SeriesInstanceUID: SERIES_CT,
      instances: [
        { SOPInstanceUID: SOP_CT_1, InstanceNumber: 10 },
        { SOPInstanceUID: '1.2.840.113619.2.55.3.100.1.2', InstanceNumber: 11 },
      ],
    };
    const viewports = new Map([['vp-1', { displaySetInstanceUIDs: ['ds-ct-1'] }]]);
    const services = {
      displaySetService: { getActiveDisplaySets: jest.fn(() => [ctDisplaySet]) },
      viewportGridService: {
        getActiveViewportId: jest.fn(() => 'vp-1'),
        getState: jest.fn(() => ({ activeViewportId: 'vp-1', viewports })),
        setDisplaySetsForViewports: jest.fn(),
      },
      cornerstoneViewportService: { getCornerstoneViewport: jest.fn(() => viewport) },
    };
    const adapter = new OhifViewerAdapter({ services });
    return { adapter, element, state, viewport };
  }

  const box: BoundingBox = {
    kind: 'box',
    seriesInstanceUid: SERIES_CT,
    sopInstanceUid: SOP_CT_1,
    x: 10,
    y: 20,
    width: 30,
    height: 40,
  };

  const overlayNode = (element: HTMLElement) => element.querySelector<HTMLElement>('[data-hartren-overlay="box"]');

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('projects image-space box coordinates to canvas coordinates and re-projects on camera and resize changes', async () => {
    const { adapter, element, state } = createDomViewer();
    const addSpy = jest.spyOn(element, 'addEventListener');
    const removeSpy = jest.spyOn(element, 'removeEventListener');

    await adapter.showOverlay(box);
    const node = overlayNode(element);
    expect(node).not.toBeNull();
    // canvas = image * 2 + (10, 20): not the raw image pixels (10, 20, 30, 40).
    expect(node!.style.left).toBe('30px');
    expect(node!.style.top).toBe('60px');
    expect(node!.style.width).toBe('60px');
    expect(node!.style.height).toBe('80px');
    expect(addSpy.mock.calls.map(c => c[0])).toEqual(expect.arrayContaining(['CORNERSTONE_CAMERA_MODIFIED', 'CORNERSTONE_IMAGE_RENDERED']));

    // Zoom/pan: camera changes, the box follows.
    state.scale = 3;
    state.offsetX = 0;
    state.offsetY = 5;
    element.dispatchEvent(new Event('CORNERSTONE_CAMERA_MODIFIED'));
    expect(node!.style.left).toBe('30px');
    expect(node!.style.top).toBe('65px');
    expect(node!.style.width).toBe('90px');
    expect(node!.style.height).toBe('120px');

    state.scale = 1;
    window.dispatchEvent(new Event('resize'));
    expect(node!.style.left).toBe('10px');
    expect(node!.style.top).toBe('25px');
    expect(node!.style.width).toBe('30px');
    expect(node!.style.height).toBe('40px');

    // Scrolling to another slice hides the box; returning shows it again.
    state.index = 1;
    element.dispatchEvent(new Event('CORNERSTONE_IMAGE_RENDERED'));
    expect(node!.style.display).toBe('none');
    state.index = 0;
    element.dispatchEvent(new Event('CORNERSTONE_IMAGE_RENDERED'));
    expect(node!.style.display).toBe('');

    adapter.clearOverlay();
    expect(overlayNode(element)).toBeNull();
    const removed = removeSpy.mock.calls.map(c => c[0]);
    expect(removed).toEqual(expect.arrayContaining(['CORNERSTONE_CAMERA_MODIFIED', 'CAMERA_MODIFIED', 'CORNERSTONE_IMAGE_RENDERED', 'IMAGE_RENDERED']));

    // Listeners are gone: later camera events do not touch anything.
    state.scale = 4;
    element.dispatchEvent(new Event('CORNERSTONE_CAMERA_MODIFIED'));
    expect(overlayNode(element)).toBeNull();
  });

  it('disconnects the ResizeObserver on clearOverlay', async () => {
    const disconnect = jest.fn();
    const observe = jest.fn();
    const original = (globalThis as any).ResizeObserver;
    (globalThis as any).ResizeObserver = class {
      observe = observe;
      disconnect = disconnect;
    };
    try {
      const { adapter, element } = createDomViewer();
      await adapter.showOverlay(box);
      expect(observe).toHaveBeenCalledWith(element);
      adapter.clearOverlay();
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as any).ResizeObserver = original;
    }
  });

  it('draws nothing when the viewport has no coordinate transform', async () => {
    const { adapter, element } = createDomViewer({ withTransform: false });
    await adapter.showOverlay(box);
    expect(overlayNode(element)).toBeNull();
    expect(() => adapter.clearOverlay()).not.toThrow();
  });

  it('does not draw a box when the target series or SOP instance is missing', async () => {
    const { adapter, element } = createDomViewer();
    await adapter.showOverlay({ ...box, seriesInstanceUid: '1.2.840.113619.2.55.3.100.77', sopInstanceUid: '1.2.840.113619.2.55.3.100.77.1' });
    expect(overlayNode(element)).toBeNull();

    await adapter.showOverlay({ ...box, sopInstanceUid: '1.2.840.113619.2.55.3.100.1.99' });
    expect(overlayNode(element)).toBeNull();

    // A valid target still draws afterwards.
    await adapter.showOverlay(box);
    expect(overlayNode(element)).not.toBeNull();

    // Switching to a missing target clears the previous box instead of leaving it on screen.
    await adapter.showOverlay({ ...box, sopInstanceUid: '1.2.840.113619.2.55.3.100.1.99' });
    expect(overlayNode(element)).toBeNull();
  });

  it('does not draw a box when the viewport ends up on a different image', async () => {
    const { adapter, element, viewport } = createDomViewer();
    (viewport.setImageIdIndex as jest.Mock).mockImplementation(() => undefined);
    (viewport.getCurrentImageIdIndex as jest.Mock).mockImplementation(() => 1);
    await adapter.showOverlay(box);
    expect(overlayNode(element)).toBeNull();
  });
});
