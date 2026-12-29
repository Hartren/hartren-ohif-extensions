import {
  capSeriesDescription,
  formatMeasurement,
  isImageItem,
  measurementLocationText,
  parseMeasurement,
  type Measurement,
} from './itemGroups';
import { MAX_IMAGE_BYTES, dataUrlBytes } from './imageLimits';
import {
  autoKeyImageId,
  frameFromMeasurement,
  keyImageIdentity,
  parseKeyImageId,
} from './keyImageIdentity';
import { captureMeasurementImage } from './assistant/captureMeasurementImage';
import { UNKNOWN_STUDY_UID, isKnownStudy } from './knownStudy';
import type { ReportItem } from './types';
import { viewerFindingSiteCode } from './findingSiteCode';
import { frameOf, viewerSrGeometry } from './viewerSrGeometry';

export { UNKNOWN_STUDY_UID, isKnownStudy } from './knownStudy';

/**
 * Keeps Report data's Measurements in step with the viewer's tracked measurements.
 *
 * It copies how OHIF fills its measurement panel (`useMeasurements` / `mapMeasurementToDisplay` in
 * extension-cornerstone): the same five events, debounced 100 ms, then the whole tracked list is read
 * again with `getMeasurements(trackedFilter)` and mapped the way the panel shows it. The list is then
 * compared with the synced items by `sourceUid`, and items are created, updated or deleted to match.
 * It is a service started in `onModeEnter` rather than a hook, so it keeps going while the panel is
 * closed. Viewer → Report data only.
 *
 * Rules:
 * - Rows typed by hand (no `sourceUid`) are never touched.
 * - A hand edit of a synced row is overwritten when the viewer measurement changes.
 * - Untrack all, or untracking a series, only stops the sync: the rows stay in Report data and are
 *   not updated or re-linked for the rest of this session. A full reload can still re-link by place
 *   when the same measurement comes back with a new id (SR hydration).
 * - A synced row removed by hand in Report data is not put back during this session.
 * - Rows are only deleted for a measurement removed in the viewer (not for a bulk clear, such as
 *   leaving the study or Untrack all), so a reload or a study switch never wipes them.
 * - After a reload the viewer's measurement ids are new: a row is re-linked by where and what it
 *   measured, so it is not added twice. After Generate, rows are matched by `sourceUid` even if the
 *   item id changed.
 * - Only measurements whose `referenceStudyUID` is the session's study (`getSessionStudy()`, the
 *   study the session was opened for) are synced. The pass is skipped when that study is unknown,
 *   or when it differs from the study on screen (`getClientId()`), so a prior dragged into the
 *   viewport cannot write into this report. Each pass is bound to the session and study it started
 *   on, and further writes are aborted if they change mid-pass. If the study is unknown at
 *   startup, one more pass is scheduled shortly afterwards.
 * - Nothing is written while the report is not loaded or is signed.
 * - When a measurement is synced, its image is also added as a Key image (`itemType: Image`,
 *   `itemText` the picture, same as "add image" / the Key images upload). One Key image per
 *   series+instance (and frame, when known). A hand-added picture of that image is reused, not
 *   duplicated, and is never removed by this sync. Untrack all keeps the pictures. Deleting a
 *   measurement in the viewer removes its auto-added Key image only when no other measurement
 *   still references that image. The hidden link is `imageId` (`auto:s:3|i:45`); it is not a
 *   DICOM UID and is not written into user-visible text.
 */

/** `reporting.measurementSync` in the viewer config (`window.config`): on unless set to `false`. */
export function isMeasurementSyncEnabled(config: any = (globalThis as any).window?.config): boolean {
  // On unless a deployment turns it off (finding links need synced measurements).
  const val = config?.hartren?.reporting?.measurementSync ?? config?.reporting?.measurementSync;
  return val !== false;
}

export const MEASUREMENT_SYNC_DEBOUNCE_MS = 100;

// ---- mapping (after OHIF's mapMeasurementToDisplay) ------------------------------------------

interface DisplayAmount {
  prefix: string;
  value: string;
  unit: string;
}

const AMOUNT = /^(?:([A-Za-z][\w ]*?):\s*)?(-?\d+(?:[.,]\d+)?)\s*(.*)$/;

