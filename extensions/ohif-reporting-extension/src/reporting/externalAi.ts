/**
 * Helpers for external image-AI and DICOM SR candidate items in Report data.
 */
import type { CandidateViewportTarget } from '../sdk/CandidateViewportBridge';
import type { ExternalAiGeometry, ImageRef } from '../sdk/viewerAdapterContract';
import { DICOM_SR_BADGE_LABEL, isDicomSrItem } from './dicomSr';
import type { ReportItem } from './types';

export type CandidateReviewState = 'pending' | 'accepted' | 'edited' | 'rejected';

const VALID_REVIEW_STATES: ReadonlySet<string> = new Set(['pending', 'accepted', 'edited', 'rejected']);

/** True when a report item originated from an external image-AI model or DICOM SR candidate. */
export function isExternalAiCandidateItem(item: ReportItem | null | undefined): boolean {
  if (!item) return false;
  const raw = String(item.source ?? (item as Record<string, unknown>).Source ?? '')
    .trim()
    .toLowerCase();
  return raw === 'externalai' || raw === 'dicomsr';
}

/** Normalized reviewer decision state for an external-AI / DICOM SR candidate item. */
export function candidateReviewState(item: ReportItem | null | undefined): CandidateReviewState {
  const rawReview = (item?.review ?? (item as Record<string, unknown> | undefined)?.Review) as
    | { state?: unknown; State?: unknown }
    | undefined;
  const state = String(rawReview?.state ?? rawReview?.State ?? 'pending')
    .trim()
    .toLowerCase();
  return VALID_REVIEW_STATES.has(state) ? (state as CandidateReviewState) : 'pending';
}

function candidateModelLabel(item: ReportItem): string {
  const rawProv = (item.provenance ?? (item as Record<string, unknown>).Provenance) as
    | { modelName?: unknown; ModelName?: unknown; modelVersion?: unknown; ModelVersion?: unknown }
    | undefined;
  const modelName = String(rawProv?.modelName ?? rawProv?.ModelName ?? '').trim();
  const modelVersion = String(rawProv?.modelVersion ?? rawProv?.ModelVersion ?? '').trim();
  return modelName ? (modelVersion ? `${modelName} ${modelVersion}` : modelName) : '';
}

/**
 * Concise provenance + status badge label for an external-AI or DICOM SR candidate.
 * DICOM SR candidates display the friendly "From DICOM SR" label; model/algorithm details
 * are returned by `candidateProvenanceTooltip`.
 */
export function candidateProvenanceLabel(item: ReportItem): string {
  const modelLabel = candidateModelLabel(item);
  const base = isDicomSrItem(item) ? DICOM_SR_BADGE_LABEL : modelLabel || 'External AI';

  const state = candidateReviewState(item);
  if (state === 'accepted') return `${base} · Accepted`;
  if (state === 'edited') return `${base} · Edited`;
  if (state === 'rejected') return `${base} · Rejected`;
  return base;
}

/** Full provenance tooltip carrying model or algorithm name and version when present. */
export function candidateProvenanceTooltip(item: ReportItem): string {
  const modelLabel = candidateModelLabel(item);
  if (isDicomSrItem(item)) {
    return modelLabel ? `${DICOM_SR_BADGE_LABEL} · ${modelLabel}` : DICOM_SR_BADGE_LABEL;
  }
  return modelLabel ? `External AI · ${modelLabel}` : 'External AI';
}

