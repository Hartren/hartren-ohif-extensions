import { formatMeasurementDisplayValue } from './measurementDisplay';
import type { ReportItem } from './types';
import { readFindingSiteCode, type StoredFindingSiteCode } from './findingSiteCode';
import { readSrGeometry, type SrGeometry } from '@hartren/reporting-ui';

/**
 * How the report's items are grouped in the Report data view. The item types are the ones the Hartren API
 * stores (`ReportItemTypes`): the first seven are what the letter is written from, the next four are
 * inputs to the draft that never print by themselves.
 */

export interface ItemGroupDefinition {
  /** The `itemType` the server stores. */
  type: string;
  /** Heading of the group. */
  label: string;
  /** Text of the "add" button, e.g. `Add indication`. */
  addLabel: string;
  /** Placeholder of the box a new item is typed into. */
  placeholder: string;
}

/** Items the letter is written from. */
export const LETTER_GROUPS: ItemGroupDefinition[] = [
  { type: 'ClinicalInfo', label: 'Indication', addLabel: 'Add indication', placeholder: 'Reason for the study' },
  { type: 'Technique', label: 'Technique', addLabel: 'Add technique', placeholder: 'How the study was done' },
  { type: 'Comparison', label: 'Comparison', addLabel: 'Add comparison', placeholder: 'Prior study compared with' },
  { type: 'Finding', label: 'Findings', addLabel: 'Add finding', placeholder: 'A finding' },
  { type: 'Impression', label: 'Impression', addLabel: 'Add impression', placeholder: 'An impression' },
  { type: 'Recommendation', label: 'Recommendations', addLabel: 'Add recommendation', placeholder: 'A recommendation' },
  { type: 'Summary', label: 'Patient summary', addLabel: 'Add patient summary', placeholder: 'A plain-language summary' },
];

/**
 * One item type for what the radiologist wants Generate to do, typed in Report
 * data or given to the Assistant. Reports saved before it can still hold the older Instruction and
 * ContentInstruction types: they are read as ReportInstruction everywhere in this view.
 */
export const REPORT_INSTRUCTION_TYPE = 'ReportInstruction';
const LEGACY_REPORT_INSTRUCTION_TYPES: ReadonlySet<string> = new Set(['instruction', 'contentinstruction']);

/** True for ReportInstruction and the older Instruction / ContentInstruction types. */
export function isReportInstructionType(type: string | undefined | null): boolean {
  const key = String(type ?? '').trim().toLowerCase();
  return key === 'reportinstruction' || LEGACY_REPORT_INSTRUCTION_TYPES.has(key);
}

/** The type this view shows an item under: an older instruction type as ReportInstruction. */
export function viewType(type: string | undefined | null): string {
  const value = type || 'Finding';
  return isReportInstructionType(value) ? REPORT_INSTRUCTION_TYPE : value;
}

/**
 * Older reports can hold one older study context item of this type. Now the server saves
 * the study context as ordinary PatientInfo, ClinicalInfo and Technique items with a source (see `itemSourceLabel`), so the
 * view lists, edits and deletes them like any other item; an older StudyContext item is listed under Other.
 */
export const STUDY_CONTEXT_TYPE = 'StudyContext';

/** True for the older saved study context item. */
export function isStudyContextType(type: string | undefined | null): boolean {
  return String(type ?? '').trim().toLowerCase() === 'studycontext';
}

/**
 * The tag shown on an item the server prefilled from the study: `DICOM` for the images' header,
 * `Order` for the confirmed HL7 order. Null for dictated or typed items, and for one the radiologist edited (it becomes
 * theirs).
 */
export function itemSourceLabel(item: Pick<ReportItem, 'source'> | null | undefined): string | null {
  const source = String(item?.source ?? '').trim().toLowerCase();
  if (source === 'dicom') return 'DICOM';
  if (source === 'order') return 'Order';
  if (source === 'dicomsr') return 'From DICOM SR';
  return null;
}

/**
 * True for an item the server added on its own from the study (the images' header or the confirmed
 * order). Such items are part of a new report from the start, so they are not new data waiting for
 * Generate. An item the radiologist edits gets their own source and counts as their data.
 */
export function isAutomaticStudyItem(item: Pick<ReportItem, 'source'> | null | undefined): boolean {
  const source = String(item?.source ?? '').trim().toLowerCase();
  return source === 'dicom' || source === 'order';
}

/** Inputs to the draft. They have their own controls in the view and do not print on their own. */
export const DRAFT_GROUPS: ItemGroupDefinition[] = [
  { type: REPORT_INSTRUCTION_TYPE, label: 'Report instructions', addLabel: 'Add instruction', placeholder: 'Add an instruction' },
  { type: 'Measurement', label: 'Measurements', addLabel: 'Add measurement', placeholder: 'What was measured' },
  { type: 'PriorReport', label: 'Prior reports', addLabel: 'Add prior report', placeholder: 'Prior report' },
  { type: 'Image', label: 'Images', addLabel: 'Add image', placeholder: 'Image' },
];

