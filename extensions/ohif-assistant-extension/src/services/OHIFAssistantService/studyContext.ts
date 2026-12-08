/**
 * Study context for the Assistant: a few clinical DICOM header values of
 * the open study, sent once per session to POST /api/Assistant/StudyContext. The server builds
 * the one statement the Assistant reads from them.
 *
 * Only the fields below are read and sent. Patient name, patient ID / MRN, accession number,
 * institution and physician names are never read here. The patient's birth date and the study date are read
 * (DICOM PatientBirthDate and StudyDate): the server saves them in the report's study context,
 * and builds the Assistant's own statement without the birth date.
 */
export interface StudyContextFields {
  patientAge?: string;
  patientSex?: string;
  patientBirthDate?: string;
  studyDate?: string;
  modality?: string;
  studyDescription?: string;
  seriesDescriptions?: string[];
  bodyPart?: string;
  contrast?: string;
  indication?: string;
}

/** The whitelist: request field → DICOM keyword(s) read, first non-empty wins. */
const SINGLE_FIELDS: ReadonlyArray<readonly [Exclude<keyof StudyContextFields, 'seriesDescriptions'>, readonly string[]]> = [
  ['patientAge', ['PatientAge']],
  ['patientSex', ['PatientSex']],
  ['patientBirthDate', ['PatientBirthDate']],
  ['studyDate', ['StudyDate']],
  ['modality', ['ModalitiesInStudy', 'Modality']],
  ['studyDescription', ['StudyDescription']],
  ['bodyPart', ['BodyPartExamined']],
  ['contrast', ['ContrastBolusAgent']],
  ['indication', ['ReasonForTheRequestedProcedure', 'RequestedProcedureDescription']],
];

/** Same limits as the server, so nothing long is sent. */
const MAX_VALUE_CHARS = 120;
const MAX_SERIES = 6;

function textOf(value: unknown): string {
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
  return textOf((record as Record<string, unknown>)[keyword]);
}

/**
 * The fields to send for one study: header values from `instance` (one instance of the study) and
 * the series descriptions of its display sets. Null when no field has a value.
 */
export function studyContextFieldsOf(instance: unknown, seriesDescriptions: unknown[] = []): StudyContextFields | null {
  const fields: StudyContextFields = {};
  for (const [field, keywords] of SINGLE_FIELDS) {
    const value = keywords.map(keyword => read(instance, keyword)).find(Boolean);
    if (value) {
      fields[field] = value;
    }
  }
  const series = Array.from(new Set(seriesDescriptions.map(textOf).filter(Boolean))).slice(0, MAX_SERIES);
  if (series.length) {
    fields.seriesDescriptions = series;
  }
  return Object.keys(fields).length ? fields : null;
}

/**
 * The fields with the confirmed HL7 order's exam reason as the indication, the only order
 * value that may reach the Assistant. Without a reason the study's own DICOM indication is kept.
 */
export function withOrderIndication(fields: StudyContextFields | null, reason: string | null): StudyContextFields | null {
  const indication = textOf(reason);
  if (!indication) {
    return fields;
  }
  return { ...(fields ?? {}), indication };
}
