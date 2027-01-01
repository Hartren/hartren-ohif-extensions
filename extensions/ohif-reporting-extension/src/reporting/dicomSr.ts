/**
 * Browser-side DICOM Structured Report (SR) parser for TID 1500 (Measurement Report)
 * and TID 2000 (Basic Text SR).
 *
 * Accepts either a raw DICOM Part 10 binary (.dcm ArrayBuffer / Uint8Array) or an
 * already-naturalised DICOM metadata object. Zero external binary dependencies;
 * raw files never leave the browser and no patient data is logged.
 */

import {
  findingComments,
  isSrComment,
  readSrEvidence,
  readSrMeasurementGeometry,
  writesFindingsAsComments,
  type SrEvidence,
  type SrGeometry,
} from "@hartren/reporting-ui";
import {
  buildPriorExamName,
  formatDicomSrPriorSummary,
  formatMeasurementDisplay,
  groupMeasurementCandidatesByLesion,
  serializePriorSummaryData,
  type DicomCodedConcept,
  type PriorStudyExamMetadata,
  type PriorSummary,
} from './measurementDisplay';
import type { ParseDicomSrOptions, PriorLesion, PriorLesionMeasurement } from '@hartren/reporting-ui';

export const DICOM_SR_MAX_BYTES = 10 * 1024 * 1024;
export const DICOM_SR_ACCEPT = ".dcm,application/dicom";
export const DICOM_SR_SOURCE = "DicomSr";
export const DICOM_SR_BADGE_LABEL = "From DICOM SR";

export const DICOM_SR_SOP_CLASS_UIDS: ReadonlySet<string> = new Set([
  "1.2.840.10008.5.1.4.1.1.88.11", // Basic Text SR
  "1.2.840.10008.5.1.4.1.1.88.22", // Enhanced SR
  "1.2.840.10008.5.1.4.1.1.88.33", // Comprehensive SR
  "1.2.840.10008.5.1.4.1.1.88.34", // Comprehensive 3D SR
]);

export const DICOM_SEG_SOP_CLASS_UID = "1.2.840.10008.5.1.4.1.1.66.4";

export type DicomSrTemplate = "TID1500" | "TID2000";

export type DicomSrErrorCode =
  | "too_large"
  | "not_dicom"
  | "not_sr"
  | "unsupported_template"
  | "empty_sr";

const ERROR_MESSAGES: Record<DicomSrErrorCode, string> = {
  too_large: "The DICOM SR file is too large. The limit is 10 MB.",
  not_dicom: "That file could not be read as a DICOM (.dcm) file.",
  not_sr: "That DICOM file is not a Structured Report (SR).",
  unsupported_template: "Only TID 1500 Measurement Reports and TID 2000 Basic Text SRs are supported.",
  empty_sr: "No measurements or report text were found in that DICOM SR.",
};

export class DicomSrError extends Error {
  readonly code: DicomSrErrorCode;

  constructor(code: DicomSrErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "DicomSrError";
    this.code = code;
  }
}

export interface DicomSrProvenance {
  modelName: string;
  modelVersion?: string;
  producer?: string;
  source: typeof DICOM_SR_SOURCE;
}

export interface DicomSrImageRef {
  studyInstanceUid?: string;
  seriesInstanceUid?: string;
  sopInstanceUid?: string;
  frame?: number;
}

export interface DicomSrSegGeometry {
  kind: "seg";
  seriesInstanceUid: string;
  sopInstanceUid?: string;
  segmentNumber?: number;
}

export interface DicomSrConceptCode {
  scheme: string;
  code: string;
  meaning?: string;
}

/** Structured coded concept of an anatomical Finding Site, read from the SR code sequence. */
export interface DicomSrFindingSiteCode {
  scheme: string;
  code: string;
  meaning?: string;
}

export interface DicomSrMeasurement {
  name: string;
  value: string;
  unit: string;
  unitCode?: DicomCodedConcept;
  conceptCode?: DicomSrConceptCode;
  findingSite?: string;
  findingSiteCode?: DicomSrFindingSiteCode;
  laterality?: string;
  lateralityCode?: DicomCodedConcept;
  trackingId?: string;
  trackingUid?: string;
  studyUid?: string;
  seriesUid?: string;
  sopUid?: string;
  frame?: number;
  segSeriesUid?: string;
  segSopUid?: string;
  segmentNumber?: number;
  modelName?: string;
  modelVersion?: string;
  producer?: string;
  srGeometry?: SrGeometry;
}

export interface DicomSrFinding {
  text: string;
  findingSite?: string;
  trackingId?: string;
  trackingUid?: string;
  studyUid?: string;
  seriesUid?: string;
  sopUid?: string;
  frame?: number;
  segSeriesUid?: string;
  segSopUid?: string;
  segmentNumber?: number;
  modelName?: string;
  modelVersion?: string;
  producer?: string;
}

export interface DicomSrSection {
  heading: string;
  lines: string[];
}

export interface ParsedDicomSr {
  template: DicomSrTemplate;
  sopClassUid?: string;
  sopInstanceUid?: string;
  studyInstanceUid?: string;
  seriesInstanceUid?: string;
  studyDate?: string;
  studyDescription?: string;
  seriesDescription?: string;
  documentTitle?: string;
  modelName?: string;
  modelVersion?: string;
  producer?: string;
  measurements: DicomSrMeasurement[];
  findings: DicomSrFinding[];
  sections: DicomSrSection[];
  examName?: string;
  examMetadata?: PriorStudyExamMetadata;
  priorLesions?: readonly PriorLesion[];
  priorText: string;
  priorSummary?: PriorSummary;
}

export interface DicomSrCandidateItem {
  itemType: "Measurement" | "Finding";
  itemText: string;
  source: typeof DICOM_SR_SOURCE;
  provenance?: DicomSrProvenance;
  review: { state: "pending" };
  tracking?: { trackingId?: string; trackingUniqueIdentifier?: string };
  image?: DicomSrImageRef;
  geometry?: DicomSrSegGeometry;
}

// ---- Low-level DICOM Part 10 / Dataset binary parser ----------------------------------------

type DicomDataset = Record<string, unknown>;

const TAG_NAMES: Readonly<Record<string, string>> = {
  "00020010": "TransferSyntaxUID",
  "00080016": "SOPClassUID",
  "00080018": "SOPInstanceUID",
  "00080020": "StudyDate",
  "00080060": "Modality",
  "00080070": "Manufacturer",
  "00080100": "CodeValue",
  "00080102": "CodingSchemeDesignator",
  "00080104": "CodeMeaning",
  "00081030": "StudyDescription",
  "0008103E": "SeriesDescription",
  "00081090": "ManufacturerModelName",
  "00081150": "ReferencedSOPClassUID",
  "00081155": "ReferencedSOPInstanceUID",
  "00081160": "ReferencedFrameNumber",
  "00081199": "ReferencedSOPSequence",
  "0020000D": "StudyInstanceUID",
  "00181020": "SoftwareVersions",
  "0018A001": "ContributingEquipmentSequence",
  "0020000E": "SeriesInstanceUID",
  "004008EA": "MeasurementUnitsCodeSequence",
  "0040A010": "RelationshipType",
  "0040A040": "ValueType",
  "0040A043": "ConceptNameCodeSequence",
  "0040A124": "UID",
  "0040A160": "TextValue",
  "0040A168": "ConceptCodeSequence",
  "0040A300": "MeasuredValueSequence",
  "0040A30A": "NumericValue",
  "0040A375": "CurrentRequestedProcedureEvidenceSequence",
  "0040A385": "PertinentOtherEvidenceSequence",
  "0040A504": "ContentTemplateSequence",
  "0040A730": "ContentSequence",
  "0040DB00": "TemplateIdentifier",
  "0062000B": "ReferencedSegmentNumber",
  "00700022": "GraphicData",
  "00700023": "GraphicType",
  "30060024": "ReferencedFrameOfReferenceUID",
};

/** Deepest SQ nesting read before a file is rejected, so crafted files cannot overflow the stack. */
const MAX_SQ_DEPTH = 64;

const KNOWN_SQ_TAGS: ReadonlySet<string> = new Set([
  "00081115", // ReferencedSeriesSequence
  "00081199",
  "0018A001", // ContributingEquipmentSequence
  "004008EA",
  "0040A043",
  "0040A168",
  "0040A300",
  "0040A375",
  "0040A385",
  "0040A504",
  "0040A730",
]);

const LONG_EXPLICIT_VRS: ReadonlySet<string> = new Set([
  "OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT", "SV", "UV",
]);

const BINARY_VRS: ReadonlySet<string> = new Set(["OB", "OD", "OF", "OL", "OW", "UN"]);

let cachedUtf8Decoder: TextDecoder | null | undefined;

function decodeUtf8(slice: Uint8Array): string {
  if (cachedUtf8Decoder === undefined) {
    cachedUtf8Decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : null;
  }
  if (cachedUtf8Decoder) {
    return cachedUtf8Decoder.decode(slice);
  }
  // Fallback for environments (e.g. jsdom) without global TextDecoder
  let out = "";
  for (let i = 0; i < slice.length; i += 1) {
    out += String.fromCharCode(slice[i]);
  }
  try {
    return decodeURIComponent(escape(out));
  } catch {
    return out;
  }
}

function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, "0");
}

function isAsciiVr(b0: number, b1: number): boolean {
  return b0 >= 0x41 && b0 <= 0x5a && b1 >= 0x41 && b1 <= 0x5a;
}

function decodeDicomString(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) {
    end -= 1;
  }
  return decodeUtf8(bytes.subarray(0, end)).trim();
}

