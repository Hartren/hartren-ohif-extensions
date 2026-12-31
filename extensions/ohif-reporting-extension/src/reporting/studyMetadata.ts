import { normalizePersonName, readPath } from './template/placeholders';
import type { StudyMetadata } from './service/ReportingDataService';
import { isActiveOrder } from './orders/orderMatch';
import type { OrderMatch } from './orders/orderMatch';

/**
 * The study open in the active viewport, for `{{D:...}}` placeholders: its UID and one naturalised
 * DICOM instance of it. Returns null when nothing is open or the services are not there.
 *
 * OHIF registers the display set service under two names, `displaySetService` and `DisplaySetService`.
 */
export function getActiveStudyMetadata(servicesManager: any): StudyMetadata | null {
  try {
    const services = servicesManager?.services ?? {};
    const { viewportGridService } = services;
    const displaySetService = services.displaySetService ?? services.DisplaySetService;
    if (!viewportGridService || !displaySetService) {
      return null;
    }

    const { viewports, activeViewportId } = viewportGridService.getState();
    if (activeViewportId == null) {
      return null;
    }

    const viewport = viewports?.get?.(activeViewportId);
    const displaySetInstanceUID = viewport?.displaySetInstanceUIDs?.[0];
    if (!displaySetInstanceUID) {
      return null;
    }

    const displaySet = displaySetService.getDisplaySetByUID(displaySetInstanceUID);
    const instance = displaySet?.instances?.[0] ?? displaySet?.instance;
    if (!displaySet?.StudyInstanceUID || !instance) {
      return null;
    }
    return { studyInstanceUID: displaySet.StudyInstanceUID, instance };
  } catch {
    return null;
  }
}

/** `DOE^JANE^M^^` -> `DOE, JANE M`; single-component names stay as-is; never prints `^`. */
function formatPersonName(raw: string): string {
  return normalizePersonName(raw).full ?? '';
}

/** `20260302` -> `2026-03-02`; anything else is shown as it is. */
function formatStudyDate(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(raw.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : raw.trim();
}

/**
 * The line that identifies the study at the top of the letter: patient name, patient id and study date,
 * so that the radiologist and the reader of a printed copy can tell whose report it is. Whatever the
 * study does not carry is left out. Returns an empty string when it carries none of them.
 */
export function studyLineOf(instance: unknown): string {
  if (!instance) {
    return '';
  }
  const name = formatPersonName(readPath(instance, 'PatientName') || readPath(instance, 'PatientName.Alphabetic') || '');
  const id = (readPath(instance, 'PatientID') || '').trim();
  const date = formatStudyDate(readPath(instance, 'StudyDate') || '');
  return [name, id, date].filter(Boolean).join(' · ');
}

/** The open study's header as separate fields, for the CSV and JSON export. A field the study does not carry is null. */
export interface StudyHeaderFields {
  patientName: string | null;
  patientId: string | null;
  studyDate: string | null;
  accessionNumber: string | null;
  studyDescription: string | null;
  modality: string | null;
}

const textOf = (value: unknown): string | null => {
  const raw = Array.isArray(value) ? value.find(part => typeof part === 'string') : value;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
};

/** The same patient name, id and date as the study line, plus accession number, study description and modality. */
export function studyHeaderOf(instance: unknown): StudyHeaderFields {
  const empty: StudyHeaderFields = {
    patientName: null,
    patientId: null,
    studyDate: null,
    accessionNumber: null,
    studyDescription: null,
    modality: null,
  };
  if (!instance || typeof instance !== 'object') {
    return empty;
  }
  const record = instance as Record<string, unknown>;
  const name = formatPersonName(readPath(instance, 'PatientName') || readPath(instance, 'PatientName.Alphabetic') || '');
  const id = (readPath(instance, 'PatientID') || '').trim();
  const date = formatStudyDate(readPath(instance, 'StudyDate') || '');
  return {
    patientName: name || null,
    patientId: id || null,
    studyDate: date || null,
    accessionNumber: textOf(record.AccessionNumber),
    studyDescription: textOf(record.StudyDescription),
    modality: textOf(record.Modality),
  };
}

/**
 * The export header with the report's order header applied: the confirmed HL7 order's patient name,
 * MRN and accession number(s) win over the open study's DICOM values when the server has them; a blank one keeps the
 * DICOM value. The order header is saved on the report only for export and is never a report item.
 */
export function withOrderHeader(
  dicom: StudyHeaderFields,
  order: { patientName?: string | null; patientId?: string | null; accessionNumber?: string | null } | null | undefined
): StudyHeaderFields {
  const pick = (value: unknown, fallback: string | null): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : fallback;
  return {
    ...dicom,
    patientName: pick(order?.patientName ? formatPersonName(String(order.patientName)) : null, dicom.patientName),
    patientId: pick(order?.patientId, dicom.patientId),
    accessionNumber: pick(order?.accessionNumber, dicom.accessionNumber),
  };
}


function modalitiesFromValue(raw: unknown): string[] {
  const out: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    for (const part of value.split(/[\\,;/\s]+/)) {
      const clean = part.trim().toUpperCase();
      if (clean && !out.includes(clean)) out.push(clean);
    }
  };
  if (Array.isArray(raw)) {
    for (const v of raw) add(v);
  } else {
    add(raw);
  }
  return out;
}