/** Optional pre-drafted narrative text carried by a candidate item. */
export function candidateDraftText(item: ReportItem): string | null {
  const raw = item.draftText ?? (item as Record<string, unknown>).DraftText;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function readGeometry(item: ReportItem): ExternalAiGeometry | null {
  const raw = (item.geometry ?? (item as Record<string, unknown>).Geometry) as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== 'object') return null;
  const kind = String(raw.kind ?? raw.Kind ?? '').trim();
  const seriesInstanceUid = String(raw.seriesInstanceUid ?? raw.SeriesInstanceUid ?? '').trim();
  if (!seriesInstanceUid) return null;

  if (kind === 'box') {
    const sopInstanceUid = String(raw.sopInstanceUid ?? raw.SopInstanceUid ?? '').trim();
    const x = Number(raw.x ?? raw.X);
    const y = Number(raw.y ?? raw.Y);
    const width = Number(raw.width ?? raw.Width);
    const height = Number(raw.height ?? raw.Height);
    if (!sopInstanceUid || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
      return null;
    }
    const frameNumberRaw = raw.frameNumber ?? raw.FrameNumber;
    const frameNumber = frameNumberRaw !== undefined && frameNumberRaw !== null ? Number(frameNumberRaw) : undefined;
    return {
      kind: 'box',
      seriesInstanceUid,
      sopInstanceUid,
      ...(frameNumber !== undefined && Number.isFinite(frameNumber) ? { frameNumber } : {}),
      x,
      y,
      width,
      height,
    };
  }

  if (kind === 'seg') {
    const sopInstanceUid = String(raw.sopInstanceUid ?? raw.SopInstanceUid ?? '').trim() || undefined;
    const segmentNumberRaw = raw.segmentNumber ?? raw.SegmentNumber;
    const segmentNumber = segmentNumberRaw !== undefined && segmentNumberRaw !== null ? Number(segmentNumberRaw) : undefined;
    const trackingId = String(raw.trackingId ?? raw.TrackingId ?? '').trim() || undefined;
    const trackingUniqueIdentifier =
      String(raw.trackingUniqueIdentifier ?? raw.TrackingUniqueIdentifier ?? '').trim() || undefined;
    return {
      kind: 'seg',
      seriesInstanceUid,
      ...(sopInstanceUid ? { sopInstanceUid } : {}),
      ...(segmentNumber !== undefined && Number.isFinite(segmentNumber) ? { segmentNumber } : {}),
      ...(trackingId ? { trackingId } : {}),
      ...(trackingUniqueIdentifier ? { trackingUniqueIdentifier } : {}),
    };
  }

  if (kind === 'slice-range') {
    const startInstanceNumber = Number(raw.startInstanceNumber ?? raw.StartInstanceNumber);
    const endInstanceNumber = Number(raw.endInstanceNumber ?? raw.EndInstanceNumber);
    if (!Number.isInteger(startInstanceNumber) || !Number.isInteger(endInstanceNumber)) {
      return null;
    }
    return {
      kind: 'slice-range',
      seriesInstanceUid,
      startInstanceNumber,
      endInstanceNumber,
    };
  }

  return null;
}

function parseMeasurementPayload(item: ReportItem): Record<string, unknown> | undefined {
  if (item.itemType !== 'Measurement' || typeof item.itemText !== 'string') return undefined;
  const trimmed = item.itemText.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function readImageRef(item: ReportItem, geometry: ExternalAiGeometry | null): Partial<ImageRef> | undefined {
  const raw = (item.image ?? (item as Record<string, unknown>).Image) as Record<string, unknown> | undefined;
  const payload = raw ? undefined : parseMeasurementPayload(item);
  const src = raw ?? payload;
  const studyInstanceUid = String(src?.studyInstanceUid ?? src?.StudyInstanceUid ?? src?.studyUid ?? src?.StudyUid ?? '').trim() || undefined;
  const seriesInstanceUid =
    String(src?.seriesInstanceUid ?? src?.SeriesInstanceUid ?? src?.seriesUid ?? src?.SeriesUid ?? '').trim() ||
    (geometry && geometry.kind !== 'seg' ? geometry.seriesInstanceUid : undefined) ||
    undefined;
  const sopInstanceUid =
    String(src?.sopInstanceUid ?? src?.SopInstanceUid ?? src?.sopUid ?? src?.SopUid ?? '').trim() ||
    (geometry && geometry.kind !== 'seg' && 'sopInstanceUid' in geometry ? geometry.sopInstanceUid : undefined) ||
    undefined;
  const rawFrame = src?.frame ?? src?.Frame ?? (geometry?.kind === 'box' ? geometry.frameNumber : undefined);
  const frame = rawFrame !== undefined && rawFrame !== null && Number.isFinite(Number(rawFrame)) ? Number(rawFrame) : undefined;

  if (!seriesInstanceUid && !sopInstanceUid) {
    return undefined;
  }

  return {
    ...(studyInstanceUid ? { studyInstanceUid } : {}),
    ...(seriesInstanceUid ? { seriesInstanceUid } : {}),
    ...(sopInstanceUid ? { sopInstanceUid } : {}),
    ...(frame !== undefined ? { frame } : {}),
  };
}

/** Extracts the viewer navigation + overlay target for a candidate item, or null when absent. */
export function candidateViewportTarget(item: ReportItem): CandidateViewportTarget | null {
  const geometry = readGeometry(item);
  const image = readImageRef(item, geometry);
  if (!geometry && !image) {
    return null;
  }
  return {
    ...(image ? { image } : {}),
    ...(geometry ? { geometry } : {}),
  };
}