interface ParseOptions {
  explicitVr: boolean;
  littleEndian: boolean;
}

function readUint16(view: DataView, offset: number, le: boolean): number {
  return view.getUint16(offset, le);
}

function readUint32(view: DataView, offset: number, le: boolean): number {
  return view.getUint32(offset, le);
}

function readDatasetElements(
  bytes: Uint8Array,
  view: DataView,
  startOffset: number,
  endOffset: number,
  opts: ParseOptions,
  stopAtItemDelim: boolean,
  maxGroup?: number,
  depth = 0,
): { dataset: DicomDataset; nextOffset: number } {
  if (depth > MAX_SQ_DEPTH) {
    throw new DicomSrError("not_dicom");
  }
  const dataset: DicomDataset = {};
  let offset = startOffset;

  while (offset + 8 <= endOffset) {
    const group = readUint16(view, offset, opts.littleEndian);
    const element = readUint16(view, offset + 2, opts.littleEndian);

    // Item / Sequence Delimitation Items (always group FFFE)
    if (group === 0xfffe) {
      if (element === 0xe00d) {
        // Item Delimitation Item
        offset += 8;
        if (stopAtItemDelim) {
          return { dataset, nextOffset: offset };
        }
        continue;
      }
      if (element === 0xe0dd) {
        // Sequence Delimitation Item
        offset += 8;
        return { dataset, nextOffset: offset };
      }
    }

    if (maxGroup !== undefined && group > maxGroup) {
      return { dataset, nextOffset: offset };
    }

    const tag = hex4(group) + hex4(element);
    offset += 4;

    let vr = "";
    let length = 0;

    if (opts.explicitVr) {
      const b0 = bytes[offset];
      const b1 = bytes[offset + 1];
      if (!isAsciiVr(b0, b1)) {
        // Fallback: unexpected non-ASCII VR; bail cleanly
        break;
      }
      vr = String.fromCharCode(b0, b1);
      if (LONG_EXPLICIT_VRS.has(vr)) {
        if (offset + 8 > endOffset) break;
        length = readUint32(view, offset + 4, opts.littleEndian);
        offset += 8;
      } else {
        length = readUint16(view, offset + 2, opts.littleEndian);
        offset += 4;
      }
    } else {
      length = readUint32(view, offset, opts.littleEndian);
      offset += 4;
      if (KNOWN_SQ_TAGS.has(tag) || length === 0xffffffff) {
        vr = "SQ";
      }
    }

    const isSequence = vr === "SQ" || (length === 0xffffffff && KNOWN_SQ_TAGS.has(tag));

    if (isSequence) {
      const seqEnd = length === 0xffffffff ? endOffset : Math.min(offset + length, endOffset);
      const items: DicomDataset[] = [];
      while (offset + 8 <= seqEnd) {
        const itemGroup = readUint16(view, offset, opts.littleEndian);
        const itemElem = readUint16(view, offset + 2, opts.littleEndian);
        const itemLen = readUint32(view, offset + 4, opts.littleEndian);
        offset += 8;

        if (itemGroup === 0xfffe && itemElem === 0xe0dd) {
          break;
        }
        if (itemGroup !== 0xfffe || itemElem !== 0xe000) {
          break;
        }

        if (itemLen === 0xffffffff) {
          const parsedItem = readDatasetElements(bytes, view, offset, seqEnd, opts, true, undefined, depth + 1);
          items.push(parsedItem.dataset);
          offset = parsedItem.nextOffset;
        } else {
          const itemEnd = Math.min(offset + itemLen, seqEnd);
          const parsedItem = readDatasetElements(bytes, view, offset, itemEnd, opts, false, undefined, depth + 1);
          items.push(parsedItem.dataset);
          offset = itemEnd;
        }
      }
      if (length !== 0xffffffff) {
        offset = seqEnd;
      }
      const key = TAG_NAMES[tag] ?? tag;
      dataset[key] = items;
      continue;
    }

    if (length === 0xffffffff) {
      // Skip undefined-length non-SQ value (e.g. encapsulated pixel data) until FFFE,E0DD
      while (offset + 8 <= endOffset) {
        const g = readUint16(view, offset, opts.littleEndian);
        const e = readUint16(view, offset + 2, opts.littleEndian);
        const l = readUint32(view, offset + 4, opts.littleEndian);
        offset += 8;
        if (g === 0xfffe && e === 0xe0dd) break;
        if (l !== 0xffffffff && offset + l <= endOffset) {
          offset += l;
        }
      }
      continue;
    }

    if (offset + length > endOffset) {
      break;
    }

    const key = TAG_NAMES[tag];
    if (key) {
      const slice = bytes.subarray(offset, offset + length);
      if (vr === "US" && length >= 2) {
        dataset[key] = view.getUint16(offset, opts.littleEndian);
      } else if (vr === "SS" && length >= 2) {
        dataset[key] = view.getInt16(offset, opts.littleEndian);
      } else if (vr === "UL" && length >= 4) {
        dataset[key] = view.getUint32(offset, opts.littleEndian);
      } else if (vr === "SL" && length >= 4) {
        dataset[key] = view.getInt32(offset, opts.littleEndian);
      } else if (tag === "00700022" && length >= 4) {
        // Graphic Data is a list of FL values; keep the whole list.
        const values: number[] = [];
        for (let i = 0; i + 4 <= length; i += 4) values.push(view.getFloat32(offset + i, opts.littleEndian));
        dataset[key] = values;
      } else if (vr === "FL" && length >= 4) {
        dataset[key] = view.getFloat32(offset, opts.littleEndian);
      } else if (vr === "FD" && length >= 8) {
        dataset[key] = view.getFloat64(offset, opts.littleEndian);
      } else if (!BINARY_VRS.has(vr)) {
        const decoded = decodeDicomString(slice);
        dataset[key] = decoded.includes("\\") ? decoded.split("\\").map((s) => s.trim()) : decoded;
      }
    }

    offset += length;
  }

  return { dataset, nextOffset: offset };
}

/**
 * Parses a raw DICOM Part 10 (.dcm) binary or raw DICOM dataset into a naturalised object.
 */
export function parseDicomBuffer(input: ArrayBuffer | Uint8Array): DicomDataset {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > DICOM_SR_MAX_BYTES) {
    throw new DicomSrError("too_large");
  }
  if (bytes.byteLength < 12) {
    throw new DicomSrError("not_dicom");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let hasPart10Header = false;

  if (
    bytes.byteLength >= 132 &&
    bytes[128] === 0x44 && // D
    bytes[129] === 0x49 && // I
    bytes[130] === 0x43 && // C
    bytes[131] === 0x4d // M
  ) {
    offset = 132;
    hasPart10Header = true;
  }

  let transferSyntaxUid = "1.2.840.10008.1.2.1"; // Explicit VR Little Endian default
  const merged: DicomDataset = {};

  if (hasPart10Header) {
    const meta = readDatasetElements(
      bytes,
      view,
      offset,
      bytes.byteLength,
      { explicitVr: true, littleEndian: true },
      false,
      0x0002,
    );
    Object.assign(merged, meta.dataset);
    offset = meta.nextOffset;
    if (typeof meta.dataset.TransferSyntaxUID === "string" && meta.dataset.TransferSyntaxUID) {
      transferSyntaxUid = meta.dataset.TransferSyntaxUID;
    }
  } else {
    // Check if raw dataset starts with valid group (0002 or 0008) in LE
    const firstGroup = readUint16(view, 0, true);
    if (firstGroup !== 0x0002 && firstGroup !== 0x0008) {
      throw new DicomSrError("not_dicom");
    }
    const maybeExplicit = isAsciiVr(bytes[4], bytes[5]);
    transferSyntaxUid = maybeExplicit ? "1.2.840.10008.1.2.1" : "1.2.840.10008.1.2";
  }

  const explicitVr = transferSyntaxUid !== "1.2.840.10008.1.2";
  const littleEndian = transferSyntaxUid !== "1.2.840.10008.1.2.2";

  const body = readDatasetElements(
    bytes,
    view,
    offset,
    bytes.byteLength,
    { explicitVr, littleEndian },
    false,
  );
  Object.assign(merged, body.dataset);

  if (Object.keys(merged).length === 0) {
    throw new DicomSrError("not_dicom");
  }

  return merged;
}

// ---- Naturalised DICOM JSON helpers ---------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getField(node: Record<string, unknown>, keyword: string, tag?: string): unknown {
  if (keyword in node) return node[keyword];
  if (tag && tag in node) {
    const raw = node[tag];
    if (isRecord(raw) && "Value" in raw) return raw.Value;
    return raw;
  }
  return undefined;
}

function firstString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const s = firstString(entry);
      if (s) return s;
    }
  }
  if (isRecord(value)) {
    if (typeof value.Alphabetic === "string") return value.Alphabetic.trim();
    if ("Value" in value) return firstString(value.Value);
  }
  return "";
}

function asSequence(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord);
  }
  if (isRecord(value)) {
    if (Array.isArray(value.Value)) {
      return value.Value.filter(isRecord);
    }
    return [value];
  }
  return [];
}

interface CodeItem {
  value: string;
  scheme: string;
  meaning: string;
}

function readCodeSequence(node: Record<string, unknown>, keyword: string, tag?: string): CodeItem | null {
  const seq = asSequence(getField(node, keyword, tag));
  if (seq.length === 0) return null;
  const first = seq[0];
  const value = firstString(getField(first, "CodeValue", "00080100"));
  const scheme = firstString(getField(first, "CodingSchemeDesignator", "00080102"));
  const meaning = firstString(getField(first, "CodeMeaning", "00080104"));
  if (!value && !meaning) return null;
  return { value, scheme, meaning };
}

