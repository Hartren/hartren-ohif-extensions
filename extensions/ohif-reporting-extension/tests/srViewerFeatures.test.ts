import {
  buildPriorExamName,
  formatImagePosition,
  formatMeasurementDisplay,
  formatReadableLesionLabel,
} from '../src/reporting/measurementDisplay';
import {
  parseDicomSrDataset,
  resolvePriorStudyExamMetadata,
} from '../src/reporting/dicomSr';
import {
  OhifViewerAdapter,
  SrAxisAnnotationManager,
  createOhifSrAxisAnnotationManager,
  isLesionSegment,
} from '../src/sdk';
import {
  FUSED_PET_CT_PROTOCOL_ID,
  fusedPetCtHangingProtocol,
} from '../../../modes/ohif-reporting-mode/src/fusedPetCtHangingProtocol';
import {
  isCrossStudySyncSuppressed,
  runWithoutCrossStudySync,
} from '../../../modes/ohif-reporting-mode/src/crossStudySliceSync';

describe('SR viewer features', () => {
  it('shared measurement rounding and readable units', () => {
    expect(formatMeasurementDisplay('6.114251', 'mm', 'Long Axis').formatted).toBe('6 mm');
    expect(formatMeasurementDisplay('2.01', '{SUVbw}g/ml', 'SUVmax').formatted).toBe('SUVmax 2.0');
    expect(formatMeasurementDisplay('85.572115', 'mm3', 'Volume').formatted).toBe('86 mm³');
    expect(formatMeasurementDisplay('6.112294', 'mm3', 'Volume').formatted).toBe('6.1 mm³');
  });

  it('builds typed prior exam name strictly from prior study display sets and extracts priorLesions', () => {
    expect(
      buildPriorExamName({
        modalities: ['PT', 'CT', 'SR', 'SEG'],
        radiopharmaceuticalCode: { scheme: 'SRT', code: 'C-B1031', meaning: 'Fluorodeoxyglucose F^18^' },
        studyDescription: 'NPETSB',
      }),
    ).toBe('FDG PET/CT');
    expect(buildPriorExamName({ modalities: ['SR', 'SEG'], studyDescription: 'NPETSB' })).toBeUndefined();

    const parsed = parseDicomSrDataset({
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.33',
      Modality: 'SR',
      StudyInstanceUID: '1.2.3.prior',
      StudyDate: '20250106',
      StudyDescription: 'NPETSB',
      ContentTemplateSequence: [{ TemplateIdentifier: '1500' }],
      ContentSequence: [
        {
          ValueType: 'CONTAINER',
          ConceptNameCodeSequence: [{ CodeValue: '126010', CodingSchemeDesignator: 'DCM', CodeMeaning: 'Imaging Measurements' }],
          ContentSequence: [
            {
              ValueType: 'CONTAINER',
              ConceptNameCodeSequence: [{ CodeValue: '125007', CodingSchemeDesignator: 'DCM', CodeMeaning: 'Measurement Group' }],
              ContentSequence: [
                { ValueType: 'TEXT', ConceptNameCodeSequence: [{ CodeValue: '112039', CodingSchemeDesignator: 'DCM', CodeMeaning: 'Tracking Identifier' }], TextValue: 'L1' },
                { ValueType: 'UIDREF', ConceptNameCodeSequence: [{ CodeValue: '112040', CodingSchemeDesignator: 'DCM', CodeMeaning: 'Tracking Unique Identifier' }], UID: '1.2.3.track.1' },
                {
                  ValueType: 'CODE',
                  ConceptNameCodeSequence: [{ CodeValue: '363698007', CodingSchemeDesignator: 'SCT', CodeMeaning: 'Finding Site' }],
                  ConceptCodeSequence: [{ CodeValue: '44714003', CodingSchemeDesignator: 'SCT', CodeMeaning: 'Upper lobe of lung' }],
                  ContentSequence: [
                    {
                      ValueType: 'CODE',
                      ConceptNameCodeSequence: [{ CodeValue: '272741003', CodingSchemeDesignator: 'SCT', CodeMeaning: 'Laterality' }],
                      ConceptCodeSequence: [{ CodeValue: '7771000', CodingSchemeDesignator: 'SCT', CodeMeaning: 'Left' }],
                    },
                  ],
                },
                {
                  ValueType: 'NUM',
                  ConceptNameCodeSequence: [{ CodeValue: '410668003', CodingSchemeDesignator: 'SCT', CodeMeaning: 'Length' }],
                  MeasuredValueSequence: [{ NumericValue: '43.2', MeasurementUnitsCodeSequence: [{ CodeValue: 'mm', CodingSchemeDesignator: 'UCUM', CodeMeaning: 'millimeter' }] }],
                },
              ],
            },
          ],
        },
      ],
    });

    const resolved = resolvePriorStudyExamMetadata(parsed, [
      { StudyInstanceUID: '1.2.3.current', Modality: 'MR' },
      { StudyInstanceUID: '1.2.3.prior', Modality: 'CT' },
      { StudyInstanceUID: '1.2.3.prior', Modality: 'PT' },
      { StudyInstanceUID: '1.2.3.prior', Modality: 'SEG' },
    ]);
    expect(resolved.examName).toBe('PET/CT');
    expect(resolved.priorText).toContain('Exam: PET/CT');
    expect(resolved.priorText).not.toContain('Study: NPETSB');
    expect(resolved.priorLesions).toHaveLength(1);
    expect(resolved.priorLesions![0].trackingUid).toBe('1.2.3.track.1');
    expect(resolved.priorLesions![0].lateralityCode?.code).toBe('7771000');
    expect(resolved.priorLesions![0].measurements[0].value).toBe(43.2);
  });

  it('readable timepoint-specific lesion labels', () => {
    expect(formatReadableLesionLabel({ index: 1, timepoint: 'current', laterality: 'left', findingSite: 'upper lobe' })).toBe(
      'Lesion 1 · Left upper lobe',
    );
    expect(formatReadableLesionLabel({ index: 1, timepoint: 'prior', laterality: 'left', findingSite: 'upper lobe' })).toBe(
      'Prior lesion 1 · Left upper lobe',
    );
  });

  it('SrAxisAnnotationManager draws locked Length annotations per FrameOfReference without measurementService and supports init+runtime options', () => {
    const added: Record<string, unknown>[] = [];
    const removed: string[] = [];
    const locked: Array<[string, boolean]> = [];
    let rendered = 0;

    const mgr = new SrAxisAnnotationManager(
      {
        addAnnotation: (ann) => { added.push(ann); },
        removeAnnotation: (uid) => { removed.push(uid); },
        setAnnotationLocked: (uid, isLocked) => { locked.push([uid, isLocked]); },
        imageToWorldCoords: (_imgId, [c, r]) => [c * 0.5, r * 0.5, -120],
        renderAllViewports: () => { rendered += 1; },
      },
      (item) => (item.sopInstanceUid === 'sop-1' ? { imageId: 'wadors:ct-1', frameOfReferenceUID: 'for-ct' } : null),
      { enabled: true },
    );

    const res = mgr.syncItems([
      {
        itemId: 'item-1',
        srKey: 'sr-1',
        sopInstanceUid: 'sop-1',
        srGeometry: { graphicType: 'POLYLINE', points: [[10, 20], [50, 60]] } as any,
      },
    ]);
    expect(res.addedIds).toEqual(['hartren-sr-axis:sr-1:item-1:0']);
    expect(added).toHaveLength(1);
    expect((added[0].metadata as any).FrameOfReferenceUID).toBe('for-ct');
    expect((added[0].metadata as any).toolName).toBe('Length');
    expect(locked).toEqual([['hartren-sr-axis:sr-1:item-1:0', true]]);
    expect(rendered).toBeGreaterThan(0);

    const optEvents: boolean[] = [];
    mgr.on('options:changed', (o) => optEvents.push(o.enabled));
    mgr.setOptions({ enabled: false });
    expect(optEvents).toEqual([false]);
    expect(removed).toContain('hartren-sr-axis:sr-1:item-1:0');
  });

  it('OhifViewerAdapter jumps in place on fused viewports, resolves Image N of M, and preloads lesion-only SEG across study viewports', async () => {
    const jumpToWorld = jest.fn();
    const setDisplaySetsForViewports = jest.fn();
    const addRep = jest.fn();
    const setSegVis = jest.fn();
    const segLoad = jest.fn(async () => {});

    const viewports = new Map<string, any>([
      ['vp-fused', { displaySetInstanceUIDs: ['ds-ct', 'ds-pt'] }],
      ['vp-ct', { displaySetInstanceUIDs: ['ds-ct'] }],
      ['vp-prior', { displaySetInstanceUIDs: ['ds-prior-ct'] }],
    ]);
    const displaySets = [
      {
        displaySetInstanceUID: 'ds-ct',
        StudyInstanceUID: 'study-curr',
        SeriesInstanceUID: 'ser-ct',
        Modality: 'CT',
        FrameOfReferenceUID: 'for-curr',
        instances: [
          { SOPInstanceUID: 'sop-1', InstanceNumber: 2, ImagePositionPatient: [1, 2, -100] },
          { SOPInstanceUID: 'sop-2', InstanceNumber: 1, ImagePositionPatient: [1, 2, -95] },
        ],
      },
      {
        displaySetInstanceUID: 'ds-pt',
        StudyInstanceUID: 'study-curr',
        SeriesInstanceUID: 'ser-pt',
        Modality: 'PT',
        FrameOfReferenceUID: 'for-curr',
        instances: [],
      },
      {
        displaySetInstanceUID: 'ds-prior-ct',
        StudyInstanceUID: 'study-prior',
        SeriesInstanceUID: 'ser-prior-ct',
        Modality: 'CT',
        FrameOfReferenceUID: 'for-prior',
        instances: [{ SOPInstanceUID: 'sop-prior-1', InstanceNumber: 1, ImagePositionPatient: [5, 6, -50] }],
      },
    ];

    const priorJumpToWorld = jest.fn();
    const servicesManager = {
      services: {
        displaySetService: { getActiveDisplaySets: () => displaySets, getDisplaySetByUID: (u: string) => displaySets.find((d) => d.displaySetInstanceUID === u) },
        viewportGridService: {
          getActiveViewportId: () => 'vp-fused',
          getState: () => ({ activeViewportId: 'vp-fused', viewports }),
          setDisplaySetsForViewports,
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: (id: string) =>
            id === 'vp-prior'
              ? { jumpToWorld: priorJumpToWorld, getFrameOfReferenceUID: () => 'for-prior', render: jest.fn() }
              : { jumpToWorld, getFrameOfReferenceUID: () => 'for-curr', render: jest.fn() },
        },
        segmentationService: {
          getSegmentation: () => ({
            segmentationId: 'ds-seg',
            segments: {
              1: { segmentIndex: 1, label: 'Liver' },
              2: { segmentIndex: 2, label: 'Lung Lesion 1' },
            },
          }),
          getSegmentationRepresentations: () => [],
          addSegmentationRepresentation: addRep,
          setSegmentVisibility: setSegVis,
        },
      },
    };

    const adapter = new OhifViewerAdapter(servicesManager as any);

    // resolveImagePosition sorts by InstanceNumber (sop-2 is #1, sop-1 is #2)
    const pos = adapter.resolveImagePosition({ studyUid: 'study-curr', seriesUid: 'ser-ct', sopUid: 'sop-1' });
    expect(formatImagePosition(pos)).toBe('Image 2 of 2');

    // jumpToComparisonLesion keeps fused viewport, uses jumpToWorld, moves prior viewport, suppresses sync
    let suppressedDuringJump = false;
    const jumpRes = await adapter.jumpToComparisonLesion({
      current: { studyInstanceUid: 'study-curr', seriesInstanceUid: 'ser-ct', sopInstanceUid: 'sop-1' },
      prior: { studyInstanceUid: 'study-prior', seriesInstanceUid: 'ser-prior-ct', sopInstanceUid: 'sop-prior-1' },
      runWithoutSync: (fn) =>
        runWithoutCrossStudySync(() => {
          suppressedDuringJump = isCrossStudySyncSuppressed();
          return fn();
        }),
    });
    expect(jumpRes).toEqual({ currentJumped: true, priorJumped: true });
    expect(suppressedDuringJump).toBe(true);
    expect(isCrossStudySyncSuppressed()).toBe(false);
    expect(jumpToWorld).toHaveBeenCalledWith([1, 2, -100]);
    expect(priorJumpToWorld).toHaveBeenCalledWith([5, 6, -50]);
    expect(setDisplaySetsForViewports).not.toHaveBeenCalled();

    // preloadAndOverlaySeg loads SEG, attaches to all study viewports, shows lesion segment only
    expect(isLesionSegment({ label: 'Lung Lesion 1' })).toBe(true);
    expect(isLesionSegment({ label: 'Liver' })).toBe(false);
    const segRes = await adapter.preloadAndOverlaySeg({
      displaySetInstanceUID: 'ds-seg',
      StudyInstanceUID: 'study-curr',
      FrameOfReferenceUID: 'for-curr',
      load: segLoad,
    });
    expect(segLoad).toHaveBeenCalledTimes(1);
    expect(segRes?.attachedViewportIds).toEqual(['vp-fused', 'vp-ct']);
    expect(addRep).toHaveBeenCalledTimes(2);
    expect(setSegVis).toHaveBeenCalledWith('vp-fused', 'ds-seg', 1, false);
    expect(setSegVis).toHaveBeenCalledWith('vp-fused', 'ds-seg', 2, true);
  });

  it('keeps cross-study sync suppressed until an async callback resolves or rejects', async () => {
    let release!: () => void;
    const pending = new Promise<string>((resolve) => {
      release = () => resolve('done');
    });
    const runPromise = runWithoutCrossStudySync(async () => {
      expect(isCrossStudySyncSuppressed()).toBe(true);
      return await pending;
    });
    // Still suppressed before the promise settles!
    expect(isCrossStudySyncSuppressed()).toBe(true);
    release();
    expect(await runPromise).toBe('done');
    expect(isCrossStudySyncSuppressed()).toBe(false);

    await expect(
      runWithoutCrossStudySync(async () => {
        expect(isCrossStudySyncSuppressed()).toBe(true);
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    expect(isCrossStudySyncSuppressed()).toBe(false);
  });

  it('activates stack viewports and uses setImageIdIndex before jumpToWorld', async () => {
    const setImageIdIndex = jest.fn();
    const jumpToWorld = jest.fn();
    const setActiveViewportId = jest.fn();
    const displaySets = [
      {
        displaySetInstanceUID: 'ds-stack',
        StudyInstanceUID: 'study-1',
        SeriesInstanceUID: 'ser-1',
        Modality: 'CT',
        FrameOfReferenceUID: 'for-1',
        instances: [
          { SOPInstanceUID: 'sop-1', InstanceNumber: 1, ImagePositionPatient: [0, 0, 0] },
          { SOPInstanceUID: 'sop-2', InstanceNumber: 2, ImagePositionPatient: [0, 0, -5] },
        ],
      },
    ];
    const viewports = new Map([
      ['vp-other', { displaySetInstanceUIDs: ['ds-other'] }],
      ['vp-stack', { displaySetInstanceUIDs: ['ds-stack'] }],
    ]);
    const adapter = new OhifViewerAdapter({
      services: {
        displaySetService: { getActiveDisplaySets: () => displaySets },
        viewportGridService: {
          getActiveViewportId: () => 'vp-other',
          setActiveViewportId,
          getState: () => ({ activeViewportId: 'vp-other', viewports }),
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: () => ({
            setImageIdIndex,
            jumpToWorld,
            getFrameOfReferenceUID: () => 'for-1',
            render: jest.fn(),
          }),
        },
      },
    } as any);

    await adapter.showImage({ studyInstanceUid: 'study-1', seriesInstanceUid: 'ser-1', sopInstanceUid: 'sop-2' });
    expect(setActiveViewportId).toHaveBeenCalledWith('vp-stack');
    expect(setImageIdIndex).toHaveBeenCalledWith(1);
    expect(jumpToWorld).not.toHaveBeenCalled();
  });

  it('detaches SEG representations when overlay is disabled and unsubscribes layout listener on dispose', async () => {
    const removeRep = jest.fn();
    const layoutUnsub = jest.fn();
    const displaySets = [
      { displaySetInstanceUID: 'ds-ct', StudyInstanceUID: 'study-1', Modality: 'CT', FrameOfReferenceUID: 'for-1', instances: [] },
    ];
    const viewports = new Map([['vp-ct', { displaySetInstanceUIDs: ['ds-ct'] }]]);
    const adapter = new OhifViewerAdapter({
      services: {
        displaySetService: { getActiveDisplaySets: () => displaySets },
        viewportGridService: {
          EVENTS: { LAYOUT_CHANGED: 'layout' },
          subscribe: () => ({ unsubscribe: layoutUnsub }),
          getState: () => ({ activeViewportId: 'vp-ct', viewports }),
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: () => ({ getFrameOfReferenceUID: () => 'for-1', render: jest.fn() }),
        },
        segmentationService: {
          getSegmentation: () => ({ segmentationId: 'ds-seg', segments: { 1: { segmentIndex: 1, label: 'Lesion 1' } } }),
          getSegmentationRepresentations: () => [],
          addSegmentationRepresentation: jest.fn(),
          setSegmentVisibility: jest.fn(),
          removeRepresentationsFromViewport: removeRep,
        },
      },
    } as any);

    await adapter.preloadAndOverlaySeg({ displaySetInstanceUID: 'ds-seg', StudyInstanceUID: 'study-1', FrameOfReferenceUID: 'for-1' });
    adapter.setSegOverlayOptions({ enabled: false });
    expect(removeRep).toHaveBeenCalledWith('vp-ct', { segmentationId: 'ds-seg' });

    adapter.dispose();
    expect(layoutUnsub).toHaveBeenCalledTimes(1);
  });

  it('orders @ohif/hpCompare before hartren-fused-pet-ct so prior comparison layout wins when a prior study is loaded', () => {
    const fs = require('fs');
    const path = require('path');
    const modeSrc = fs.readFileSync(path.resolve(__dirname, '../../../modes/ohif-reporting-mode/src/index.tsx'), 'utf8');
    const start = modeSrc.indexOf('hangingProtocol:');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = modeSrc.indexOf(']', start);
    const list = modeSrc.slice(start, end);
    expect(list.indexOf('@ohif/hpCompare')).toBeGreaterThanOrEqual(0);
    expect(list.indexOf('FUSED_PET_CT_PROTOCOL_ID')).toBeGreaterThan(list.indexOf('@ohif/hpCompare'));
    expect(fusedPetCtHangingProtocol.numberOfPriorsReferenced).toBe(0);
  });

  it('createOhifSrAxisAnnotationManager reconciles SR annotations across load, reject/delete, and clearAll', () => {
    const added = new Map<string, Record<string, unknown>>();
    const removed: string[] = [];
    const render = jest.fn();
    const mgr = createOhifSrAxisAnnotationManager({
      services: {
        displaySetService: {
          getActiveDisplaySets: () => [
            {
              StudyInstanceUID: 'study-1',
              SeriesInstanceUID: 'ser-1',
              FrameOfReferenceUID: 'for-1',
              instances: [{ SOPInstanceUID: 'sop-1', imageId: 'wadors:1', FrameOfReferenceUID: 'for-1' }],
            },
          ],
        },
        cornerstoneViewportService: {
          getViewportIds: () => ['vp-1'],
          getCornerstoneViewport: () => ({ render }),
        },
        srAxisAnnotationApi: {
          addAnnotation: (ann) => { added.set(String(ann.annotationUID), ann); },
          removeAnnotation: (uid) => { added.delete(uid); removed.push(uid); },
          getAnnotation: (uid) => added.get(uid),
          imageToWorldCoords: (_id, [c, r]) => [c, r, -10],
          renderAllViewports: render,
        },
      },
    });

    const item1 = {
      itemId: 'm1',
      srKey: 'sr-1',
      studyInstanceUid: 'study-1',
      seriesInstanceUid: 'ser-1',
      sopInstanceUid: 'sop-1',
      srGeometry: { kind: 'image' as const, graphicType: 'POLYLINE' as const, points: [[10, 20], [30, 40]] as [number, number][] },
    };
    const res1 = mgr.reconcileItems([item1]);
    expect(res1.addedIds).toHaveLength(1);
    expect(added.size).toBe(1);

    // Reject/delete removes m1's annotation automatically
    mgr.reconcileItems([]);
    expect(added.size).toBe(0);
    expect(removed).toHaveLength(1);

    // Re-add then clearAll (report switch / mode exit)
    mgr.reconcileItems([item1]);
    expect(added.size).toBe(1);
    mgr.clearAll();
    expect(added.size).toBe(0);
  });

  it('draws SR axis annotations when the Cornerstone globals appear after the manager was created', () => {
    const g = globalThis as Record<string, unknown>;
    const savedTools = g.cornerstoneTools;
    const savedCore = g.cornerstone;
    delete g.cornerstoneTools;
    delete g.cornerstone;
    try {
      const mgr = createOhifSrAxisAnnotationManager({
        services: {
          displaySetService: {
            getActiveDisplaySets: () => [
              {
                StudyInstanceUID: 'study-1',
                SeriesInstanceUID: 'ser-1',
                FrameOfReferenceUID: 'for-1',
                instances: [{ SOPInstanceUID: 'sop-1', imageId: 'wadors:1', FrameOfReferenceUID: 'for-1' }],
              },
            ],
          },
        },
      });
      const item = {
        itemId: 'm1',
        srKey: 'sr-1',
        studyInstanceUid: 'study-1',
        seriesInstanceUid: 'ser-1',
        sopInstanceUid: 'sop-1',
        srGeometry: { kind: 'image' as const, graphicType: 'POLYLINE' as const, points: [[10, 20], [30, 40]] as [number, number][] },
      };
      const before = mgr.reconcileItems([item]);
      expect(before.addedIds).toEqual([]);
      expect(before.pendingItemIds).toEqual(['m1']);

      const added: Record<string, unknown>[] = [];
      g.cornerstoneTools = {
        annotation: {
          state: { addAnnotation: (ann: Record<string, unknown>) => { added.push(ann); }, removeAnnotation: () => {}, getAnnotation: () => undefined },
          locking: { setAnnotationLocked: () => {} },
        },
      };
      g.cornerstone = { utilities: { imageToWorldCoords: (_id: string, [c, r]: [number, number]) => [c, r, -10] } };
      const after = mgr.retryPending();
      expect(after.addedIds).toHaveLength(1);
      expect(added).toHaveLength(1);
    } finally {
      if (savedTools === undefined) delete g.cornerstoneTools; else g.cornerstoneTools = savedTools;
      if (savedCore === undefined) delete g.cornerstone; else g.cornerstone = savedCore;
    }
  });

  it('fused PET/CT hanging protocol uses axial volume viewports on toolGroup default', () => {
    expect(FUSED_PET_CT_PROTOCOL_ID).toBe('hartren-fused-pet-ct');
    const vps = fusedPetCtHangingProtocol.stages[0].viewports;
    expect(vps).toHaveLength(3);
    for (const vp of vps) {
      expect(vp.viewportOptions.viewportType).toBe('volume');
      expect(vp.viewportOptions.orientation).toBe('axial');
      expect(vp.viewportOptions.toolGroupId).toBe('default');
    }
    expect(vps[0].displaySets).toHaveLength(2);
  });
});
