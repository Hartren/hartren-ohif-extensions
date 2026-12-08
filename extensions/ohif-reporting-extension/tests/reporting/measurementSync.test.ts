import { PubSubService } from '@ohif/core';
import {
  MEASUREMENT_SYNC_STUDY_RETRY_MS,
  MeasurementSync,
  isMeasurementSyncEnabled,
  startMeasurementSync,
  toReportMeasurement,
  valueFromDisplayText,
} from '../../src/reporting/measurementSync';
import {
  describeMeasurement,
  formatMeasurement,
  LOCATION_MAX,
  measurementContextLine,
  parseMeasurement,
  SERIES_DESCRIPTION_MAX,
} from '../../src/reporting/itemGroups';
import {
  autoKeyImageId,
  keyImageIdentity,
  parseKeyImageId,
} from '../../src/reporting/keyImageIdentity';
import { REPORTING_EVENTS } from '../../src/reporting/service/events';
import { MAX_IMAGE_BYTES } from '../../src/reporting/imageLimits';
import type { ReportItem } from '../../src/reporting/types';

const SERIES = 'series-1';
const UNTRACKED = 'series-2';
const STUDY_A = 'study-A';
const STUDY_B = 'study-B';
const PICTURE = 'data:image/jpeg;base64,/9j/AAAA';
const IMAGE_112 = keyImageIdentity({ series: '3', instance: '112' })!;
const IMAGE_7 = keyImageIdentity({ series: '3', instance: '7' })!;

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

const displaySetService = {
  getDisplaySetsForSeries: (uid: string) =>
    uid === SERIES || uid === UNTRACKED
      ? [
          {
            Modality: 'CT',
            SeriesDescription: 'Axial Lung',
            SeriesNumber: 3,
            instances: [
              { SOPInstanceUID: 'sop-112', InstanceNumber: 112, BodyPartExamined: 'CHEST' },
              { SOPInstanceUID: 'sop-7', InstanceNumber: 7 },
            ],
          },
        ]
      : [],
};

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
  switchStudy(study: string, sessionId: string, items: ReportItem[] = []) {
    this.studyInstanceUID = study;
    this.onScreenStudy = study;
    this.session = { sessionId };
    this.items = items;
    this._broadcastEvent(REPORTING_EVENTS.SESSION_CHANGED, {});
  }
}

const length = (uid: string, value = '23.4', extra: Record<string, unknown> = {}) => ({
  uid,
  toolName: 'Length',
  label: 'RLL nodule',
  referenceSeriesUID: SERIES,
  referenceStudyUID: STUDY_A,
  SOPInstanceUID: 'sop-112',
  displayText: { primary: [`${value} mm`], secondary: ['S: 3 I: 112'] },
  ...extra,
});

const measurementRows = (reporting: FakeReporting) =>
  reporting.items.filter(item => item.itemType === 'Measurement').map(item => parseMeasurement(item.itemText));

const keyImages = (reporting: FakeReporting) => reporting.items.filter(item => item.itemType === 'Image');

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

