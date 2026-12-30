import type { SmartPriorsContextProvider } from '../reporting/autoLoadPriors';
import { resolvePresentationConfig, type HartrenPresentationConfig, type ResolvedPresentationConfig } from './presentationConfig';

export type ExportHeaderFieldKey =
  | 'patientName'
  | 'patientId'
  | 'accessionNumber'
  | 'studyDate'
  | 'modality'
  | 'studyDescription';

export type ExportHeaderWhenNoOrder = 'dicomFallback' | 'hide';

export interface ExportHeaderConfig {
  readonly enabled?: boolean;
  readonly fields?: readonly ExportHeaderFieldKey[];
  readonly labels?: Readonly<Partial<Record<ExportHeaderFieldKey, string>>>;
  readonly whenNoOrder?: ExportHeaderWhenNoOrder;
}

export type { HartrenPresentationConfig, ResolvedPresentationConfig } from './presentationConfig';

export const PLAYGROUND_PARAM = 'playground';
export const PLAYGROUND_SIGN_DISABLED_MESSAGE = 'Sign is disabled in the Playground';
export const SIGN_DISABLED_MESSAGE = 'Signing is disabled in this viewer';
export const DEFAULT_HARTREN_WEB_URL = 'https://www.hartren.com';
export const DEFAULT_SIGNED_BANNER_TEXT = 'This report is signed and cannot be edited.';
export const DEFAULT_START_NEW_REPORT_LABEL = 'Start new report';

export type SessionStartMode = 'resume' | 'new';
export type HartrenPreset = 'playground';

export interface HartrenLayoutConfig {
  /** Whether the right Assistant panel opens by default on desktop. Defaults to `true`. */
  assistantPanelOpen?: boolean;
  /** Whether the left Studies panel opens by default. Defaults to `false`. */
  studiesPanelOpen?: boolean;
}

export interface HartrenReportingConfig {
  /** Keeps Report data measurements synced with tracked viewer measurements. Defaults to `true`. */
  measurementSync?: boolean;
  /** Optional DICOM SR write-back settings. */
  dicomSr?: { stowRsUrl?: string } | null;
  /** Automatically load HL7 order priors and FHIR SMART priors into Report data on study open. Defaults to `true`. */
  autoLoadPriors?: boolean;
  /** Optional lookback window in years for FHIR SMART prior report lookups (server default when omitted). */
  priorLookbackYears?: number;
  /**
   * Supplies the SMART on FHIR launch credentials (`{ hubId, patientId, accessToken }`) for automatic FHIR prior
   * loading. Called each time a report opens and may be async, so a host can refresh the token before returning it.
   * Return null when no SMART launch is active.
   *
   * Set this when the viewer runs in another window, iframe, or origin than the page that completed the SMART
   * launch (for example a cross-origin embed): `sessionStorage` is per browsing context, so the viewer cannot see
   * a launch stored elsewhere. Without it, the viewer only reads a SMART launch stored in its own `sessionStorage`,
   * and ignores it once the stored token has expired.
   */
  getSmartPriorsContext?: SmartPriorsContextProvider;
  /** Show the section jump bar above Report data groups. Defaults to `false`. */
  showJumpBar?: boolean;
  /**
   * Suggestion chips under the greeting in the empty Assistant chat. None by default (the chip row is hidden).
   * Can also be set at the top level of `window.config.hartren`.
   */
  suggestions?: readonly string[];
  /**
   * Show the report preview formatting toolbar. Shown by default; set false to hide it.
   * Can also be set at the top level of `window.config.hartren`.
   */
  showFormattingToolbar?: boolean;
  /**
   * Optional notice shown at the top of the Reporting panel. A trimmed non-empty string is rendered;
   * omitted, blank, or non-string values render nothing. The host supplies the text.
   * Can also be set at the top level of `window.config.hartren`.
   */
  noticeBanner?: string;
  /** Enable advisory Report Check (deterministic Sign flags, Check report, Auto-check before Sign). Default true. */
  enableReportCheck?: boolean;
  /** Enable non-intrusive auto template recommendations on new reports. Default true. */
  enableTemplateRecommendations?: boolean;
  /** Enable UI-side AI content highlights with 50% opacity decay across Generates. Default true. */
  enableAiHighlight?: boolean;
  /** Presentation choices of the panel (toolbar, layout, notices, controls, Report Check, signed state, theme). */
  presentation?: HartrenPresentationConfig;
  /** Patient and accession header configuration for PDF, HTML, and print exports. */
  exportHeader?: ExportHeaderConfig;
}

