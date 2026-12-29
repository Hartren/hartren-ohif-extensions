import { OhifViewerAdapter } from '../../src/sdk/OhifViewerAdapter';
import { readOhifLaunchContext } from '../../src/sdk/ohifLaunchContext';
import { runAdapterConformance } from '../sdkConformance/sdkConformance.generated.js';

const STUDY = '2.25.501';
const OTHER = '2.25.502';
const SERIES = '2.25.501.1';

/** An OHIF-style PubSub service: EVENTS and subscribe returning { unsubscribe }. */
function pubSub<T extends object>(names: string[], extra: T) {
  const listeners = new Map<string, Set<() => void>>();
  const EVENTS = Object.fromEntries(names.map(name => [name, 'event::' + name]));
  return Object.assign(extra, {
    EVENTS,
    subscribe: (event: string, callback: () => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(callback);
      listeners.set(event, set);
      return { unsubscribe: () => set.delete(callback) };
    },
    fire: (name: string) => listeners.get(EVENTS[name])?.forEach(fn => fn()),
    listenerCount: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  });
}

function viewer(href = 'https://viewer.example/viewer#StudyInstanceUIDs=' + STUDY + '&template=ct-chest') {
  let clientId = STUDY;
  let imageIndex = 0;
  const measurements: any[] = [
    { uid: 'm-1', toolName: 'Length', label: 'Lesion', referenceStudyUID: STUDY, referenceSeriesUID: SERIES, SOPInstanceUID: SERIES + '.1' },
    { uid: 'm-other', toolName: 'Length', referenceStudyUID: OTHER, referenceSeriesUID: OTHER + '.1', SOPInstanceUID: OTHER + '.1.1' },
    { uid: '', toolName: 'Length', referenceStudyUID: STUDY },
  ];
  const displaySet = {
    StudyInstanceUID: STUDY,
    SeriesInstanceUID: SERIES,
    instances: [
      { SOPInstanceUID: SERIES + '.1', AccessionNumber: 'SIM-ACC-9', Modality: 'CT', StudyDescription: 'CT CHEST', BodyPartExamined: 'CHEST', PatientName: 'Synthetic^Name', PatientID: 'SIM-MRN' },
      { SOPInstanceUID: SERIES + '.2' },
    ],
  };
  const measurementService = pubSub(['MEASUREMENT_ADDED', 'MEASUREMENT_UPDATED', 'MEASUREMENT_REMOVED', 'MEASUREMENTS_CLEARED'], {
    getMeasurements: () => measurements,
    getMeasurement: (uid: string) => measurements.find(m => m.uid === uid),
    jumpToMeasurement: jest.fn(),
  });
  const viewportGridService = pubSub(['ACTIVE_VIEWPORT_ID_CHANGED', 'GRID_STATE_CHANGED', 'LAYOUT_CHANGED'], {
    getState: () => ({ activeViewportId: 'vp1', viewports: new Map([['vp1', { displaySetInstanceUIDs: ['ds1'] }]]) }),
    getActiveViewportId: () => 'vp1',
  });
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 200;
  (canvas as any).toDataURL = (type?: string) => (type === 'image/png' ? 'data:image/png;base64,iVBORw0K' : 'data:image/jpeg;base64,/9j/AAAA');
  const cornerstoneViewport = { canvas, getActors: () => [{}], getCurrentImageIdIndex: () => imageIndex };
  const services = {
    measurementService,
    viewportGridService,
    displaySetService: pubSub(['DISPLAY_SETS_ADDED', 'DISPLAY_SETS_CHANGED'], {
      getActiveDisplaySets: () => [displaySet],
      getDisplaySetByUID: (uid: string) => (uid === 'ds1' ? displaySet : undefined),
    }),
    cornerstoneViewportService: pubSub(['VIEWPORT_DATA_CHANGED'], { getCornerstoneViewport: () => cornerstoneViewport }),
    cineService: { getState: () => ({ cines: {} }) },
    ohifAssistantService: { getClientId: () => clientId },
  };
  const adapter = new OhifViewerAdapter({ services } as any, { href: () => href, window });
  return {
    adapter,
    services,
    measurements,
    setClientId: (uid: string) => (clientId = uid),
    setImageIndex: (i: number) => (imageIndex = i),
  };
}

describe('OHIF launch context (same LaunchContext type as the SDK)', () => {
  it('reads StudyInstanceUIDs (first), accession and template from the fragment or the query', () => {
    expect(readOhifLaunchContext('https://v/viewer#StudyInstanceUIDs=' + STUDY + ',' + OTHER + '&accession=SIM-ACC-1&template=ct-chest&_radt=x')).toEqual({
      study: { studyInstanceUid: STUDY, accessionNumber: 'SIM-ACC-1' },
      templateId: 'ct-chest',
    });
    expect(readOhifLaunchContext('https://v/viewer?StudyInstanceUIDs=' + STUDY)).toEqual({ study: { studyInstanceUid: STUDY } });
  });

  it('an accession-only launch, no launch, and values of the wrong shape', () => {
    expect(readOhifLaunchContext('https://v/viewer#accession=SIM-ACC-2')).toEqual({ study: { accessionNumber: 'SIM-ACC-2' } });
    expect(readOhifLaunchContext('https://v/viewer')).toBeNull();
    expect(readOhifLaunchContext('https://v/viewer#StudyInstanceUIDs=Synthetic%5EName&template=%3Cb%3E')).toBeNull();
  });

  it('never reads other parameters, even patient data put in the address', () => {
    expect(readOhifLaunchContext('https://v/viewer#StudyInstanceUIDs=' + STUDY + '&PatientName=Synthetic%5EName&mrn=1')).toEqual({ study: { studyInstanceUid: STUDY } });
  });
});