function parseAmount(text: unknown): DisplayAmount | null {
  if (typeof text !== 'string') {
    return null;
  }
  const match = AMOUNT.exec(text.trim());
  if (!match) {
    return null;
  }
  return { prefix: (match[1] ?? '').trim(), value: match[2], unit: (match[3] ?? '').trim() };
}

/**
 * Value and unit as the panel shows them (`displayText.primary`): `23.4 mm` → `23.4`, `mm`.
 * A bidirectional (`L: 23.4 mm`, `W: 12.1 mm`) becomes `23.4 x 12.1`, `mm`. Anything else keeps the
 * first amount (an ROI's area before its max/mean). `null` when nothing was measured (an arrow).
 */
export function valueFromDisplayText(primary: unknown): { value: string; unit: string } | null {
  const amounts = (Array.isArray(primary) ? primary : []).map(parseAmount).filter(Boolean) as DisplayAmount[];
  if (amounts.length === 0) {
    return null;
  }
  const [first, second] = amounts;
  if (second && /^L$/i.test(first.prefix) && /^W$/i.test(second.prefix) && first.unit === second.unit) {
    return { value: `${first.value} x ${second.value}`, unit: first.unit };
  }
  return { value: first.value, unit: first.unit };
}

/** `S: 3 I: 112 F: 2` → series and instance, used when the metadata has none. */
function fromSecondary(secondary: unknown): { series?: string; instance?: string } {
  const text = Array.isArray(secondary) ? secondary.join(' ') : '';
  return {
    series: /S:\s*([^\s]+)/.exec(text)?.[1],
    instance: /I:\s*([^\s]+)/.exec(text)?.[1],
  };
}

const str = (value: unknown): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = Array.isArray(value) ? value.join(' ') : String(value);
  return text.trim() === '' ? undefined : text.trim();
};

/**
 * One viewer measurement as a Report data row, or `null` when it holds no value. Only allowlisted
 * DICOM fields are read: modality, series description (capped), body part, laterality, series and
 * instance numbers. No names, ids, dates or UIDs go into readable text.
 */
const COORDINATE_POINTS_MAX = 8;

/** Up to eight patient-space points, rounded to 0.01 mm; `null` when the tool has none. */
function coordinatesOf(measurement: any): number[][] | null {
  const points = measurement?.points;
  if (!Array.isArray(points) || points.length === 0) {
    return null;
  }
  const rounded = points
    .slice(0, COORDINATE_POINTS_MAX)
    .map((p: any) => (Array.isArray(p) ? p.map(Number) : [p?.x, p?.y, p?.z].map(Number)))
    .filter((p: number[]) => p.length === 3 && p.every(v => Number.isFinite(v)))
    .map((p: number[]) => p.map(v => Math.round(v * 100) / 100));
  return rounded.length > 0 ? rounded : null;
}