function normalizeUnit(codeValue: string, codeMeaning: string): string {
  const raw = (codeValue || codeMeaning).trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (lower === "[hnsf'u]" || lower === "hu" || lower === "hounsfield unit") return "HU";
  if (lower === "mm" || lower === "millimeter" || lower === "millimeters") return "mm";
  if (lower === "cm" || lower === "centimeter" || lower === "centimeters") return "cm";
  if (lower === "mm2" || lower === "mm^2") return "mm2";
  if (lower === "cm2" || lower === "cm^2") return "cm2";
  if (lower === "mm3" || lower === "mm^3") return "mm3";
  if (lower === "cm3" || lower === "cm^3") return "cm3";
  if (lower === "ml" || lower === "milliliter") return "mL";
  if (lower === "%" || lower === "percent") return "%";
  if (lower === "1" || lower === "no units" || lower === "{ratio}") return "";
  return codeValue || codeMeaning;
}

function formatStudyDate(raw: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : raw.trim();
}

function parseFrameNumber(raw: unknown): number | undefined {
  const s = firstString(raw);
  if (!s) return undefined;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

interface ExtractedImageReference {
  sopClassUid?: string;
  sopUid?: string;
  frame?: number;
  segmentNumber?: number;
}

function extractImageReference(node: Record<string, unknown>): ExtractedImageReference {
  const refSeq = asSequence(getField(node, "ReferencedSOPSequence", "00081199"));
  if (refSeq.length > 0) {
    const first = refSeq[0];
    const sopClassUid = firstString(getField(first, "ReferencedSOPClassUID", "00081150")) || undefined;
    const sopUid = firstString(getField(first, "ReferencedSOPInstanceUID", "00081155")) || undefined;
    const frame = parseFrameNumber(getField(first, "ReferencedFrameNumber", "00081160"));
    const segmentNumber = parseFrameNumber(getField(first, "ReferencedSegmentNumber", "0062000B"));
    if (sopUid || frame !== undefined || segmentNumber !== undefined) {
      return { sopClassUid, sopUid, frame, segmentNumber };
    }
  }
  const children = asSequence(getField(node, "ContentSequence", "0040A730"));
  for (const child of children) {
    const childType = firstString(getField(child, "ValueType", "0040A040")).toUpperCase();
    if (childType === "IMAGE" || childType === "SCOORD" || childType === "SCOORD3D") {
      const ref = extractImageReference(child);
      if (ref.sopUid || ref.frame !== undefined || ref.segmentNumber !== undefined) return ref;
    }
  }
  return {};
}

function cleanSoftwareVersion(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const firstPart = trimmed.split(";")[0]?.trim() ?? "";
  return firstPart || trimmed;
}

function extractDocumentProvenance(dataset: Record<string, unknown>): {
  modelName?: string;
  modelVersion?: string;
  producer?: string;
} {
  const contrib = asSequence(getField(dataset, "ContributingEquipmentSequence", "0018A001"));
  for (const item of contrib) {
    const modelName = firstString(getField(item, "ManufacturerModelName", "00081090")) || undefined;
    const modelVersion = cleanSoftwareVersion(firstString(getField(item, "SoftwareVersions", "00181020")));
    const producer = firstString(getField(item, "Manufacturer", "00080070")) || undefined;
    if (modelName) {
      return {
        modelName,
        ...(modelVersion ? { modelVersion } : {}),
        ...(producer ? { producer } : {}),
      };
    }
  }
  const modelName = firstString(getField(dataset, "ManufacturerModelName", "00081090")) || undefined;
  const modelVersion = cleanSoftwareVersion(firstString(getField(dataset, "SoftwareVersions", "00181020")));
  const producer = firstString(getField(dataset, "Manufacturer", "00080070")) || undefined;
  return {
    ...(modelName ? { modelName } : {}),
    ...(modelVersion ? { modelVersion } : {}),
    ...(producer ? { producer } : {}),
  };
}

// ---- Template detection & content tree traversal --------------------------------------------

const TRACKING_ID_CODES = new Set(["112039"]);
const TRACKING_UID_CODES = new Set(["112040"]);
const FINDING_CODES = new Set(["121071", "121070"]);
const FINDING_SITE_CODES = new Set(["G-C0E3", "363698007", "RID5825"]);
const LATERALITY_CODES = new Set(["G-C171", "272741003"]);
const MEASUREMENT_GROUP_CODES = new Set(["125007"]);
const QUALITATIVE_CONTAINER_CODES = new Set(["C0034375", "126011"]);
const NARRATIVE_FINDING_CODES = new Set(["121071", "121073", "121077"]);
const ALGORITHM_NAME_CODES = new Set(["111001"]);
const ALGORITHM_VERSION_CODES = new Set(["111003"]);
const ALGORITHM_MANUFACTURER_CODES = new Set(["122405"]);
const SOURCE_SERIES_FOR_SEG_CODES = new Set(["121232"]);

function isCodeMatch(code: CodeItem | null, values: ReadonlySet<string>, meaningPattern?: RegExp): boolean {
  if (!code) return false;
  if (code.value && values.has(code.value)) return true;
  if (meaningPattern && code.meaning && meaningPattern.test(code.meaning)) return true;
  return false;
}

function hasNumContent(nodes: Record<string, unknown>[]): boolean {
  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    if (vt === "NUM") return true;
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    if (concept && (concept.value === "126010" || concept.value === "125007")) return true;
    const children = asSequence(getField(node, "ContentSequence", "0040A730"));
    if (children.length > 0 && hasNumContent(children)) return true;
  }
  return false;
}

function detectTemplate(dataset: Record<string, unknown>, contentSeq: Record<string, unknown>[]): DicomSrTemplate | null {
  const tplSeq = asSequence(getField(dataset, "ContentTemplateSequence", "0040A504"));
  for (const item of tplSeq) {
    const id = firstString(getField(item, "TemplateIdentifier", "0040DB00")).replace(/^TID\s*/i, "");
    if (id === "1500") return "TID1500";
    if (id === "2000") return "TID2000";
    if (id) return null; // Explicit unsupported template (e.g. 5000, 5200, 10001 RDSR)
  }
  if (hasNumContent(contentSeq)) return "TID1500";
  if (contentSeq.length > 0) return "TID2000";
  return null;
}

interface GroupContext {
  trackingId?: string;
  trackingUid?: string;
  finding?: string;
  findingSite?: string;
  findingSiteCode?: DicomSrFindingSiteCode;
  laterality?: string;
  lateralityCode?: DicomCodedConcept;
  sopUid?: string;
  frame?: number;
  segSeriesUid?: string;
  segSopUid?: string;
  /** (121232, DCM, "Source Series for Segmentation"): the source imaging (CT/PET/MR) series, not the SEG series. */
  sourceSeriesUid?: string;
  segmentNumber?: number;
  modelName?: string;
  modelVersion?: string;
  producer?: string;
  inQualitative?: boolean;
  inMeasurementGroup?: boolean;
  doc?: SrDocumentContext;
}

interface SrDocumentContext {
  evidence: Map<string, SrEvidence>;
  findingsAsComments: boolean;
}

