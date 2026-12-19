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