export function toReportMeasurement(measurement: any, displaySetService: any): Measurement | null {
  if (!measurement?.uid) {
    return null;
  }
  const amount = valueFromDisplayText(measurement.displayText?.primary);
  if (!amount) {
    return null;
  }
  const { findingSites, finding, label: baseLabel } = measurement;
  const type = str(measurement.toolName) ?? str(measurement.type);
  const name = str(baseLabel) ?? str(finding?.text) ?? str(findingSites?.[0]?.text) ?? type ?? 'Measurement';

  const displaySet = displaySetService?.getDisplaySetsForSeries?.(measurement.referenceSeriesUID)?.[0];
  const instances: any[] = Array.isArray(displaySet?.instances) ? displaySet.instances : [];
  const ownInstance = instances.find(candidate => candidate?.SOPInstanceUID && candidate.SOPInstanceUID === measurement.SOPInstanceUID);
  const instance =
    ownInstance ??
    displaySet?.instance ??
    instances[0] ??
    {};
  const secondary = fromSecondary(measurement.displayText?.secondary);

  const seriesDescription = str(displaySet?.SeriesDescription ?? instance.SeriesDescription);
  const capped = seriesDescription ? capSeriesDescription(seriesDescription) : undefined;
  const row: Measurement = {
    name,
    value: amount.value,
    unit: amount.unit,
    sourceUid: String(measurement.uid),
    type,
    modality: str(displaySet?.Modality ?? instance.Modality),
    seriesDescription: capped,
    // BodyPartExamined first; the series description usually says what the scan is when it is missing.
    bodyPart: str(instance.BodyPartExamined) ?? str(displaySet?.instance?.BodyPartExamined) ?? capped,
    laterality: str(instance.Laterality) ?? str(instance.ImageLaterality),
    series: str(displaySet?.SeriesNumber ?? instance.SeriesNumber) ?? secondary.series,
    instance: str(instance.InstanceNumber) ?? secondary.instance,
    // Image identity: what a finding link points at. Hidden; the server strips it from prompts.
    studyUid: str(measurement.referenceStudyUID) ?? null,
    seriesUid: str(measurement.referenceSeriesUID) ?? null,
    sopUid: str(measurement.SOPInstanceUID) ?? str(instance.SOPInstanceUID) ?? null,
    frame: frameOf(measurement),
    trackingId: str(measurement.trackingIdentifier) ?? null,
    trackingUid: str(measurement.trackingUniqueIdentifier) ?? null,
    labelSet: !!str(baseLabel),
    coordinates: coordinatesOf(measurement),
  };
  const location = measurementLocationText(row);
  if (location) {
    row.location = location;
  }
  const findingSiteCode = viewerFindingSiteCode(measurement);
  if (findingSiteCode) {
    row.findingSiteCode = findingSiteCode;
  }
  // A series split over several display sets: look in the one the measurement was drawn on.
  const ownSet = ownInstance ? undefined : displaySetService?.getDisplaySetByUID?.(measurement.displaySetInstanceUID);
  const image =
    ownInstance ??
    (Array.isArray(ownSet?.instances)
      ? ownSet.instances.find((c: any) => c?.SOPInstanceUID && c.SOPInstanceUID === measurement.SOPInstanceUID)
      : undefined);
  row.srGeometry = viewerSrGeometry(measurement, image, instance);
  for (const key of Object.keys(row) as (keyof Measurement)[]) {
    if (row[key] === undefined) {
      delete row[key];
    }
  }
  return row;
}

// ---- the sync service ------------------------------------------------------------------------

interface ReportingDataLike {
  EVENTS: Record<string, string>;
  subscribe(event: string, callback: (...args: any[]) => void): { unsubscribe: () => void };
  getSession(): unknown;
  getInitState(): string;
  isLocked(): boolean;
  getItems(): ReportItem[];
  createItem(input: { itemType: string; itemText: string; imageId?: string }): Promise<ReportItem>;
  updateItem(itemID: string, changes: { itemText?: string }): Promise<ReportItem>;
  deleteItem(itemID: string): Promise<void>;
  /** Reloads items from the server. Used when a create fails after the server has already saved it. */
  reloadItems?(): Promise<void>;
}

export interface MeasurementSyncDeps {
  measurementService: any;
  displaySetService: any;
  trackedMeasurementsService?: any;
  reportingDataService: ReportingDataLike;
  /** The study this session was opened for (`ohifAssistantService.getSessionStudy()`). */
  getStudyInstanceUID?: () => string | null | undefined;
  /**
   * The study now on screen (`getClientId()`). When this is set and differs from the session
   * study, writes are skipped (a prior in the active viewport, empty address).
   */
  getOnScreenStudy?: () => string | null | undefined;
  debounceMs?: number;
  /**
   * Picture of the image a measurement sits on. When it is missing or returns null, the
   * measurement row is still synced and the Key image is retried on a later pass.
   */
  captureKeyImage?: (input: { measurement: any; report: Measurement }) => Promise<{ dataUrl: string } | null>;
}

/** One extra pass is scheduled this long after startup if the session study was not yet known. */
export const MEASUREMENT_SYNC_STUDY_RETRY_MS = 50;

interface PassScope {
  sessionId: string;
  reportId: string | null;
  study: string;
}

function sessionKey(session: unknown): { sessionId: string; reportId: string | null } | null {
  const record = session as { sessionId?: unknown; reportId?: unknown } | null | undefined;
  const sessionId = record?.sessionId == null ? '' : String(record.sessionId).trim();
  if (!sessionId) {
    return null;
  }
  const reportId = record?.reportId == null || String(record.reportId).trim() === '' ? null : String(record.reportId);
  return { sessionId, reportId };
}

interface SyncedRow {
  item: ReportItem;
  measurement: Measurement;
}

const MEASUREMENT = 'Measurement';
const idOf = (item: ReportItem) => String(item.itemID);