function extractTid1500(
  nodes: Record<string, unknown>[],
  studyUid: string | undefined,
  seriesUid: string | undefined,
  measurements: DicomSrMeasurement[],
  findings: DicomSrFinding[],
  sections: DicomSrSection[],
  ctx: GroupContext = {},
): void {
  // First pass on sibling metadata within a Measurement Group or Container so NUM/TEXT children inherit it
  const localCtx: GroupContext = { ...ctx };
  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    if (vt === "TEXT" && isCodeMatch(concept, TRACKING_ID_CODES, /^tracking identifier$/i)) {
      localCtx.trackingId = firstString(getField(node, "TextValue", "0040A160")) || localCtx.trackingId;
    } else if (vt === "UIDREF" && isCodeMatch(concept, TRACKING_UID_CODES, /^tracking unique identifier$/i)) {
      localCtx.trackingUid = firstString(getField(node, "UID", "0040A124")) || localCtx.trackingUid;
    } else if (vt === "CODE" && isCodeMatch(concept, FINDING_CODES, /^finding$/i)) {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) localCtx.finding = codeVal.meaning;
    } else if (vt === "CODE" && isCodeMatch(concept, FINDING_SITE_CODES, /^finding site$/i)) {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) localCtx.findingSite = codeVal.meaning;
      // Keep the coded concept itself (scheme + code), not only its meaning text.
      if (codeVal?.value) {
        localCtx.findingSiteCode = {
          scheme: codeVal.scheme,
          code: codeVal.value,
          ...(codeVal.meaning ? { meaning: codeVal.meaning } : {}),
        };
      }
      // Check laterality nested under Finding Site
      const siteChildren = asSequence(getField(node, "ContentSequence", "0040A730"));
      for (const sc of siteChildren) {
        const scConcept = readCodeSequence(sc, "ConceptNameCodeSequence", "0040A043");
        if (isCodeMatch(scConcept, LATERALITY_CODES, /^laterality$/i)) {
          const lat = readCodeSequence(sc, "ConceptCodeSequence", "0040A168");
          if (lat?.meaning) localCtx.laterality = lat.meaning;
          if (lat?.value) {
            localCtx.lateralityCode = { scheme: lat.scheme, code: lat.value, ...(lat.meaning ? { meaning: lat.meaning } : {}) };
          }
        }
      }
    } else if (vt === "CODE" && isCodeMatch(concept, LATERALITY_CODES, /^laterality$/i)) {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) localCtx.laterality = codeVal.meaning;
      if (codeVal?.value) {
        localCtx.lateralityCode = { scheme: codeVal.scheme, code: codeVal.value, ...(codeVal.meaning ? { meaning: codeVal.meaning } : {}) };
      }
    } else if (vt === "TEXT" && isCodeMatch(concept, ALGORITHM_NAME_CODES, /^algorithm name$/i)) {
      const algName = firstString(getField(node, "TextValue", "0040A160"));
      if (algName) localCtx.modelName = algName;
    } else if (vt === "TEXT" && isCodeMatch(concept, ALGORITHM_VERSION_CODES, /^algorithm version$/i)) {
      const algVer = firstString(getField(node, "TextValue", "0040A160"));
      if (algVer) localCtx.modelVersion = algVer;
    } else if (vt === "TEXT" && isCodeMatch(concept, ALGORITHM_MANUFACTURER_CODES, /^algorithm manufacturer$/i)) {
      const algMfg = firstString(getField(node, "TextValue", "0040A160"));
      if (algMfg) localCtx.producer = algMfg;
    } else if (vt === "UIDREF" && isCodeMatch(concept, SOURCE_SERIES_FOR_SEG_CODES, /^source series for segmentation$/i)) {
      // 121232 names the imaging series the segmentation was derived from (CT/PET/MR), never the SEG series.
      // The SEG series itself is resolved later from the matched SEG display set (via ReferencedSOPInstanceUID).
      const srcSeriesUid = firstString(getField(node, "UID", "0040A124"));
      if (srcSeriesUid && !localCtx.sourceSeriesUid) localCtx.sourceSeriesUid = srcSeriesUid;
    } else if (vt === "IMAGE" || vt === "SCOORD" || vt === "SCOORD3D") {
      const ref = extractImageReference(node);
      const isSegRef = ref.sopClassUid === DICOM_SEG_SOP_CLASS_UID || ref.segmentNumber !== undefined;
      if (isSegRef) {
        if (ref.sopUid && !localCtx.segSopUid) localCtx.segSopUid = ref.sopUid;
        if (ref.segmentNumber !== undefined && localCtx.segmentNumber === undefined) localCtx.segmentNumber = ref.segmentNumber;
      } else {
        if (ref.sopUid && !localCtx.sopUid) localCtx.sopUid = ref.sopUid;
        if (ref.frame !== undefined && localCtx.frame === undefined) localCtx.frame = ref.frame;
      }
    }
  }

  const groupComments = localCtx.inMeasurementGroup && localCtx.doc?.findingsAsComments ? findingComments(nodes) : undefined;

  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    const children = asSequence(getField(node, "ContentSequence", "0040A730"));

    if (vt === "CONTAINER") {
      const isMeasGroup = isCodeMatch(concept, MEASUREMENT_GROUP_CODES, /^measurement group$/i);
      const isQualitative = isCodeMatch(concept, QUALITATIVE_CONTAINER_CODES, /^qualitative evaluations$/i);
      const nextCtx: GroupContext = isMeasGroup
        ? {
            inQualitative: false,
            inMeasurementGroup: true,
            doc: localCtx.doc,
            ...(localCtx.modelName ? { modelName: localCtx.modelName } : {}),
            ...(localCtx.modelVersion ? { modelVersion: localCtx.modelVersion } : {}),
            ...(localCtx.producer ? { producer: localCtx.producer } : {}),
          }
        : { ...localCtx, inQualitative: localCtx.inQualitative || isQualitative };
      if (children.length > 0) {
        extractTid1500(children, studyUid, seriesUid, measurements, findings, sections, nextCtx);
      }
      continue;
    }

    if (vt === "NUM") {
      const mvSeq = asSequence(getField(node, "MeasuredValueSequence", "0040A300"));
      const mv = mvSeq[0];
      const rawValue = mv ? firstString(getField(mv, "NumericValue", "0040A30A")) : "";
      const unitCode = mv ? readCodeSequence(mv, "MeasurementUnitsCodeSequence", "004008EA") : null;
      const unit = unitCode ? normalizeUnit(unitCode.value, unitCode.meaning) : "";
      const imgRef = extractImageReference(node);
      const isSegRef = imgRef.sopClassUid === DICOM_SEG_SOP_CLASS_UID || imgRef.segmentNumber !== undefined;
      const sopUid = isSegRef ? localCtx.sopUid : (imgRef.sopUid ?? localCtx.sopUid);
      const frame = isSegRef ? localCtx.frame : (imgRef.frame ?? localCtx.frame);
      const segSopUid = isSegRef ? (imgRef.sopUid ?? localCtx.segSopUid) : localCtx.segSopUid;
      const segmentNumber = isSegRef ? (imgRef.segmentNumber ?? localCtx.segmentNumber) : localCtx.segmentNumber;

      // Also check child concept modifiers for per-measurement Algorithm Name/Version
      let measModelName = localCtx.modelName;
      let measModelVersion = localCtx.modelVersion;
      let measProducer = localCtx.producer;
      for (const child of children) {
        const cvt = firstString(getField(child, "ValueType", "0040A040")).toUpperCase();
        if (cvt !== "TEXT") continue;
        const cConcept = readCodeSequence(child, "ConceptNameCodeSequence", "0040A043");
        const cText = firstString(getField(child, "TextValue", "0040A160"));
        if (!cText) continue;
        if (isCodeMatch(cConcept, ALGORITHM_NAME_CODES, /^algorithm name$/i)) measModelName = cText;
        else if (isCodeMatch(cConcept, ALGORITHM_VERSION_CODES, /^algorithm version$/i)) measModelVersion = cText;
        else if (isCodeMatch(cConcept, ALGORITHM_MANUFACTURER_CODES, /^algorithm manufacturer$/i)) measProducer = cText;
      }

      if (rawValue) {
        const plainName = (concept?.meaning || "").trim() || "Measurement";
        const conceptCode: DicomSrConceptCode | undefined =
          concept?.scheme && concept?.value
            ? {
                scheme: concept.scheme,
                code: concept.value,
                ...(concept.meaning ? { meaning: concept.meaning } : {}),
              }
            : undefined;
        const evidence = sopUid ? localCtx.doc?.evidence.get(sopUid) : undefined;
        const measStudyUid = evidence?.studyUid ?? studyUid;
        const measSeriesUid = evidence?.seriesUid || seriesUid || localCtx.sourceSeriesUid;
        // Geometry is kept only when the series is known from the evidence sequence.
        const srGeometry = evidence || (!sopUid && !segSopUid)
          ? readSrMeasurementGeometry(node, localCtx.inMeasurementGroup ? nodes : [], sopUid)
          : undefined;
        const structuredUnitCode: DicomCodedConcept | undefined =
          unitCode && unitCode.scheme && unitCode.value
            ? { scheme: unitCode.scheme, code: unitCode.value, ...(unitCode.meaning ? { meaning: unitCode.meaning } : {}) }
            : undefined;
        measurements.push({
          name: plainName,
          value: rawValue,
          unit,
          ...(structuredUnitCode ? { unitCode: structuredUnitCode } : {}),
          ...(conceptCode ? { conceptCode } : {}),
          ...(localCtx.findingSite ? { findingSite: localCtx.findingSite } : {}),
          ...(localCtx.findingSiteCode ? { findingSiteCode: localCtx.findingSiteCode } : {}),
          ...(localCtx.laterality ? { laterality: localCtx.laterality } : {}),
          ...(localCtx.lateralityCode ? { lateralityCode: localCtx.lateralityCode } : {}),
          ...(localCtx.trackingId ? { trackingId: localCtx.trackingId } : {}),
          ...(localCtx.trackingUid ? { trackingUid: localCtx.trackingUid } : {}),
          ...(measStudyUid ? { studyUid: measStudyUid } : {}),
          ...(measSeriesUid ? { seriesUid: measSeriesUid } : {}),
          ...(sopUid ? { sopUid } : {}),
          ...(frame !== undefined ? { frame } : {}),
          ...(srGeometry ? { srGeometry } : {}),
          ...(localCtx.segSeriesUid ? { segSeriesUid: localCtx.segSeriesUid } : {}),
          ...(segSopUid ? { segSopUid } : {}),
          ...(segmentNumber !== undefined ? { segmentNumber } : {}),
          ...(measModelName ? { modelName: measModelName } : {}),
          ...(measModelVersion ? { modelVersion: measModelVersion } : {}),
          ...(measProducer ? { producer: measProducer } : {}),
        });
      }
      continue;
    }

    if (vt === "TEXT") {
      if (
        isCodeMatch(concept, TRACKING_ID_CODES, /^tracking identifier$/i) ||
        isCodeMatch(concept, ALGORITHM_NAME_CODES, /^algorithm name$/i) ||
        isCodeMatch(concept, ALGORITHM_VERSION_CODES, /^algorithm version$/i) ||
        isCodeMatch(concept, ALGORITHM_MANUFACTURER_CODES, /^algorithm manufacturer$/i)
      ) {
        continue;
      }
      const text = firstString(getField(node, "TextValue", "0040A160"));
      if (!text) continue;
      const isFindingComment = !!groupComments?.has(node) ||
        (!!localCtx.inQualitative && !!localCtx.doc?.findingsAsComments && isSrComment(node));
      const isNarrative = isFindingComment || isCodeMatch(concept, NARRATIVE_FINDING_CODES, /finding|impression|conclusion/i);
      if (localCtx.inQualitative || isNarrative) {
        const findingEvidence = localCtx.sopUid ? localCtx.doc?.evidence.get(localCtx.sopUid) : undefined;
        const heading = isFindingComment ? "Finding" : concept?.meaning || "Finding";
        const formatted =
          localCtx.findingSite && !text.toLowerCase().includes(localCtx.findingSite.toLowerCase())
            ? `${localCtx.findingSite}: ${text}`
            : text;
        findings.push({
          text: formatted,
          ...(localCtx.findingSite ? { findingSite: localCtx.findingSite } : {}),
          ...(localCtx.trackingId ? { trackingId: localCtx.trackingId } : {}),
          ...(localCtx.trackingUid ? { trackingUid: localCtx.trackingUid } : {}),
          ...(studyUid ? { studyUid: findingEvidence?.studyUid ?? studyUid } : {}),
          ...(findingEvidence || localCtx.sourceSeriesUid ? { seriesUid: findingEvidence?.seriesUid ?? localCtx.sourceSeriesUid } : {}),
          ...(localCtx.sopUid ? { sopUid: localCtx.sopUid } : {}),
          ...(localCtx.frame !== undefined ? { frame: localCtx.frame } : {}),
          ...(localCtx.segSeriesUid ? { segSeriesUid: localCtx.segSeriesUid } : {}),
          ...(localCtx.segSopUid ? { segSopUid: localCtx.segSopUid } : {}),
          ...(localCtx.segmentNumber !== undefined ? { segmentNumber: localCtx.segmentNumber } : {}),
          ...(localCtx.modelName ? { modelName: localCtx.modelName } : {}),
          ...(localCtx.modelVersion ? { modelVersion: localCtx.modelVersion } : {}),
          ...(localCtx.producer ? { producer: localCtx.producer } : {}),
        });
        sections.push({ heading, lines: [formatted] });
      }
      continue;
    }

    if (vt === "CODE" && localCtx.inQualitative) {
      if (isCodeMatch(concept, FINDING_SITE_CODES) || isCodeMatch(concept, LATERALITY_CODES)) continue;
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) {
        const label = concept?.meaning ? `${concept.meaning}: ${codeVal.meaning}` : codeVal.meaning;
        findings.push({
          text: label,
          ...(localCtx.findingSite ? { findingSite: localCtx.findingSite } : {}),
          ...(localCtx.trackingId ? { trackingId: localCtx.trackingId } : {}),
        });
        sections.push({ heading: "Qualitative Evaluations", lines: [label] });
      }
    }
  }
}

