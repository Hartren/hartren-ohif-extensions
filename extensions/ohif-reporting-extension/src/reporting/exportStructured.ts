import type { EvidenceLink, ReportItem, ReportTemplate } from './types';
import { isReportInstructionType, parseMeasurement, viewType } from './itemGroups';
import { reportPlainText } from './copyReport';
import type { StudyHeaderFields } from './studyMetadata';
import { letterFindingLinks } from './letterFindingLinks';

/**
 * CSV and JSON export of the report, next to PDF, HTML, Print and Copy in the Download menu.
 *
 * JSON is the structured report: header metadata, the letter's sections as plain text (the same text
 * PDF, HTML and Copy export), and the structured items of Report data (findings with the measurements
 * linked to them, impression, recommendations, every measurement). CSV flattens the same data to one row
 * per letter section, finding (once per linked measurement), impression, recommendation and unlinked
 * measurement, RFC 4180 quoted, UTF-8.
 *
 * Pure functions, no React: the service gathers the input and saves the file.
 *
 * The CSV and JSON exports carry full patient identifiers (patient name, patient id, accession number), the same
 * as the PDF and HTML exports. CSV files are easy to re-share, so treat them as patient data.
 *
 * Reserved fields, always null: `template.version` (no template version exists today) and each finding's
 * `structured.cde` (reserved for RadElement mapping; this export never fills it).
 */

export const STRUCTURED_EXPORT_FORMAT = 'hartren-report';
export const STRUCTURED_EXPORT_SCHEMA_VERSION = '1.0';

export interface ExportMeasurement {
  id: string;
  name: string;
  value: string;
  unit: string;
  location: string | null;
}

export interface FindingMeasurement extends ExportMeasurement {
  /** `linked` (accepted) or `suggested` (proposed, not yet accepted). Rejected links are never exported. */
  linkState: 'linked' | 'suggested';
}

export interface ExportFinding {
  id: string;
  number: number;
  text: string;
  organ: string | null;
  measurements: FindingMeasurement[];
  structured: {
    location: { text: string | null; laterality: string | null } | null;
    /** Reserved for RadElement mapping. Always null: this export never fills it. */
    cde: null;
  };
}

export interface ExportStatement {
  id: string;
  number: number;
  text: string;
}

export interface ExportSection {
  name: string;
  title: string;
  text: string;
}

export interface StructuredReportExport {
  format: typeof STRUCTURED_EXPORT_FORMAT;
  schemaVersion: typeof STRUCTURED_EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  report: { id: string | null; status: string; updatedAt: string | null };
  /** `version` is reserved for a future template version and is always null: no template version exists today. */
  template: { id: string | null; name: string | null; version: null };
  header: StudyHeaderFields;
  sections: ExportSection[];
  findings: ExportFinding[];
  impression: ExportStatement[];
  recommendation: ExportStatement[];
  measurements: Array<ExportMeasurement & { findingIds: string[] }>;
  /** The finding links written in the letter (generated draft), with their mismatch flags. */
  letterLinks: ExportLetterLink[];
}

export interface ExportLetterLink {
  linkId: string | null;
  findingId: string | null;
  measurementId: string | null;
  state: string | null;
  /** The linked sentence as it stands in the letter. */
  text: string;
  /** The reader edited the linked value so it no longer matches the measurement. */
  mismatch: boolean;
}

export interface StructuredExportInput {
  items: ReportItem[];
  /** The letter as PDF, HTML, Print and Copy export it (`buildExportHtml`), or null when there is no letter. */
  letterHtml: string | null;
  reportId: string | null;
  letterStatus: string | null;
  letterUpdatedAt: string | null;
  template: Pick<ReportTemplate, 'templateId' | 'name'> | null | undefined;
  header: StudyHeaderFields;
  now: Date;
}

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));
const optional = (value: unknown): string | null => {
  const t = text(value).trim();
  return t === '' ? null : t;
};

/** The letter's sections as plain text, in the letter's order. Sections with only pictures or nothing are left out. */
export function letterSections(letterHtml: string | null): ExportSection[] {
  if (!letterHtml) {
    return [];
  }
  const body = new DOMParser().parseFromString(letterHtml, 'text/html').body;
  const sections: ExportSection[] = [];
  body.querySelectorAll<HTMLElement>('section[data-section-name]').forEach(section => {
    // A section nested in another is part of the outer one.
    if (section.parentElement?.closest('section[data-section-name]')) {
      return;
    }
    const clone = section.cloneNode(true) as HTMLElement;
    const titleNode = Array.from(clone.children).find(child => /^(H[1-6]|HEADER)$/i.test(child.tagName));
    const title = (titleNode?.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\s*:$/, '');
    titleNode?.remove();
    const content = reportPlainText(clone);
    if (!content) {
      return;
    }
    sections.push({ name: section.getAttribute('data-section-name') ?? '', title, text: content });
  });
  return sections;
}

