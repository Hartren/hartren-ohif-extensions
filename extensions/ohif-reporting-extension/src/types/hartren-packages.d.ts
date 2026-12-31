// The parts of the Hartren packages the Reporting extension uses for FHIRcast. The Reporting UI
// package ships a UMD bundle without type declarations, so they are declared here.
declare module '@hartren/reporting-ui' {
  import type * as React from 'react';

  /** Extends the Assistant chat props declared by the Assistant extension. */
  export interface AssistantChatProps {
    /** Host content shown in place of the whole composer. The message history stays visible. */
    readonly composerReplacement?: React.ReactNode;
  }

  export interface FhircastStatusSession {
    readonly status: { readonly kind: string };
    subscribe(listener: (status: any) => void): () => void;
    stop(): Promise<void>;
    retry(): Promise<void>;
    dismissClosed(): void;
  }
  export function FhircastStatusBar(props: { session: FhircastStatusSession | null | undefined }): React.ReactElement | null;
  export function barView(status: FhircastStatusSession['status']): {
    readonly tone: 'info' | 'warning';
    readonly text: React.ReactNode;
    readonly action: { readonly label: string; readonly run: 'stop' | 'retry' | 'dismiss' } | null;
  } | null;
  export function useFhircast(session: FhircastStatusSession | null | undefined): {
    readonly status: FhircastStatusSession['status'];
    stop(): void;
    retry(): void;
    dismissClosed(): void;
  };

  export const AUTO_CHECK_BEFORE_SIGN_KEY: string;
  export const REPORT_CHECK_HEADING: string;
  export const UNREFERENCED_MEASUREMENTS_LABEL: string;
  export type ReportCheckCategory =
    | 'laterality'
    | 'contradiction'
    | 'missed-finding'
    | 'missed-measurement'
    | 'impression-gap'
    | 'missing-comparison'
    | 'missing-indication'
    | 'unanswered-indication';
  export const REPORT_CHECK_CATEGORIES: readonly ReportCheckCategory[];
  export type ReportCheckSeverity = 'info' | 'warning';
  export type ReportCheckCategoryStatus = 'flagged' | 'clear' | 'not-applicable';
  export interface ReportCheckItem {
    readonly id: string;
    readonly category: ReportCheckCategory;
    readonly severity: ReportCheckSeverity;
    readonly summary: string;
    readonly quote: string;
    readonly section: string;
  }
  export interface ReportCheckCategoryEntry {
    readonly category: ReportCheckCategory;
    readonly status: ReportCheckCategoryStatus;
    readonly count: number;
  }
  export interface ReportCheckResult {
    readonly checkedVersion: string;
    readonly items: readonly ReportCheckItem[];
    readonly categories?: readonly ReportCheckCategoryEntry[];
  }
  export interface ReportCheckCategorySummary {
    readonly category: ReportCheckCategory;
    readonly label: string;
    readonly status: ReportCheckCategoryStatus;
    readonly count: number;
    readonly items: readonly ReportCheckItem[];
  }
  export function summarizeReportCheckCategories(
    result: Pick<ReportCheckResult, 'items' | 'categories'>,
  ): readonly ReportCheckCategorySummary[];
  export interface UnreferencedMeasurement {
    measurementItemId: string;
    label: string;
  }
  export interface UnreferencedMeasurementsCheck {
    count: number;
    items: UnreferencedMeasurement[];
    label: string;
    message: string;
  }
  export function isReportCheckPayload(raw: unknown): boolean;
  export function isReportCheckResultCurrent(checkedFingerprint: string | null | undefined, currentFingerprint: string | null | undefined): boolean;
  export function normalizeReportCheckResult(raw: unknown): ReportCheckResult;
  export function reportCheckItemsFingerprint(items: readonly object[] | null | undefined): string;
  export function findUnreferencedSyncedMeasurements(
    items: readonly Record<string, unknown>[] | null | undefined,
    root: ParentNode | null | undefined,
    reportStudyId?: string | null,
  ): UnreferencedMeasurementsCheck;
  export function jumpToCheckSection(root: ParentNode | null | undefined, sectionName: string): boolean;
  export function formatCheckItemsForAssistant(result: ReportCheckResult): string;
  export const REPORT_CHECK_CATEGORY_LABELS: Readonly<Record<ReportCheckCategory, string>>;
  export function reportCheckCategoryLabel(category: ReportCheckCategory): string;