describe('mapping a viewer measurement (after OHIF mapMeasurementToDisplay)', () => {
  it('fills name, value and unit like the panel, and keeps the context as hidden fields', () => {
    expect(toReportMeasurement(length('m1'), displaySetService)).toEqual({
      name: 'RLL nodule',
      value: '23.4',
      unit: 'mm',
      location: 'series 3, image 112',
      sourceUid: 'm1',
      type: 'Length',
      modality: 'CT',
      seriesDescription: 'Axial Lung',
      bodyPart: 'CHEST',
      series: '3',
      instance: '112',
      // Image identity, hidden like sourceUid; null when the viewer does not know it.
      studyUid: STUDY_A,
      seriesUid: SERIES,
      sopUid: 'sop-112',
      frame: null,
      trackingId: null,
      trackingUid: null,
      labelSet: true,
      coordinates: null,
    });
  });

  it('stores the image identity on a synced row and keeps it through a hand edit', () => {
    const row = toReportMeasurement(length('m1', '23.4', { frameNumber: 2, points: [[1.234, 2, 3], [4, 5.678, 6]] }), displaySetService)!;
    expect(row).toMatchObject({ frame: 2, coordinates: [[1.23, 2, 3], [4, 5.68, 6]] });

    const stored = JSON.parse(formatMeasurement(row)!);
    expect(stored).toMatchObject({ studyUid: STUDY_A, sopUid: 'sop-112', frame: 2, labelSet: true, trackingUid: null });

    // A hand edit parses and formats again: the identity stays, and it never reaches the readable line.
    const edited = parseMeasurement(formatMeasurement({ ...parseMeasurement(JSON.stringify(stored)), name: 'RUL nodule' })!);
    expect(edited).toMatchObject({ name: 'RUL nodule', sopUid: 'sop-112', frame: 2 });
    expect(describeMeasurement(edited)).not.toMatch(/sop-112|1\.23/);
    // A row typed by hand gets no identity keys.
    expect(formatMeasurement({ name: 'Liver', value: '15', unit: 'cm' })).toBe('{"name":"Liver","value":"15","unit":"cm"}');
  });

  it('names it by label, then finding, then finding site, then tool type', () => {
    const base = length('m1', '1', { label: '' });
    expect(toReportMeasurement({ ...base, finding: { text: 'Mass' } }, displaySetService)!.name).toBe('Mass');
    expect(toReportMeasurement({ ...base, findingSites: [{ text: 'Liver' }] }, displaySetService)!.name).toBe('Liver');
    expect(toReportMeasurement(base, displaySetService)!.name).toBe('Length');
  });

  it('falls back to the series description when the image has no body part', () => {
    const row = toReportMeasurement(length('m1', '5', { SOPInstanceUID: 'sop-7' }), displaySetService)!;
    expect(row.bodyPart).toBe('Axial Lung');
    expect(row.instance).toBe('7');
  });

  it('caps the series description at 64 characters', () => {
    const long = 'X'.repeat(100);
    const service = { getDisplaySetsForSeries: () => [{ SeriesDescription: long, instances: [{}] }] };
    const row = toReportMeasurement(length('m1'), service)!;
    expect(row.seriesDescription).toHaveLength(SERIES_DESCRIPTION_MAX);
    expect(row.bodyPart).toHaveLength(SERIES_DESCRIPTION_MAX);
  });

  it('reads values the way the panel shows them, and skips annotations without one', () => {
    expect(valueFromDisplayText(['23.4 mm'])).toEqual({ value: '23.4', unit: 'mm' });
    expect(valueFromDisplayText(['L: 23.4 mm', 'W: 12.1 mm'])).toEqual({ value: '23.4 x 12.1', unit: 'mm' });
    expect(valueFromDisplayText(['120.5 mm²', 'Max: 45 HU'])).toEqual({ value: '120.5', unit: 'mm²' });
    expect(valueFromDisplayText([])).toBeNull();
    expect(toReportMeasurement({ ...length('a'), displayText: { primary: [] } }, displaySetService)).toBeNull();
  });

  it('shows a read-only context line without the viewer id', () => {
    const row = toReportMeasurement(length('m1'), displaySetService)!;
    const line = measurementContextLine(row);
    expect(line).toBe('CT · Series 3 "Axial Lung" · Image 112 · Chest');
    expect(line).not.toContain('m1');
    expect(row.location).toBe('series 3, image 112');
    expect(row.location).not.toContain('m1');
    expect(row.location).not.toContain('sop-112');
    expect(row.location).not.toContain(SERIES);
    // The body part fell back to the series description: not shown twice.
    expect(measurementContextLine({ ...row, bodyPart: 'Axial Lung' })).toBe('CT · Series 3 "Axial Lung" · Image 112');
    expect(measurementContextLine({ name: 'Liver span', value: '16', unit: 'cm' })).toBe('');
  });

  it('builds location from the series description when there is no series number, or from displayText.secondary', () => {
    const byDescription = {
      getDisplaySetsForSeries: () => [{ SeriesDescription: 'Axial Lung', instances: [{ SOPInstanceUID: 'sop-112', InstanceNumber: 45 }] }],
    };
    const row = toReportMeasurement(length('m1', '23.4', { displayText: { primary: ['23.4 mm'], secondary: [] } }), byDescription)!;
    expect(row.location).toBe('series Axial Lung, image 45');
    expect(row.location).not.toContain('sop-112');

    const noMeta = { getDisplaySetsForSeries: () => [{ instances: [{ SOPInstanceUID: 'sop-112' }] }] };
    const fromSecondary = toReportMeasurement(
      length('m1', '23.4', { displayText: { primary: ['23.4 mm'], secondary: ['S: 5 I: 45'] } }),
      noMeta
    )!;
    expect(fromSecondary.series).toBe('5');
    expect(fromSecondary.instance).toBe('45');
    expect(fromSecondary.location).toBe('series 5, image 45');
  });
});

