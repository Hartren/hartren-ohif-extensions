import { PubSubService } from '@ohif/core';
import { MeasurementSync, toReportMeasurement } from '../../src/reporting/measurementSync';
import { formatMeasurement, parseMeasurement } from '../../src/reporting/itemGroups';
import { viewerSrGeometry } from '../../src/reporting/viewerSrGeometry';
import { buildDicomSrMetadataFromStudy } from '../../src/reporting/dicomSrDisplaySet';
import { REPORTING_EVENTS } from '../../src/reporting/service/events';
import type { ReportItem } from '../../src/reporting/types';
const SERIES = 'series-1';
const STUDY_A = '1.2.3';
const CT = '1.2.840.10008.5.1.4.1.1.2';
const FOR = '1.2.3.99';

const ME = {
  MEASUREMENT_ADDED: 'event::measurement_added',
  RAW_MEASUREMENT_ADDED: 'event::raw_measurement_added',
  MEASUREMENT_UPDATED: 'event::measurement_updated',
  MEASUREMENT_REMOVED: 'event::measurement_removed',
  MEASUREMENTS_CLEARED: 'event::measurements_cleared',
};

class FakeMeasurementService extends PubSubService {
  measurements = new Map<string, any>();
  constructor() {
    super(ME);
  }
  getMeasurements(filter?: (m: any) => boolean) {
    const all = [...this.measurements.values()];
    return filter ? all.filter(filter) : all;
  }
  add(m: any, event = ME.MEASUREMENT_ADDED) {
    this.measurements.set(m.uid, m);
    this._broadcastEvent(event, { measurement: m });
  }
  update(m: any) {
    this.measurements.set(m.uid, m);
    this._broadcastEvent(ME.MEASUREMENT_UPDATED, { measurement: m });
  }
  remove(uid: string) {
    this.measurements.delete(uid);
    this._broadcastEvent(ME.MEASUREMENT_REMOVED, { measurement: uid });
  }
  clear() {
    const measurements = [...this.measurements.values()];
    this.measurements.clear();
    this._broadcastEvent(ME.MEASUREMENTS_CLEARED, { measurements });
  }
}

class FakeTracked extends PubSubService {
  series = [SERIES];
  constructor() {
    super({ TRACKED_SERIES_CHANGED: 'event::tracked' });
  }
  getTrackedSeries() {
    return [...this.series];
  }
}

// 0.5 mm between rows and 1 mm between columns, so swapped axes would show.
const instance = {
  SOPInstanceUID: '1.2.3.30', SOPClassUID: CT, SeriesInstanceUID: '1.2.3.20', FrameOfReferenceUID: FOR,
  InstanceNumber: 7, Rows: 200, Columns: 100, PixelSpacing: [0.5, 1],
  ImagePositionPatient: [10, 20, 30], ImageOrientationPatient: [1, 0, 0, 0, 1, 0],
};
const displaySet = { Modality: 'CT', SeriesNumber: 3, instances: [instance] };
const displaySetService = { getDisplaySetsForSeries: () => [displaySet] };

class FakeReporting extends PubSubService {
  items: ReportItem[] = [];
  locked = false;
  initState = 'ready';
  session: unknown = { sessionId: 's1' };
  studyInstanceUID: string | null = STUDY_A;
  onScreenStudy: string | null = STUDY_A;
  writes: string[] = [];
  reloads = 0;
  private next = 1;
  constructor() {
    super(REPORTING_EVENTS as any);
  }
  getSession() {
    return this.session;
  }
  getInitState() {
    return this.initState;
  }
  isLocked() {
    return this.locked;
  }
  getItems() {
    return [...this.items];
  }
  async createItem(input: { itemType: string; itemText: string }) {
    this.writes.push('create');
    const item = { itemID: `i${this.next++}`, ...input };
    this.items.push(item);
    return item;
  }
  async updateItem(itemID: string, changes: { itemText?: string }) {
    this.writes.push('update');
    const index = this.items.findIndex(item => item.itemID === itemID);
    this.items[index] = { ...this.items[index], ...changes };
    return this.items[index];
  }
  async deleteItem(itemID: string) {
    this.writes.push('delete');
    this.items = this.items.filter(item => item.itemID !== itemID);
  }
  async reloadItems() {
    this.reloads += 1;
  }
}