function measurementOf(item: ReportItem): ExportMeasurement {
  const m = parseMeasurement(text(item.itemText));
  return {
    id: text(item.itemID),
    name: text(m.name).trim(),
    value: text(m.value).trim(),
    unit: text(m.unit).trim(),
    location: optional(m.location),
  };
}

function snapshotMeasurement(link: EvidenceLink, id: string): ExportMeasurement {
  const snap = link.snapshot ?? {};
  return {
    id,
    name: text(snap.label).trim(),
    value: text(snap.value).trim(),
    unit: text(snap.unit).trim(),
    location: optional(snap.location),
  };
}

/** A finding's structured location, when the server sent one. CDE is reserved and always null. */
function structuredOf(item: ReportItem): ExportFinding['structured'] {
  const structured = (item as { structured?: unknown }).structured;
  let location: ExportFinding['structured']['location'] = null;
  if (structured && typeof structured === 'object') {
    const raw = (structured as { location?: unknown }).location;
    if (raw && typeof raw === 'object') {
      const loc = raw as { text?: unknown; laterality?: unknown };
      const t = optional(loc.text);
      const l = optional(loc.laterality);
      if (t || l) {
        location = { text: t, laterality: l };
      }
    }
  }
  return { location, cde: null };
}

/** Builds the structured report for JSON and CSV from the report items, the letter and the study header. */
export function buildStructuredReportExport(input: StructuredExportInput): StructuredReportExport {
  const items = input.items.filter(Boolean);
  const measurementRows = new Map<string, ReportItem>();
  items.forEach(item => {
    if (viewType(item.itemType) === 'Measurement') {
      measurementRows.set(text(item.itemID), item);
    }
  });

  const linkedFindingsByMeasurement = new Map<string, string[]>();
  const findings: ExportFinding[] = [];
  const impression: ExportStatement[] = [];
  const recommendation: ExportStatement[] = [];

  for (const item of items) {
    const type = viewType(item.itemType);
    if (isReportInstructionType(item.itemType)) {
      continue;
    }
    if (type === 'Finding') {
      const measurements: FindingMeasurement[] = [];
      const links = Array.isArray(item.links) ? item.links : [];
      for (const link of links) {
        if (!link || (link.state !== 'linked' && link.state !== 'suggested')) {
          continue;
        }
        const measurementId = text(link.measurementItemId);
        const row = measurementId ? measurementRows.get(measurementId) : undefined;
        const base = row ? measurementOf(row) : snapshotMeasurement(link, measurementId || text(link.linkId));
        // The row is gone or empty: fall back to what the link recorded.
        const value = base.value || base.name ? base : snapshotMeasurement(link, base.id);
        measurements.push({ ...value, linkState: link.state });
        if (measurementId) {
          const list = linkedFindingsByMeasurement.get(measurementId) ?? [];
          if (!list.includes(text(item.itemID))) {
            list.push(text(item.itemID));
          }
          linkedFindingsByMeasurement.set(measurementId, list);
        }
      }
      findings.push({
        id: text(item.itemID),
        number: findings.length + 1,
        text: text(item.itemText).trim(),
        organ: optional(item.organ),
        measurements,
        structured: structuredOf(item),
      });
    } else if (type === 'Impression' || type === 'Recommendation') {
      const list = type === 'Impression' ? impression : recommendation;
      list.push({ id: text(item.itemID), number: list.length + 1, text: text(item.itemText).trim() });
    }
  }

  const measurements = Array.from(measurementRows.values()).map(row => ({
    ...measurementOf(row),
    findingIds: linkedFindingsByMeasurement.get(text(row.itemID)) ?? [],
  }));

  return {
    format: STRUCTURED_EXPORT_FORMAT,
    schemaVersion: STRUCTURED_EXPORT_SCHEMA_VERSION,
    exportedAt: input.now.toISOString(),
    report: {
      id: optional(input.reportId),
      status: input.letterStatus ?? 'Draft',
      updatedAt: optional(input.letterUpdatedAt),
    },
    template: {
      id: optional(input.template?.templateId),
      name: optional(input.template?.name),
      version: null,
    },
    header: input.header,
    sections: letterSections(input.letterHtml),
    findings,
    impression,
    recommendation,
    measurements,
    letterLinks: letterFindingLinks(input.letterHtml, html => new DOMParser().parseFromString(html, 'text/html')),
  };
}

/** True when the export has anything to write: a letter section or a structured item. */
export function hasStructuredContent(data: StructuredReportExport): boolean {
  return (
    data.sections.length > 0 ||
    data.findings.some(f => f.text !== '') ||
    data.impression.some(i => i.text !== '') ||
    data.recommendation.some(r => r.text !== '') ||
    data.measurements.length > 0
  );
}

