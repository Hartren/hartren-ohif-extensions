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

describe('Finding Site codes in measurement sync', () => {
  const lung = { scheme: 'SCT', code: '39607008', meaning: 'Lung' };
  const ohifLung = { CodeValue: '39607008', CodingSchemeDesignator: 'SCT', CodeMeaning: 'Lung', text: 'Lung', type: 'site' };

  it('stores and syncs a structured OHIF finding site for use in SR export', async () => {
    const t = setup();
    t.measurementService.add(length('m1', '23.4', { findingSites: [ohifLung] }));
    await t.settle();
    const item = t.reporting.items.find(i => i.itemType === 'Measurement')!;
    expect(JSON.parse(item.itemText).findingSiteCode).toEqual(lung);

    const edited = parseMeasurement(item.itemText);
    edited.value = '25';
    expect(JSON.parse(formatMeasurement(edited)!).findingSiteCode).toEqual(lung);
    t.stop();
  });

  it('stores a direct finding site code and updates it when the viewer code changes', async () => {
    const t = setup();
    t.measurementService.add(length('m1', '23.4', { findingSiteCode: lung }));
    await t.settle();
    expect(measurementRows(t.reporting)[0].findingSiteCode).toEqual(lung);

    t.measurementService.update(length('m1', '23.4', {
      site: { CodeValue: 'RID1302', CodingSchemeDesignator: 'RADLEX', CodeMeaning: 'Lower lobe of lung' },
    }));
    await t.settle();
    expect(measurementRows(t.reporting)[0].findingSiteCode).toEqual({
      scheme: 'RADLEX', code: 'RID1302', meaning: 'Lower lobe of lung',
    });
    t.stop();
  });

  it('does not create a code from text or an incomplete code', async () => {
    const t = setup();
    t.measurementService.add(length('m1', '23.4', {
      label: 'Right lung',
      findingSites: [{ text: 'Lung' }, { CodeValue: '39607008', text: 'Lung' }],
    }));
    t.measurementService.add(length('m2', '10', { findingSiteCode: 'SCT 39607008 Lung' }));
    await t.settle();
    expect(measurementRows(t.reporting)).toHaveLength(2);
    for (const item of t.reporting.items.filter(i => i.itemType === 'Measurement')) {
      expect(JSON.parse(item.itemText)).not.toHaveProperty('findingSiteCode');
    }
    t.stop();
  });

  it('keeps a saved finding site when the viewer measurement does not carry one', async () => {
    const t = setup();
    t.measurementService.add(length('m1', '23.4', { findingSiteCode: lung }));
    await t.settle();
    t.measurementService.update(length('m1', '30'));
    await t.settle();
    expect(measurementRows(t.reporting)[0]).toMatchObject({ value: '30', findingSiteCode: lung });

    const writes = t.reporting.writes.length;
    await t.settle();
    expect(t.reporting.writes).toHaveLength(writes);
    t.stop();
  });
});
