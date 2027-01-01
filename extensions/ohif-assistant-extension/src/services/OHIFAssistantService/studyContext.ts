/**
 * Study context intake: general DICOM header values of the open study, sent once per session (and
 * again when the report's confirmed order changes) to POST /api/StructuredReport/StudyContext for the session's report. The server merges them with the
 * report's confirmed HL7 order, builds the one statement the Assistant reads, and saves typed PatientInfo, ClinicalInfo
 * and Technique items in the report.
 *
 * Only the fields below are read and sent, all from the DICOM header: the order is merged on the server, never here.
 * Patient name, patient ID / MRN, other patient IDs, accession number, institution and physician names are never read
 * here. The birth date is read for the report's PatientInfo item and the Assistant's statement: it is patient info.
 */
export interface StudyContextFields {
  patientAge?: string;
  patientSex?: string;
  patientBirthDate?: string;
  studyDate?: string;
  modality?: string;
  studyDescription?: string;
  seriesDescriptions?: string[];
  /** Image-only series with their modality and description. */
  series?: StudySeriesField[];
  bodyPart?: string;
  contrast?: string;
  indication?: string;
  patientWeight?: string;
  admittingDiagnoses?: string;
  patientHistory?: string;
  patientComments?: string;
  anatomicRegion?: string;
  viewPosition?: string;
  laterality?: string;
  protocolName?: string;
}

/** One image series, pairing its DICOM Modality with its SeriesDescription. */
export interface StudySeriesField {
  modality?: string;
  description?: string;
}

/** DICOM modalities that represent non-image objects and must be excluded from image study context. */
export const NON_IMAGE_MODALITIES: ReadonlySet<string> = new Set([
  'SR',
  'KO',
  'SEG',
  'PR',
  'REG',
  'RTSTRUCT',
  'DOC',
  'OT',
]);

const MODALITY_SPLIT = /[\\/,\s]+/;
const SYNTHETIC_KO_DESCRIPTION = /\sKO\s+\d+$/i;

/** The whitelist: request field → DICOM keyword(s) read, first non-empty wins. */
const SINGLE_FIELDS: ReadonlyArray<readonly [Exclude<keyof StudyContextFields, 'seriesDescriptions' | 'series'>, readonly string[]]> = [
  ['patientAge', ['PatientAge']],
  ['patientSex', ['PatientSex']],
  ['patientBirthDate', ['PatientBirthDate']],
  ['studyDate', ['StudyDate']],
  ['modality', ['ModalitiesInStudy', 'Modality']],
  ['studyDescription', ['StudyDescription']],
  ['bodyPart', ['BodyPartExamined']],
  ['contrast', ['ContrastBolusAgent']],
  ['indication', ['ReasonForTheRequestedProcedure', 'RequestedProcedureDescription']],
  ['patientWeight', ['PatientWeight']],
  ['admittingDiagnoses', ['AdmittingDiagnosesDescription']],
  ['patientHistory', ['AdditionalPatientHistory']],
  ['patientComments', ['PatientComments']],
  ['anatomicRegion', ['AnatomicRegionSequence']],
  ['viewPosition', ['ViewPosition']],
  ['laterality', ['Laterality', 'ImageLaterality']],
  ['protocolName', ['ProtocolName']],
];

/** Same limits as the server, so nothing long is sent. */
const MAX_VALUE_CHARS = 120;
const MAX_SERIES = 6;

function textOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  const raw = Array.isArray(value) ? value.filter(part => typeof part === 'string').join('\\') : value;
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE_CHARS);
}

function read(record: unknown, keyword: string): string {
  if (!record || typeof record !== 'object') {
    return '';
  }
  const value = (record as Record<string, unknown>)[keyword];
  if (keyword.endsWith('Sequence')) {
    // A code sequence (AnatomicRegionSequence): the first item's CodeMeaning, never its code values.
    const first = Array.isArray(value) ? value[0] : value;
    return first && typeof first === 'object' ? textOf((first as Record<string, unknown>).CodeMeaning) : '';
  }
  return textOf(value);
}

/** Splits a single or multi-valued DICOM Modality string and returns only image modality codes. */
export function extractImageModalities(rawModality: unknown): string[] {
  const text = textOf(rawModality);
  if (!text) return [];
  const result: string[] = [];
  for (const part of text.split(MODALITY_SPLIT)) {
    const code = part.trim().toUpperCase();
    if (!code || NON_IMAGE_MODALITIES.has(code)) continue;
    if (!result.includes(code)) result.push(code);
  }
  return result;
}