/** The JSON file: pretty-printed, UTF-8. */
export function structuredReportJson(data: StructuredReportExport): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

export const CSV_COLUMNS = [
  'record_type',
  'report_id',
  'report_status',
  'exported_at',
  'template_id',
  'template_name',
  'template_version',
  'patient_name',
  'patient_id',
  'study_date',
  'accession_number',
  'study_description',
  'modality',
  'section',
  'item_id',
  'finding_number',
  'finding_id',
  'organ',
  'text',
  'measurement_id',
  'measurement_name',
  'measurement_value',
  'measurement_unit',
  'measurement_location',
  'link_state',
  'link_id',
  'mismatch',
] as const;

type CsvColumn = (typeof CSV_COLUMNS)[number];
type CsvRow = Partial<Record<CsvColumn, string | number | null>>;

/** The UTF-8 byte-order mark, so Excel reads the CSV as UTF-8. */
export const UTF8_BOM = '\uFEFF';

/** A cell a spreadsheet would run as a formula: starts with =, +, -, @, tab or CR. */
const FORMULA_START = /^[=+\-@\t\r]/;
/** A plain number, e.g. `-45` or `+3.2`: kept as it is, so numeric measurement values stay numeric. */
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

/**
 * Guards against CSV formula injection (CWE-1236): a text cell that starts with `=`, `+`, `-`, `@`, tab or CR
 * gets a leading single quote, so Excel, LibreOffice and Sheets read it as text. Plain numbers are left alone.
 * The JSON export is not changed.
 */
export function guardCsvFormula(s: string): string {
  return FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
}

/** One RFC 4180 field: formula guard, then quoted when it holds a comma, a quote, CR or LF; quotes doubled. */
export function csvField(value: string | number | null | undefined): string {
  // Line breaks inside a field are CRLF too, so every line end in the file is CRLF.
  const raw = (value === null || value === undefined ? '' : String(value)).replace(/\r\n?|\n/g, '\r\n');
  const s = guardCsvFormula(raw);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows to RFC 4180 CSV: CRLF after every record, including the last. */
export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return rows.map(row => `${row.map(csvField).join(',')}\r\n`).join('');
}

/** The CSV file: a UTF-8 BOM, a header row, then one row per letter section, finding (per linked measurement),
 * impression, recommendation, and per measurement not listed under a finding. Text cells that a spreadsheet would
 * run as a formula are guarded with a leading single quote (see `guardCsvFormula`). */
export function structuredReportCsv(data: StructuredReportExport): string {
  const common: CsvRow = {
    report_id: data.report.id,
    report_status: data.report.status,
    exported_at: data.exportedAt,
    template_id: data.template.id,
    template_name: data.template.name,
    template_version: data.template.version,
    patient_name: data.header.patientName,
    patient_id: data.header.patientId,
    study_date: data.header.studyDate,
    accession_number: data.header.accessionNumber,
    study_description: data.header.studyDescription,
    modality: data.header.modality,
  };
  const rows: CsvRow[] = [];
  for (const section of data.sections) {
    rows.push({ ...common, record_type: 'section', section: section.name, text: section.text });
  }
  for (const finding of data.findings) {
    const base: CsvRow = {
      ...common,
      record_type: 'finding',
      item_id: finding.id,
      finding_number: finding.number,
      finding_id: finding.id,
      organ: finding.organ,
      text: finding.text,
    };
    if (finding.measurements.length === 0) {
      rows.push(base);
    }
    for (const m of finding.measurements) {
      rows.push({
        ...base,
        measurement_id: m.id,
        measurement_name: m.name,
        measurement_value: m.value,
        measurement_unit: m.unit,
        measurement_location: m.location,
        link_state: m.linkState,
      });
    }
  }
  for (const [type, list] of [
    ['impression', data.impression],
    ['recommendation', data.recommendation],
  ] as const) {
    for (const statement of list) {
      rows.push({ ...common, record_type: type, item_id: statement.id, finding_number: statement.number, text: statement.text });
    }
  }
  for (const m of data.measurements) {
    if (m.findingIds.length > 0) {
      continue;
    }
    rows.push({
      ...common,
      record_type: 'measurement',
      item_id: m.id,
      measurement_id: m.id,
      measurement_name: m.name,
      measurement_value: m.value,
      measurement_unit: m.unit,
      measurement_location: m.location,
    });
  }
  for (const link of data.letterLinks ?? []) {
    rows.push({
      ...common,
      record_type: 'letter_link',
      finding_id: link.findingId,
      measurement_id: link.measurementId,
      text: link.text,
      link_state: link.state,
      link_id: link.linkId,
      mismatch: link.mismatch ? 'true' : 'false',
    });
  }
  return UTF8_BOM + toCsv([Array.from(CSV_COLUMNS), ...rows.map(row => CSV_COLUMNS.map(column => row[column] ?? ''))]);
}