export interface NonPhiStudyContext {
  modality?: string;
  modalitiesInStudy?: string[];
  bodyPartExamined?: string;
  studyDescription?: string;
  seriesDescription?: string;
  requestedProcedureDescription?: string;
}

/**
 * Extracts only the whitelisted non-PHI clinical study context for template recommendation.
 * Handles both dcmjs 0.x (string / backslash-separated) and dcmjs 1.0 (string[]) ModalitiesInStudy.
 */
export function extractNonPhiStudyContext(
  instance: unknown,
  seriesDescriptions?: readonly string[] | null,
): NonPhiStudyContext | null {
  if (!instance || typeof instance !== 'object') return null;
  const rec = instance as Record<string, unknown>;
  const ctx: NonPhiStudyContext = {};

  const modalities = modalitiesFromValue(rec.ModalitiesInStudy);
  if (modalities.length > 0) ctx.modalitiesInStudy = modalities;
  const mod = textOf(rec.Modality);
  if (mod) ctx.modality = mod;

  const bodyPart = textOf(rec.BodyPartExamined);
  if (bodyPart) ctx.bodyPartExamined = bodyPart;
  const studyDesc = textOf(rec.StudyDescription);
  if (studyDesc) ctx.studyDescription = studyDesc;
  const reqProc = textOf(rec.RequestedProcedureDescription);
  if (reqProc) ctx.requestedProcedureDescription = reqProc;

  const firstSeries = (seriesDescriptions ?? [])
    .map(s => (typeof s === 'string' ? s.trim() : ''))
    .find(Boolean);
  const sDesc = firstSeries || textOf(rec.SeriesDescription);
  if (sDesc) ctx.seriesDescription = sDesc;

  return Object.keys(ctx).length > 0 ? ctx : null;
}

export const TEMPLATE_CONTRAST_VALUES = ['with', 'without', 'with-and-without', 'not-applicable'] as const;
export type TemplateContrast = (typeof TEMPLATE_CONTRAST_VALUES)[number];

export interface ProcedureCodeRef {
  code: string;
  scheme?: string;
}

export interface TemplateRecommendOrderContext {
  procedureCodes?: ProcedureCodeRef[];
  contrast?: TemplateContrast;
  modality?: string;
  bodyPart?: string;
}

/**
 * Extracts confirmed-order procedure codes ({ code, scheme }) for template recommendation.
 * Returns null when no order is confirmed (ambiguous, no order, cancelled, or disabled),
 * so callers fall back to DICOM metadata ranking unchanged.
 */
export function extractConfirmedOrderRecommendContext(
  match: OrderMatch | null | undefined,
): TemplateRecommendOrderContext | null {
  if (!match || match.status !== 'matched' || !Array.isArray(match.orders)) {
    return null;
  }
  const codes: ProcedureCodeRef[] = [];
  const seen = new Set<string>();
  for (const order of match.orders) {
    if (!order.confirmed || !isActiveOrder(order)) continue;
    const code = typeof order.procedureCode === 'string' ? order.procedureCode.trim() : '';
    if (!code) continue;
    const scheme = typeof order.procedureCodingSystem === 'string' ? order.procedureCodingSystem.trim() : '';
    const key = `${code.toLowerCase()}\u001f${scheme.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    codes.push(scheme ? { code, scheme } : { code });
  }
  return codes.length > 0 ? { procedureCodes: codes } : null;
}