function extractTid2000(nodes: Record<string, unknown>[], sections: DicomSrSection[], currentHeading = "Report"): void {
  const bucketLines: string[] = [];

  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    const children = asSequence(getField(node, "ContentSequence", "0040A730"));

    if (vt === "CONTAINER") {
      const heading = concept?.meaning || currentHeading;
      if (children.length > 0) {
        extractTid2000(children, sections, heading);
      }
      continue;
    }

    if (vt === "TEXT") {
      const text = firstString(getField(node, "TextValue", "0040A160"));
      if (text) {
        const label = concept?.meaning;
        const line =
          label && label.toLowerCase() !== currentHeading.toLowerCase() && !/^text$/i.test(label)
            ? `${label}: ${text}`
            : text;
        bucketLines.push(line);
      }
    } else if (vt === "CODE") {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) {
        const label = concept?.meaning;
        bucketLines.push(label ? `${label}: ${codeVal.meaning}` : codeVal.meaning);
      }
    }

    if (children.length > 0) {
      extractTid2000(children, sections, concept?.meaning || currentHeading);
    }
  }

  if (bucketLines.length > 0) {
    const existing = sections.find((s) => s.heading.toLowerCase() === currentHeading.toLowerCase());
    if (existing) {
      existing.lines.push(...bucketLines);
    } else {
      sections.push({ heading: currentHeading, lines: bucketLines });
    }
  }
}


