// The parts of the Hartren packages the Reporting extension uses for FHIRcast. The Reporting UI
// package ships a UMD bundle without type declarations, so they are declared here.
declare module '@hartren/reporting-ui' {
  import type * as React from 'react';

  export interface FhircastStatusSession {
    readonly status: { readonly kind: string };
    subscribe(listener: (status: any) => void): () => void;
    stop(): Promise<void>;
    retry(): Promise<void>;
    dismissClosed(): void;
  }
  export function FhircastStatusBar(props: { session: FhircastStatusSession | null | undefined }): React.ReactElement | null;

  export const AUTO_CHECK_BEFORE_SIGN_KEY: string;
  export const REPORT_CHECK_HEADING: string;
  export const UNREFERENCED_MEASUREMENTS_LABEL: string;
  export type ReportCheckCategory =
    | 'contradiction'
    | 'laterality'
    | 'missed-finding'
    | 'missed-measurement'
    | 'impression-gap';
  export type ReportCheckSeverity = 'info' | 'warning';
  export interface ReportCheckItem {
    id: string;
    category: ReportCheckCategory;
    severity: ReportCheckSeverity;
    summary: string;
    quote: string;
    section: string;
  }
  export interface ReportCheckResult {
    checkedVersion: string;
    items: ReportCheckItem[];
  }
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
  export interface TemplateRecommendRequest {
    studyContext?: TemplateRecommendStudyContext;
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
}
