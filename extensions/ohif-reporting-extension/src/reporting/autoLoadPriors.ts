import { camelizeKeys } from './utils/camelizeKeys';
import { PRIOR_MAX_TEXT_CHARS } from './priorReport';
import type { ReportItem } from './types';

export const HL7_PRIOR_SOURCE = 'HL7';
export const FHIR_PRIOR_SOURCE = 'FHIR';
export const SMART_STORAGE_KEY = 'hartren.fhircast.smart';

export interface AutoPriorDto {
  readonly accession: string | null;
  readonly studyInstanceUid: string | null;
  readonly imagingStudyId?: string | null;
  readonly reportDate: string | null;
  readonly modality: string | null;
  readonly bodyPart: string | null;
  readonly procedureText: string | null;
  readonly resultStatus: string;
  readonly source: string;
  readonly text: string;
  readonly isHartrenEcho: boolean;
  readonly hartrenReportId: string | null;
}

export interface OrderPriorsResult {
  readonly status: 'ok' | 'disabled';
  readonly priors: readonly AutoPriorDto[];
}

export interface SmartPriorsRequest {
  readonly hubId?: string;
  readonly accessToken: string;
  readonly patientId: string;
  readonly modality?: string | null;
  readonly bodyPart?: string | null;
  readonly lookbackYears?: number;
  readonly excludeAccession?: string | null;
}

export interface SmartPriorsResult {
  readonly priors: readonly AutoPriorDto[];
}

export interface SmartPriorsContext {
  readonly hubId?: string;
  readonly accessToken: string;
  readonly patientId: string;
  readonly modality?: string | null;
  readonly bodyPart?: string | null;
  readonly lookbackYears?: number;
  readonly excludeAccession?: string | null;
}