export function normalizeDicomSrPriorText(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

export function extractPriorLesionsFromDicomSr(
  parsed: Pick<ParsedDicomSr, "studyDate" | "studyInstanceUid" | "measurements">,
): PriorLesion[] {
  const grouped = groupMeasurementCandidatesByLesion(parsed.measurements, (m) => ({
    trackingUid: m.trackingUid,
    trackingId: m.trackingId,
    findingSite: m.findingSite || m.findingSiteCode?.meaning,
    findingSiteCode: m.findingSiteCode,
    laterality: m.laterality || m.lateralityCode?.meaning,
    lateralityCode: m.lateralityCode,
  }));

  const lesions: PriorLesion[] = [];
  for (const entry of grouped) {
    const items = entry.kind === "lesion" ? entry.items : [entry.item];
    const first = items[0];
    const measurements: PriorLesionMeasurement[] = [];
    for (const m of items) {
      const numeric = Number(m.value);
      if (!Number.isFinite(numeric)) continue;
      measurements.push({
        name: m.name,
        value: numeric,
        rawValue: m.value,
        unit: m.unit,
        ...(m.unitCode ? { unitCode: m.unitCode } : {}),
        ...(m.conceptCode ? { conceptCode: m.conceptCode } : {}),
      });
    }
    if (measurements.length === 0) continue;
    const locationParts = [first.laterality, first.findingSite].filter(Boolean);
    lesions.push({
      ...(entry.kind === "lesion" && entry.trackingId ? { trackingId: entry.trackingId } : first.trackingId ? { trackingId: first.trackingId } : {}),
      ...(entry.kind === "lesion" && entry.trackingUid ? { trackingUid: entry.trackingUid } : first.trackingUid ? { trackingUid: first.trackingUid } : {}),
      ...(first.laterality ? { laterality: first.laterality } : {}),
      ...(first.lateralityCode ? { lateralityCode: first.lateralityCode } : {}),
      ...(first.findingSite ? { findingSite: first.findingSite } : {}),
      ...(first.findingSiteCode ? { findingSiteCode: first.findingSiteCode } : {}),
      ...(locationParts.length > 0 ? { location: locationParts.join(" ") } : {}),
      ...(parsed.studyDate ? { studyDate: parsed.studyDate } : {}),
      ...(first.studyUid || parsed.studyInstanceUid ? { studyInstanceUid: first.studyUid || parsed.studyInstanceUid } : {}),
      ...(first.seriesUid ? { seriesInstanceUid: first.seriesUid } : {}),
      ...(first.sopUid ? { sopInstanceUid: first.sopUid } : {}),
      ...(first.frame !== undefined ? { frame: first.frame } : {}),
      measurements,
    });
  }
  return lesions;
}

/**
 * Resolves a prior study's own image modalities and radiopharmaceutical code from loaded display sets,
 * strictly scoped to parsed.studyInstanceUid (never reading another study's display sets).
 */
export function resolvePriorStudyExamMetadata(
  parsed: ParsedDicomSr,
  displaySets: readonly Record<string, unknown>[],
): ParsedDicomSr {
  if (!parsed.studyInstanceUid || !Array.isArray(displaySets) || displaySets.length === 0) {
    return parsed;
  }
  const modalities: string[] = [...(parsed.examMetadata?.modalities ?? [])];
  let radioCode: DicomCodedConcept | undefined = parsed.examMetadata?.radiopharmaceuticalCode ?? undefined;

  for (const ds of displaySets) {
    const dsStudy = firstString(ds.StudyInstanceUID ?? (isRecord(ds.instance) ? ds.instance.StudyInstanceUID : undefined));
    if (!dsStudy || dsStudy !== parsed.studyInstanceUid) continue;
    const mod = firstString(ds.Modality ?? (isRecord(ds.instance) ? ds.instance.Modality : undefined));
    if (mod) modalities.push(mod);
    if (!radioCode && isRecord(ds.instance)) {
      const seq = asSequence(getField(ds.instance, "RadiopharmaceuticalInformationSequence", "00540016"));
      for (const item of seq) {
        const code = readCodeSequence(item, "RadiopharmaceuticalCodeSequence", "00540304");
        if (code?.value) {
          radioCode = { scheme: code.scheme, code: code.value, ...(code.meaning ? { meaning: code.meaning } : {}) };
          break;
        }
      }
    }
  }

  const rawMeta: PriorStudyExamMetadata = {
    ...(modalities.length > 0 ? { modalities } : {}),
    ...(radioCode ? { radiopharmaceuticalCode: radioCode } : {}),
    ...(parsed.studyDescription ? { studyDescription: parsed.studyDescription } : {}),
  };
  const examName = buildPriorExamName(rawMeta);
  if (!examName && !radioCode && modalities.length === 0) return parsed;
  const examMetadata: PriorStudyExamMetadata = { ...rawMeta, ...(examName ? { examName } : {}) };
  const updated: ParsedDicomSr = {
    ...parsed,
    ...(examName ? { examName } : {}),
    examMetadata,
  };
  const priorSummary = formatDicomSrPriorSummary(updated) ?? undefined;
  return {
    ...updated,
    ...(priorSummary ? { priorSummary } : {}),
    priorText: formatDicomSrPriorText(updated),
  };
}

export function formatDicomSrPriorText(parsed: Omit<ParsedDicomSr, "priorText">, maxChars = 200000): string {
  const lines: string[] = [];
  const label = parsed.template === "TID1500" ? "TID 1500 Measurement Report" : "TID 2000 Basic Text SR";
  lines.push(`DICOM SR Prior (${label})`);
  if (parsed.examName) lines.push(`Exam: ${parsed.examName}`);
  if (parsed.studyDate) lines.push(`Study Date: ${parsed.studyDate}`);
  const summary = formatDicomSrPriorSummary(parsed);
  if (summary) {
    lines.push("Summary: " + summary.text);
    lines.push("Summary data: " + serializePriorSummaryData(summary));
  }
  if (parsed.documentTitle) lines.push(`Title: ${parsed.documentTitle}`);

  if (parsed.measurements.length > 0) {
    lines.push("", "Measurements:");
    for (const m of parsed.measurements) {
      const disp = formatMeasurementDisplay(m.value, m.unit, m.name, m.unitCode);
      const qty = disp.formatted || (m.unit ? `${m.value} ${m.unit}` : m.value);
      const meta: string[] = [];
      const siteParts = [m.laterality, m.findingSite].filter(Boolean).join(" ");
      if (siteParts && !m.name.toLowerCase().includes(siteParts.toLowerCase())) {
        meta.push(siteParts);
      }
      if (m.trackingId) meta.push(`ID: ${m.trackingId}`);
      const suffix = meta.length > 0 ? ` (${meta.join(", ")})` : "";
      lines.push(`- ${m.name}: ${qty}${suffix}`);
    }
  }

  if (parsed.template === "TID1500" && parsed.findings.length > 0) {
    lines.push("", "Findings:");
    for (const f of parsed.findings) {
      lines.push(`- ${f.text}`);
    }
  } else if (parsed.sections.length > 0) {
    for (const sec of parsed.sections) {
      lines.push("", `${sec.heading}:`);
      for (const line of sec.lines) {
        lines.push(line);
      }
    }
  }

  const full = lines.join("\n").trim();
  return full.length > maxChars ? full.slice(0, maxChars).trimEnd() : full;
}

/**
 * Parses a naturalised DICOM SR dataset object (e.g. from parseDicomBuffer or OHIF metadata).
 */
function readDatasetModalities(input: Record<string, unknown>): string[] {
  const raw = getField(input, "ModalitiesInStudy", "00080061");
  const out: string[] = [];
  if (Array.isArray(raw)) {
    for (const v of raw) {
      const s = firstString(v);
      if (s) out.push(...s.split("\\").map((p) => p.trim()).filter(Boolean));
    }
  } else {
    const s = firstString(raw);
    if (s) out.push(...s.split("\\").map((p) => p.trim()).filter(Boolean));
  }
  return out;
}

function readDatasetRadiopharmaceutical(input: Record<string, unknown>): DicomCodedConcept | undefined {
  const seq = asSequence(getField(input, "RadiopharmaceuticalInformationSequence", "00540016"));
  for (const item of seq) {
    const code = readCodeSequence(item, "RadiopharmaceuticalCodeSequence", "00540304");
    if (code?.value) {
      return { scheme: code.scheme, code: code.value, ...(code.meaning ? { meaning: code.meaning } : {}) };
    }
  }
  return undefined;
}

export function parseDicomSrDataset(input: unknown, options?: ParseDicomSrOptions): ParsedDicomSr {
  if (!isRecord(input)) {
    throw new DicomSrError("not_dicom");
  }

  const sopClassUid = firstString(getField(input, "SOPClassUID", "00080016")) || undefined;
  const modality = firstString(getField(input, "Modality", "00080060")).toUpperCase();
  const contentSeq = asSequence(getField(input, "ContentSequence", "0040A730"));

  const isSr =
    (sopClassUid !== undefined && DICOM_SR_SOP_CLASS_UIDS.has(sopClassUid)) ||
    modality === "SR" ||
    contentSeq.length > 0;

  if (!isSr) {
    throw new DicomSrError("not_sr");
  }

  const template = detectTemplate(input, contentSeq);
  if (!template) {
    throw new DicomSrError("unsupported_template");
  }

  const sopInstanceUid = firstString(getField(input, "SOPInstanceUID", "00080018")) || undefined;
  const studyInstanceUid = firstString(getField(input, "StudyInstanceUID", "0020000D")) || undefined;
  const seriesInstanceUid = firstString(getField(input, "SeriesInstanceUID", "0020000E")) || undefined;
  const rawDate = firstString(getField(input, "StudyDate", "00080020"));
  const studyDate = rawDate ? formatStudyDate(rawDate) : undefined;
  const studyDescription = firstString(getField(input, "StudyDescription", "00081030")) || undefined;
  const seriesDescription = firstString(getField(input, "SeriesDescription", "0008103E")) || undefined;
  const titleCode = readCodeSequence(input, "ConceptNameCodeSequence", "0040A043");
  const documentTitle = titleCode?.meaning || undefined;
  const docProv = extractDocumentProvenance(input);

  const measurements: DicomSrMeasurement[] = [];
  const findings: DicomSrFinding[] = [];
  const sections: DicomSrSection[] = [];

  if (template === "TID1500") {
    extractTid1500(contentSeq, studyInstanceUid, undefined, measurements, findings, sections, {
      doc: { evidence: readSrEvidence(input), findingsAsComments: writesFindingsAsComments(contentSeq) },
      ...(docProv.modelName ? { modelName: docProv.modelName } : {}),
      ...(docProv.modelVersion ? { modelVersion: docProv.modelVersion } : {}),
      ...(docProv.producer ? { producer: docProv.producer } : {}),
    });
  } else {
    extractTid2000(contentSeq, sections, documentTitle || "Report");
  }

  if (measurements.length === 0 && findings.length === 0 && sections.length === 0) {
    throw new DicomSrError("empty_sr");
  }

  const resolvedModelName =
    measurements.find((m) => m.modelName)?.modelName ??
    findings.find((f) => f.modelName)?.modelName ??
    docProv.modelName;
  const resolvedModelVersion =
    measurements.find((m) => m.modelVersion)?.modelVersion ??
    findings.find((f) => f.modelVersion)?.modelVersion ??
    docProv.modelVersion;
  const resolvedProducer =
    measurements.find((m) => m.producer)?.producer ??
    findings.find((f) => f.producer)?.producer ??
    docProv.producer;

  const base: Omit<ParsedDicomSr, "priorText" | "priorSummary"> = {
    template,
    ...(sopClassUid ? { sopClassUid } : {}),
    ...(sopInstanceUid ? { sopInstanceUid } : {}),
    ...(studyInstanceUid ? { studyInstanceUid } : {}),
    ...(seriesInstanceUid ? { seriesInstanceUid } : {}),
    ...(studyDate ? { studyDate } : {}),
    ...(studyDescription ? { studyDescription } : {}),
    ...(seriesDescription ? { seriesDescription } : {}),
    ...(documentTitle ? { documentTitle } : {}),
    ...(resolvedModelName ? { modelName: resolvedModelName } : {}),
    ...(resolvedModelVersion ? { modelVersion: resolvedModelVersion } : {}),
    ...(resolvedProducer ? { producer: resolvedProducer } : {}),
    measurements,
    findings,
    sections,
  };

  const datasetModalities = readDatasetModalities(input);
  const hostModalities = options?.priorStudyContext?.modalities ?? [];
  const mergedModalities = [...datasetModalities, ...hostModalities];
  const radiopharmaceuticalCode =
    options?.priorStudyContext?.radiopharmaceuticalCode ?? readDatasetRadiopharmaceutical(input);
  const radiopharmaceuticalName = options?.priorStudyContext?.radiopharmaceuticalName ?? undefined;
  const rawExamMeta: PriorStudyExamMetadata = {
    ...(mergedModalities.length > 0 ? { modalities: mergedModalities } : {}),
    ...(radiopharmaceuticalCode ? { radiopharmaceuticalCode } : {}),
    ...(radiopharmaceuticalName ? { radiopharmaceuticalName } : {}),
    ...(studyDescription ? { studyDescription } : {}),
  };
  const examName = buildPriorExamName(rawExamMeta);
  const examMetadata: PriorStudyExamMetadata | undefined =
    examName || mergedModalities.length > 0 || radiopharmaceuticalCode || studyDescription
      ? { ...rawExamMeta, ...(examName ? { examName } : {}) }
      : undefined;
  const enrichedBase = {
    ...base,
    ...(examName ? { examName } : {}),
    ...(examMetadata ? { examMetadata } : {}),
  };
  const priorLesions = template === "TID1500" ? extractPriorLesionsFromDicomSr(enrichedBase) : [];
  const priorSummary = formatDicomSrPriorSummary(enrichedBase) ?? undefined;
  return {
    ...enrichedBase,
    ...(priorLesions.length > 0 ? { priorLesions } : {}),
    priorText: formatDicomSrPriorText(enrichedBase),
    ...(priorSummary ? { priorSummary } : {}),
  };
}

/**
 * Parses a raw .dcm binary buffer into a ParsedDicomSr.
 */
export function parseDicomSrBuffer(input: ArrayBuffer | Uint8Array, options?: ParseDicomSrOptions): ParsedDicomSr {
  return parseDicomSrDataset(parseDicomBuffer(input), options);
}

/**
 * Parses a browser File (.dcm) into a ParsedDicomSr.
 */
export async function parseDicomSrFile(file: File, options?: ParseDicomSrOptions): Promise<ParsedDicomSr> {
  if (file.size > DICOM_SR_MAX_BYTES) {
    throw new DicomSrError("too_large");
  }
  const buffer = await file.arrayBuffer();
  return parseDicomSrBuffer(buffer, options);
}

/**
 * True when an item is an unverified candidate imported from a DICOM SR.
 */
export function isDicomSrItem(item: { source?: string | null; Source?: string | null } | null | undefined): boolean {
  const source = String(item?.source ?? item?.Source ?? "").trim().toLowerCase();
  return source === DICOM_SR_SOURCE.toLowerCase();
}

/**
 * Builds Report Data candidate items (Measurements + qualitative Findings) from a parsed TID 1500 SR.
 */
function buildProvenance(
  item: { modelName?: string; modelVersion?: string; producer?: string },
  parsed: ParsedDicomSr,
): DicomSrProvenance | undefined {
  const modelName = item.modelName ?? parsed.modelName;
  if (!modelName) return undefined;
  const modelVersion = item.modelVersion ?? parsed.modelVersion;
  const producer = item.producer ?? parsed.producer;
  return {
    modelName,
    ...(modelVersion ? { modelVersion } : {}),
    ...(producer ? { producer } : {}),
    source: DICOM_SR_SOURCE,
  };
}

function buildImageRef(item: {
  studyUid?: string;
  seriesUid?: string;
  sopUid?: string;
  frame?: number;
}): DicomSrImageRef | undefined {
  if (!item.seriesUid && !item.sopUid) return undefined;
  return {
    ...(item.studyUid ? { studyInstanceUid: item.studyUid } : {}),
    ...(item.seriesUid ? { seriesInstanceUid: item.seriesUid } : {}),
    ...(item.sopUid ? { sopInstanceUid: item.sopUid } : {}),
    ...(item.frame !== undefined ? { frame: item.frame } : {}),
  };
}

function buildSegGeometry(item: {
  segSeriesUid?: string;
  segSopUid?: string;
  segmentNumber?: number;
}): DicomSrSegGeometry | undefined {
  if (!item.segSeriesUid) return undefined;
  return {
    kind: "seg",
    seriesInstanceUid: item.segSeriesUid,
    ...(item.segSopUid ? { sopInstanceUid: item.segSopUid } : {}),
    ...(item.segmentNumber !== undefined ? { segmentNumber: item.segmentNumber } : {}),
  };
}

export function buildDicomSrReportItems(parsed: ParsedDicomSr): DicomSrCandidateItem[] {
  const items: DicomSrCandidateItem[] = [];

  for (const m of parsed.measurements) {
    const locationParts = [m.laterality, m.findingSite].filter(Boolean);
    const payload: Record<string, unknown> = {
      name: m.name,
      value: m.value,
      unit: m.unit,
      ...(m.conceptCode ? { conceptCode: m.conceptCode } : {}),
      ...(locationParts.length > 0 ? { location: locationParts.join(" ") } : {}),
      ...(m.unitCode ? { unitCode: m.unitCode } : {}),
      ...(m.findingSite ? { findingSite: m.findingSite } : {}),
      ...(m.findingSiteCode ? { findingSiteCode: m.findingSiteCode } : {}),
      ...(m.laterality ? { laterality: m.laterality } : {}),
      ...(m.lateralityCode ? { lateralityCode: m.lateralityCode } : {}),
      ...(m.studyUid ? { studyUid: m.studyUid } : {}),
      ...(m.seriesUid ? { seriesUid: m.seriesUid } : {}),
      ...(m.sopUid ? { sopUid: m.sopUid } : {}),
      ...(m.frame !== undefined ? { frame: m.frame } : {}),
      ...(m.trackingId ? { trackingId: m.trackingId } : {}),
      ...(m.trackingUid ? { trackingUid: m.trackingUid } : {}),
      ...(m.srGeometry ? { srGeometry: m.srGeometry } : {}),
      ...(parsed.sopInstanceUid ? { srSopInstanceUid: parsed.sopInstanceUid } : {}),
    };
    const provenance = buildProvenance(m, parsed);
    const image = buildImageRef(m);
    const geometry = buildSegGeometry(m);
    const tracking =
      m.trackingId || m.trackingUid
        ? {
            ...(m.trackingId ? { trackingId: m.trackingId } : {}),
            ...(m.trackingUid ? { trackingUniqueIdentifier: m.trackingUid } : {}),
          }
        : undefined;
    items.push({
      itemType: "Measurement",
      itemText: JSON.stringify(payload),
      source: DICOM_SR_SOURCE,
      review: { state: "pending" },
      ...(provenance ? { provenance } : {}),
      ...(tracking ? { tracking } : {}),
      ...(image ? { image } : {}),
      ...(geometry ? { geometry } : {}),
    });
  }

  for (const f of parsed.findings) {
    const text = f.text.trim();
    if (!text) continue;
    const provenance = buildProvenance(f, parsed);
    const image = buildImageRef(f);
    const geometry = buildSegGeometry(f);
    const tracking =
      f.trackingId || f.trackingUid
        ? {
            ...(f.trackingId ? { trackingId: f.trackingId } : {}),
            ...(f.trackingUid ? { trackingUniqueIdentifier: f.trackingUid } : {}),
          }
        : undefined;
    items.push({
      itemType: "Finding",
      itemText: text,
      source: DICOM_SR_SOURCE,
      review: { state: "pending" },
      ...(provenance ? { provenance } : {}),
      ...(tracking ? { tracking } : {}),
      ...(image ? { image } : {}),
      ...(geometry ? { geometry } : {}),
    });
  }

  return items;
}

/**
 * Filters out candidates that already exist in the report so re-importing never duplicates
 * or overwrites radiologist edits.
 */
export function filterNewDicomSrItems(
  candidates: readonly DicomSrCandidateItem[],
  existingItems: readonly { itemType?: string; ItemType?: string; itemText?: string; ItemText?: string }[],
): DicomSrCandidateItem[] {
  const existingKeys = new Set<string>();
  for (const item of existingItems) {
    const type = String(item.itemType ?? item.ItemType ?? "");
    const text = String(item.itemText ?? item.ItemText ?? "").trim();
    if (type === "Measurement") {
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (typeof parsed.trackingUid === "string" && parsed.trackingUid) {
          existingKeys.add(`M:uid:${parsed.trackingUid}:${String(parsed.name ?? "")}`);
        }
        existingKeys.add(`M:${String(parsed.name ?? "").toLowerCase()}|${String(parsed.value ?? "")}|${String(parsed.unit ?? "").toLowerCase()}`);
      } catch {
        existingKeys.add(`M:raw:${text.toLowerCase()}`);
      }
    } else if (type === "Finding") {
      existingKeys.add(`F:${text.toLowerCase()}`);
    }
  }

  return candidates.filter((c) => {
    if (c.itemType === "Measurement") {
      try {
        const parsed = JSON.parse(c.itemText) as Record<string, unknown>;
        if (typeof parsed.trackingUid === "string" && parsed.trackingUid) {
          if (existingKeys.has(`M:uid:${parsed.trackingUid}:${String(parsed.name ?? "")}`)) return false;
        }
        const key = `M:${String(parsed.name ?? "").toLowerCase()}|${String(parsed.value ?? "")}|${String(parsed.unit ?? "").toLowerCase()}`;
        if (existingKeys.has(key)) return false;
        existingKeys.add(key);
        return true;
      } catch {
        return true;
      }
    }
    const key = `F:${c.itemText.trim().toLowerCase()}`;
    if (existingKeys.has(key)) return false;
    existingKeys.add(key);
    return true;
  });
}