/** Where and what was measured: how a row is found again after a reload gave the measurement a new id. */
const placeKey = (m: Measurement) => [m.type, m.modality, m.series, m.instance].map(part => part ?? '').join('|');
const exactKey = (m: Measurement) => [placeKey(m), m.name, m.value, m.unit].join('|');

export class MeasurementSync {
  private readonly deps: MeasurementSyncDeps;
  private readonly debounceMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private subscriptions: (() => void)[] = [];
  private running: Promise<void> | null = null;
  private rerun = false;
  private stopped = true;

  /** Viewer ids removed one by one in the viewer: their rows go too. */
  private removed = new Set<string>();
  /** Viewer id → item id, as of the last pass (to notice a synced row removed by hand). */
  private known = new Map<string, string>();
  /** Viewer ids whose row was removed by hand: not added back this session. */
  private dismissed = new Set<string>();
  /**
   * Viewer ids whose sync stopped this session (Untrack all, or a series untracked) without the
   * measurement being deleted in the viewer. Their rows stay and are not updated or re-linked.
   */
  private detached = new Set<string>();
  /** Items this sync deleted (not removed by hand). */
  private deletedByUs = new Set<string>();
  /** Image identity → item id, as of the last pass. */
  private knownImages = new Map<string, string>();
  /** Image identities whose Key image was removed by hand: not added back this session. */
  private dismissedImages = new Set<string>();
  /** Viewer measurement uid → image identity, kept after untrack so the picture can stay. */
  private imageKeyByUid = new Map<string, string>();
  private studyRetryTimer: ReturnType<typeof setTimeout> | null = null;
  /** True after the one unknown-study retry has been scheduled this session. */
  private studyRetryUsed = false;

  constructor(deps: MeasurementSyncDeps) {
    this.deps = deps;
    this.debounceMs = deps.debounceMs ?? MEASUREMENT_SYNC_DEBOUNCE_MS;
  }

  start(): () => void {
    this.stop();
    this.stopped = false;
    const { measurementService, trackedMeasurementsService, reportingDataService } = this.deps;
    const ME = measurementService.EVENTS;
    const schedule = () => this.schedule();
    for (const event of [ME.MEASUREMENT_ADDED, ME.RAW_MEASUREMENT_ADDED, ME.MEASUREMENT_UPDATED, ME.MEASUREMENTS_CLEARED]) {
      if (event) {
        this.subscriptions.push(measurementService.subscribe(event, schedule).unsubscribe);
      }
    }
    this.subscriptions.push(
      measurementService.subscribe(ME.MEASUREMENT_REMOVED, (payload: any) => {
        const uid = typeof payload?.measurement === 'string' ? payload.measurement : payload?.measurement?.uid;
        if (uid) {
          this.removed.add(String(uid));
        }
        this.schedule();
      }).unsubscribe
    );
    const trackedChanged = trackedMeasurementsService?.EVENTS?.TRACKED_SERIES_CHANGED;
    if (trackedChanged) {
      this.subscriptions.push(trackedMeasurementsService.subscribe(trackedChanged, schedule).unsubscribe);
    }
    const RE = reportingDataService.EVENTS;
    this.subscriptions.push(
      reportingDataService.subscribe(RE.SESSION_CHANGED, () => {
        this.resetSession();
        this.schedule();
      }).unsubscribe,
      reportingDataService.subscribe(RE.INIT_STATE_CHANGED, schedule).unsubscribe,
      reportingDataService.subscribe(RE.LETTER_CHANGED, schedule).unsubscribe
    );
    this.schedule();
    return () => this.stop();
  }