describe('stored rows', () => {
  it('still parses old { name, value, unit } rows and plain text', () => {
    expect(parseMeasurement(JSON.stringify({ name: 'Liver span', value: '16.2', unit: 'cm' }))).toEqual({
      name: 'Liver span',
      value: '16.2',
      unit: 'cm',
    });
    expect(parseMeasurement('Spleen 12 cm')).toEqual({ name: 'Spleen 12 cm', value: '', unit: '' });
  });

  it('round-trips the hidden fields', () => {
    const row = toReportMeasurement(length('m1'), displaySetService)!;
    expect(parseMeasurement(formatMeasurement(row)!)).toEqual(row);
    expect(parseMeasurement(formatMeasurement({ ...row, unlinked: true })!).unlinked).toBeUndefined();
    expect(parseMeasurement(JSON.stringify({ ...row, unlinked: true })).unlinked).toBe(true);
  });
});

describe('MeasurementSync', () => {
  it('add, update and remove in the viewer create, update and delete exactly one item', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.writes).toEqual(['create', 'create']);
    expect(measurementRows(reporting)).toMatchObject([{ name: 'RLL nodule', value: '23.4', unit: 'mm', sourceUid: 'm1' }]);
    expect(keyImages(reporting)).toMatchObject([{ itemText: PICTURE, imageId: autoKeyImageId(IMAGE_112) }]);

    // Dragging a handle fires many updates: one write after the debounce.
    for (const value of ['24.0', '24.5', '25.1']) {
      measurementService.update(length('m1', value));
    }
    await settle();
    expect(reporting.writes).toEqual(['create', 'create', 'update']);
    expect(measurementRows(reporting)[0].value).toBe('25.1');
    expect(keyImages(reporting)).toHaveLength(1);

    measurementService.remove('m1');
    await settle();
    expect(reporting.writes).toEqual(['create', 'create', 'update', 'delete', 'delete']);
    expect(measurementRows(reporting)).toEqual([]);
    expect(keyImages(reporting)).toEqual([]);
  });

  it('listens for SR-loaded (raw) measurements too, and ignores untracked series', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('sr1'), ME.RAW_MEASUREMENT_ADDED);
    measurementService.add(length('u1', '4', { referenceSeriesUID: UNTRACKED }));
    await settle();
    expect(measurementRows(reporting).map(row => row.sourceUid)).toEqual(['sr1']);
  });

  it('a reload rebuilds the links and does not add duplicates', async () => {
    const { measurementService, reporting, settle, stop } = setup();
    measurementService.add(length('m1'));
    await settle();
    stop();

    // Same report, items loaded from the server; the viewer starts empty, then the SR gives the
    // measurement a new id.
    const measurementService2 = new FakeMeasurementService();
    const sync2 = new MeasurementSync({
      measurementService: measurementService2,
      displaySetService,
      trackedMeasurementsService: new FakeTracked(),
      reportingDataService: reporting as any,
      getStudyInstanceUID: () => reporting.studyInstanceUID,
      getOnScreenStudy: () => reporting.onScreenStudy,
    });
    sync2.start();
    await jest.advanceTimersByTimeAsync(150);
    await sync2.sync();
    expect(measurementRows(reporting)).toHaveLength(1); // empty viewer does not wipe the row

    measurementService2.add(length('m1-reloaded'), ME.RAW_MEASUREMENT_ADDED);
    await jest.advanceTimersByTimeAsync(150);
    await sync2.sync();
    expect(measurementRows(reporting)).toHaveLength(1);
    expect(measurementRows(reporting)[0].sourceUid).toBe('m1-reloaded');
  });

  it('overwrites a row whose value was edited in Report data when the viewer measurement changes', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    const [item] = reporting.items;
    const edited = { ...parseMeasurement(item.itemText), value: '22' };
    item.itemText = formatMeasurement(edited)!;

    measurementService.update(length('m1', '30'));
    await settle();
    expect(measurementRows(reporting)).toMatchObject([{ value: '30', sourceUid: 'm1' }]);
    expect(measurementRows(reporting)[0].unlinked).toBeUndefined();
  });

  it('Untrack all keeps the rows and stops updating them; a new measurement at the same place does not take them over', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    measurementService.clear();
    await settle();
    expect(measurementRows(reporting)).toMatchObject([{ value: '23.4', sourceUid: 'm1' }]);

    measurementService.add(length('m2'));
    await settle();
    const rows = measurementRows(reporting);
    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.sourceUid).sort()).toEqual(['m1', 'm2']);
    expect(rows.find(row => row.sourceUid === 'm1')?.value).toBe('23.4');
    expect(rows.find(row => row.sourceUid === 'm2')?.value).toBe('23.4');
  });

  it('untracking a series keeps the rows and stops updating them until the series is tracked again', async () => {
    const { measurementService, trackedMeasurementsService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();

    trackedMeasurementsService.series = [];
    trackedMeasurementsService._broadcastEvent('event::tracked', {});
    await settle();
    measurementService.update(length('m1', '30'));
    await settle();
    expect(measurementRows(reporting)).toMatchObject([{ value: '23.4', sourceUid: 'm1' }]);

    trackedMeasurementsService.series = [SERIES];
    trackedMeasurementsService._broadcastEvent('event::tracked', {});
    await settle();
    expect(measurementRows(reporting)).toMatchObject([{ value: '30', sourceUid: 'm1' }]);
    expect(reporting.items).toHaveLength(2);
    expect(keyImages(reporting)).toHaveLength(1);
  });

  it('after Generate replaces the item, the next sync still matches by sourceUid and does not add a duplicate', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    const [item] = reporting.items;
    const itemId = item.itemID;
    reporting.items = [{ ...item, itemID: 'regen-1' }];
    reporting._broadcastEvent(REPORTING_EVENTS.LETTER_CHANGED, {});
    measurementService.update(length('m1', '30'));
    await settle();
    expect(reporting.items).toHaveLength(1);
    expect(reporting.items[0].itemID).toBe('regen-1');
    expect(reporting.items[0].itemID).not.toBe(itemId);
    expect(measurementRows(reporting)).toMatchObject([{ value: '30', sourceUid: 'm1' }]);
  });

  it('never touches rows typed by hand', async () => {
    const { measurementService, reporting, settle } = setup();
    reporting.items.push({ itemID: 'hand', itemType: 'Measurement', itemText: JSON.stringify({ name: 'Liver span', value: '16', unit: 'cm' }) });
    measurementService.add(length('m1'));
    measurementService.clear();
    await settle();
    expect(reporting.items.find(item => item.itemID === 'hand')).toBeDefined();
  });

  it('does not put back a synced row removed by hand', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    reporting.items = [];
    measurementService.update(length('m1', '30'));
    await settle();
    expect(reporting.items).toEqual([]);
  });

  it('writes nothing while the report is signed or not loaded', async () => {
    const { measurementService, reporting, settle } = setup();
    reporting.locked = true;
    measurementService.add(length('m1'));
    await settle();
    reporting.locked = false;
    reporting.initState = 'loading';
    measurementService.update(length('m1', '25'));
    await settle();
    expect(reporting.writes).toEqual([]);
  });

  it('a bulk clear (leaving the study) keeps the rows', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    measurementService.clear();
    await settle();
    expect(measurementRows(reporting)).toHaveLength(1);
  });


  it('does not write study A measurements into study B after an in-viewer switch', async () => {
    const { measurementService, trackedMeasurementsService, reporting, settle } = setup();
    measurementService.add(length('mA'));
    await settle();
    expect(measurementRows(reporting)).toHaveLength(1);

    reporting.switchStudy(STUDY_B, 's-b');
    measurementService.add(length('mA-still-tracked', '23.4', { referenceStudyUID: STUDY_A, uid: 'mA2' }));
    await settle();
    expect(measurementRows(reporting)).toEqual([]);

    measurementService.add(length('mB', '10', { referenceStudyUID: STUDY_B }));
    await settle();
    expect(measurementRows(reporting).map(row => row.sourceUid)).toEqual(['mB']);
    expect(measurementRows(reporting)[0].value).toBe('10');
  });

  it('skips the pass when the session study is unknown', async () => {
    const { measurementService, reporting, settle } = setup();
    reporting.studyInstanceUID = null;
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.writes).toEqual([]);
  });

  it('retries once shortly afterwards if the session study was unknown at startup', async () => {
    const { measurementService, reporting, sync } = setup();
    reporting.studyInstanceUID = null;
    reporting.onScreenStudy = null;
    measurementService.add(length('m1'));
    // Debounce only: the unknown-study retry is still pending.
    await jest.advanceTimersByTimeAsync(100);
    await sync.sync();
    expect(reporting.writes).toEqual([]);
    reporting.studyInstanceUID = STUDY_A;
    reporting.onScreenStudy = STUDY_A;
    await jest.advanceTimersByTimeAsync(MEASUREMENT_SYNC_STUDY_RETRY_MS);
    await jest.advanceTimersByTimeAsync(100);
    expect(measurementRows(reporting)).toMatchObject([{ sourceUid: 'm1' }]);
  });

  it('does not sync a prior dragged into the viewport when the address has no study', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('mA'));
    await settle();
    expect(measurementRows(reporting)).toHaveLength(1);

    // Empty address: getClientId() follows the active viewport, which now shows the prior (study B).
    // The session is still study A.
    reporting.onScreenStudy = STUDY_B;
    measurementService.add(length('mB', '10', { referenceStudyUID: STUDY_B }));
    await settle();
    expect(measurementRows(reporting).map(row => row.sourceUid)).toEqual(['mA']);
  });

  it('does not relink by place when two measurements share the same series and image', async () => {
    const { measurementService, reporting, settle, stop } = setup();
    measurementService.add(length('m1', '23.4'));
    measurementService.add(length('m2', '11', { label: 'Other nodule' }));
    await settle();
    expect(measurementRows(reporting)).toHaveLength(2);
    const oldUids = measurementRows(reporting).map(row => row.sourceUid).sort();
    expect(oldUids).toEqual(['m1', 'm2']);
    stop();

    const measurementService2 = new FakeMeasurementService();
    const sync2 = new MeasurementSync({
      measurementService: measurementService2,
      displaySetService,
      trackedMeasurementsService: new FakeTracked(),
      reportingDataService: reporting as any,
      getStudyInstanceUID: () => reporting.studyInstanceUID,
      getOnScreenStudy: () => reporting.onScreenStudy,
    });
    sync2.start();
    await jest.advanceTimersByTimeAsync(150);
    await sync2.sync();
    measurementService2.add(length('n1', '99', { label: 'A' }));
    await jest.advanceTimersByTimeAsync(150);
    await sync2.sync();
    const rows = measurementRows(reporting);
    expect(rows).toHaveLength(3);
    expect(rows.map(row => row.sourceUid).sort()).toEqual(['m1', 'm2', 'n1']);
    expect(rows.find(row => row.sourceUid === 'm1')?.value).toBe('23.4');
    expect(rows.find(row => row.sourceUid === 'm2')?.value).toBe('11');
    expect(rows.find(row => row.sourceUid === 'n1')?.value).toBe('99');
  });

  it('aborts further writes when the session changes mid-pass', async () => {
    const { measurementService, reporting, settle } = setup();
    const originalCreate = reporting.createItem.bind(reporting);
    let creates = 0;
    reporting.createItem = async input => {
      creates += 1;
      const item = await originalCreate(input);
      if (creates === 1) {
        reporting.switchStudy(STUDY_B, 's-b');
      }
      return item;
    };
    measurementService.add(length('m1'));
    measurementService.add(length('m2', '11', { SOPInstanceUID: 'sop-7' }));
    await settle();
    expect(creates).toBe(1);
    expect(reporting.items).toEqual([]);
    expect(reporting.studyInstanceUID).toBe(STUDY_B);
  });

  it('updates every row that shares a sourceUid, and does not add another', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    const [first] = reporting.items;
    reporting.items.push({ ...first, itemID: 'copy-1' });
    measurementService.update(length('m1', '30'));
    await settle();
    expect(reporting.items.filter(item => item.itemType === 'Measurement')).toHaveLength(2);
    expect(keyImages(reporting)).toHaveLength(1);
    expect(measurementRows(reporting)).toMatchObject([
      { value: '30', sourceUid: 'm1' },
      { value: '30', sourceUid: 'm1' },
    ]);
    expect(reporting.writes.filter(write => write === 'create')).toEqual(['create', 'create']);
  });

  it('re-reads and matches by sourceUid when create fails after the server has saved the item', async () => {
    const { measurementService, reporting, settle } = setup();
    const originalCreate = reporting.createItem.bind(reporting);
    reporting.createItem = async input => {
      const item = await originalCreate(input);
      throw new Error('The request failed after the server saved the item.');
    };
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.reloads).toBe(2);
    expect(measurementRows(reporting)).toMatchObject([{ sourceUid: 'm1', value: '23.4' }]);
    expect(keyImages(reporting)).toMatchObject([{ imageId: autoKeyImageId(IMAGE_112) }]);
    expect(reporting.writes.filter(write => write === 'create')).toEqual(['create', 'create']);
  });

  it('stops listening when stopped', async () => {
    const { measurementService, reporting, settle, stop } = setup();
    stop();
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.writes).toEqual([]);
  });
});