const length = (uid: string, value = '23.4', extra: Record<string, unknown> = {}) => ({
  uid,
  toolName: 'Length',
  label: 'RLL nodule',
  referenceSeriesUID: SERIES,
  referenceStudyUID: STUDY_A,
  SOPInstanceUID: '1.2.3.30',
  points: [[10, 20, 30], [30, 30, 30]],
  displayText: { primary: [`${value} mm`], secondary: ['S: 3 I: 112'] },
  ...extra,
});

const measurementRows = (reporting: FakeReporting) =>
  reporting.items.filter(item => item.itemType === 'Measurement').map(item => parseMeasurement(item.itemText));


function setup() {
  const measurementService = new FakeMeasurementService();
  const trackedMeasurementsService = new FakeTracked();
  const reporting = new FakeReporting();
  const captureKeyImage = jest.fn(async () => ({ dataUrl: PICTURE }));
  const sync = new MeasurementSync({
    measurementService,
    displaySetService,
    trackedMeasurementsService,
    reportingDataService: reporting as any,
    getStudyInstanceUID: () => reporting.studyInstanceUID,
    getOnScreenStudy: () => reporting.onScreenStudy,
    captureKeyImage,
  });
  const stop = sync.start();
  const settle = async () => {
    await jest.advanceTimersByTimeAsync(150);
    await sync.sync();
  };
  return { measurementService, trackedMeasurementsService, reporting, sync, stop, settle, captureKeyImage };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('viewer measurement geometry for DICOM SR', () => {
  const g = (toolName: string, points: number[][], extra: Record<string, unknown> = {}, inst: any = instance) =>
    viewerSrGeometry({ uid: 'm', toolName, points, SOPInstanceUID: inst.SOPInstanceUID, frameNumber: 1, ...extra }, inst, inst);

  it('stores 2D pixels with the origin at the top-left corner and no frame for a single-frame image', () => {
    expect(g('Length', [[10, 20, 30], [30, 30, 30]])).toEqual({
      kind: 'image', graphicType: 'POLYLINE', points: [[0.5, 0.5], [20.5, 20.5]], sopClassUid: CT, frameOfReferenceUid: FOR,
    });
  });

  it('keeps the frame of a multi-frame image', () => {
    expect(g('Probe', [[10, 20, 30]], { frameNumber: 4 }, { ...instance, NumberOfFrames: 10 })).toMatchObject({ graphicType: 'POINT', frameNumber: 4 });
  });

  it('reads the frame from the measurement metadata, like the synced frame', () => {
    const multi = { ...instance, NumberOfFrames: 10 };
    const fromMetadata = viewerSrGeometry(
      { uid: 'm', toolName: 'Probe', points: [[10, 20, 30]], SOPInstanceUID: multi.SOPInstanceUID, metadata: { frameNumber: 6 } },
      multi,
      multi
    );
    expect(fromMetadata).toMatchObject({ graphicType: 'POINT', frameNumber: 6 });
  });

  it('maps each tool to its graphic type', () => {
    const four = [[30, 25, 30], [30, 35, 30], [10, 30, 30], [50, 30, 30]];
    expect(g('EllipticalROI', four)).toMatchObject({ graphicType: 'ELLIPSE', points: [[0.5, 20.5], [40.5, 20.5], [20.5, 10.5], [20.5, 30.5]] });
    expect(g('CircleROI', [[30, 30, 30], [40, 30, 30]])).toMatchObject({ graphicType: 'CIRCLE' });
    expect(g('Bidirectional', four)).toMatchObject({ graphicType: 'POLYLINE', segments: 2 });
    const rect: any = g('RectangleROI', [[10, 20, 30], [20, 20, 30], [10, 30, 30], [20, 30, 30]]);
    expect(rect.points).toEqual([[0.5, 0.5], [10.5, 0.5], [10.5, 20.5], [0.5, 20.5], [0.5, 0.5]]);
    const contour: any = g('PlanarFreehandROI', [[10, 20, 30], [20, 20, 30], [20, 30, 30]], { data: { a: { area: 50 } } });
    expect(contour.points).toHaveLength(4);
  });

  it('uses 3D when the measurement is not on one image', () => {
    const off = viewerSrGeometry({ toolName: 'Length', points: [[0, 0, 0], [0, 0, 20]], FrameOfReferenceUID: FOR }, undefined, instance);
    expect(off).toEqual({ kind: 'patient', graphicType: 'POLYLINE', points: [[0, 0, 0], [0, 0, 20]], frameOfReferenceUid: FOR, offImage: true });
    expect(g('Length', [[10, 20, 30], [500, 20, 30]])).toMatchObject({ kind: 'patient', sopClassUid: CT });
    expect(g('RectangleROI', [[0, 0, 0], [10, 0, 0], [0, 0, 10], [10, 0, 10]])).toMatchObject({ kind: 'patient', graphicType: 'POLYGON' });
    expect(g('CircleROI', [[0, 0, 0], [5, 0, 0]], { metadata: { viewPlaneNormal: [0, 1, 0] } })).toMatchObject({ kind: 'patient', graphicType: 'ELLIPSE' });
  });

  it('falls back to the reference alone and never uses a stand-in Frame of Reference', () => {
    const xray = { SOPInstanceUID: '1.2.3.31', SOPClassUID: '1.2.840.10008.5.1.4.1.1.1.1' };
    expect(g('Length', [[0, 0, 0], [5, 5, 0]], { FrameOfReferenceUID: 'wadors:abc' }, xray)).toEqual({ kind: 'reference', sopClassUid: xray.SOPClassUID });
  });

  it('keeps geometry and 3D points through sync, edits and resyncs', async () => {
    const t = setup();
    t.measurementService.add(length('m1'));
    await t.settle();
    const [row] = measurementRows(t.reporting);
    expect(row.coordinates).toEqual([[10, 20, 30], [30, 30, 30]]);
    expect(row.srGeometry?.kind).toBe('image');
    expect(JSON.parse(formatMeasurement({ ...row, name: 'Edited' })!).srGeometry).toEqual(row.srGeometry);

    const writes = t.reporting.writes.length;
    await t.settle();
    expect(t.reporting.writes).toHaveLength(writes);

    t.measurementService.update(length('m1', '30', { points: [[10, 20, 30], [40, 30, 30]] }));
    await t.settle();
    expect(measurementRows(t.reporting)[0].srGeometry).toMatchObject({ points: [[0.5, 0.5], [30.5, 20.5]] });

    // Metadata briefly unavailable: the stored geometry survives an unchanged measurement.
    displaySet.instances = [{ SOPInstanceUID: instance.SOPInstanceUID, InstanceNumber: 7 } as any];
    t.measurementService.update(length('m1', '30', { label: 'Renamed', points: [[10, 20, 30], [40, 30, 30]] }));
    await t.settle();
    displaySet.instances = [instance];
    expect(measurementRows(t.reporting)[0]).toMatchObject({ name: 'Renamed', srGeometry: { kind: 'image' } });
    t.stop();
  });

  it('adds nothing when the viewer has no usable identifiers', () => {
    expect(toReportMeasurement(length('m1', '5', { SOPInstanceUID: 'x' }), { getDisplaySetsForSeries: () => [] })).not.toHaveProperty('srGeometry');
  });

  it('sends per-image series and Frame of Reference with an export', () => {
    const meta = buildDicomSrMetadataFromStudy({ instance }, null, { getActiveDisplaySets: () => [displaySet] });
    expect(meta.seriesInstanceUids).toEqual({ '1.2.3.30': '1.2.3.20' });
    expect(meta.frameOfReferenceUids).toEqual({ '1.2.3.30': FOR });
  });
});