  stop(): void {
    this.stopped = true;
    this.subscriptions.forEach(unsubscribe => unsubscribe());
    this.subscriptions = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.studyRetryTimer) {
      clearTimeout(this.studyRetryTimer);
      this.studyRetryTimer = null;
    }
  }

  private resetSession(): void {
    this.removed.clear();
    this.known.clear();
    this.dismissed.clear();
    this.detached.clear();
    this.deletedByUs.clear();
    this.knownImages.clear();
    this.dismissedImages.clear();
    this.imageKeyByUid.clear();
    this.studyRetryUsed = false;
    if (this.studyRetryTimer) {
      clearTimeout(this.studyRetryTimer);
      this.studyRetryTimer = null;
    }
  }

  private schedule(): void {
    if (this.stopped) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, this.debounceMs);
  }

  /** One pass, or the pass already running followed by one more. Resolves when both are done. */
  sync(): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    const run = (async () => {
      do {
        this.rerun = false;
        try {
          await this.pass();
        } catch {
          // A failed write is left for the next event; the row itself shows nothing wrong. Nothing
          // about the measurement is logged.
        }
      } while (this.rerun && !this.stopped);
    })();
    this.running = run.finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The viewer's tracked measurements as the panel lists them, limited to `study`. */
  private trackedMeasurements(study: string): any[] {
    const { measurementService, trackedMeasurementsService } = this.deps;
    const onThisStudy = (m: any) => m?.referenceStudyUID === study;
    if (trackedMeasurementsService?.getTrackedSeries) {
      const tracked: string[] = trackedMeasurementsService.getTrackedSeries() ?? [];
      if (tracked.length === 0) {
        return []; // nothing tracked: throwaway annotations stay out of the report
      }
      return measurementService.getMeasurements(
        (m: any) => onThisStudy(m) && tracked.includes(m.referenceSeriesUID)
      );
    }
    return measurementService.getMeasurements(onThisStudy);
  }

  private currentScope(): PassScope | null {
    const service = this.deps.reportingDataService;
    if (this.stopped || service.getInitState() !== 'ready' || service.isLocked()) {
      return null;
    }
    const session = sessionKey(service.getSession());
    const study = this.deps.getStudyInstanceUID?.();
    if (!session || !isKnownStudy(study)) {
      return null;
    }
    // Same rule as OHIFAssistantService: the session study must still be the study on screen.
    const onScreen = this.deps.getOnScreenStudy?.();
    if (onScreen !== undefined && onScreen !== null && study !== String(onScreen).trim()) {
      return null;
    }
    return { ...session, study };
  }

  private maybeRetryUnknownStudy(): void {
    if (this.studyRetryUsed || this.stopped) {
      return;
    }
    const service = this.deps.reportingDataService;
    if (!sessionKey(service.getSession()) || service.getInitState() !== 'ready' || service.isLocked()) {
      return;
    }
    if (isKnownStudy(this.deps.getStudyInstanceUID?.())) {
      return;
    }
    this.studyRetryUsed = true;
    this.studyRetryTimer = setTimeout(() => {
      this.studyRetryTimer = null;
      this.schedule();
    }, MEASUREMENT_SYNC_STUDY_RETRY_MS);
  }

  private stillOn(scope: PassScope): boolean {
    const now = this.currentScope();
    return !!now && now.sessionId === scope.sessionId && now.reportId === scope.reportId && now.study === scope.study;
  }

  private measurementRows(): SyncedRow[] {
    return this.deps.reportingDataService
      .getItems()
      .filter(item => item.itemType === MEASUREMENT)
      .map(item => ({ item, measurement: parseMeasurement(item.itemText) }))
      .filter(row => !!row.measurement.sourceUid);
  }

  private rowsBySource(rows: SyncedRow[]): Map<string, SyncedRow[]> {
    const bySource = new Map<string, SyncedRow[]>();
    for (const row of rows) {
      const uid = row.measurement.sourceUid as string;
      const list = bySource.get(uid);
      if (list) {
        list.push(row);
      } else {
        bySource.set(uid, [row]);
      }
    }
    return bySource;
  }

  private async pass(): Promise<void> {
    const scope = this.currentScope();
    if (!scope) {
      this.maybeRetryUnknownStudy();
      return;
    }
    const service = this.deps.reportingDataService;

    const desired = new Map<string, Measurement>();
    for (const raw of this.trackedMeasurements(scope.study)) {
      const row = toReportMeasurement(raw, this.deps.displaySetService);
      if (row?.sourceUid) {
        desired.set(row.sourceUid, row);
      }
    }

    const rows = this.measurementRows();
    const liveIds = new Set(service.getItems().map(idOf));
    const bySource = this.rowsBySource(rows);

    // A synced row that is gone without this sync deleting it was removed by hand.
    // Match by sourceUid, not item id, so Generate replacing an item still finds the row.
    for (const [uid, itemId] of this.known) {
      if (!liveIds.has(itemId) && !this.deletedByUs.has(itemId) && !bySource.has(uid)) {
        this.dismissed.add(uid);
      }
    }

    // Was syncing, then left the tracked set without a one-by-one remove: Untrack all or untrack
    // series. Keep the row and stop updating or re-linking it for the rest of this session.
    for (const [uid, itemId] of this.known) {
      if (!desired.has(uid) && !this.removed.has(uid) && liveIds.has(itemId)) {
        this.detached.add(uid);
      }
    }

    // Rows whose viewer id is not on screen any more, free to be re-linked after a reload.
    const orphans = rows.filter(row => !desired.has(row.measurement.sourceUid as string));
    const canRelink = (row: SyncedRow): boolean => !this.detached.has(row.measurement.sourceUid as string);
    const takeOrphan = (wanted: Measurement): SyncedRow | undefined => {
      // Same study is already guaranteed: desired is filtered, and this pass is bound to one study.
      // Place-relink stays, because after a reload or SR hydration the measurement gets a new uid.
      // It only runs when this place is unique (one orphan, no other live measurement at the same
      // place), so a different sourceUid at the same series and image is not taken over.
      const exact = orphans.find(row => canRelink(row) && exactKey(row.measurement) === exactKey(wanted));
      let pick = exact;
      if (!pick) {
        const place = placeKey(wanted);
        if (place !== '|||') {
          const atPlace = orphans.filter(row => canRelink(row) && placeKey(row.measurement) === place);
          const otherDesired = [...desired.values()].some(
            m => m.sourceUid !== wanted.sourceUid && placeKey(m) === place
          );
          if (atPlace.length === 1 && !otherDesired) {
            pick = atPlace[0];
          }
        }
      }
      if (pick) {
        orphans.splice(orphans.indexOf(pick), 1);
      }
      return pick;
    };

    const nextKnown = new Map<string, string>();
    const writeOk = () => this.stillOn(scope);

    const updateMatches = async (matches: SyncedRow[], text: string): Promise<boolean> => {
      for (const row of matches) {
        if (!writeOk()) {
          return false;
        }
        // A viewer measurement without a coded site (for example after a reload) keeps the site already saved on the row.
        const stored = parseMeasurement(row.item.itemText);
        const storedSite = stored.findingSiteCode;
        let next = text;
        if (storedSite || stored.srGeometry) {
          const incoming = JSON.parse(text) as Measurement;
          let changed = false;
          if (storedSite && !incoming.findingSiteCode) {
            incoming.findingSiteCode = storedSite;
            changed = true;
          }
          // Geometry that cannot be recomputed on this pass is kept while the measurement has not moved.
          if (
            stored.srGeometry &&
            (!incoming.srGeometry || (incoming.srGeometry.kind === 'reference' && stored.srGeometry.kind !== 'reference')) &&
            incoming.sopUid === stored.sopUid &&
            JSON.stringify(incoming.coordinates ?? null) === JSON.stringify(stored.coordinates ?? null)
          ) {
            incoming.srGeometry = stored.srGeometry;
            changed = true;
          }
          if (changed) {
            next = formatMeasurement(incoming) ?? text;
          }
        }
        if (row.item.itemText !== next) {
          await service.updateItem(idOf(row.item), { itemText: next });
        }
      }
      return writeOk();
    };

    for (const [uid, wanted] of desired) {
      if (!writeOk()) {
        return;
      }
      if (this.dismissed.has(uid)) {
        continue;
      }
      // The same viewer measurement is back (series re-tracked): resume overwriting, including a
      // hand edit of that row.
      this.detached.delete(uid);
      let matches = bySource.get(uid) ?? [];
      if (matches.length === 0) {
        const orphan = takeOrphan(wanted);
        if (orphan) {
          bySource.delete(orphan.measurement.sourceUid as string);
          orphan.measurement = { ...orphan.measurement, sourceUid: uid };
          matches = [orphan];
        }
      }
      const text = formatMeasurement(wanted);
      if (text === null) {
        continue;
      }
      if (matches.length === 0) {
        if (!writeOk()) {
          return;
        }
        try {
          const created = await service.createItem({ itemType: MEASUREMENT, itemText: text });
          if (!writeOk()) {
            return;
          }
          nextKnown.set(uid, idOf(created));
        } catch {
          // The server may have saved the item even though the request failed. Re-read and match
          // by sourceUid so the next pass does not create a duplicate.
          if (service.reloadItems) {
            try {
              await service.reloadItems();
            } catch {
              // The next event retries.
            }
          }
          if (!writeOk()) {
            return;
          }
          const existing = this.rowsBySource(this.measurementRows()).get(uid) ?? [];
          if (existing.length === 0) {
            continue;
          }
          if (!(await updateMatches(existing, text))) {
            return;
          }
          nextKnown.set(uid, idOf(existing[0].item));
        }
        continue;
      }
      // Duplicate sourceUid rows (for example a copy from Generate): update every match, keep them all.
      nextKnown.set(uid, idOf(matches[0].item));
      if (!(await updateMatches(matches, text))) {
        return;
      }
    }

    // Measurements removed in the viewer take their still-syncing rows with them. Untracked or
    // bulk-cleared rows stay. If several rows share the removed sourceUid, all of them go.
    const remaining = orphans.filter(row => {
      const uid = row.measurement.sourceUid as string;
      return this.removed.has(uid) && !this.detached.has(uid);
    });
    for (const row of remaining) {
      if (!writeOk()) {
        return;
      }
      this.deletedByUs.add(idOf(row.item));
      await service.deleteItem(idOf(row.item));
    }

    if (!writeOk()) {
      return;
    }

    for (const [uid, itemId] of this.known) {
      if (!nextKnown.has(uid) && liveIds.has(itemId) && !this.deletedByUs.has(itemId)) {
        nextKnown.set(uid, itemId); // still there, just not on screen
      }
    }
    this.known = nextKnown;

    await this.syncKeyImages(scope, desired, writeOk);
    if (!writeOk()) {
      return;
    }
    for (const row of remaining) {
      this.removed.delete(row.measurement.sourceUid as string);
    }
  }

  private imageIdentityFor(raw: any, report: Measurement): string | null {
    return keyImageIdentity({
      series: report.series,
      instance: report.instance,
      frame: frameFromMeasurement(raw),
    });
  }

  private imageEntries(): { item: ReportItem; identity: string; auto: boolean }[] {
    const entries: { item: ReportItem; identity: string; auto: boolean }[] = [];
    for (const item of this.deps.reportingDataService.getItems()) {
      if (!isImageItem(item)) {
        continue;
      }
      const parsed = parseKeyImageId(item.imageId);
      if (parsed) {
        entries.push({ item, ...parsed });
      }
    }
    return entries;
  }

  /**
   * Adds a Key image for each distinct measured image, and removes an auto-added one only when
   * the last measurement on that image was deleted in the viewer and the picture was not added
   * by hand. Untrack / bulk clear keeps the pictures.
   */
  private async syncKeyImages(
    scope: PassScope,
    desired: Map<string, Measurement>,
    writeOk: () => boolean
  ): Promise<void> {
    const service = this.deps.reportingDataService;
    const { captureKeyImage } = this.deps;

    const rawByUid = new Map<string, any>();
    for (const raw of this.trackedMeasurements(scope.study)) {
      if (raw?.uid) {
        rawByUid.set(String(raw.uid), raw);
      }
    }

    const referenced = new Set<string>();
    for (const [uid, report] of desired) {
      if (this.dismissed.has(uid)) {
        continue;
      }
      const identity = this.imageIdentityFor(rawByUid.get(uid), report);
      if (!identity) {
        continue;
      }
      this.imageKeyByUid.set(uid, identity);
      referenced.add(identity);
    }
    // Untracked or bulk-cleared measurements keep their pictures for the rest of this session.
    for (const uid of this.detached) {
      const identity = this.imageKeyByUid.get(uid);
      if (identity) {
        referenced.add(identity);
      }
    }

    const liveIds = new Set(service.getItems().map(idOf));
    for (const [identity, itemId] of this.knownImages) {
      if (!liveIds.has(itemId) && !this.deletedByUs.has(itemId)) {
        this.dismissedImages.add(identity);
      }
    }

    const nextKnownImages = new Map<string, string>();
    const entries = this.imageEntries();
    const byIdentity = new Map<string, typeof entries>();
    for (const entry of entries) {
      const list = byIdentity.get(entry.identity);
      if (list) {
        list.push(entry);
      } else {
        byIdentity.set(entry.identity, [entry]);
      }
    }

    for (const identity of referenced) {
      if (!writeOk()) {
        return;
      }
      const existing = byIdentity.get(identity) ?? [];
      if (existing.length > 0) {
        const preferred = existing.find(entry => !entry.auto) ?? existing[0];
        nextKnownImages.set(identity, idOf(preferred.item));
        continue;
      }
      if (this.dismissedImages.has(identity)) {
        continue;
      }
      // Only add a picture for an image that still has a live, tracked measurement.
      const source = [...desired.entries()].find(([uid, report]) => {
        if (this.dismissed.has(uid)) {
          return false;
        }
        return this.imageIdentityFor(rawByUid.get(uid), report) === identity;
      });
      if (!source || !captureKeyImage) {
        continue;
      }
      const [uid, report] = source;
      let picture: { dataUrl: string } | null = null;
      try {
        picture = await captureKeyImage({ measurement: rawByUid.get(uid), report });
      } catch {
        picture = null;
      }
      if (!writeOk()) {
        return;
      }
      if (!picture?.dataUrl || dataUrlBytes(picture.dataUrl) > MAX_IMAGE_BYTES) {
        continue;
      }
      try {
        const created = await service.createItem({
          itemType: 'Image',
          itemText: picture.dataUrl,
          imageId: autoKeyImageId(identity),
        });
        if (!writeOk()) {
          return;
        }
        nextKnownImages.set(identity, idOf(created));
      } catch {
        if (service.reloadItems) {
          try {
            await service.reloadItems();
          } catch {
            // The next event retries.
          }
        }
        if (!writeOk()) {
          return;
        }
        const after = this.imageEntries().find(entry => entry.identity === identity);
        if (after) {
          nextKnownImages.set(identity, idOf(after.item));
        }
      }
    }

    // Auto-added pictures whose last viewer measurement was deleted go with it. Hand-added stay.
    const removedIdentities = new Set<string>();
    for (const uid of this.removed) {
      const identity = this.imageKeyByUid.get(uid);
      if (identity) {
        removedIdentities.add(identity);
      }
    }
    for (const entry of this.imageEntries()) {
      if (!writeOk()) {
        return;
      }
      if (!entry.auto || referenced.has(entry.identity) || !removedIdentities.has(entry.identity)) {
        continue;
      }
      this.deletedByUs.add(idOf(entry.item));
      await service.deleteItem(idOf(entry.item));
    }

    if (!writeOk()) {
      return;
    }

    for (const [identity, itemId] of this.knownImages) {
      if (!nextKnownImages.has(identity) && liveIds.has(itemId) && !this.deletedByUs.has(itemId)) {
        nextKnownImages.set(identity, itemId);
      }
    }
    this.knownImages = nextKnownImages;
  }
}

