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
  /** Show the section jump bar above Report data groups. Defaults to `false`. */
  showJumpBar?: boolean;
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
  /** Optional UI label overrides. */
  labels?: HartrenLabelsConfig;
}

export interface ResolvedHartrenExtensionConfig {
  readonly preset: HartrenPreset | undefined;
  readonly sessionStartMode: SessionStartMode;
  readonly fhircast: boolean;
  readonly allowSign: boolean;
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
    readonly dicomSr: { stowRsUrl: string } | null;
  };
  readonly labels: {
    readonly signDisabledReason: string | undefined;
    readonly signedBannerText: string;
    readonly startNewReportLabel: string;
  };
}

type WindowLike = {
  location?: { search?: string };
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

  const srRaw = (rawReporting.dicomSr ?? legacyReporting.dicomSr) as Record<string, unknown> | null | undefined;
  const stowRsUrl = srRaw && typeof srRaw.stowRsUrl === 'string' && srRaw.stowRsUrl.trim() ? srRaw.stowRsUrl.trim() : '';
  const dicomSr = stowRsUrl ? { stowRsUrl } : null;

  const rawLabels = raw.labels && typeof raw.labels === 'object' ? (raw.labels as Record<string, unknown>) : {};
  const labels = {
    signDisabledReason: nonEmptyString(rawLabels.signDisabledReason),
    signedBannerText: nonEmptyString(rawLabels.signedBannerText) ?? DEFAULT_SIGNED_BANNER_TEXT,
    startNewReportLabel: nonEmptyString(rawLabels.startNewReportLabel) ?? DEFAULT_START_NEW_REPORT_LABEL,
  };

  return {
    preset,
    sessionStartMode,
    fhircast,
    allowSign,
    showInvestigationalUseDialog,
    hostMicControl,
    webUrl,
    templateBuilderUrl,
    reportingWebUrl,
    layout,
    reporting: { measurementSync, showJumpBar, dicomSr },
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

export function resolveSignedBannerText(win: WindowLike | undefined = currentWindow()): string {
  return resolveHartrenConfig(win).labels.signedBannerText;
}

export function resolveStartNewReportLabel(win: WindowLike | undefined = currentWindow()): string {
  return resolveHartrenConfig(win).labels.startNewReportLabel;
}
