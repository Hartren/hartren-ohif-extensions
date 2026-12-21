import { escapeHtml } from '../editor/sanitizeHtml';

export interface MergeContextPatient {
  name?: string;
  nameFamily?: string;
  nameGiven?: string;
  id?: string;
  birthDate?: string;
  age?: string;
  sex?: string;
}

export interface MergeContextStudy {
  date?: string;
  time?: string;
  description?: string;
  modality?: string;
  accession?: string;
  bodyPart?: string;
}

export interface MergeContextOrder {
  procedure?: string;
  orderingProvider?: string;
  reason?: string;
  accession?: string;
}

export interface MergeContextInstitution {
  name?: string;
  configuredName?: string;
  hl7SendingFacility?: string;
}

export interface MergeContextReport {
  date?: string;
  signedAt?: string;
  author?: string;
  status?: string;
}

export interface ServerMergeContextResponse {
  patient?: Partial<MergeContextPatient>;
  study?: Partial<MergeContextStudy>;
  order?: Partial<MergeContextOrder>;
  institution?: Partial<MergeContextInstitution>;
  report?: Partial<MergeContextReport>;
  user?: Record<string, string>;
  tenant?: Record<string, string>;
}

export interface CanonicalMergeContext {
  patient: MergeContextPatient;
  study: MergeContextStudy;
  order: MergeContextOrder;
  institution: MergeContextInstitution;
  report: MergeContextReport;
  user: Record<string, string>;
  tenant: Record<string, string>;
}

export interface FhirHumanNameInput {
  family?: string | null;
  given?: readonly (string | null | undefined)[] | null;
  prefix?: readonly (string | null | undefined)[] | null;
  suffix?: readonly (string | null | undefined)[] | null;
  text?: string | null;
}

export interface NormalizedPersonName {
  full?: string;
  family?: string;
  given?: string;
}

/**
 * Template placeholders:
 *   Canonical dotted tokens: {{patient.name}}, {{study.date}}, {{order.accession}},
 *                            {{institution.name}}, {{report.date}}, {{user.<key>}}, {{tenant.<key>}}
 *   Legacy aliases:          {{D:<tag path>}}, {{U:<field path>}}, {{T:<key>}}, {{DateTime.Now}}
 */
export interface PlaceholderSources {
  /** Looks a DICOM tag path up in the open study. */
  getDicomValue?: (path: string) => string | undefined;
  /** Looks a user-defined value up. */
  getUserValue?: (path: string) => unknown;
  /** Optional naturalized DICOM instance for canonical normalization & DICOM-first precedence. */
  dicomInstance?: Record<string, unknown> | null;
  /** Optional server merge-context payload (confirmed HL7 / FHIR fallback + user/tenant fields). */
  serverContext?: ServerMergeContextResponse | null;
  /** Optional flat user merge fields map. */
  userFields?: Record<string, string> | null;
  /** Optional flat tenant merge fields map. */
  tenantFields?: Record<string, string> | null;
  /** Optional report metadata overrides (resolved at Prelim/Sign). */
  report?: Partial<MergeContextReport> | null;
  /** Resolution mode: 'draft' keeps/highlights unresolved tokens; 'final' strips unresolved tokens to blank. */
  mode?: 'draft' | 'final';
  /** When true in draft mode, wraps unresolved tokens in a visible highlight chip. */
  highlightUnresolved?: boolean;
  /** When true, leaves report.* tokens unresolved so they resolve fresh at Prelim/Sign. */
  skipReportTokens?: boolean;
  /**
   * Preliminary save: resolve report.* for the stored letter but keep each one in a marker that carries
   * its token, so a later Sign updates the status and signed time.
   */
  keepReportTokens?: boolean;
  now?: () => Date;
}

const PLACEHOLDER = /\{\{([^{}]+)\}\}/g;
const UNRESOLVED_CHIP_REGEX =
  /<span\b[^>]*class="[^"]*hr-unresolved-merge-token[^"]*"[^>]*data-merge-token="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi;
/** Report merge fields kept as markers in a preliminary letter, so a later Sign resolves them again. */
const REPORT_MARKER_REGEX = /<span\b[^>]*\bdata-report-merge-token="([^"]*)"[^>]*>([\s\S]*?)<\/span>/gi;
const REPORT_TOKEN_SHAPE = /^\{\{\s*(?:report\.[^{}<>]*|datetime\.now)\s*\}\}$/i;