/** Starts the sync when the flag is on and the services it needs are there. Returns the stop function. */
export function startMeasurementSync(servicesManager: any, config?: any): (() => void) | null {
  if (!isMeasurementSyncEnabled(config)) {
    return null;
  }
  const { measurementService, displaySetService, trackedMeasurementsService, reportingDataService, ohifAssistantService } =
    servicesManager?.services ?? {};
  if (!measurementService || !displaySetService || !reportingDataService) {
    return null;
  }
  // A finding's link chip shows its measurement in the active viewport.
  reportingDataService.setMeasurementNavigator?.((sourceUid: string) => {
    const viewportId = servicesManager.services.viewportGridService?.getActiveViewportId?.();
    if (!viewportId || !measurementService.getMeasurement?.(sourceUid) || !measurementService.jumpToMeasurement) {
      return false;
    }
    measurementService.jumpToMeasurement(viewportId, sourceUid);
    return true;
  });
  const stop = new MeasurementSync({
    measurementService,
    displaySetService,
    trackedMeasurementsService,
    reportingDataService,
    getStudyInstanceUID: () => {
      const sessionStudy = ohifAssistantService?.getSessionStudy?.();
      return isKnownStudy(sessionStudy) ? sessionStudy.trim() : null;
    },
    getOnScreenStudy: () => ohifAssistantService?.getClientId?.(),
    captureKeyImage: async ({ measurement }) => {
      const picture = await captureMeasurementImage(servicesManager, measurement);
      if (!picture?.dataUrl || dataUrlBytes(picture.dataUrl) > MAX_IMAGE_BYTES) {
        return null;
      }
      return picture;
    },
  }).start();
  return () => {
    reportingDataService.setMeasurementNavigator?.(null);
    stop();
  };
}