describe('key image identity', () => {
  it('builds a readable series/instance key and ignores DICOM UIDs', () => {
    expect(keyImageIdentity({ series: '3', instance: '45' })).toBe('s:3|i:45');
    expect(keyImageIdentity({ series: '3', instance: '45', frame: '2' })).toBe('s:3|i:45|f:2');
    expect(keyImageIdentity({})).toBeNull();
    expect(parseKeyImageId(autoKeyImageId('s:3|i:45'))).toEqual({ identity: 's:3|i:45', auto: true });
    expect(parseKeyImageId('s:3|i:45')).toEqual({ identity: 's:3|i:45', auto: false });
    expect(parseKeyImageId('1.2.840.10008.1.1')).toBeNull();
    expect(parseKeyImageId('wadors:https://example/studies/1.2.840/frames/1')).toBeNull();
  });

  it('requires both series and instance as digits, and ignores a bad frame', () => {
    expect(keyImageIdentity({ series: '3' })).toBeNull();
    expect(keyImageIdentity({ instance: '45' })).toBeNull();
    expect(keyImageIdentity({ series: '3', instance: '' })).toBeNull();
        expect(keyImageIdentity({ series: 'Axial Lung', instance: '45' })).toBeNull();
    expect(keyImageIdentity({ series: '3', instance: '45', frame: 'x' })).toBe('s:3|i:45');
    expect(parseKeyImageId('s:3|i:')).toBeNull();
    expect(parseKeyImageId('s:|i:45')).toBeNull();
    expect(parseKeyImageId('s:3|i:45|f:ab')).toBeNull();
  });
});