function isReportToken(inner: string): boolean {
  const lower = inner.trim().toLowerCase();
  return lower.startsWith('report.') || lower === 'datetime.now';
}

/** Reads an own string property only, so inherited members (`constructor`, `__proto__`, `toString`) never match. */
function ownString(bag: object | null | undefined, key: string): string | undefined {
  if (!bag || !Object.prototype.hasOwnProperty.call(bag, key)) {
    return undefined;
  }
  const value = (bag as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.assign(Object.create(null), {
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
  amp: '&',
});

function codePoint(value: number, fallback: string): string {
  try {
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : fallback;
  } catch {
    return fallback;
  }
}

/** Decodes the HTML entities an attribute value can carry, including numeric ones. */
function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (m, hex: string) => codePoint(parseInt(hex, 16), m))
    .replace(/&#([0-9]+);?/g, (m, dec: string) => codePoint(parseInt(dec, 10), m))
    .replace(/&(quot|apos|lt|gt|nbsp|amp);/gi, (m, name: string) => ownString(NAMED_ENTITIES, name.toLowerCase()) ?? m);
}
const DICOM_AGE_PATTERN = /^0*([1-9][0-9]{0,2})([DWMY])$/i;
const INSTITUTION_KEYS = ['institution-name', 'institution', 'clinic-name'] as const;

const LEGACY_DICOM_ALIAS_MAP: Readonly<Record<string, string>> = {
  patientname: 'patient.name',
  'patientname.alphabetic': 'patient.name',
  'patient-name': 'patient.name',
  patientid: 'patient.id',
  patientbirthdate: 'patient.birthDate',
  patientage: 'patient.age',
  patientsex: 'patient.sex',
  'patient-sex': 'patient.sex',
  studydate: 'study.date',
  'study-date': 'study.date',
  studytime: 'study.time',
  studydescription: 'study.description',
  modality: 'study.modality',
  accessionnumber: 'study.accession',
  bodypartexamined: 'study.bodyPart',
  institutionname: 'institution.name',
  referringphysicianname: 'order.orderingProvider',
};

const pad = (n: number) => String(n).padStart(2, '0');

export function formatNow(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

export function formatDateIso(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function formatSignedAtIso(date: Date): string {
  return `${formatDateIso(date)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function cleanComponent(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const cleaned = String(value).replace(/\^/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || undefined;
}

function formatNameParts(
  family: string | undefined,
  given: string | undefined,
  middle?: string | undefined
): NormalizedPersonName {
  const givenCombined = [given, middle].filter(Boolean).join(' ').trim() || undefined;
  if (family && givenCombined) {
    return { full: `${family}, ${givenCombined}`, family, given: givenCombined };
  }
  const single = family || givenCombined;
  return { full: single, family, given: givenCombined };
}

export function extractDicomString(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || undefined;
  }
  if (typeof raw === 'number') return String(raw);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const s = extractDicomString(item);
      if (s) return s;
    }
    return undefined;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.Alphabetic ?? obj.alphabetic ?? obj.Ideographic ?? obj.Phonetic ?? obj.Value;
    if (candidate !== undefined) return extractDicomString(candidate);
  }
  return undefined;
}

export function normalizePersonName(raw: unknown): NormalizedPersonName {
  const str = extractDicomString(raw);
  if (!str) return {};
  const group = str.split('=').find(g => g.trim().length > 0) ?? '';
  const parts = group.split('^');
  return formatNameParts(cleanComponent(parts[0]), cleanComponent(parts[1]), cleanComponent(parts[2]));
}

export function normalizeFhirHumanName(name: FhirHumanNameInput | null | undefined): NormalizedPersonName {
  if (!name) return {};
  const family = cleanComponent(name.family);
  const givenParts = (name.given ?? []).map(cleanComponent).filter((g): g is string => Boolean(g));
  const given = givenParts.length > 0 ? givenParts.join(' ') : undefined;
  if (family || given) {
    return formatNameParts(family, given);
  }
  const text = cleanComponent(name.text);
  return text ? { full: text } : {};
}

function parseStrictDate(raw: unknown): { year: number; month: number; day: number } | undefined {
  const str = extractDicomString(raw);
  if (!str) return undefined;
  let year: number;
  let month: number;
  let day: number;
  if (str.length >= 10 && str[4] === '-' && str[7] === '-') {
    year = Number(str.slice(0, 4));
    month = Number(str.slice(5, 7));
    day = Number(str.slice(8, 10));
  } else if (str.length >= 8 && /^[0-9]{8}/.test(str)) {
    year = Number(str.slice(0, 4));
    month = Number(str.slice(4, 6));
    day = Number(str.slice(6, 8));
  } else {
    return undefined;
  }
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return undefined;
  }
  return { year, month, day };
}

export function normalizeDate(raw: unknown): string | undefined {
  const p = parseStrictDate(raw);
  if (!p) return undefined;
  return `${String(p.year).padStart(4, '0')}-${pad(p.month)}-${pad(p.day)}`;
}

export function normalizeTime(raw: unknown): string | undefined {
  const str = extractDicomString(raw);
  if (!str) return undefined;
  const tIdx = str.indexOf('T');
  if (tIdx >= 8) return normalizeTime(str.slice(tIdx + 1));
  if (str.length >= 5 && str[2] === ':') {
    const h = Number(str.slice(0, 2));
    const m = Number(str.slice(3, 5));
    if (Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${pad(h)}:${pad(m)}`;
    }
    return undefined;
  }
  if (str.length >= 12 && /^[0-9]{12}/.test(str)) {
    const h = Number(str.slice(8, 10));
    const m = Number(str.slice(10, 12));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return `${pad(h)}:${pad(m)}`;
    return undefined;
  }
  const digits = str.split('.')[0] ?? '';
  if (digits.length >= 4 && /^[0-9]{4}/.test(digits)) {
    const h = Number(digits.slice(0, 2));
    const m = Number(digits.slice(2, 4));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return `${pad(h)}:${pad(m)}`;
  }
  return undefined;
}

export function normalizeAge(
  dicomAge: unknown,
  birthDateRaw?: unknown,
  referenceDateRaw?: unknown,
  todayUtc?: Date
): string | undefined {
  const ageStr = extractDicomString(dicomAge);
  if (ageStr) {
    const match = DICOM_AGE_PATTERN.exec(ageStr);
    if (match) return `${match[1]}${match[2].toUpperCase()}`;
  }
  const dob = parseStrictDate(birthDateRaw);
  if (!dob) return undefined;
  const now = todayUtc ?? new Date();
  const ref = parseStrictDate(referenceDateRaw) ?? {
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
    day: now.getUTCDate(),
  };
  const dobUtc = Date.UTC(dob.year, dob.month - 1, dob.day);
  const refUtc = Date.UTC(ref.year, ref.month - 1, ref.day);
  if (refUtc < dobUtc) return undefined;
  let years = ref.year - dob.year;
  if (ref.month < dob.month || (ref.month === dob.month && ref.day < dob.day)) years -= 1;
  if (years >= 1) return `${years}Y`;
  let months = (ref.year - dob.year) * 12 + (ref.month - dob.month);
  if (ref.day < dob.day) months -= 1;
  if (months >= 1) return `${months}M`;
  return `${Math.floor((refUtc - dobUtc) / 86_400_000)}D`;
}

export function normalizeSex(raw: unknown): string | undefined {
  const str = extractDicomString(raw)?.toLowerCase();
  if (!str) return undefined;
  if (str === 'm' || str === 'male') return 'Male';
  if (str === 'f' || str === 'female') return 'Female';
  if (str === 'o' || str === 'other') return 'Other';
  return undefined;
}

/** Reads a dotted path out of a nested object; arrays are searched for the first item that has the key. */
export function readPath(root: any, path: string): string | undefined {
  if (root === null || root === undefined) {
    return undefined;
  }
  let current: any = root;
  for (const key of path.split('.')) {
    if (Array.isArray(current)) {
      const found = current.find(item => item && item[key] !== undefined);
      if (!found) {
        return '';
      }
      current = found[key];
    } else if (current && typeof current === 'object' && key in current) {
      current = current[key];
    } else {
      return '';
    }
  }
  if (current === null || current === undefined || typeof current === 'object') {
    return '';
  }
  return String(current);
}

/** Looks a dotted path up in the user's data. Arrays use their first item, as the user data lists do. */
export function readUserPath(values: unknown, path: string): string | undefined {
  let current: any = values;
  for (const key of path.split('.')) {
    if (Array.isArray(current)) {
      current = current[0];
    }
    if (current && current[key] !== undefined && current[key] !== null && current[key] !== '') {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' || typeof current === 'number' ? String(current) : undefined;
}

function firstNonEmpty(map: Record<string, string>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    if (map[key]?.trim()) return map[key].trim();
    const matchKey = Object.keys(map).find(k => k.trim().toLowerCase() === key);
    if (matchKey && map[matchKey]?.trim()) return map[matchKey].trim();
  }
  return undefined;
}

function normalizeFlatMap(source?: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!source) return out;
  for (const [k, v] of Object.entries(source)) {
    if (typeof v === 'string' && v.trim()) {
      out[k] = v.trim();
    }
  }
  return out;
}

export function buildCanonicalMergeContext(args: {
  dicom?: Record<string, unknown> | null;
  serverContext?: ServerMergeContextResponse | null;
  userFields?: Record<string, unknown> | null;
  tenantFields?: Record<string, unknown> | null;
  report?: Partial<MergeContextReport> | null;
  now?: Date;
}): CanonicalMergeContext {
  const dicom = args.dicom ?? {};
  const srv = args.serverContext ?? {};
  const now = args.now ?? new Date();

  const user = { ...normalizeFlatMap(srv.user), ...normalizeFlatMap(args.userFields) };
  const tenant = { ...normalizeFlatMap(srv.tenant), ...normalizeFlatMap(args.tenantFields) };

  const dicomPatientName = normalizePersonName(dicom.PatientName);
  const dicomBirthDate = normalizeDate(dicom.PatientBirthDate);
  const dicomStudyDate = normalizeDate(dicom.StudyDate);
  const dicomStudyTime = normalizeTime(dicom.StudyTime);
  const dicomSex = normalizeSex(dicom.PatientSex);
  const dicomAge = normalizeAge(
    dicom.PatientAge,
    dicomBirthDate ?? srv.patient?.birthDate,
    dicomStudyDate ?? srv.study?.date,
    now
  );
  const dicomAccession = extractDicomString(dicom.AccessionNumber);
  const dicomInstitution = extractDicomString(dicom.InstitutionName);
  const dicomReferring = normalizePersonName(dicom.ReferringPhysicianName).full;

  const configuredInstitution =
    firstNonEmpty(tenant, INSTITUTION_KEYS) ??
    firstNonEmpty(user, INSTITUTION_KEYS) ??
    srv.institution?.configuredName ??
    undefined;
  const hl7Facility = srv.institution?.hl7SendingFacility ?? undefined;

  // Precedence: Tenant setting -> User setting -> DICOM InstitutionName -> HL7 SendingFacility
  const effectiveInstitution = configuredInstitution ?? dicomInstitution ?? hl7Facility ?? srv.institution?.name;

  return {
    patient: {
      name: dicomPatientName.full ?? srv.patient?.name,
      nameFamily: dicomPatientName.family ?? srv.patient?.nameFamily,
      nameGiven: dicomPatientName.given ?? srv.patient?.nameGiven,
      id: extractDicomString(dicom.PatientID) ?? srv.patient?.id,
      birthDate: dicomBirthDate ?? srv.patient?.birthDate,
      age: dicomAge ?? srv.patient?.age,
      sex: dicomSex ?? srv.patient?.sex,
    },
    study: {
      date: dicomStudyDate ?? srv.study?.date,
      time: dicomStudyTime ?? srv.study?.time,
      description: extractDicomString(dicom.StudyDescription) ?? srv.study?.description,
      modality: extractDicomString(dicom.Modality) ?? srv.study?.modality,
      accession: dicomAccession ?? srv.study?.accession,
      bodyPart: extractDicomString(dicom.BodyPartExamined) ?? srv.study?.bodyPart,
    },
    order: {
      procedure: srv.order?.procedure ?? extractDicomString(dicom.StudyDescription),
      orderingProvider: srv.order?.orderingProvider ?? dicomReferring,
      reason: srv.order?.reason,
      accession: srv.order?.accession ?? dicomAccession,
    },
    institution: {
      name: effectiveInstitution,
      configuredName: configuredInstitution,
      hl7SendingFacility: hl7Facility,
    },
    report: {
      date: args.report?.date ?? srv.report?.date ?? formatDateIso(now),
      signedAt: args.report?.signedAt ?? srv.report?.signedAt,
      author: args.report?.author ?? srv.report?.author ?? user.name,
      status: args.report?.status ?? srv.report?.status,
    },
    user,
    tenant,
  };
}

function lookupBagValue(bag: Record<string, string>, rawKey: string): string | undefined {
  const trimmed = rawKey.trim();
  if (!trimmed) return undefined;
  const direct = ownString(bag, trimmed);
  if (direct?.trim()) {
    return direct.trim();
  }
  const lower = trimmed.toLowerCase();
  const slug = lower.replace(/\s+/g, '-');
  for (const [k, v] of Object.entries(bag)) {
    const kl = k.trim().toLowerCase();
    if ((kl === lower || kl === slug || kl.replace(/\s+/g, '-') === slug) && v?.trim()) {
      return v.trim();
    }
  }
  return undefined;
}

function lookupCanonicalPath(path: string, ctx: CanonicalMergeContext): string | undefined {
  const lower = path.trim().toLowerCase();
  switch (lower) {
    case 'patient.name':
      return ctx.patient.name;
    case 'patient.name.family':
      return ctx.patient.nameFamily;
    case 'patient.name.given':
      return ctx.patient.nameGiven;
    case 'patient.id':
      return ctx.patient.id;
    case 'patient.birthdate':
      return ctx.patient.birthDate;
    case 'patient.age':
      return ctx.patient.age;
    case 'patient.sex':
      return ctx.patient.sex;
    case 'study.date':
      return ctx.study.date;
    case 'study.time':
      return ctx.study.time;
    case 'study.description':
      return ctx.study.description;
    case 'study.modality':
      return ctx.study.modality;
    case 'study.accession':
      return ctx.study.accession;
    case 'study.bodypart':
      return ctx.study.bodyPart;
    case 'order.procedure':
      return ctx.order.procedure;
    case 'order.orderingprovider':
      return ctx.order.orderingProvider;
    case 'order.reason':
      return ctx.order.reason;
    case 'order.accession':
      return ctx.order.accession;
    case 'institution.name':
      return ctx.institution.name;
    case 'report.date':
      return ctx.report.date;
    case 'report.signedat':
      return ctx.report.signedAt;
    case 'report.author':
      return ctx.report.author;
    case 'report.status':
      return ctx.report.status;
    default:
      break;
  }
  if (lower.startsWith('user.')) {
    return lookupBagValue(ctx.user, path.trim().slice(5));
  }
  if (lower.startsWith('tenant.')) {
    return lookupBagValue(ctx.tenant, path.trim().slice(7));
  }
  return undefined;
}

/**
 * Unwraps highlighted unresolved-token chips back to their raw {{...}} text. The attribute value is
 * decoded and written back as escaped text, so markup stored in `data-merge-token` never becomes live HTML.
 */
export function unwrapUnresolvedMergeChips(html: string): string {
  if (!html) return '';
  return html.replace(UNRESOLVED_CHIP_REGEX, (_match, rawToken: string) => escapeHtml(decodeHtmlEntities(rawToken)));
}

/**
 * Turns the report merge-field markers of a preliminary letter back into their {{report.*}} tokens, so
 * Sign resolves them again (Preliminary -> Signed, and the Sign time). A marker whose attribute is not a
 * report token is replaced by its visible text, escaped.
 */
export function restoreReportMergeMarkers(html: string): string {
  if (!html || !html.includes('data-report-merge-token')) {
    return html || '';
  }
  return html.replace(REPORT_MARKER_REGEX, (_match, rawToken: string, inner: string) => {
    const decoded = decodeHtmlEntities(rawToken).trim();
    return REPORT_TOKEN_SHAPE.test(decoded)
      ? escapeHtml(decoded)
      : escapeHtml(decodeHtmlEntities(inner.replace(/<[^>]*>/g, '')));
  });
}

/** Wraps a resolved report merge value so it stays re-resolvable until the report is signed. */
function renderReportMarker(rawToken: string, value: string | undefined): string {
  const escapedToken = escapeHtml(rawToken);
  const text = value !== undefined ? escapeHtml(value) : '';
  return `<span class="hr-report-merge-token" data-report-merge-token="${escapedToken}">${text}</span>`;
}

export function stripUnresolvedMergeTokensFromHtml(html: string): string {
  if (!html) return '';
  const unwrapped = unwrapUnresolvedMergeChips(html);
  return unwrapped
    .split(/(<[^>]+>)/g)
    .map(part => (part.startsWith('<') && part.endsWith('>') ? part : part.replace(PLACEHOLDER, '')))
    .join('');
}

function renderUnresolvedChip(rawToken: string): string {
  const escaped = escapeHtml(rawToken);
  return `<span class="hr-unresolved-merge-token" data-merge-token="${escaped}" style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:3px;padding:0 4px;font-size:0.9em;">${escaped}</span>`;
}

export function resolvePlaceholders(html: string, sources: PlaceholderSources): string {
  if (!html) return '';
  const nowDate = (sources.now ?? (() => new Date()))();
  const hasCanonicalInputs = Boolean(
    sources.dicomInstance || sources.serverContext || sources.userFields || sources.tenantFields || sources.report
  );
  const ctx = hasCanonicalInputs
    ? buildCanonicalMergeContext({
        dicom: sources.dicomInstance,
        serverContext: sources.serverContext,
        userFields: sources.userFields,
        tenantFields: sources.tenantFields,
        report: sources.report,
        now: nowDate,
      })
    : null;

  const mode = sources.mode ?? 'draft';
  const unwrapped = restoreReportMergeMarkers(unwrapUnresolvedMergeChips(html));
  const keepReportTokens = sources.keepReportTokens === true;

  const resolveText = (placeholder: string, inner: string): string => {
        const trimmed = inner.trim();
        const lowered = trimmed.toLowerCase();

        if (sources.skipReportTokens && lowered.startsWith('report.')) {
          return sources.highlightUnresolved ? renderUnresolvedChip(placeholder) : placeholder;
        }

        let value: string | undefined;

        if (lowered.startsWith('d:')) {
          const path = trimmed.slice(2).trim();
          if (ctx) {
            const mapped = ownString(LEGACY_DICOM_ALIAS_MAP, path.toLowerCase());
            if (mapped) {
              value = lookupCanonicalPath(mapped, ctx);
            }
          }
          if (!value && path && sources.getDicomValue) {
            value = sources.getDicomValue(path) || undefined;
          }
        } else if (lowered.startsWith('u:')) {
          const path = trimmed.slice(2).trim();
          if (path && sources.getUserValue) {
            const raw = sources.getUserValue(path);
            if (typeof raw === 'string' && raw.trim()) value = raw;
          }
          if (!value && ctx && path) {
            value = lookupBagValue(ctx.user, path);
            if (!value) {
              const slug = path.toLowerCase().replace(/\s+/g, '-');
              if (slug === 'institution-name' || slug === 'institution') {
                value = ctx.institution.name;
              } else {
                value = lookupBagValue(ctx.tenant, path);
              }
            }
          }
        } else if (lowered.startsWith('t:')) {
          const path = trimmed.slice(2).trim();
          if (ctx && path) {
            value = lookupBagValue(ctx.tenant, path);
          }
        } else if (lowered === 'datetime.now') {
          value = formatNow(nowDate);
        } else if (ctx) {
          value = lookupCanonicalPath(trimmed, ctx);
        }

        if (keepReportTokens && isReportToken(trimmed)) {
          if (value || mode === 'final') {
            return renderReportMarker(placeholder, value || undefined);
          }
          return sources.highlightUnresolved ? renderUnresolvedChip(placeholder) : placeholder;
        }
        if (value) {
          return escapeHtml(value);
        }
        if (mode === 'final') {
          return '';
        }
        return sources.highlightUnresolved ? renderUnresolvedChip(placeholder) : placeholder;
  };

  return unwrapped
    .split(/(<[^>]+>)/g)
    .map(part => {
      if (part.startsWith('<') && part.endsWith('>')) {
        // Tokens inside attributes: resolved to an escaped value, or removed in final mode.
        return part.replace(PLACEHOLDER, (placeholder, inner: string) => {
          if (sources.skipReportTokens && isReportToken(inner)) {
            return placeholder;
          }
          const resolved = resolveText(placeholder, inner);
          if (resolved === placeholder || resolved.startsWith('<span')) {
            return placeholder;
          }
          return resolved;
        });
      }
      return part.replace(PLACEHOLDER, resolveText);
    })
    .join('');
}