const LETTER_TYPES: ReadonlySet<string> = new Set(LETTER_GROUPS.map(group => group.type));
const DRAFT_TYPES: ReadonlySet<string> = new Set(DRAFT_GROUPS.map(group => group.type));

/** Types whose rows are numbered, because their order reads as a list. */
export const NUMBERED_TYPES: ReadonlySet<string> = new Set(['Finding', 'Impression']);

/** The label of a type, or the type itself for one this view does not know. */
export function labelForType(type: string): string {
  return [...LETTER_GROUPS, ...DRAFT_GROUPS].find(group => group.type === viewType(type))?.label ?? type;
}

export const itemKey = (item: Pick<ReportItem, 'itemID'>): string => String(item.itemID);

export const isImageItem = (item: Pick<ReportItem, 'itemType'>): boolean => item.itemType === 'Image';

/** Items grouped by type, in the order the server returned them. */
export function groupItems(items: ReportItem[]): Record<string, ReportItem[]> {
  const groups: Record<string, ReportItem[]> = {};
  for (const item of items) {
    const type = viewType(item.itemType);
    (groups[type] ||= []).push(item);
  }
  return groups;
}

/** Types present in `groups` that have no group of their own (for example `PatientInfo`). */
export function otherTypes(groups: Record<string, ReportItem[]>): string[] {
  return Object.keys(groups).filter(type => !LETTER_TYPES.has(type) && !DRAFT_TYPES.has(type));
}

/**
 * The one Report data section for items of every type that has no section of its own
 * ("Other"), for example study header information. Listed only, never added
 * by hand, and in the jump bar while it has items.
 */
export const OTHER_GROUP: ItemGroupDefinition = { type: 'Other', label: 'Other', addLabel: '', placeholder: '' };

/** The items of the Other section: every type without a section of its own, in the server's order. */
export function otherItems(items: ReportItem[]): ReportItem[] {
  const known = (type: string) => LETTER_TYPES.has(type) || DRAFT_TYPES.has(type);
  return items.filter(item => !known(viewType(item.itemType)));
}

// ---- measurements -----------------------------------------------------------------------------

/**
 * Where a measurement synced from the viewer came from. Hidden fields sit next to name, value, unit
 * and `location`, so Generate can use them for placement. None of them is typed by hand, and
 * `sourceUid` (the viewer's own measurement id, not a DICOM UID) is never shown or put into
 * readable text. The Hartren API strips `sourceUid` / `unlinked` before the prompt;
 * `location` stays in the prompt with name, value and unit.
 */
export interface MeasurementSource {
  /** The viewer's measurement id. Hidden; never shown or put into readable text. */
  sourceUid?: string;
  /** The tool that drew it (`Length`, `Bidirectional`, `EllipticalROI`...). */
  type?: string;
  modality?: string;
  /** Capped at `SERIES_DESCRIPTION_MAX` characters. */
  seriesDescription?: string;
  /** `BodyPartExamined`, or the series description when the image has none. */
  bodyPart?: string;
  laterality?: string;
  /** Series number. */
  series?: string;
  /** Instance (image) number. */
  instance?: string;
  /**
   * Parsed if an older row has it. A hand edit never writes this (edits never unlink), and
   * `formatMeasurement` no longer stores it.
   */
  unlinked?: boolean;
  /**
   * Image identity. Hidden like `sourceUid`: never shown, never in readable text, and removed from model prompts
   * by the server. The server keeps them when a write leaves them out; `null` clears one.
   */
  studyUid?: string | null;
  seriesUid?: string | null;
  sopUid?: string | null;
  /** 1-based frame of a multi-frame image. */
  frame?: number | null;
  trackingId?: string | null;
  trackingUid?: string | null;
  /** The radiologist named it (a label, not the tool's default name). */
  labelSet?: boolean | null;
  /** Structured coded Finding Site, written to DICOM SR export. Absent when the measurement has none. */
  findingSiteCode?: StoredFindingSiteCode;
  /** The annotation's points in patient space (mm), rounded. */
  coordinates?: number[][] | null;
  /** Shape and image identity for DICOM SR export. Hidden like the identity keys. */
  srGeometry?: SrGeometry;
}

export interface Measurement extends MeasurementSource {
  name: string;
  value: string;
  unit: string;
  /**
   * Visible readable location sent with name, value and unit when the viewer has one, e.g.
   * `series 3, image 45`. Built from the series number or description and the image number.
   * Never a raw UID.
   */
  location?: string;
}

export const SERIES_DESCRIPTION_MAX = 64;