/** True when a display set is a non-image object or a browser-synthesized KO referenced-image set. */
export function isExcludedStudyDisplaySet(displaySet: unknown): boolean {
  if (!displaySet || typeof displaySet !== 'object') return true;
  const ds = displaySet as Record<string, unknown>;
  const firstInstance = (Array.isArray(ds.instances) ? ds.instances[0] : ds.instance) as Record<string, unknown> | undefined;

  if (ds.isDerivedDisplaySet === true || ds.isKeyObject === true || ds.isSynthetic === true) {
    return true;
  }

  const rawModality = ds.Modality ?? firstInstance?.Modality;
  const modText = textOf(rawModality);
  if (modText) {
    const codes = modText.split(MODALITY_SPLIT).map(c => c.trim().toUpperCase()).filter(Boolean);
    if (codes.length > 0 && codes.every(code => NON_IMAGE_MODALITIES.has(code))) {
      return true;
    }
  }

  const desc = textOf(ds.SeriesDescription ?? firstInstance?.SeriesDescription);
  if (desc && SYNTHETIC_KO_DESCRIPTION.test(desc)) {
    return true;
  }

  return false;
}

export interface ImageStudyDisplaySetSummary {
  readonly primaryInstance: unknown;
  readonly imageModalities: string[];
  readonly imageSeriesDescriptions: string[];
  readonly imageSeries: StudySeriesField[];
}

/**
 * Extracts image-only modalities (unique, ordered), image-only series descriptions, and the
 * primary image instance from a study's display sets, excluding SR, KO, SEG, PR, REG,
 * RTSTRUCT, DOC, OT, and browser-synthesized display sets (e.g. "<desc> KO <n>").
 */
export function imageStudyContextFromDisplaySets(displaySets: readonly unknown[]): ImageStudyDisplaySetSummary {
  const imageSets = displaySets.filter(ds => !isExcludedStudyDisplaySet(ds));
  const modalities: string[] = [];
  const descriptions: string[] = [];
  const imageSeries: StudySeriesField[] = [];

  for (const raw of imageSets) {
    const ds = raw as Record<string, unknown>;
    const inst = (Array.isArray(ds.instances) ? ds.instances[0] : ds.instance) as Record<string, unknown> | undefined;
    for (const code of extractImageModalities(ds.Modality ?? inst?.Modality)) {
      if (!modalities.includes(code)) modalities.push(code);
    }
    const desc = textOf(ds.SeriesDescription ?? inst?.SeriesDescription);
    if (desc && !descriptions.includes(desc)) {
      descriptions.push(desc);
    }
    if (desc) {
      const modality = extractImageModalities(ds.Modality ?? inst?.Modality).join('\\');
      const entry: StudySeriesField = { ...(modality ? { modality } : {}), description: desc };
      if (!imageSeries.some(existing => existing.modality === entry.modality && existing.description === entry.description)) {
        imageSeries.push(entry);
      }
    }
  }

  const primarySet = (imageSets[0] ?? displaySets[0]) as Record<string, unknown> | undefined;
  const primaryInstance = primarySet
    ? (Array.isArray(primarySet.instances) ? primarySet.instances[0] : primarySet.instance) ?? null
    : null;

  return {
    primaryInstance,
    imageModalities: modalities,
    imageSeriesDescriptions: descriptions,
    imageSeries,
  };
}

/**
 * The fields to send for one study: header values from `instance` (one instance of the study),
 * the series descriptions of its image display sets, and optional image modalities collected
 * across the study's display sets (joined as DICOM multi-value, e.g. "PT\\CT").
 * Null when no field has a value.
 */
export function studyContextFieldsOf(
  instance: unknown,
  seriesDescriptions: unknown[] = [],
  imageModalities: readonly string[] = [],
  imageSeries: readonly StudySeriesField[] = [],
): StudyContextFields | null {
  const fields: StudyContextFields = {};
  for (const [field, keywords] of SINGLE_FIELDS) {
    const value = keywords.map(keyword => read(instance, keyword)).find(Boolean);
    if (value) {
      fields[field] = value;
    }
  }
  const cleanImageModalities = Array.from(
    new Set(imageModalities.flatMap(m => extractImageModalities(m))),
  );
  if (cleanImageModalities.length > 0) {
    fields.modality = cleanImageModalities.join('\\');
  } else if (fields.modality) {
    const filtered = extractImageModalities(fields.modality);
    if (filtered.length > 0) {
      fields.modality = filtered.join('\\');
    }
  }
  const series = Array.from(new Set(seriesDescriptions.map(textOf).filter(Boolean))).slice(0, MAX_SERIES);
  if (series.length) {
    fields.seriesDescriptions = series;
  }
  const typedSeries: StudySeriesField[] = [];
  for (const entry of imageSeries) {
    const description = textOf(entry.description);
    if (!description) continue;
    const modalityText = textOf(entry.modality);
    const modality = extractImageModalities(modalityText).join('\\');
    if (modalityText && !modality) continue;
    if (!typedSeries.some(existing => existing.modality === (modality || undefined) && existing.description === description)) {
      typedSeries.push({ ...(modality ? { modality } : {}), description });
    }
    if (typedSeries.length >= MAX_SERIES) break;
  }
  if (typedSeries.length) {
    fields.series = typedSeries;
  }
  return Object.keys(fields).length ? fields : null;
}