export interface HartrenLabelsConfig {
  /** Tooltip / message shown when signing is disabled via `allowSign: false`. */
  signDisabledReason?: string;
  /** Banner text shown when a report is signed and locked. */
  signedBannerText?: string;
  /** Button label on the signed banner to start a fresh report. */
  startNewReportLabel?: string;
}

export interface HartrenExtensionConfig {
  /** Named preset (e.g. `'playground'`). Explicit options override preset defaults. */
  preset?: HartrenPreset;
  /** Base URL for the Hartren API. */
  apiUrl?: string;
  /** Optional dedicated report API base URL (canonical replacement for `ohifBaseUrl`). */
  reportApiUrl?: string;
  /** Base URL for Hartren web pages (Template Builder, standalone Reporting). Defaults to `https://www.hartren.com`. */
  webUrl?: string;
  /** Explicit URL override for the Template Builder link. */
  templateBuilderUrl?: string;
  /** Explicit URL override for the standalone Reporting web link. */
  reportingWebUrl?: string;
  /** OAuth client ID for "Sign in with Hartren". */
  clientId?: string;
  /** OAuth authorize URL override. */
  authorizeUrl?: string;
  /** Trusted parent origins allowed to send host postMessages (canonical replacement for `hartrenAuthHostOrigins`). */
  hostOrigins?: string | string[];
  /** Optional pre-supplied bearer token. */
  accessToken?: string;
  /** Whether opening a study resumes the latest session ('resume') or starts a fresh one ('new'). */
  sessionStartMode?: SessionStartMode;
  /** Whether the Reporting panel connects to the tenant's FHIRcast hub. */
  fhircast?: boolean;
  /** Whether signing reports is enabled in this viewer. */
  allowSign?: boolean;
  /** Whether to show OHIF's investigational-use dialog. `false` suppresses it; `undefined` keeps OHIF's configured default. */
  showInvestigationalUseDialog?: boolean;
  /** Allow a trusted parent host page to trigger mic start and receive study-displayed events. Defaults to `false` (`true` under `preset: 'playground'`). */
  hostMicControl?: boolean;
  /** Default desktop panel layout options. */
  layout?: HartrenLayoutConfig;
  /** Reporting panel behavior options (canonical replacement for top-level `window.config.reporting`). */
  reporting?: HartrenReportingConfig;
  /** Suggestion chips under the empty Assistant chat greeting (same as `reporting.suggestions`). */
  suggestions?: readonly string[];
  /** Show the report preview formatting toolbar (same as `reporting.showFormattingToolbar`). */
  showFormattingToolbar?: boolean;
  /** Optional notice shown at the top of the Reporting panel (same as `reporting.noticeBanner`). */
  noticeBanner?: string;
  /** Optional UI label overrides. */
  labels?: HartrenLabelsConfig;
}

export interface ResolvedHartrenExtensionConfig {
  readonly preset: HartrenPreset | undefined;
  readonly sessionStartMode: SessionStartMode;
  readonly fhircast: boolean;
  readonly allowSign: boolean;
  readonly noticeBanner: string | undefined;
  readonly showInvestigationalUseDialog: boolean | undefined;
  readonly hostMicControl: boolean;
  readonly webUrl: string;
  readonly templateBuilderUrl: string;
  readonly reportingWebUrl: string;
  readonly layout: {
    readonly assistantPanelOpen: boolean | undefined;
    readonly studiesPanelOpen: boolean | undefined;
  };
  readonly reporting: {
    readonly measurementSync: boolean;
    readonly showJumpBar: boolean | undefined;
    readonly suggestions: readonly string[];
    readonly showFormattingToolbar: boolean;
    readonly dicomSr: { stowRsUrl: string } | null;
    readonly autoLoadPriors: boolean;
    readonly priorLookbackYears: number | undefined;
    readonly getSmartPriorsContext: SmartPriorsContextProvider | undefined;
    readonly enableReportCheck: boolean;
    readonly enableTemplateRecommendations: boolean;
    readonly enableAiHighlight: boolean;
    readonly presentation: ResolvedPresentationConfig;
    readonly exportHeader?: ExportHeaderConfig;
  };
  readonly labels: {
    readonly signDisabledReason: string | undefined;
    readonly signedBannerText: string;
    readonly startNewReportLabel: string;
  };
}