/** Visible `location` text, including a fallback built from the series description, is capped at this length. */
export const LOCATION_MAX = 80;

const SOURCE_TEXT_KEYS = ['sourceUid', 'type', 'modality', 'seriesDescription', 'bodyPart', 'laterality', 'series', 'instance'] as const;

/** Image identity keys, stored after the readable keys. A synced row writes every one, `null` when unknown. */
export const IDENTITY_KEYS = ['studyUid', 'seriesUid', 'sopUid', 'frame', 'trackingId', 'trackingUid', 'labelSet', 'coordinates'] as const;

function identityValue(key: (typeof IDENTITY_KEYS)[number], raw: unknown): unknown {
  if (raw === undefined || raw === null) {
    return null;
  }
  switch (key) {
    case 'frame': {
      const n = Number(raw);
      return Number.isInteger(n) && n > 0 ? n : null;
    }
    case 'labelSet':
      return raw === true;
    case 'coordinates':
      return Array.isArray(raw) &&
        raw.length > 0 &&
        raw.every(p => Array.isArray(p) && p.every(v => typeof v === 'number' && Number.isFinite(v)))
        ? raw
        : null;
    default: {
      const text = String(raw).trim();
      return text === '' ? null : text;
    }
  }
}

/**
 * Measurements are stored as JSON in the item text. A plain string (written by an older client or
 * typed by hand) is shown as the name until it is edited. Rows written before the viewer sync
 * (`{ name, value, unit }` only) parse as they always did.
 */
/** True for a Measurement another app shared over FHIRcast (its hidden syncOrigin is "hub"). Shown as From PACS. */
export function isHubMeasurement(item: { itemType?: unknown; itemText?: unknown }): boolean {
  if (item.itemType !== 'Measurement' || typeof item.itemText !== 'string') {
    return false;
  }
  try {
    const parsed = JSON.parse(item.itemText);
    return !!parsed && typeof parsed === 'object' && parsed.syncOrigin === 'hub';
  } catch {
    return false;
  }
}

export function parseMeasurement(text: string): Measurement {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const measurement: Measurement = {
        name: String(parsed.name ?? ''),
        value: String(parsed.value ?? ''),
        unit: String(parsed.unit ?? ''),
      };
      for (const key of SOURCE_TEXT_KEYS) {
        const raw = parsed[key];
        if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
          measurement[key] = String(raw);
        }
      }
      const findingSiteCode =
        readFindingSiteCode(parsed.findingSiteCode ?? parsed.FindingSiteCode) ??
        readFindingSiteCode(
          parsed.location && typeof parsed.location === 'object' && !Array.isArray(parsed.location)
            ? parsed.location.findingSiteCode ?? parsed.location.FindingSiteCode
            : undefined
        );
      if (findingSiteCode) {
        measurement.findingSiteCode = findingSiteCode;
      }
      const srGeometry = readSrGeometry(parsed.srGeometry);
      if (srGeometry) {
        measurement.srGeometry = srGeometry;
      }
      const location = strOptional(parsed.location);
      if (location) {
        measurement.location = location;
      }
      if (parsed.unlinked === true) {
        measurement.unlinked = true;
      }
      for (const key of IDENTITY_KEYS) {
        if (key in parsed) {
          (measurement as any)[key] = identityValue(key, parsed[key]);
        }
      }
      return measurement;
    }
  } catch {
    // not JSON: a plain measurement
  }
  return { name: String(text ?? ''), value: '', unit: '' };
}

/** The text to store for a measurement, or `null` when there is nothing worth storing. */
export function formatMeasurement(measurement: Measurement): string | null {
  const name = measurement.name.trim();
  const value = measurement.value.trim();
  const unit = measurement.unit.trim();
  if (!name && !value) {
    return null;
  }
  const stored: Record<string, unknown> = { name, value, unit };
  for (const key of SOURCE_TEXT_KEYS) {
    const raw = measurement[key];
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      stored[key] = key === 'seriesDescription' ? capSeriesDescription(String(raw)) : String(raw).trim();
    }
  }
  const location = capLocation(measurement.location?.trim() || measurementLocationText(measurement));
  if (location) {
    stored.location = location;
  }
  // Identity keys: all of them for a synced row (null when unknown), otherwise only the ones it has.
  for (const key of IDENTITY_KEYS) {
    if (stored.sourceUid !== undefined || measurement[key] !== undefined) {
      stored[key] = identityValue(key, measurement[key]);
    }
  }
  const findingSiteCode = readFindingSiteCode(measurement.findingSiteCode);
  if (findingSiteCode) {
    stored.findingSiteCode = findingSiteCode;
  }
  const srGeometry = readSrGeometry(measurement.srGeometry);
  if (srGeometry) {
    stored.srGeometry = srGeometry;
  }
  // Never write unlinked: a hand edit must not unlink the row from the viewer.
  return JSON.stringify(stored);
}

