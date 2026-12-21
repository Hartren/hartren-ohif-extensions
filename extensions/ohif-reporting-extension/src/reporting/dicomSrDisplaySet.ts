import { parseMeasurement } from './itemGroups';
import type { EvidenceLink, ReportItem } from './types';
import { studyHeaderOf, withOrderHeader, type OrderHeader } from './studyMetadata';

export const COMPREHENSIVE_3D_SR_SOP_CLASS_UID = '1.2.840.10008.5.1.4.1.1.88.34';
export const SANDBOX_WATERMARK = 'SANDBOX — NOT FOR CLINICAL USE';
export const SR_DISPLAY_SET_PREFIX = 'hartren-sr-';

export interface DicomSrMetadataPayload {
  studyInstanceUid?: string;
  accessionNumber?: string;
  patientName?: string;
  patientId?: string;
  studyDate?: string;
  studyTime?: string;
  studyDescription?: string;
  frameOfReferenceUid?: string;
  sopClassUids?: Record<string, string>;
}

export interface DicomSrExportResponse {
  bytes: ArrayBuffer;
  fileName: string;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  sandbox: boolean;
}

export interface DicomSrStowRsResponse {
  stored: boolean;
  statusCode: number;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  sandbox: boolean;
  error?: string | null;
}

export interface ClientDicomSrMeasurement {
  uid: string;
  sourceUid?: string;
  label: string;
  displayText: string[];
  SOPInstanceUID?: string;
  referenceSeriesUID?: string;
  referenceStudyUID?: string;
  frameNumber?: number;
  points?: number[][];
  trackingIdentifier?: string;
  trackingUniqueIdentifier?: string;
  finding?: string;
}

export interface ClientDicomSrDisplaySet {
  displaySetInstanceUID: string;
  StudyInstanceUID: string;
  SeriesInstanceUID: string;
  SOPInstanceUID: string;
  SOPClassUID: string;
  Modality: 'SR';
  SeriesDescription: string;
  SeriesNumber: number;
  InstanceNumber: number;
  isHydratable: true;
  isHydrated: boolean;
  isLoaded: true;
  isClientGenerated: true;
  reportId: string;
  sandbox: boolean;
  measurements: ClientDicomSrMeasurement[];
  dicomSrBytes: ArrayBuffer;
  load: () => Promise<void>;
}

export interface BuildClientDicomSrDisplaySetInput {
  reportId: string;
  studyInstanceUid?: string | null;
  items: ReportItem[];
  letterStatus?: string | null;
  exported: DicomSrExportResponse;
}

/** True when the buffer starts with a valid DICOM Part 10 preamble and "DICM" magic bytes. */
export function isValidDicomPart10(buffer: ArrayBuffer | Uint8Array | null | undefined): boolean {
  if (!buffer) {
    return false;
  }
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return (
    bytes.byteLength >= 132 &&
    bytes[128] === 0x44 &&
    bytes[129] === 0x49 &&
    bytes[130] === 0x43 &&
    bytes[131] === 0x4d
  );
}

/**
 * Extracts optional study metadata from the viewer's open study and confirmed order header.
 * Never invents missing identifiers.
 */
export function buildDicomSrMetadataFromStudy(
  studyMetadata: { instance?: Record<string, any> } | null | undefined,
  orderHeader: OrderHeader | null | undefined,
  displaySetService?: { getActiveDisplaySets?: () => any[] }
): DicomSrMetadataPayload {
  const inst = studyMetadata?.instance ?? {};
  const header = withOrderHeader(studyHeaderOf(inst), orderHeader);
  const payload: DicomSrMetadataPayload = {};

  if (typeof inst.StudyInstanceUID === 'string' && inst.StudyInstanceUID.trim()) {
    payload.studyInstanceUid = inst.StudyInstanceUID.trim();
  }
  if (header.accessionNumber) {
    payload.accessionNumber = header.accessionNumber;
  }
  if (header.patientName) {
    payload.patientName = header.patientName;
  }
  if (header.patientId) {
    payload.patientId = header.patientId;
  }
  if (typeof inst.StudyDate === 'string' && inst.StudyDate.trim()) {
    payload.studyDate = inst.StudyDate.trim();
  }
  if (typeof inst.StudyTime === 'string' && inst.StudyTime.trim()) {
    payload.studyTime = inst.StudyTime.trim();
  }
  if (typeof inst.StudyDescription === 'string' && inst.StudyDescription.trim()) {
    payload.studyDescription = inst.StudyDescription.trim();
  }
  if (typeof inst.FrameOfReferenceUID === 'string' && inst.FrameOfReferenceUID.trim()) {
    payload.frameOfReferenceUid = inst.FrameOfReferenceUID.trim();
  }

  const sopClassUids: Record<string, string> = {};
  const sets = displaySetService?.getActiveDisplaySets?.() ?? [];
  for (const ds of sets) {
    const instances = Array.isArray(ds?.instances) ? ds.instances : ds?.instance ? [ds.instance] : [];
    for (const candidate of instances) {
      if (typeof candidate?.SOPInstanceUID === 'string' && typeof candidate?.SOPClassUID === 'string') {
        sopClassUids[candidate.SOPInstanceUID] = candidate.SOPClassUID;
      }
    }
  }
  if (Object.keys(sopClassUids).length > 0) {
    payload.sopClassUids = sopClassUids;
  }

  return payload;
}