// ---- OHIF displaySet auto-detection ---------------------------------------------------------

interface ResolvedSegFrame {
  sopUid: string;
  frame?: number;
}

interface SegIndexEntry {
  segSeriesUid?: string;
  segSopUid?: string;
  framesBySegment: Map<number, ResolvedSegFrame[]>;
  allFrames: ResolvedSegFrame[];
}

function readDerivationSource(fg: Record<string, unknown>): ResolvedSegFrame | null {
  const derivSeq = asSequence(getField(fg, "DerivationImageSequence", "00089124"));
  for (const d of derivSeq) {
    const srcSeq = asSequence(getField(d, "SourceImageSequence", "00082112"));
    if (srcSeq.length > 0) {
      const refSopUid = firstString(getField(srcSeq[0], "ReferencedSOPInstanceUID", "00081155")) || undefined;
      const refFrame = parseFrameNumber(getField(srcSeq[0], "ReferencedFrameNumber", "00081160"));
      if (refSopUid) return { sopUid: refSopUid, ...(refFrame !== undefined ? { frame: refFrame } : {}) };
    }
  }
  return null;
}

function indexSegDisplaySet(entry: Record<string, unknown>, instance: Record<string, unknown>): SegIndexEntry | null {
  const perFrame = asSequence(getField(instance, "PerFrameFunctionalGroupsSequence", "52009230"));
  const shared = asSequence(getField(instance, "SharedFunctionalGroupsSequence", "52009229"));
  const segSeriesUid =
    firstString(entry.SeriesInstanceUID ?? getField(instance, "SeriesInstanceUID", "0020000E")) || undefined;
  const segSopUid = firstString(getField(instance, "SOPInstanceUID", "00080018")) || undefined;
  if (!segSeriesUid && !segSopUid) return null;

  const framesBySegment = new Map<number, ResolvedSegFrame[]>();
  const allFrames: ResolvedSegFrame[] = [];

  // DerivationImageSequence / SourceImageSequence may live per frame or, when shared by every frame, in
  // SharedFunctionalGroupsSequence.
  const sharedSource = shared.length > 0 ? readDerivationSource(shared[0]) : null;

  for (const fg of perFrame) {
    const segIdSeq = asSequence(getField(fg, "SegmentIdentificationSequence", "0062000A"));
    const segNum =
      segIdSeq.length > 0 ? parseFrameNumber(getField(segIdSeq[0], "ReferencedSegmentNumber", "0062000B")) : undefined;

    const ref = readDerivationSource(fg) ?? sharedSource;
    if (!ref) continue;
    allFrames.push(ref);
    if (segNum !== undefined) {
      const bucket = framesBySegment.get(segNum);
      if (bucket) bucket.push(ref);
      else framesBySegment.set(segNum, [ref]);
    }
  }

  if (perFrame.length === 0 && sharedSource) {
    allFrames.push(sharedSource);
  }

  return { segSeriesUid, segSopUid, framesBySegment, allFrames };
}