export function capSeriesDescription(text: string): string {
  return capChars(text, SERIES_DESCRIPTION_MAX);
}

/** The row came from the viewer and still follows it. */
export const isSyncedMeasurement = (measurement: Measurement): boolean => !!measurement.sourceUid && !measurement.unlinked;

/**
 * Visible location sent with name, value and unit, e.g. `series 3, image 45`.
 * Uses the series number, or the series description when there is no number, plus the image
 * number when present. Empty when the viewer has no readable location. Never includes a UID.
 */
export function measurementLocationText(measurement: Pick<Measurement, 'series' | 'seriesDescription' | 'instance'>): string {
  const parts: string[] = [];
  const series = strOptional(measurement.series);
  const description = measurement.seriesDescription ? capSeriesDescription(measurement.seriesDescription) : undefined;
  const instance = strOptional(measurement.instance);
  if (series) {
    parts.push(`series ${series}`);
  } else if (description) {
    parts.push(`series ${description}`);
  }
  if (instance) {
    parts.push(`image ${instance}`);
  }
  return capLocation(parts.join(', '));
}

export function capLocation(text: string): string {
  return capChars(text, LOCATION_MAX);
}

/** Collapse whitespace and cap by Unicode code points, so a surrogate pair is not split. */
export function capChars(text: string, max: number): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : clean;
}

const strOptional = (value: unknown): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = String(value).trim();
  return text === '' ? undefined : text;
};

/**
 * The read-only grey line under a row from the viewer, e.g. `CT · Series 3 "Axial Lung" · Image 112 · Chest`.
 * Empty for a row typed by hand. Never includes `sourceUid`.
 */
export function measurementContextLine(measurement: Measurement): string {
  if (!measurement.sourceUid) {
    return '';
  }
  const parts: string[] = [];
  if (measurement.modality) {
    parts.push(measurement.modality);
  }
  const series = [measurement.series ? `Series ${measurement.series}` : '', measurement.seriesDescription ? `"${measurement.seriesDescription}"` : '']
    .filter(Boolean)
    .join(' ');
  if (series) {
    parts.push(series);
  }
  if (measurement.instance) {
    parts.push(`Image ${measurement.instance}`);
  }
  // The body part falls back to the series description: do not show it twice.
  if (measurement.bodyPart && measurement.bodyPart !== measurement.seriesDescription) {
    parts.push(titleCase(measurement.bodyPart));
  }
  return parts.join(' · ');
}

function titleCase(text: string): string {
  // DICOM body parts are upper case (`CHEST`, `ABDOMEN_PELVIS`): show them as words.
  if (text !== text.toUpperCase()) {
    return text;
  }
  return text
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

/** A measurement as one line of text, e.g. `Liver span: 16.2 cm` or `RLL nodule: 23.4 mm (series 3, image 112)`. */
export function describeMeasurement(measurement: Measurement): string {
  const displayValue = formatMeasurementDisplayValue(measurement.value, measurement.unit, measurement.name);
  const amount = [displayValue, measurement.unit].filter(part => part.trim() !== '').join(' ');
  const core = [measurement.name, amount].filter(part => part.trim() !== '').join(': ');
  const location = measurement.location?.trim() || measurementLocationText(measurement);
  return location ? `${core} (${location})` : core;
}

/** What an item is called in a question or an answer: "finding", "image", ... ("item" when unknown). */
export function itemNoun(type: string | undefined): string {
  const group = [...LETTER_GROUPS, ...DRAFT_GROUPS].find(candidate => candidate.type === (type ? viewType(type) : type));
  return group ? group.addLabel.replace(/^Add /, '') : 'item';
}

/**
 * Item types Generate writes the letter from. Metadata-only items (StudyContext, ClinicalInfo,
 * PriorReport, KeyImage, ReportInstruction, ...) are inputs and do not count as dictated findings.
 */
const CLINICAL_ITEM_TYPES: ReadonlySet<string> = new Set([
  'finding',
  'impression',
  'recommendation',
  'summary',
  'measurement',
  'default',
]);

function itemTypeName(item: any): string {
  const type = item?.itemType;
  if (!type) {
    return 'Finding';
  }
  return typeof type === 'string' ? type : type.value || 'Finding';
}

/** True when Report data holds at least one non-empty clinical item. */
export function hasClinicalFindings(items: readonly unknown[] | null | undefined): boolean {
  return (Array.isArray(items) ? items : []).some((item: any) => {
    if (!item || !CLINICAL_ITEM_TYPES.has(itemTypeName(item).trim().toLowerCase())) {
      return false;
    }
    const text = String(item.itemText ?? item.text ?? '');
    return text.replace(/<[^>]*>/g, '').trim().length > 0;
  });
}