/**
 * Builds an OHIF-compatible client-side TID 1500 SR displaySet from the generated .dcm bytes
 * and the report's stored measurements and confirmed finding links.
 */
export function buildClientDicomSrDisplaySet(input: BuildClientDicomSrDisplaySetInput): ClientDicomSrDisplaySet {
  const { reportId, items, exported } = input;
  const isSigned = String(input.letterStatus ?? '').toLowerCase() === 'signed';

  // Map measurementItemId -> linked finding text (never rejected; on signed reports only confirmed links).
  const findingByMeasurementId = new Map<string, string>();
  for (const item of items) {
    if (String(item.itemType ?? '').toLowerCase() !== 'finding' || !Array.isArray(item.links)) {
      continue;
    }
    for (const link of item.links as EvidenceLink[]) {
      if (!link || link.state === 'rejected') {
        continue;
      }
      if (isSigned && link.state !== 'linked') {
        continue;
      }
      if (link.measurementItemId && !findingByMeasurementId.has(link.measurementItemId)) {
        findingByMeasurementId.set(link.measurementItemId, item.itemText ?? '');
      }
    }
  }

  const measurements: ClientDicomSrMeasurement[] = [];
  let inferredStudyUid = input.studyInstanceUid?.trim() || '';

  for (const item of items) {
    if (String(item.itemType ?? '').toLowerCase() !== 'measurement') {
      continue;
    }
    const parsed = parseMeasurement(item.itemText);
    if (!parsed) {
      continue;
    }
    if (!inferredStudyUid && parsed.studyUid) {
      inferredStudyUid = parsed.studyUid;
    }
    const amountText = [parsed.value, parsed.unit].filter(Boolean).join(' ').trim();
    const displayText = amountText ? [amountText] : [parsed.name];
    measurements.push({
      uid: item.itemID,
      sourceUid: parsed.sourceUid,
      label: parsed.name,
      displayText,
      SOPInstanceUID: parsed.sopUid ?? undefined,
      referenceSeriesUID: parsed.seriesUid ?? undefined,
      referenceStudyUID: parsed.studyUid ?? (inferredStudyUid || undefined),
      frameNumber: parsed.frame ?? undefined,
      points: parsed.coordinates ?? undefined,
      trackingIdentifier: parsed.trackingId ?? parsed.name,
      trackingUniqueIdentifier: parsed.trackingUid ?? undefined,
      finding: findingByMeasurementId.get(item.itemID),
    });
  }

  const seriesDescription = exported.sandbox
    ? `${SANDBOX_WATERMARK} — Hartren Structured Report`
    : 'Hartren Structured Report';

  return {
    displaySetInstanceUID: `${SR_DISPLAY_SET_PREFIX}${reportId}`,
    StudyInstanceUID: inferredStudyUid,
    SeriesInstanceUID: exported.seriesInstanceUid,
    SOPInstanceUID: exported.sopInstanceUid,
    SOPClassUID: COMPREHENSIVE_3D_SR_SOP_CLASS_UID,
    Modality: 'SR',
    SeriesDescription: seriesDescription,
    SeriesNumber: 999,
    InstanceNumber: 1,
    isHydratable: true,
    isHydrated: false,
    isLoaded: true,
    isClientGenerated: true,
    reportId,
    sandbox: exported.sandbox,
    measurements,
    dicomSrBytes: exported.bytes,
    load: async () => undefined,
  };
}