describe('auto Key images from measurements', () => {
  it('adds the image as a Key image when a measurement is placed', async () => {
    const { measurementService, reporting, settle, captureKeyImage } = setup();
    measurementService.add(length('m1'));
    await settle();
    expect(captureKeyImage).toHaveBeenCalled();
    expect(keyImages(reporting)).toMatchObject([{ itemText: PICTURE, imageId: autoKeyImageId(IMAGE_112) }]);
    expect(measurementRows(reporting)).toHaveLength(1);
  });

  it('adds only one Key image when several measurements sit on the same image', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    measurementService.add(length('m2', '11', { label: 'Other nodule' }));
    await settle();
    expect(measurementRows(reporting)).toHaveLength(2);
    expect(keyImages(reporting)).toMatchObject([{ imageId: autoKeyImageId(IMAGE_112) }]);
  });

  it('reuses a hand-added Key image of that image and does not remove it', async () => {
    const { measurementService, reporting, settle } = setup();
    reporting.items.push({
      itemID: 'hand-img',
      itemType: 'Image',
      itemText: PICTURE,
      imageId: IMAGE_112,
    });
    measurementService.add(length('m1'));
    await settle();
    expect(keyImages(reporting)).toMatchObject([{ itemID: 'hand-img', imageId: IMAGE_112 }]);

    measurementService.remove('m1');
    await settle();
    expect(measurementRows(reporting)).toEqual([]);
    expect(keyImages(reporting)).toMatchObject([{ itemID: 'hand-img', imageId: IMAGE_112 }]);
  });

  it('keeps a hand-added Key image that replaced an auto-added one when the last measurement is removed', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    expect(keyImages(reporting)).toMatchObject([{ imageId: autoKeyImageId(IMAGE_112) }]);

    const autoId = keyImages(reporting)[0].itemID;
    reporting.items = reporting.items.filter(item => item.itemID !== autoId);
    reporting.items.push({
      itemID: 'hand-img',
      itemType: 'Image',
      itemText: 'data:image/jpeg;base64,/9j/BBBB',
      imageId: IMAGE_112,
    });

    await settle();
    expect(keyImages(reporting)).toMatchObject([{ itemID: 'hand-img', imageId: IMAGE_112 }]);

    measurementService.remove('m1');
    await settle();
    expect(measurementRows(reporting)).toEqual([]);
    expect(keyImages(reporting)).toMatchObject([{ itemID: 'hand-img', imageId: IMAGE_112 }]);
  });

  it('does not delete a hand-added Key image when a leftover auto item for that slice is still present', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    const autoId = keyImages(reporting)[0].itemID;
    reporting.items.push({
      itemID: 'hand-img',
      itemType: 'Image',
      itemText: 'data:image/jpeg;base64,/9j/BBBB',
      imageId: IMAGE_112,
    });

    await settle();
    expect(keyImages(reporting)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ itemID: autoId, imageId: autoKeyImageId(IMAGE_112) }),
        expect.objectContaining({ itemID: 'hand-img', imageId: IMAGE_112 }),
      ])
    );
    expect(keyImages(reporting)).toHaveLength(2);

    measurementService.remove('m1');
    await settle();
    expect(measurementRows(reporting)).toEqual([]);
    expect(keyImages(reporting)).toMatchObject([{ itemID: 'hand-img', imageId: IMAGE_112 }]);
  });

  it('deletes an auto Key image only when the last measurement on that image is removed in the viewer', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    measurementService.add(length('m2', '11', { label: 'Other nodule' }));
    measurementService.add(length('m3', '8', { SOPInstanceUID: 'sop-7', displayText: { primary: ['8 mm'], secondary: ['S: 3 I: 7'] } }));
    await settle();
    expect(keyImages(reporting).map(item => item.imageId).sort()).toEqual(
      [autoKeyImageId(IMAGE_7), autoKeyImageId(IMAGE_112)].sort()
    );

    measurementService.remove('m1');
    await settle();
    expect(keyImages(reporting).map(item => item.imageId).sort()).toEqual(
      [autoKeyImageId(IMAGE_7), autoKeyImageId(IMAGE_112)].sort()
    );

    measurementService.remove('m2');
    await settle();
    expect(keyImages(reporting)).toMatchObject([{ imageId: autoKeyImageId(IMAGE_7) }]);
    expect(measurementRows(reporting).map(row => row.sourceUid)).toEqual(['m3']);
  });

  it('Untrack all keeps auto Key images', async () => {
    const { measurementService, reporting, settle } = setup();
    measurementService.add(length('m1'));
    await settle();
    measurementService.clear();
    await settle();
    expect(measurementRows(reporting)).toHaveLength(1);
    expect(keyImages(reporting)).toMatchObject([{ imageId: autoKeyImageId(IMAGE_112) }]);
  });

  it('skips Key images when the session study does not match the study on screen', async () => {
    const { measurementService, reporting, settle } = setup();
    reporting.onScreenStudy = STUDY_B;
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.writes).toEqual([]);
    expect(keyImages(reporting)).toEqual([]);
  });

  it('writes no Key image while the report is signed', async () => {
    const { measurementService, reporting, settle } = setup();
    reporting.locked = true;
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.writes).toEqual([]);
    expect(keyImages(reporting)).toEqual([]);
  });

  it('skips stamping and adding a Key image when series or instance is not a number', async () => {
    const measurementService = new FakeMeasurementService();
    const reporting = new FakeReporting();
    const captureKeyImage = jest.fn(async () => ({ dataUrl: PICTURE }));
    const sync = new MeasurementSync({
      measurementService,
      displaySetService: {
        getDisplaySetsForSeries: () => [
          { SeriesDescription: 'Axial Lung', instances: [{ SOPInstanceUID: 'sop-112' }] },
        ],
      },
      trackedMeasurementsService: new FakeTracked(),
      reportingDataService: reporting as any,
      getStudyInstanceUID: () => reporting.studyInstanceUID,
      getOnScreenStudy: () => reporting.onScreenStudy,
      captureKeyImage,
    });
    sync.start();
    measurementService.add(
      length('m1', '23.4', { displayText: { primary: ['23.4 mm'], secondary: [] } })
    );
    await jest.advanceTimersByTimeAsync(150);
    await sync.sync();
    expect(measurementRows(reporting)).toHaveLength(1);
    expect(keyImages(reporting)).toEqual([]);
    expect(captureKeyImage).not.toHaveBeenCalled();
    sync.stop();
  });

  it('does not add a Key image over the 10 MB cap', async () => {
    const { measurementService, reporting, settle, captureKeyImage } = setup();
    const over = 'data:image/jpeg;base64,' + 'A'.repeat(Math.ceil((MAX_IMAGE_BYTES + 1) / 3) * 4);
    captureKeyImage.mockResolvedValue({ dataUrl: over });
    measurementService.add(length('m1'));
    await settle();
    expect(measurementRows(reporting)).toHaveLength(1);
    expect(keyImages(reporting)).toEqual([]);
    expect(reporting.writes.filter(write => write === 'create')).toEqual(['create']);
  });

  it('re-reads and matches a Key image when create fails after the server has saved it', async () => {
    const { measurementService, reporting, settle } = setup();
    const originalCreate = reporting.createItem.bind(reporting);
    reporting.createItem = async input => {
      const item = await originalCreate(input);
      if (input.itemType === 'Image') {
        throw new Error('The request failed after the server saved the item.');
      }
      return item;
    };
    measurementService.add(length('m1'));
    await settle();
    expect(reporting.reloads).toBe(1);
    expect(keyImages(reporting)).toMatchObject([{ imageId: autoKeyImageId(IMAGE_112) }]);
    await settle();
    expect(keyImages(reporting)).toHaveLength(1);
    expect(reporting.writes.filter(write => write === 'create')).toEqual(['create', 'create']);
  });
});

describe('the reporting.measurementSync flag', () => {
  it('is on unless the viewer config turns it off', () => {
    expect(isMeasurementSyncEnabled(undefined)).toBe(true);
    expect(isMeasurementSyncEnabled({})).toBe(true);
    expect(isMeasurementSyncEnabled({ reporting: { measurementSync: true } })).toBe(true);
    expect(isMeasurementSyncEnabled({ reporting: { measurementSync: false } })).toBe(false);
  });

  it('starts nothing when off', () => {
    const services = { measurementService: new FakeMeasurementService(), displaySetService, reportingDataService: new FakeReporting() };
    expect(startMeasurementSync({ services }, { reporting: { measurementSync: false } })).toBeNull();
    const stop = startMeasurementSync({ services }, { reporting: { measurementSync: true } });
    expect(typeof stop).toBe('function');
    stop!();
  });
});