  export interface TemplateRecommendStudyContext {
    modality?: string;
    modalitiesInStudy?: string[];
    bodyPartExamined?: string;
    studyDescription?: string;
    seriesDescription?: string;
    requestedProcedureDescription?: string;
    technique?: string;
  }
  export interface TemplateRecommendCandidate {
    id: string;
    name: string;
    modality?: string;
  }
  export interface TemplateRecommendation {
    templateId: string;
    name: string;
    confidence: 'high' | 'medium' | 'low';
  }
  export type TemplateContrast = 'with' | 'without' | 'with-and-without' | 'not-applicable';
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
  export interface TemplateRecommendRequest {
    studyContext?: TemplateRecommendStudyContext;
    orderContext?: TemplateRecommendOrderContext;
    technique?: string;
    templates?: TemplateRecommendCandidate[];
  }
  export interface TemplateRecommendResponse {
    recommendations: TemplateRecommendation[];
  }
  export interface GroupedPickerTemplates<T extends { templateId?: string; owner?: string }> {
    suggested: T[];
    mine: T[];
    enterprise: T[];
  }
  export function extractRecommendSignal(
    dicomMetadata: unknown,
    items: readonly Record<string, unknown>[] | null | undefined,
  ): { studyContext?: TemplateRecommendStudyContext; technique?: string };
  export function hasRecommendSignal(signal: {
    studyContext?: TemplateRecommendStudyContext;
    technique?: string;
  }): boolean;
  export function shouldTriggerTemplateRecommendation(opts: {
    enabled: boolean;
    hasManualPick: boolean;
    hasUrlTemplateHint: boolean;
    isRestoredSavedReport: boolean;
    dismissed: boolean;
    editLocked: boolean;
  }): boolean;
  export function normalizeTemplateRecommendResponse(raw: unknown): TemplateRecommendResponse;
  export function groupTemplatesForPicker<T extends { templateId?: string; owner?: string }>(
    templates: readonly T[],
    recommendations: readonly TemplateRecommendation[],
  ): GroupedPickerTemplates<T>;
  export function templateRecommendationBanner<T extends { templateId?: string; owner?: string }>(
    templates: readonly T[],
    recommendations: readonly TemplateRecommendation[],
    selected: T | null | undefined,
  ): T[];
  export interface TemplateRecommendationSwitchCopy {
    body: string;
    confirmLabel: string;
  }
  export function templateRecommendationSwitchCopy(opts: { regenerates: boolean }): TemplateRecommendationSwitchCopy;

  export const AI_HIGHLIGHT_ATTR: string;
  export const AI_HIGHLIGHT_CLASS: string;
  export const MAX_AI_HIGHLIGHT_LEVEL: number;
  export interface BlockHighlightSnapshot {
    words: string[];
    levels: number[];
  }
  export interface FieldHighlightSnapshot {
    text: string;
    wordLevels: Map<string, number>;
    blocks?: BlockHighlightSnapshot[];
  }
  export function captureAiHighlightSnapshot(root: ParentNode | null | undefined): Map<string, FieldHighlightSnapshot>;
  export function diffWordTokens(beforeText: string, afterText: string): Array<{ token: string; changed: boolean }>;
  export function applyAiHighlightsAfterGenerate(
    root: ParentNode | null | undefined,
    beforeSnapshot: Map<string, FieldHighlightSnapshot>,
  ): void;
  export function clearAiHighlightAtNode(node: Node | null | undefined): boolean;
  export function stripAiHighlightSpans(root: ParentNode | null | undefined): void;
  export function stripAiHighlightHtml(html: string): string;

  // DICOM SR geometry helpers shared with the standalone Reporting UI.
  export type SrPoint2D = [number, number];
  export type SrPoint3D = [number, number, number];
  export type SrGraphicType2D = 'POINT' | 'MULTIPOINT' | 'POLYLINE' | 'CIRCLE' | 'ELLIPSE';
  export type SrGraphicType3D = 'POINT' | 'MULTIPOINT' | 'POLYLINE' | 'POLYGON' | 'ELLIPSE' | 'ELLIPSOID';
  interface SrGeometryRefs {
    sopClassUid?: string;
    frameOfReferenceUid?: string;
    offImage?: true;
    frameNumber?: number;
    segments?: 2;
  }
  export interface SrImageGeometry extends SrGeometryRefs {
    kind: 'image';
    graphicType: SrGraphicType2D;
    points: SrPoint2D[];
  }
  export interface SrPatientGeometry extends SrGeometryRefs {
    kind: 'patient';
    graphicType: SrGraphicType3D;
    points: SrPoint3D[];
  }
  export interface SrReferenceGeometry extends SrGeometryRefs {
    kind: 'reference';
  }
  export type SrGeometry = SrImageGeometry | SrPatientGeometry | SrReferenceGeometry;
  export const SR_GEOMETRY_MAX_POINTS: number;
  export function readSrGeometry(raw: unknown): SrGeometry | undefined;
  export interface SrEvidence {
    studyUid?: string;
    seriesUid: string;
  }
  export function readSrEvidence(dataset: Record<string, unknown>): Map<string, SrEvidence>;
  export function readSrMeasurementGeometry(
    num: Record<string, unknown>,
    group: readonly Record<string, unknown>[],
    sopUid: string | undefined,
  ): SrGeometry | undefined;
  export function writesFindingsAsComments(root: readonly Record<string, unknown>[]): boolean;
  export const isSrComment: (node: Record<string, unknown>) => boolean;
  export function findingComments(group: readonly Record<string, unknown>[]): Set<Record<string, unknown>>;
}