export interface PriorLoadNotice {
  readonly kind: 'unauthorized' | 'unavailable';
  readonly message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parsePriorDto(raw: unknown): AutoPriorDto | null {
  if (!isRecord(raw) || typeof raw.text !== 'string') {
    return null;
  }
  const text = raw.text.replace(/\r\n?/g, '\n').trim();
  if (!text) {
    return null;
  }
  const boundedText = text.length > PRIOR_MAX_TEXT_CHARS ? text.slice(0, PRIOR_MAX_TEXT_CHARS).trimEnd() : text;
  return {
    accession: textOrNull(raw.accession),
    studyInstanceUid: textOrNull(raw.studyInstanceUid),
    ...(raw.imagingStudyId !== undefined ? { imagingStudyId: textOrNull(raw.imagingStudyId) } : {}),
    reportDate: textOrNull(raw.reportDate),
    modality: textOrNull(raw.modality),
    bodyPart: textOrNull(raw.bodyPart),
    procedureText: textOrNull(raw.procedureText),
    resultStatus: typeof raw.resultStatus === 'string' ? raw.resultStatus : '',
    source: typeof raw.source === 'string' ? raw.source : '',
    text: boundedText,
    isHartrenEcho: raw.isHartrenEcho === true,
    hartrenReportId: textOrNull(raw.hartrenReportId),
  };
}

/** Parses GET /api/orders/{orderKey}/priors. Returns null when the payload shape is invalid. */
export function parseOrderPriors(raw: unknown): OrderPriorsResult | null {
  const data: unknown = camelizeKeys(raw);
  if (!isRecord(data)) {
    return null;
  }
  if (data.status !== 'ok' && data.status !== 'disabled') {
    return null;
  }
  if (!Array.isArray(data.priors)) {
    return null;
  }
  const priors: AutoPriorDto[] = [];
  for (const entry of data.priors) {
    const parsed = parsePriorDto(entry);
    if (parsed) {
      priors.push(parsed);
    }
  }
  return { status: data.status, priors };
}

/** Parses POST /api/Fhircast/Smart/Priors. Returns null when the payload shape is invalid. */
export function parseSmartPriors(raw: unknown): SmartPriorsResult | null {
  const data: unknown = camelizeKeys(raw);
  if (!isRecord(data) || !Array.isArray(data.priors)) {
    return null;
  }
  const priors: AutoPriorDto[] = [];
  for (const entry of data.priors) {
    const parsed = parsePriorDto(entry);
    if (parsed) {
      priors.push(parsed);
    }
  }
  return { priors };
}

/** Canonical text key for deduplicating prior reports across HL7, FHIR, and manual uploads. */
export function normalizePriorText(text: string): string {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .toLowerCase();
}

/**
 * Filters out empty priors, Hartren echo reports, intra-batch duplicates, and priors whose text
 * is already present on the report as a PriorReport item. Preserves backend sort order.
 */
export function filterAndDeduplicatePriors(
  incoming: readonly AutoPriorDto[],
  existingItems: readonly Pick<ReportItem, 'itemType' | 'itemText'>[]
): AutoPriorDto[] {
  const seenText = new Set<string>();
  for (const item of existingItems) {
    if (item.itemType === 'PriorReport') {
      const key = normalizePriorText(item.itemText);
      if (key) {
        seenText.add(key);
      }
    }
  }

  const seenAccessions = new Set<string>();
  const seenReportIds = new Set<string>();
  const accepted: AutoPriorDto[] = [];

  for (const prior of incoming) {
    if (prior.isHartrenEcho) {
      continue;
    }
    const textKey = normalizePriorText(prior.text);
    if (!textKey || seenText.has(textKey)) {
      continue;
    }
    const reportIdKey = prior.hartrenReportId ? prior.hartrenReportId.trim().toLowerCase() : null;
    if (reportIdKey && seenReportIds.has(reportIdKey)) {
      continue;
    }
    const accessionKey = prior.accession ? prior.accession.trim().toLowerCase() : null;
    if (accessionKey && seenAccessions.has(accessionKey)) {
      continue;
    }

    seenText.add(textKey);
    if (reportIdKey) {
      seenReportIds.add(reportIdKey);
    }
    if (accessionKey) {
      seenAccessions.add(accessionKey);
    }
    accepted.push(prior);
  }

  return accepted;
}

/** Short mark shown in the Prior reports row badge. */
export function priorReportSourceMark(source?: string | null): 'HL7' | 'FHIR' | 'SR' | 'TXT' {
  const normalized = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (normalized === 'hl7') {
    return 'HL7';
  }
  if (normalized === 'fhir') {
    return 'FHIR';
  }
  if (normalized === 'dicomsr') {
    return 'SR';
  }
  return 'TXT';
}

/** Readable source label shown alongside neutral prior metadata, or null for manual uploads. */
export function priorReportSourceLabel(source?: string | null): string | null {
  const mark = priorReportSourceMark(source);
  if (mark === 'HL7') return 'HL7';
  if (mark === 'FHIR') return 'FHIR';
  if (mark === 'SR') return 'DICOM SR';
  return null;
}

/** Maps a failed FHIR SMART prior lookup into a non-blocking, PHI-free notice for the radiologist. */
export function classifySmartPriorsError(error: unknown): PriorLoadNotice {
  const status =
    typeof error === 'object' && error !== null && 'status' in error && typeof (error as { status: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined;
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code: unknown }).code === 'string'
      ? (error as { code: string }).code.trim().toLowerCase()
      : '';

  if (status === 401 || status === 403 || code === 'fhir_unauthorized') {
    return {
      kind: 'unauthorized',
      message: 'Prior reports could not be loaded from the EHR (authorization expired or denied). You can still upload priors manually.',
    };
  }
  if (status === 502 || status === 503 || code === 'fhir_unavailable') {
    return {
      kind: 'unavailable',
      message: 'Prior reports are temporarily unavailable from the EHR. You can still upload priors manually.',
    };
  }
  return {
    kind: 'unavailable',
    message: 'Prior reports could not be loaded from the EHR. You can still upload priors manually.',
  };
}

/** Extracts DICOM Modality (0008,0060) and BodyPartExamined (0018,0015) from a naturalised instance. */
export function studyPriorFilterOf(instance: unknown): { modality: string | null; bodyPart: string | null } {
  if (!isRecord(instance)) {
    return { modality: null, bodyPart: null };
  }
  const pick = (value: unknown): string | null => {
    const raw = Array.isArray(value) ? value.find(part => typeof part === 'string' && part.trim()) : value;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  };
  return {
    modality: pick(instance.Modality) ?? pick(instance.ModalitiesInStudy),
    bodyPart: pick(instance.BodyPartExamined),
  };
}

/**
 * True when the stored SMART access token is past its lifetime. Uses, in order, an absolute `expiresAt`
 * (top level or on `result`), `grantedAt` + `result.expiresIn` (seconds), then the token's own `exp` claim.
 * A token with no known lifetime is treated as not expired.
 */
export function isStoredSmartTokenExpired(
  stored: Record<string, unknown>,
  accessToken: string,
  now: number = Date.now()
): boolean {
  const result = isRecord(stored.result) ? stored.result : {};
  const absolute = absoluteExpiryMs(stored.expiresAt ?? result.expiresAt);
  if (absolute !== null) {
    return now >= absolute;
  }
  const grantedAt = finiteNumber(stored.grantedAt);
  const expiresIn = finiteNumber(result.expiresIn ?? stored.expiresIn);
  if (grantedAt !== null && grantedAt > 0 && expiresIn !== null) {
    return now >= grantedAt + expiresIn * 1000;
  }
  const jwt = jwtExpiryMs(accessToken);
  return jwt !== null && now >= jwt;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

/** Milliseconds for an absolute expiry: epoch seconds, epoch milliseconds, or an ISO date string. */
function absoluteExpiryMs(value: unknown): number | null {
  const numeric = finiteNumber(value);
  if (numeric !== null) {
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** The `exp` claim (seconds) of a JWT access token, in milliseconds, or null when the token is not a JWT. */
function jwtExpiryMs(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3 || typeof atob !== 'function') {
    return null;
  }
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload: unknown = JSON.parse(atob(padded));
    const exp = isRecord(payload) ? finiteNumber(payload.exp) : null;
    return exp !== null ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Reads active SMART launch credentials from session storage when present and carrying a patient id.
 * This is a same-origin fallback only: `sessionStorage` belongs to one browsing context, so a SMART launch
 * stored by another window or origin is not visible here. Hosts, including cross-origin viewer embeds,
 * should supply `reporting.getSmartPriorsContext` instead, which can also return a refreshed token.
 * Returns null when no SMART launch is active, storage is inaccessible, or the stored access token has expired
 * (see {@link isStoredSmartTokenExpired}), so an expired token never causes a guaranteed 401.
 */
export function readStoredSmartPriorsContext(
  storage?: Pick<Storage, 'getItem'> | null,
  now: number = Date.now()
): SmartPriorsContext | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    if (!store) {
      return null;
    }
    const raw = store.getItem(SMART_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.result)) {
      return null;
    }
    const accessToken = textOrNull(parsed.result.accessToken);
    const patientId = textOrNull(parsed.patientId) ?? textOrNull(parsed.result.patient);
    const hubId = textOrNull(parsed.hubId);
    if (!accessToken || !patientId) {
      return null;
    }
    if (isStoredSmartTokenExpired(parsed, accessToken, now)) {
      return null;
    }
    return {
      ...(hubId ? { hubId } : {}),
      accessToken,
      patientId,
    };
  } catch {
    return null;
  }
}

/**
 * Supplies the SMART on FHIR launch credentials for FHIR prior lookups. Called each time a report opens,
 * so it can refresh the token and return a fresh one. May be synchronous or return a promise.
 * Return null when no SMART launch is active.
 */
export type SmartPriorsContextProvider = () =>
  | SmartPriorsContext
  | null
  | undefined
  | Promise<SmartPriorsContext | null | undefined>;

/**
 * The SMART context for FHIR prior auto-load: the host-supplied `reporting.getSmartPriorsContext`
 * (`window.config.hartren.reporting` or `window.config.reporting`) when configured, otherwise the
 * same-origin session storage fallback. A host provider that returns null or throws means "no SMART
 * launch", and the stored value is not used in its place. Never throws.
 */
export async function resolveSmartPriorsContext(
  hostProvider?: SmartPriorsContextProvider | null
): Promise<SmartPriorsContext | null> {
  if (typeof hostProvider !== 'function') {
    return readStoredSmartPriorsContext();
  }
  try {
    const context = await hostProvider();
    if (!isRecord(context) || !textOrNull(context.accessToken) || !textOrNull(context.patientId)) {
      return null;
    }
    return context as unknown as SmartPriorsContext;
  } catch {
    return null;
  }
}