type WindowLike = {
  location?: { search?: string; hash?: string };
  config?: {
    hartren?: Record<string, unknown> | null;
    reporting?: Record<string, unknown> | null;
  } | null;
};

const currentWindow = (): WindowLike | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as WindowLike);

/**
 * Returns a link that is safe to put in an anchor href: an https: URL, an http: URL on
 * localhost or 127.0.0.1, or a root-relative path (/..., not //...). Anything else
 * (javascript:, data:, plain http: on other hosts, relative paths, invalid URLs) returns ''
 * so the caller falls back to its default.
 */
export function safeLinkUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  // Browsers strip ASCII tab/LF/CR (and ignore other control characters) when parsing URLs,
  // so "/\t/evil.example" becomes "//evil.example". Reject any control character up front.
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return '';
  if (trimmed.startsWith('/')) {
    // Reject protocol-relative (//host) and backslash variants that browsers treat as another origin.
    if (/^\/[/\\]/.test(trimmed)) return '';
    return trimmed.replace(/\/+$/, '') || '/';
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  const localHttp =
    parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !localHttp) return '';
  return trimmed.replace(/\/+$/, '');
}

/** Joins a base link and a relative path with exactly one slash (webUrl '/' gives '/user/...', not '//user/...'). */
function joinUrlPath(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Configured suggestion chips: trimmed, non-empty strings, without repeats. Anything else gives no chips. */
export function resolveSuggestions(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const text = entry.trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

/** Upper bounds for address-supplied chips, so a long address cannot flood the chat. */
export const MAX_FRAGMENT_SUGGESTIONS = 12;
export const MAX_SUGGESTION_LENGTH = 200;

/**
 * Reads suggestions=<JSON array of strings> from the address fragment (for example
 * #StudyInstanceUIDs=1.2.3&template=ct-chest&suggestions=%5B%22Phrase%22%5D). Returns the cleaned list
 * (trimmed, non-empty, at most MAX_SUGGESTION_LENGTH characters, no repeats, capped), or undefined when
 * the fragment has no suggestions value, the value is not valid JSON, or it is not an array, so the
 * caller falls back to the configured suggestions. An explicit empty array returns [].
 */
export function readSuggestionsFragment(win: WindowLike | undefined = currentWindow()): readonly string[] | undefined {
  let raw: string | null = null;
  try {
    const hash = win?.location?.hash ?? '';
    raw = new URLSearchParams(hash.replace(/^#/, '')).get('suggestions');
  } catch {
    return undefined;
  }
  if (raw === null || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  return resolveSuggestions(parsed.filter(entry => typeof entry !== 'string' || entry.trim().length <= MAX_SUGGESTION_LENGTH)).slice(
    0,
    MAX_FRAGMENT_SUGGESTIONS
  );
}

function hasPlaygroundQueryParam(win: WindowLike | undefined): boolean {
  try {
    return new URLSearchParams(win?.location?.search ?? '').get(PLAYGROUND_PARAM) === '1';
  } catch {
    return false;
  }
}

/**
 * True when this viewer runs with `window.config.hartren.preset === 'playground'`
 * or the deprecated `?playground=1` query parameter.
 */
export function isPlaygroundMode(win: WindowLike | undefined = currentWindow()): boolean {
  if (win?.config?.hartren && typeof win.config.hartren === 'object' && win.config.hartren.preset === 'playground') {
    return true;
  }
  return hasPlaygroundQueryParam(win);
}

/**
 * Resolves reusable Hartren extension behavior options from `window.config.hartren`
 * (or an explicit override object).
 *
 * Defaults:
 *   - Normal viewer: `{ sessionStartMode: 'resume', fhircast: true, allowSign: true, hostMicControl: false }`
 *   - Playground preset (`preset: 'playground'` or deprecated `?playground=1`):
 *     `{ sessionStartMode: 'new', fhircast: false, allowSign: false, showInvestigationalUseDialog: false, hostMicControl: true }`
 *
 * Any option explicitly set on `window.config.hartren` takes precedence over the preset default.
 */
export function resolveHartrenConfig(
  win: WindowLike | undefined = currentWindow(),
  override?: HartrenExtensionConfig | null
): ResolvedHartrenExtensionConfig {
  const raw: Record<string, unknown> = {
    ...(win?.config?.hartren && typeof win.config.hartren === 'object' ? win.config.hartren : {}),
    ...(override && typeof override === 'object' ? override : {}),
  };

  const preset: HartrenPreset | undefined =
    raw.preset === 'playground' || (!('preset' in raw) && hasPlaygroundQueryParam(win))
      ? 'playground'
      : undefined;
  const playground = preset === 'playground';

  const sessionStartMode: SessionStartMode =
    raw.sessionStartMode === 'new' || raw.sessionStartMode === 'resume'
      ? raw.sessionStartMode
      : playground
        ? 'new'
        : 'resume';

  const fhircast = typeof raw.fhircast === 'boolean' ? raw.fhircast : !playground;
  const allowSign = typeof raw.allowSign === 'boolean' ? raw.allowSign : !playground;
  const showInvestigationalUseDialog =
    typeof raw.showInvestigationalUseDialog === 'boolean'
      ? raw.showInvestigationalUseDialog
      : playground
        ? false
        : undefined;
  const hostMicControl = typeof raw.hostMicControl === 'boolean' ? raw.hostMicControl : playground;

  const webUrl = safeLinkUrl(raw.webUrl) || DEFAULT_HARTREN_WEB_URL;
  const templateBuilderUrl = safeLinkUrl(raw.templateBuilderUrl) || joinUrlPath(webUrl, '/user/templateBuilder');
  const reportingWebUrl = safeLinkUrl(raw.reportingWebUrl) || joinUrlPath(webUrl, '/user/reportCreator');

  const rawLayout = raw.layout && typeof raw.layout === 'object' ? (raw.layout as Record<string, unknown>) : {};
  const layout = {
    assistantPanelOpen: typeof rawLayout.assistantPanelOpen === 'boolean' ? rawLayout.assistantPanelOpen : undefined,
    studiesPanelOpen: typeof rawLayout.studiesPanelOpen === 'boolean' ? rawLayout.studiesPanelOpen : undefined,
  };

  const rawReporting =
    raw.reporting && typeof raw.reporting === 'object' ? (raw.reporting as Record<string, unknown>) : {};
  const legacyReporting =
    win?.config?.reporting && typeof win.config.reporting === 'object'
      ? (win.config.reporting as Record<string, unknown>)
      : {};

  const measurementSyncVal =
    typeof rawReporting.measurementSync === 'boolean'
      ? rawReporting.measurementSync
      : legacyReporting.measurementSync;
  const measurementSync = measurementSyncVal !== false;

  const showJumpBar = typeof rawReporting.showJumpBar === 'boolean' ? rawReporting.showJumpBar : undefined;

  // A suggestions=<JSON array> in the address fragment wins; otherwise nested reporting.suggestions,
  // then the top-level hartren.suggestions alias. Omitted means none / hidden.
  const suggestions =
    readSuggestionsFragment(win) ?? resolveSuggestions(rawReporting.suggestions ?? raw.suggestions);
  const toolbarVal = rawReporting.showFormattingToolbar ?? raw.showFormattingToolbar;
  const showFormattingToolbar = toolbarVal !== false;

  const srRaw = (rawReporting.dicomSr ?? legacyReporting.dicomSr) as Record<string, unknown> | null | undefined;
  const stowRsUrl = srRaw && typeof srRaw.stowRsUrl === 'string' && srRaw.stowRsUrl.trim() ? srRaw.stowRsUrl.trim() : '';
  const dicomSr = stowRsUrl ? { stowRsUrl } : null;
  const autoLoadPriors = rawReporting.autoLoadPriors !== false;
  const enableReportCheck = rawReporting.enableReportCheck !== false;
  const enableTemplateRecommendations = rawReporting.enableTemplateRecommendations !== false;
  const enableAiHighlight = rawReporting.enableAiHighlight !== false;
  const exportHeader = parseExportHeaderConfig(rawReporting.exportHeader ?? legacyReporting.exportHeader);
  const lookbackRaw = rawReporting.priorLookbackYears;
  const priorLookbackYears =
    typeof lookbackRaw === 'number' && Number.isInteger(lookbackRaw) && lookbackRaw > 0 ? lookbackRaw : undefined;
  const smartContextRaw = rawReporting.getSmartPriorsContext ?? legacyReporting.getSmartPriorsContext;
  const getSmartPriorsContext =
    typeof smartContextRaw === 'function' ? (smartContextRaw as SmartPriorsContextProvider) : undefined;

  const rawLabels = raw.labels && typeof raw.labels === 'object' ? (raw.labels as Record<string, unknown>) : {};
  const labels = {
    signDisabledReason: nonEmptyString(rawLabels.signDisabledReason),
    signedBannerText: nonEmptyString(rawLabels.signedBannerText) ?? DEFAULT_SIGNED_BANNER_TEXT,
    startNewReportLabel: nonEmptyString(rawLabels.startNewReportLabel) ?? DEFAULT_START_NEW_REPORT_LABEL,
  };

  // Host-supplied notice text only. Query parameters are not read here.
  const noticeBanner =
    raw.noticeBanner !== undefined
      ? nonEmptyString(raw.noticeBanner)
      : rawReporting.noticeBanner !== undefined
        ? nonEmptyString(rawReporting.noticeBanner)
        : nonEmptyString(legacyReporting.noticeBanner);

  return {
    preset,
    sessionStartMode,
    fhircast,
    allowSign,
    noticeBanner,
    showInvestigationalUseDialog,
    hostMicControl,
    webUrl,
    templateBuilderUrl,
    reportingWebUrl,
    layout,
    reporting: { measurementSync, showJumpBar, suggestions, showFormattingToolbar, dicomSr, autoLoadPriors, priorLookbackYears, getSmartPriorsContext, enableReportCheck, enableTemplateRecommendations, enableAiHighlight, presentation: resolvePresentationConfig(rawReporting.presentation), ...(exportHeader ? { exportHeader } : {}) },
    labels,
  };
}

/** User-facing message when signing is disabled by configuration or Playground preset. */
export function signDisabledReason(win: WindowLike | undefined = currentWindow()): string {
  const resolved = resolveHartrenConfig(win);
  if (resolved.labels.signDisabledReason) return resolved.labels.signDisabledReason;
  return resolved.preset === 'playground' ? PLAYGROUND_SIGN_DISABLED_MESSAGE : SIGN_DISABLED_MESSAGE;
}

export function resolveTemplateBuilderUrl(win: WindowLike | undefined = currentWindow()): string {
  return resolveHartrenConfig(win).templateBuilderUrl;
}

export function resolveReportingWebUrl(win: WindowLike | undefined = currentWindow()): string {
  return resolveHartrenConfig(win).reportingWebUrl;
}

/** Presentation choices from `window.config.hartren.reporting.presentation`. */
export function resolvePresentation(win: WindowLike | undefined = currentWindow()): ResolvedPresentationConfig {
  return resolveHartrenConfig(win).reporting.presentation;
}

export function resolveSignedBannerText(win: WindowLike | undefined = currentWindow()): string {
  return resolveHartrenConfig(win).labels.signedBannerText;
}

export function resolveStartNewReportLabel(win: WindowLike | undefined = currentWindow()): string {
  return resolveHartrenConfig(win).labels.startNewReportLabel;
}

const ALLOWED_EXPORT_HEADER_FIELDS: ReadonlySet<string> = new Set<ExportHeaderFieldKey>([
  'patientName',
  'patientId',
  'accessionNumber',
  'studyDate',
  'modality',
  'studyDescription',
]);

function parseExportHeaderConfig(raw: unknown): ExportHeaderConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : undefined;
  const fields = Array.isArray(obj.fields)
    ? obj.fields.filter((f): f is ExportHeaderFieldKey => typeof f === 'string' && ALLOWED_EXPORT_HEADER_FIELDS.has(f))
    : undefined;
  let labels: Partial<Record<ExportHeaderFieldKey, string>> | undefined;
  if (obj.labels && typeof obj.labels === 'object' && !Array.isArray(obj.labels)) {
    const next: Partial<Record<ExportHeaderFieldKey, string>> = {};
    for (const [k, v] of Object.entries(obj.labels as Record<string, unknown>)) {
      if (ALLOWED_EXPORT_HEADER_FIELDS.has(k) && typeof v === 'string' && v.trim()) {
        next[k as ExportHeaderFieldKey] = v.trim();
      }
    }
    if (Object.keys(next).length > 0) labels = next;
  }
  const whenNoOrder: ExportHeaderWhenNoOrder | undefined =
    obj.whenNoOrder === 'hide' || obj.whenNoOrder === 'dicomFallback' ? obj.whenNoOrder : undefined;
  if (enabled === undefined && fields === undefined && labels === undefined && whenNoOrder === undefined) {
    return undefined;
  }
  return {
    ...(enabled !== undefined ? { enabled } : {}),
    ...(fields !== undefined ? { fields } : {}),
    ...(labels !== undefined ? { labels } : {}),
    ...(whenNoOrder !== undefined ? { whenNoOrder } : {}),
  };
}
