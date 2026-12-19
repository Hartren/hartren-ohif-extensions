/**
 * The OHIF viewer behind the Hartren Reporting SDK's ViewerAdapter contract. Runs in the browser,
 * inside the OHIF viewer. It reads what the OHIF services already know and changes nothing about how
 * the viewer behaves: the study comes from the same place as the Assistant's session key (the
 * address's StudyInstanceUIDs, else the active viewport), measurements from the measurement service,
 * focus uses jumpToMeasurement, capture uses the existing viewport capture (no overlays).
 */
import { captureActiveViewport } from '../reporting/assistant/captureViewport';
import { subscribeToActiveViewportImage } from '../reporting/currentImage';
import { readOhifLaunchContext } from './ohifLaunchContext';
import type {
  AdapterCapabilities,
  CaptureOptions,
  ImageRef,
  LaunchContext,
  StudyContext,
  Unsubscribe,
  ViewerAdapter,
  ViewerMeasurement,
} from './viewerAdapterContract';

type Subscription = { unsubscribe: () => void } | (() => void) | undefined;

interface PubSub {
  EVENTS?: Readonly<Record<string, string>>;
  subscribe?(event: string, callback: () => void): Subscription;
}

interface OhifMeasurement {
  uid?: unknown;
  toolName?: unknown;
  label?: unknown;
  referenceStudyUID?: unknown;
  referenceSeriesUID?: unknown;
  SOPInstanceUID?: unknown;
  frameNumber?: unknown;
}

interface OhifInstance {
  StudyInstanceUID?: unknown;
  AccessionNumber?: unknown;
  Modality?: unknown;
  ModalitiesInStudy?: unknown;
  StudyDescription?: unknown;
  BodyPartExamined?: unknown;
  SOPInstanceUID?: unknown;
}

interface OhifDisplaySet {
  displaySetInstanceUID?: unknown;
  StudyInstanceUID?: unknown;
  SeriesInstanceUID?: unknown;
  instances?: OhifInstance[];
  instance?: OhifInstance;
}

interface OhifServices {
  measurementService?: PubSub & {
    getMeasurements?(filter?: (m: OhifMeasurement) => boolean): OhifMeasurement[];
    getMeasurement?(uid: string): OhifMeasurement | undefined;
    jumpToMeasurement?(viewportId: string, uid: string): void;
  };
  displaySetService?: PubSub & {
    getActiveDisplaySets?(): OhifDisplaySet[];
    getDisplaySetByUID?(uid: string): OhifDisplaySet | undefined;
  };
  viewportGridService?: PubSub & {
    getState?(): { activeViewportId?: string | null; viewports?: Map<string, { displaySetInstanceUIDs?: string[] }> };
    getActiveViewportId?(): string | null | undefined;
    setDisplaySetsForViewport?(update: {
      viewportId: string;
      displaySetInstanceUIDs: string[];
      viewportOptions?: { initialImageOptions?: { index: number } };
    }): void;
  };
  cornerstoneViewportService?: PubSub & {
    getCornerstoneViewport?(viewportId: string): { getCurrentImageIdIndex?(): number; setImageIdIndex?(index: number): unknown } | null | undefined;
  };
  ohifAssistantService?: { getClientId?(): string };
}

export interface OhifServicesManager {
  services: OhifServices;
}