/**
 * Resolves image and DICOM SEG references on parsed SR measurements/findings against the
 * loaded OHIF display sets so clicking a candidate jumps directly to its referenced slice/frame.
 */
export function resolveDicomSrReferences(parsed: ParsedDicomSr, displaySets: readonly unknown[]): ParsedDicomSr {
  if (displaySets.length === 0) return parsed;

  const sopToSeries = new Map<string, { studyUid?: string; seriesUid?: string }>();
  const segBySop = new Map<string, SegIndexEntry>();
  const segBySeries = new Map<string, SegIndexEntry>();

  for (const raw of displaySets) {
    if (!isRecord(raw)) continue;
    const instances = Array.isArray(raw.instances) ? raw.instances.filter(isRecord) : [];
    const primary = (isRecord(raw.instance) ? raw.instance : instances[0]) ?? null;
    const modality = firstString(raw.Modality ?? primary?.Modality).toUpperCase();
    const sopClass = firstString(raw.SOPClassUID ?? primary?.SOPClassUID);
    const handlerId = firstString(raw.SOPClassHandlerId).toLowerCase();

    const isSeg = modality === "SEG" || sopClass === DICOM_SEG_SOP_CLASS_UID || handlerId.includes("seg");
    if (isSeg && primary) {
      const indexed = indexSegDisplaySet(raw, primary);
      if (indexed) {
        if (indexed.segSopUid) segBySop.set(indexed.segSopUid, indexed);
        if (indexed.segSeriesUid) segBySeries.set(indexed.segSeriesUid, indexed);
      }
      continue;
    }

    const isSr = modality === "SR" || DICOM_SR_SOP_CLASS_UIDS.has(sopClass) || handlerId.includes("sr");
    if (isSr) continue;

    const dsStudyUid = firstString(raw.StudyInstanceUID ?? primary?.StudyInstanceUID) || undefined;
    const dsSeriesUid = firstString(raw.SeriesInstanceUID ?? primary?.SeriesInstanceUID) || undefined;
    const allInst = instances.length > 0 ? instances : primary ? [primary] : [];
    for (const inst of allInst) {
      const instSop = firstString(getField(inst, "SOPInstanceUID", "00080018"));
      if (instSop && !sopToSeries.has(instSop)) {
        sopToSeries.set(instSop, {
          studyUid: firstString(getField(inst, "StudyInstanceUID", "0020000D")) || dsStudyUid,
          seriesUid: firstString(getField(inst, "SeriesInstanceUID", "0020000E")) || dsSeriesUid,
        });
      }
    }
  }

  const resolveItem = <
    T extends {
      studyUid?: string;
      seriesUid?: string;
      sopUid?: string;
      frame?: number;
      segSeriesUid?: string;
      segSopUid?: string;
      segmentNumber?: number;
    },
  >(
    item: T,
  ): T => {
    let studyUid = item.studyUid;
    let seriesUid = item.seriesUid;
    let sopUid = item.sopUid;
    let frame = item.frame;
    let segSeriesUid = item.segSeriesUid;
    let segSopUid = item.segSopUid;

    // 1. If the SR references a SEG SOP (or SEG series), resolve its target slice via PerFrameFunctionalGroupsSequence
    const segEntry =
      (segSopUid ? segBySop.get(segSopUid) : undefined) ??
      (segSeriesUid ? segBySeries.get(segSeriesUid) : undefined);

    if (segEntry) {
      // The SEG highlight must point at the SEG's own series, taken from the matched SEG display set.
      if (segEntry.segSeriesUid) segSeriesUid = segEntry.segSeriesUid;
      if (!segSopUid && segEntry.segSopUid) segSopUid = segEntry.segSopUid;
      if (!sopUid) {
        let frames =
          item.segmentNumber !== undefined
            ? (segEntry.framesBySegment.get(item.segmentNumber) ?? [])
            : segEntry.allFrames;
        if (frames.length === 0) frames = segEntry.allFrames;
        if (frames.length > 0) {
          const mid = frames[Math.floor(frames.length / 2)];
          sopUid = mid.sopUid;
          if (frame === undefined && mid.frame !== undefined) frame = mid.frame;
        }
      }
    }

    // 2. Resolve the referenced CT/PET/MR SOP Instance UID to its actual imaging SeriesInstanceUID.
    //    When that SOP is not loaded, the 121232 source series (already on seriesUid) stays as the fallback.
    if (sopUid) {
      const target = sopToSeries.get(sopUid);
      if (target) {
        if (target.seriesUid) seriesUid = target.seriesUid;
        if (target.studyUid) studyUid = target.studyUid;
      }
    }

    return {
      ...item,
      ...(studyUid ? { studyUid } : {}),
      ...(seriesUid ? { seriesUid } : {}),
      ...(sopUid ? { sopUid } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(segSeriesUid ? { segSeriesUid } : {}),
      ...(segSopUid ? { segSopUid } : {}),
    };
  };

  return {
    ...parsed,
    measurements: parsed.measurements.map(resolveItem),
    findings: parsed.findings.map(resolveItem),
  };
}



export interface DetectedDicomSr {
  id: string;
  displaySetInstanceUID?: string;
  relation: "current" | "prior";
  template: DicomSrTemplate;
  measurementCount: number;
  findingCount: number;
  sectionCount: number;
  studyDate?: string;
  seriesDescription?: string;
  parsed: ParsedDicomSr;
}

/**
 * Inspects OHIF's displaySetService for TID 1500 and TID 2000 DICOM SR display sets on the
 * open study ("current") or linked prior studies ("prior"). Unsupported SR templates and
 * non-SR display sets are skipped silently without logging patient data.
 */
export function detectOhifDicomSrDisplaySets(
  servicesManager: unknown,
  currentStudyInstanceUID?: string | null,
): DetectedDicomSr[] {
  const manager = isRecord(servicesManager) ? servicesManager : null;
  const services = manager && isRecord(manager.services) ? manager.services : null;
  if (!services) return [];

  const displaySetService = (services.displaySetService ?? services.DisplaySetService) as
    | { getActiveDisplaySets?: () => unknown[] }
    | undefined;
  const rawSets = displaySetService?.getActiveDisplaySets?.();
  if (!Array.isArray(rawSets) || rawSets.length === 0) return [];

  const detected: DetectedDicomSr[] = [];
  const seenIds = new Set<string>();

  for (const entry of rawSets) {
    if (!isRecord(entry)) continue;
    // Never re-detect the SR display set this panel generated itself.
    if (entry.isClientGenerated === true) continue;
    const instances = Array.isArray(entry.instances) ? entry.instances.filter(isRecord) : [];
    const instance = (isRecord(entry.instance) ? entry.instance : instances[0]) ?? null;
    if (!instance) continue;

    const modality = firstString(entry.Modality ?? instance.Modality).toUpperCase();
    const sopClass = firstString(entry.SOPClassUID ?? instance.SOPClassUID);
    const handlerId = firstString(entry.SOPClassHandlerId).toLowerCase();
    const looksLikeSr =
      modality === "SR" ||
      DICOM_SR_SOP_CLASS_UIDS.has(sopClass) ||
      handlerId.includes("sr");

    if (!looksLikeSr) continue;

    // Merge displaySet-level StudyInstanceUID/SeriesDescription if omitted on instance
    const merged: Record<string, unknown> = {
      ...instance,
      ...(entry.StudyInstanceUID && !instance.StudyInstanceUID ? { StudyInstanceUID: entry.StudyInstanceUID } : {}),
      ...(entry.SeriesInstanceUID && !instance.SeriesInstanceUID ? { SeriesInstanceUID: entry.SeriesInstanceUID } : {}),
      ...(entry.SeriesDescription && !instance.SeriesDescription ? { SeriesDescription: entry.SeriesDescription } : {}),
      ...(entry.StudyDate && !instance.StudyDate ? { StudyDate: entry.StudyDate } : {}),
    };

    let parsed: ParsedDicomSr;
    try {
      parsed = resolveDicomSrReferences(parseDicomSrDataset(merged), rawSets);
    } catch {
      continue;
    }

    const dsUid = firstString(entry.displaySetInstanceUID) || undefined;
    const id = dsUid || parsed.sopInstanceUid || `sr-${detected.length + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const srStudyUid = parsed.studyInstanceUid || firstString(entry.StudyInstanceUID) || undefined;
    let relation: "current" | "prior";
    if (currentStudyInstanceUID && srStudyUid) {
      relation = srStudyUid === currentStudyInstanceUID ? "current" : "prior";
    } else {
      relation = parsed.template === "TID1500" ? "current" : "prior";
    }

    detected.push({
      id,
      ...(dsUid ? { displaySetInstanceUID: dsUid } : {}),
      relation,
      template: parsed.template,
      measurementCount: parsed.measurements.length,
      findingCount: parsed.findings.length,
      sectionCount: parsed.sections.length,
      ...(parsed.studyDate ? { studyDate: parsed.studyDate } : {}),
      ...(parsed.seriesDescription ? { seriesDescription: parsed.seriesDescription } : {}),
      parsed,
    });
  }

  return detected;
}