describe('OhifViewerAdapter', () => {
  it('passes the SDK adapter conformance kit, with every subscription exercised', async () => {
    const v = viewer();
    let n = 0;
    const report = await runAdapterConformance(v.adapter, {
      changeStudy: () => {
        v.setClientId(STUDY + '.' + ++n);
        v.services.viewportGridService.fire('ACTIVE_VIEWPORT_ID_CHANGED');
      },
      changeCurrentImage: () => {
        v.setImageIndex(n++ % 2);
        v.services.viewportGridService.fire('ACTIVE_VIEWPORT_ID_CHANGED');
      },
      changeMeasurements: () => v.services.measurementService.fire('MEASUREMENT_ADDED'),
    });
    expect(report.checks.filter((c: any) => c.status !== 'pass')).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.checks.map((c: any) => c.name)).toContain('launch context is valid and has identifiers only');
    expect(v.services.measurementService.listenerCount()).toBe(0);
    expect(v.services.viewportGridService.listenerCount()).toBe(0);
  });

  it('keeps today\'s study: the Assistant session key, identifiers only (no patient name or ID)', async () => {
    const v = viewer();
    expect(await v.adapter.getStudyContext()).toEqual({
      studyInstanceUid: STUDY,
      accessionNumber: 'SIM-ACC-9',
      modality: 'CT',
      description: 'CT CHEST',
      bodyPart: 'CHEST',
    });
    v.setClientId('unknown');
    expect((await v.adapter.getStudyContext())?.studyInstanceUid).toBe(STUDY); // falls back to the address
  });

  it('lists the study\'s measurements with stable ids, and focuses only a known one', async () => {
    const v = viewer();
    expect(await v.adapter.listMeasurements()).toEqual([
      { id: 'm-1', kind: 'Length', label: 'Lesion', image: { studyInstanceUid: STUDY, seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.1' } },
    ]);
    v.adapter.focusMeasurement('m-1');
    v.adapter.focusMeasurement('m-unknown');
    expect(v.services.measurementService.jumpToMeasurement).toHaveBeenCalledTimes(1);
    expect(v.services.measurementService.jumpToMeasurement).toHaveBeenCalledWith('vp1', 'm-1');
  });

  it('reports the current image and captures it as a picture', async () => {
    const v = viewer();
    v.setImageIndex(1);
    expect(await v.adapter.getCurrentImage()).toEqual({ studyInstanceUid: STUDY, seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.2' });
    const blob = await v.adapter.captureImage();
    expect(blob.type).toBe('image/jpeg');
    expect(blob.size).toBeGreaterThan(0);
  });

  it('captures in the asked format, scaled down to maxSize on its longer side', async () => {
    const v = viewer();
    expect((await v.adapter.captureImage({ format: 'image/png' })).type).toBe('image/png');

    const drawn: number[][] = [];
    const getContext = jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((() => ({ drawImage: (_s: unknown, ...box: number[]) => drawn.push(box) })) as any);
    const sizes: string[] = [];
    const toDataURL = jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement, type?: string) {
      sizes.push(this.width + 'x' + this.height);
      return type === 'image/png' ? 'data:image/png;base64,iVBORw0K' : 'data:image/jpeg;base64,/9j/AAAA';
    });
    try {
      const blob = await v.adapter.captureImage({ maxSize: 100 });
      expect(blob.type).toBe('image/jpeg');
      expect(drawn.at(-1)).toEqual([0, 0, 100, 50]);
      expect(sizes.at(-1)).toBe('100x50');

      drawn.length = 0;
      await v.adapter.captureImage({ maxSize: 1000 }); // never scaled up
      expect(drawn).toEqual([]);

      for (const maxSize of [NaN, Infinity, 0, -5]) {
        const blob = await v.adapter.captureImage({ maxSize });
        expect(blob.size).toBeGreaterThan(0); // ignored: full size, not a failed capture
      }
      expect(drawn).toEqual([]);
    } finally {
      getContext.mockRestore();
      toDataURL.mockRestore();
    }
  });
});


describe('OhifViewerAdapter ModalitiesInStudy array handling (dcmjs 1.0)', () => {
  it('reads primary imaging modality when ModalitiesInStudy is an array', async () => {
    const services = {
      displaySetService: {
        getActiveDisplaySets: () => [
          {
            StudyInstanceUID: '1.2.840.10008.999',
            instances: [
              {
                StudyInstanceUID: '1.2.840.10008.999',
                ModalitiesInStudy: ['SR', 'CT'],
                Modality: 'SR',
                StudyDescription: 'CT CHEST',
                BodyPartExamined: 'CHEST',
              },
            ],
          },
        ],
      },
    };
    const adapter = new OhifViewerAdapter({ services } as any, {
      href: () => 'https://viewer.example/viewer?StudyInstanceUIDs=1.2.840.10008.999',
      window: { location: { href: 'https://viewer.example/viewer?StudyInstanceUIDs=1.2.840.10008.999' } } as any,
    });
    const ctx = await adapter.getStudyContext();
    expect(ctx?.modality).toBe('CT');
  });
});