/**
 * Mounts (or replaces) the client-side TID 1500 SR displaySet in OHIF's displaySetService.
 * Works in Playground, Sandbox, and read-only PACS without requiring STOW-RS write-back.
 */
export function mountClientDicomSrDisplaySet(
  services: {
    displaySetService?: {
      getActiveDisplaySets?: () => any[];
      deleteDisplaySet?: (uid: string) => void;
      addDisplaySets?: (sets: any[]) => void;
    };
  },
  displaySet: ClientDicomSrDisplaySet
): boolean {
  const displaySetService = services?.displaySetService;
  if (!displaySetService?.addDisplaySets) {
    return false;
  }

  const existing = displaySetService.getActiveDisplaySets?.() ?? [];
  for (const ds of existing) {
    if (ds?.displaySetInstanceUID === displaySet.displaySetInstanceUID) {
      displaySetService.deleteDisplaySet?.(ds.displaySetInstanceUID);
    }
  }

  displaySetService.addDisplaySets([displaySet]);
  return true;
}

/**
 * Navigates the active OHIF viewport to the slice referenced by a client-side SR measurement.
 */
export function jumpToDicomSrMeasurement(
  services: {
    viewportGridService?: { getActiveViewportId?: () => string | undefined };
    measurementService?: {
      getMeasurement?: (uid: string) => unknown;
      jumpToMeasurement?: (viewportId: string, uid: string) => void;
    };
    displaySetService?: {
      getDisplaySetsForSeries?: (seriesUid: string) => any[];
    };
    cornerstoneViewportService?: {
      getCornerstoneViewport?: (viewportId: string) => any;
    };
  },
  measurement: ClientDicomSrMeasurement
): boolean {
  const viewportId = services?.viewportGridService?.getActiveViewportId?.();
  if (!viewportId) {
    return false;
  }

  // Primary path: jump directly via measurementService when the tracked measurement is live.
  const ms = services.measurementService;
  if (measurement.sourceUid && ms?.getMeasurement?.(measurement.sourceUid) && ms.jumpToMeasurement) {
    ms.jumpToMeasurement(viewportId, measurement.sourceUid);
    return true;
  }

  // Fallback path: jump directly to the referenced SOPInstanceUID / frame in the active viewport.
  if (measurement.SOPInstanceUID && measurement.referenceSeriesUID) {
    const ds = services.displaySetService?.getDisplaySetsForSeries?.(measurement.referenceSeriesUID)?.[0];
    const instances: any[] = Array.isArray(ds?.instances) ? ds.instances : [];
    const index = instances.findIndex(inst => inst?.SOPInstanceUID === measurement.SOPInstanceUID);
    const viewport = services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
    if (index >= 0 && viewport?.setImageIdIndex) {
      viewport.setImageIdIndex(index);
      return true;
    }
  }

  return false;
}

/** Optional STOW-RS write-back target URL from `window.config.reporting.dicomSr.stowRsUrl`. Browser config is static and public, so credentials are never read from it. */
export function readStowRsConfig(
  config: any = (globalThis as any).window?.config
): { stowRsUrl: string } | null {
  const sr = config?.hartren?.reporting?.dicomSr ?? config?.reporting?.dicomSr;
  if (!sr || typeof sr.stowRsUrl !== 'string' || !sr.stowRsUrl.trim()) {
    return null;
  }
  return { stowRsUrl: sr.stowRsUrl.trim() };
}

/**
 * User-delegated Authorization header from OHIF's userAuthenticationService, when the viewer has one.
 * OHIF's OpenID Connect implementation returns an object such as Authorization: 'Bearer ...'; a plain
 * string is accepted too. Returns undefined otherwise, so the server uses its per-tenant STOW-RS credentials.
 */
export function readUserDelegatedAuthorizationHeader(servicesManager: any): string | undefined {
  const auth = servicesManager?.services?.userAuthenticationService;
  if (typeof auth?.getAuthorizationHeader !== 'function') {
    return undefined;
  }
  let value: unknown;
  try {
    value = auth.getAuthorizationHeader();
  } catch {
    return undefined;
  }
  const header =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object'
        ? ((value as any).Authorization ?? (value as any).authorization)
        : undefined;
  return typeof header === 'string' && header.trim() ? header.trim() : undefined;
}
