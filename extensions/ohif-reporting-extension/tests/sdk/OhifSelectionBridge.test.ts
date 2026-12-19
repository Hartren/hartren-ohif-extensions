import { startOhifSelectionBridge, type ContentSelectionLike } from '../../src/sdk/OhifSelectionBridge';
import { OhifViewerAdapter } from '../../src/sdk/OhifViewerAdapter';

const STUDY = '2.25.601';
const SERIES = '2.25.601.1';
const MULTI = '2.25.601.2';

function setup(shownUid = 'ds1') {
  const setImageIdIndex = jest.fn();
  const setDisplaySetsForViewport = jest.fn();
  const sets = [
    { displaySetInstanceUID: 'ds1', StudyInstanceUID: STUDY, SeriesInstanceUID: SERIES, instances: [{ SOPInstanceUID: SERIES + '.1' }, { SOPInstanceUID: SERIES + '.2' }, { SOPInstanceUID: SERIES + '.3' }] },
    { displaySetInstanceUID: 'ds2', StudyInstanceUID: STUDY, SeriesInstanceUID: MULTI, instances: [{ SOPInstanceUID: MULTI + '.1' }] },
  ];
  const services = {
    displaySetService: { getActiveDisplaySets: () => sets },
    viewportGridService: {
      getActiveViewportId: () => 'vp1',
      getState: () => ({ activeViewportId: 'vp1', viewports: new Map([['vp1', { displaySetInstanceUIDs: [shownUid] }]]) }),
      setDisplaySetsForViewport,
    },
    cornerstoneViewportService: { getCornerstoneViewport: () => ({ setImageIdIndex }) },
    measurementService: { getMeasurement: (uid: string) => (uid === 'm-1' ? { uid } : undefined), jumpToMeasurement: jest.fn() },
  };
  const adapter = new OhifViewerAdapter({ services } as any, { href: () => 'https://viewer.example/viewer', window });
  return { adapter, setImageIdIndex, setDisplaySetsForViewport, services };
}

describe('OhifViewerAdapter.showImage', () => {
  it('declares the capability', () => {
    expect(setup().adapter.capabilities.showImage).toBe(true);
  });

  it('scrolls the active viewport when it already shows the series', () => {
    const v = setup();
    v.adapter.showImage({ studyInstanceUid: STUDY, seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.3' });
    expect(v.setImageIdIndex).toHaveBeenCalledWith(2);
    expect(v.setDisplaySetsForViewport).not.toHaveBeenCalled();
  });

  it('loads another series into the active viewport at the image, and a frame of a multi-frame instance', () => {
    const v = setup();
    v.adapter.showImage({ studyInstanceUid: STUDY, seriesInstanceUid: MULTI, sopInstanceUid: MULTI + '.1', frame: 4 });
    expect(v.setDisplaySetsForViewport).toHaveBeenCalledWith({ viewportId: 'vp1', displaySetInstanceUIDs: ['ds2'], viewportOptions: { initialImageOptions: { index: 3 } } });
  });

  it('finds the series by the instance when no series is given', () => {
    const v = setup();
    v.adapter.showImage({ sopInstanceUid: SERIES + '.2' });
    expect(v.setImageIdIndex).toHaveBeenCalledWith(1);
  });

  it('ignores an instance that is not in the matching series instead of showing its first image', () => {
    const v = setup();
    v.adapter.showImage({ studyInstanceUid: STUDY, seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.9' });
    v.adapter.showImage({ seriesInstanceUid: MULTI, sopInstanceUid: MULTI + '.9' });
    expect(v.setImageIdIndex).not.toHaveBeenCalled();
    expect(v.setDisplaySetsForViewport).not.toHaveBeenCalled();
    // Without an instance, the series is shown from its first image.
    v.adapter.showImage({ seriesInstanceUid: SERIES });
    expect(v.setImageIdIndex).toHaveBeenCalledWith(0);
  });

  it('ignores a rejected scroll from the viewport', async () => {
    const v = setup();
    v.setImageIdIndex.mockImplementation(() => Promise.reject(new Error('gone')));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    v.adapter.showImage({ seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.2' });
    await new Promise(resolve => setTimeout(resolve, 10));
    process.off('unhandledRejection', unhandled);
    expect(v.setImageIdIndex).toHaveBeenCalledWith(1);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('ignores an image of another study or one the viewer does not have, and never throws', () => {
    const v = setup();
    v.adapter.showImage({ studyInstanceUid: '2.25.999', seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.1' });
    v.adapter.showImage({ seriesInstanceUid: '2.25.998' });
    v.adapter.showImage({});
    expect(v.setImageIdIndex).not.toHaveBeenCalled();
    expect(v.setDisplaySetsForViewport).not.toHaveBeenCalled();
    (v.services.displaySetService as any).getActiveDisplaySets = () => {
      throw new Error('gone');
    };
    expect(() => v.adapter.showImage({ seriesInstanceUid: SERIES })).not.toThrow();
  });
});

describe('startOhifSelectionBridge', () => {
  function source() {
    let listener: ((s: ContentSelectionLike) => void) | undefined;
    const stop = jest.fn();
    return {
      onSelect: (fn: (s: ContentSelectionLike) => void) => {
        listener = fn;
        return stop;
      },
      emit: (s: ContentSelectionLike) => listener?.(s),
      stop,
    };
  }

  it('focuses a measurement made in this viewer and highlights its rows', () => {
    const src = source();
    const adapter = { focusMeasurement: jest.fn(), showImage: jest.fn() };
    const highlight = jest.fn();
    const stop = startOhifSelectionBridge({ source: src, adapter, highlight });
    src.emit({ itemIds: ['item-1'], viewerMeasurementIds: ['m-1'], images: [{ seriesInstanceUid: SERIES }] });
    expect(highlight).toHaveBeenCalledWith(['item-1']);
    expect(adapter.focusMeasurement).toHaveBeenCalledWith('m-1');
    expect(adapter.showImage).not.toHaveBeenCalled();
    stop();
    expect(src.stop).toHaveBeenCalled();
  });

  it('shows the image of a measurement another app made, and survives a failing highlight', () => {
    const src = source();
    const adapter = { focusMeasurement: jest.fn(), showImage: jest.fn() };
    startOhifSelectionBridge({ source: src, adapter, highlight: () => { throw new Error('x'); } });
    src.emit({ itemIds: ['item-2'], viewerMeasurementIds: [], images: [{ seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.2' }] });
    expect(adapter.showImage).toHaveBeenCalledWith({ seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.2' });
    src.emit({ itemIds: [], viewerMeasurementIds: [], images: [] });
    expect(adapter.showImage).toHaveBeenCalledTimes(1);
  });
});
