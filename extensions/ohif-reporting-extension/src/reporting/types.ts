/**
 * Shapes shared by the reporting code. They mirror what the Hartren API sends and expects:
 * report items (`StructuredReportItem`), templates (`StructuredReportTemplate`) and the suggestions
 * returned by `POST /StructuredReport/Generate`.
 */

/** A finding's link to a synced measurement, as the server stores it. */
export interface EvidenceLink {
  linkId: string;
  measurementItemId?: string | null;
  kind?: string;
  /** `suggested`, `linked` or `rejected`. */
  state: 'suggested' | 'linked' | 'rejected' | string;
  /** `label`, `value` or `manual`. */
  method?: string;
  confidence?: string;
  imageRef?: {
    studyUid?: string | null;
    seriesUid?: string | null;
    sopUid?: string | null;
    frame?: number | null;
    trackingId?: string | null;
    trackingUid?: string | null;
  } | null;
  keyImageItemId?: string | null;
  snapshot?: { label?: string | null; value?: string | null; unit?: string | null; location?: string | null } | null;
  edited?: boolean;
  measurementRemoved?: boolean;
  measurementChanged?: boolean;
  decidedBy?: string;
}

/** One change to a finding's links in a PATCH: accept or reject a link, remove it, or link a measurement by hand. */
export type EvidenceLinkChange =
  | { linkId: string; state: 'linked' | 'rejected' }
  | { linkId: string; remove: true }
  | { measurementItemId: string };

export interface ReportItem {
  itemID: string;
  /** `Finding`, `Impression`, `Recommendation`, `Technique`, `ClinicalInfo`, `Image`, ... */
  itemType: string;
  itemText: string;
  organ?: string;
  /**
   * Key image identity (`s:<series>|i:<instance>` with an optional `|f:<frame>` and `auto:` prefix).
   * Already a field on the Hartren API's report image. Never a DICOM UID.
   */
  imageId?: string;
  /** Findings only. */
  links?: EvidenceLink[] | null;
  /**
   * Where the item came from: `Dicom` or `Order` when the server prefilled it from the study,
   * `Dictation`, `User` (typed or edited by the radiologist), `Template`, or empty for older items. Set by the server.
   */
  source?: string | null;
  [extra: string]: unknown;
}

export interface TemplateField {
  /** Unique per field once the template is normalised; used as `data-field-name` in the editor. */
  name: string;
  displayName?: string;
  /** HTML of the field. AI fields carry `data-field-type="GENERATIVE"`. */
  template: string;
  mergeField?: boolean;
  /** Set when the radiologist changed the field in the editor. */
  edited?: boolean;
  [extra: string]: unknown;
}

export interface TemplateSection {
  sectionName: string;
  displayName?: string;
  /** `0` = single line (label and value side by side). */
  sectionType?: number | string;
  includeInreport?: boolean;
  fields: TemplateField[];
  [extra: string]: unknown;
}

export interface ReportTemplate {
  templateId: string;
  name: string;
  templateType?: string;
  status?: string;
  selected?: boolean;
  /** "tenant" for organization (org) templates, "user" (or missing) for personal ones. */
  owner?: string;
  sections: TemplateSection[];
  [extra: string]: unknown;
}

/** One suggestion returned by the API. `xpath: null` marks findings that fit no field.
 * Extra properties (for example a future orphan `reason`) are ignored by applyResults. */
export interface GenerateReportResult {
  xpath: string | null;
  value: string | null;
  itemIds: string[] | null;
  contentType: string | null;
  [extra: string]: unknown;
}

export interface ReportSession {
  sessionId: string;
  reportId?: string | null;
}

export interface Report {
  reportID?: string;
  /** The report's DICOM Study Instance UID when the server has one. */
  studyID?: string | null;
  items: ReportItem[];
  /** The template the saved draft or letter uses. */
  templateId?: string;
  /** How the draft's template was chosen: manual, accepted, dismissed, or automatic. */
  templateChoiceState?: 'manual' | 'accepted' | 'dismissed' | 'automatic' | null;
  /** The saved letter, as the server stored (and sanitised) it. Empty until a letter was saved. */
  letterHtml?: string;
  /** True when the saved report body has hand edits since the last Generate. */
  handEdited?: boolean;
  /** `Draft`, `Preliminary` or `Signed`. Empty until a letter was saved. */
  letterStatus?: string;
  /** UTC time of the last letter save. */
  letterUpdatedAt?: string;
  /**
   * Report header from the confirmed HL7 order, for single-report export only: never a report item.
   * Absent when the report has no confirmed order.
   */
  header?: ReportHeader | null;
  /** Explicit typed study metadata saved at intake (studyDate, modality, studyDescription). */
  studyMetadata?: ReportStudyMetadata | null;
  [extra: string]: unknown;
}

/** The report's header values from its confirmed HL7 order. Several accession numbers are joined with "; ". */
export interface ReportHeader {
  patientName?: string | null;
  patientId?: string | null;
  accessionNumber?: string | null;
  studyDate?: string | null;
  modality?: string | null;
  studyDescription?: string | null;
}

/** Explicit typed study metadata saved at intake for export headers. */
export interface ReportStudyMetadata {
  studyDate?: string | null;
  modality?: string | null;
  studyDescription?: string | null;
}

export type StaleReason = 'data' | 'rendered' | 'template' | 'loaded' | 'reset';

export interface StaleChange {
  isStale: boolean;
  reason: StaleReason;
}

/** What went wrong with a request, ready to show in a dialog. */
export interface RenderFailure {
  title: string;
  messages: string[];
}

/** Result of writing the suggestions into the editor. */
export interface ApplyOutcome {
  /** Suggestions written into the document. */
  applied: number;
  /** Suggestions whose target element does not exist in the document. */
  missing: number;
  /** Item ids of findings that fit no AI field and could not be placed anywhere. */
  unplacedItemIds: string[];
}