const UID = /^[0-9]+(\.[0-9]+)*$/;
const isUid = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && UID.test(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

function stop(subscription: Subscription): void {
  try {
    if (typeof subscription === 'function') {
      subscription();
    } else {
      subscription?.unsubscribe();
    }
  } catch {
    // The service may already have gone away with the study.
  }
}

function listen(service: PubSub | undefined, names: readonly string[], onChange: () => void): Unsubscribe[] {
  const events = service?.EVENTS ?? {};
  return names
    .filter(name => events[name] && typeof service?.subscribe === 'function')
    .map(name => {
      const subscription = service?.subscribe?.(events[name] as string, onChange);
      return () => stop(subscription);
    });
}

const MEASUREMENT_EVENTS = ['MEASUREMENT_ADDED', 'RAW_MEASUREMENT_ADDED', 'MEASUREMENT_UPDATED', 'MEASUREMENT_REMOVED', 'MEASUREMENTS_CLEARED'] as const;
const STUDY_EVENTS = ['ACTIVE_VIEWPORT_ID_CHANGED', 'GRID_STATE_CHANGED', 'DISPLAY_SETS_ADDED', 'DISPLAY_SETS_CHANGED', 'DISPLAY_SETS_REMOVED'] as const;

export interface OhifViewerAdapterOptions {
  /** The viewer's address, read on every call. Defaults to window.location.href. */
  readonly href?: () => string;
  /** The viewer's window, for hashchange. Defaults to window. */
  readonly window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

export class OhifViewerAdapter implements ViewerAdapter {
  readonly id = 'ohif';
  readonly capabilities: AdapterCapabilities = {
    measurements: true,
    focusMeasurement: true,
    captureImage: true,
    keyImages: false,
    launchContext: true,
    showImage: true,
  };
  private readonly servicesManager: OhifServicesManager;
  private readonly href: () => string;
  private readonly win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined;

  constructor(servicesManager: OhifServicesManager, options: OhifViewerAdapterOptions = {}) {
    this.servicesManager = servicesManager;
    this.href = options.href ?? (() => window.location.href);
    this.win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  }

  private get services(): OhifServices {
    return this.servicesManager.services ?? {};
  }

  getLaunchContext(): LaunchContext | null {
    try {
      return readOhifLaunchContext(this.href());
    } catch {
      return null;
    }
  }

  /** The study the report is for: the Assistant's session key when it is a UID, else the address, else the active viewport. */
  private studyUid(): string | null {
    const fromAssistant = this.services.ohifAssistantService?.getClientId?.();
    if (isUid(fromAssistant)) {
      return fromAssistant;
    }
    const launch = this.getLaunchContext()?.study.studyInstanceUid;
    if (isUid(launch)) {
      return launch;
    }
    const active = this.activeDisplaySet()?.StudyInstanceUID;
    return isUid(active) ? active : null;
  }

  private activeDisplaySet(): OhifDisplaySet | undefined {
    try {
      const grid = this.services.viewportGridService?.getState?.();
      const viewportId = grid?.activeViewportId;
      const uid = viewportId ? grid?.viewports?.get(viewportId)?.displaySetInstanceUIDs?.[0] : undefined;
      return uid ? this.services.displaySetService?.getDisplaySetByUID?.(uid) : undefined;
    } catch {
      return undefined;
    }
  }

  async getStudyContext(): Promise<StudyContext | null> {
    const studyInstanceUid = this.studyUid();
    if (!studyInstanceUid) {
      return null;
    }
    const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
    const set = sets.find(ds => ds?.StudyInstanceUID === studyInstanceUid);
    const instance = set?.instances?.[0] ?? set?.instance;
    const accessionNumber = text(instance?.AccessionNumber) ?? this.getLaunchContext()?.study.accessionNumber;
    const modality = text(instance?.ModalitiesInStudy) ?? text(instance?.Modality);
    const description = text(instance?.StudyDescription);
    const bodyPart = text(instance?.BodyPartExamined);
    return {
      studyInstanceUid,
      ...(accessionNumber ? { accessionNumber } : {}),
      ...(modality ? { modality } : {}),
      ...(description ? { description } : {}),
      ...(bodyPart ? { bodyPart } : {}),
    };
  }

  subscribeStudy(onChange: (study: StudyContext | null) => void): Unsubscribe {
    let last: string | null = this.studyUid();
    const check = () => {
      const now = this.studyUid();
      if (now !== last) {
        last = now;
        void this.getStudyContext().then(onChange);
      }
    };
    const stops = [
      ...listen(this.services.viewportGridService, STUDY_EVENTS, check),
      ...listen(this.services.displaySetService, STUDY_EVENTS, check),
    ];
    this.win?.addEventListener('hashchange', check);
    return () => {
      stops.forEach(fn => fn());
      this.win?.removeEventListener('hashchange', check);
    };
  }

  async getCurrentImage(): Promise<ImageRef | null> {
    try {
      const set = this.activeDisplaySet();
      const viewportId = this.services.viewportGridService?.getState?.()?.activeViewportId;
      const viewport = viewportId ? this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId) : null;
      const index = viewport?.getCurrentImageIdIndex?.() ?? 0;
      const instance = set?.instances?.[index] ?? set?.instance;
      const studyInstanceUid = set?.StudyInstanceUID;
      const seriesInstanceUid = set?.SeriesInstanceUID;
      const sopInstanceUid = instance?.SOPInstanceUID;
      if (!isUid(studyInstanceUid) || !isUid(seriesInstanceUid) || !isUid(sopInstanceUid)) {
        return null;
      }
      return { studyInstanceUid, seriesInstanceUid, sopInstanceUid };
    } catch {
      return null;
    }
  }

  subscribeCurrentImage(onChange: (image: ImageRef | null) => void): Unsubscribe {
    return subscribeToActiveViewportImage(this.servicesManager, () => {
      void this.getCurrentImage().then(onChange);
    });
  }

  async listMeasurements(): Promise<readonly ViewerMeasurement[]> {
    const study = this.studyUid();
    const all = this.services.measurementService?.getMeasurements?.() ?? [];
    return all
      .filter(m => !study || m?.referenceStudyUID === study)
      .map(toViewerMeasurement)
      .filter((m): m is ViewerMeasurement => m !== null);
  }

  subscribeMeasurements(onChange: (measurements: readonly ViewerMeasurement[]) => void): Unsubscribe {
    const stops = listen(this.services.measurementService, MEASUREMENT_EVENTS, () => {
      void this.listMeasurements().then(onChange);
    });
    return () => stops.forEach(fn => fn());
  }

  /**
   * Shows an image in the active viewport: the series' display set, scrolled to the instance (and frame of a multi-frame
   * instance). Used when another app selects a finding over FHIRcast. An image this viewer does not have is ignored.
   */
  showImage(image: Partial<ImageRef>): void {
    try {
      const sets = this.services.displaySetService?.getActiveDisplaySets?.() ?? [];
      const inStudy = (set: OhifDisplaySet) => !image.studyInstanceUid || !isUid(set.StudyInstanceUID) || set.StudyInstanceUID === image.studyInstanceUid;
      const hasInstance = (set: OhifDisplaySet) => !!image.sopInstanceUid && (set.instances ?? []).some(i => i.SOPInstanceUID === image.sopInstanceUid);
      const set =
        sets.find(s => inStudy(s) && image.seriesInstanceUid !== undefined && s.SeriesInstanceUID === image.seriesInstanceUid) ??
        sets.find(s => inStudy(s) && hasInstance(s));
      const uid = text(set?.displaySetInstanceUID);
      if (!set || !uid) {
        return;
      }
      const instances = set.instances ?? [];
      const at = image.sopInstanceUid ? instances.findIndex(i => i.SOPInstanceUID === image.sopInstanceUid) : 0;
      // The series is here but the named instance is not: an image this viewer does not have, ignored.
      if (image.sopInstanceUid && at < 0) {
        return;
      }
      // A single multi-frame instance: the frame is the image index.
      const frameIndex = instances.length <= 1 && image.frame && image.frame > 1 ? image.frame - 1 : 0;
      const index = Math.max(0, at) + frameIndex;
      const grid = this.services.viewportGridService;
      const viewportId = grid?.getActiveViewportId?.() ?? grid?.getState?.()?.activeViewportId;
      if (!viewportId) {
        return;
      }
      const shown = grid?.getState?.()?.viewports?.get(viewportId)?.displaySetInstanceUIDs ?? [];
      const viewport = this.services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
      if (shown.includes(uid) && viewport?.setImageIdIndex) {
        // Cornerstone3D can return a Promise; a rejection is ignored like any other failure here.
        void Promise.resolve(viewport.setImageIdIndex(index)).catch(() => {});

        return;
      }
      grid?.setDisplaySetsForViewport?.({ viewportId, displaySetInstanceUIDs: [uid], viewportOptions: { initialImageOptions: { index } } });
    } catch {
      // Ignored, as the contract says.
    }
  }

  /** Shows the measurement in the active viewport. An unknown id is ignored. */
  focusMeasurement(measurementId: string): void {
    try {
      const service = this.services.measurementService;
      const viewportId = this.services.viewportGridService?.getActiveViewportId?.() ?? this.services.viewportGridService?.getState?.()?.activeViewportId;
      if (!viewportId || !service?.getMeasurement?.(measurementId) || !service.jumpToMeasurement) {
        return;
      }
      service.jumpToMeasurement(viewportId, measurementId);
    } catch {
      // Ignored, as the contract says.
    }
  }

  /**
   * The active viewport's picture (canvas and annotations only, never OHIF's overlays), in options.format
   * (JPEG by default) with its longer side at most options.maxSize pixels.
   */
  async captureImage(options: CaptureOptions = {}): Promise<Blob> {
    const capture = await captureActiveViewport(this.servicesManager, options);
    if (capture.kind !== 'image') {
      throw new Error(capture.kind === 'playing' ? 'A cine is playing: pause it to capture a frame.' : 'There is no picture to capture.');
    }
    const [header, data] = capture.dataUrl.split(',', 2);
    const type = /^data:(image\/(?:jpeg|png));base64$/.exec(header ?? '')?.[1] ?? 'image/jpeg';
    const bytes = Uint8Array.from(atob(data ?? ''), ch => ch.charCodeAt(0));
    return new Blob([bytes], { type });
  }
}

function toViewerMeasurement(m: OhifMeasurement): ViewerMeasurement | null {
  const id = text(m?.uid);
  const kind = text(m?.toolName);
  const studyInstanceUid = m?.referenceStudyUID;
  const seriesInstanceUid = m?.referenceSeriesUID;
  const sopInstanceUid = m?.SOPInstanceUID;
  if (!id || !kind || !isUid(studyInstanceUid) || !isUid(seriesInstanceUid) || !isUid(sopInstanceUid)) {
    return null;
  }
  const frame = typeof m.frameNumber === 'number' && Number.isInteger(m.frameNumber) ? m.frameNumber : undefined;
  const label = text(m.label);
  return {
    id,
    image: { studyInstanceUid, seriesInstanceUid, sopInstanceUid, ...(frame !== undefined ? { frame } : {}) },
    kind,
    ...(label ? { label } : {}),
  };
}
