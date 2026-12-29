/**
 * Presentation choices of the Reporting panel and the signed-report controls, read from
 * `window.config.hartren.reporting.presentation`. Every option has a default; unknown or invalid
 * values fall back to it.
 */

export type FormattingToolbarMode = 'contextual' | 'pinned';
export type ExpandedLayout = 'single' | 'split';
export type NoticeLayout = 'shared' | 'stacked';
export type FhircastStatusPlacement = 'header' | 'notice';
export type SaveStatusPlacement = 'chip' | 'separate';
export type TemplatePickerMode = 'popover' | 'select';
export type AutoOptionsPlacement = 'menu' | 'inline';
export type StalePreviewPlacement = 'button' | 'hint';
export type ReportCheckPlacement = 'drawer' | 'popover' | 'inline';
export type SignedPresentation = 'compact' | 'banner';

/** Shared panel style variables a host may override, by option name. */
export const PANEL_THEME_VARIABLES = {
  panel: '--rpt-panel',
  header: '--rpt-header',
  data: '--rpt-data',
  preview: '--rpt-preview',
  text: '--rpt-text',
  muted: '--rpt-muted',
  line: '--rpt-line',
  accent: '--rpt-gold',
  onAccent: '--rpt-on-gold',
  warning: '--rpt-warning',
  danger: '--rpt-danger',
  paper: '--rpt-paper',
  paperInk: '--rpt-paper-ink',
  radius: '--rpt-radius',
  controlHeight: '--rpt-control-h',
  sidePadding: '--rpt-gutter',
  sectionGap: '--rpt-section-gap',
} as const;

export type PanelThemeKey = keyof typeof PANEL_THEME_VARIABLES;

export interface ResolvedPresentationConfig {
  /** 'contextual' floats the formatting toolbar over the active field; 'pinned' keeps it in a row above the report. */
  readonly formattingToolbar: FormattingToolbarMode;
  /** Layout each expansion of the panel starts in. */
  readonly expandedLayout: ExpandedLayout;
  /** Whether the expanded header offers the Single view / Split view choice. */
  readonly showLayoutControls: boolean;
  /** Below this panel width (px) split view falls back to a single view. */
  readonly splitMinWidth: number;
  /** Below this panel width (px) controls collapse to icons and a jump collapses the Report Check drawer. */
  readonly narrowPanelWidth: number;
  /** 'shared' shows one notice row with the rest in a popover; 'stacked' lists every notice. */
  readonly notices: NoticeLayout;
  /** Whether order details open by themselves when an order needs attention. */
  readonly autoOpenOrderDetails: boolean;
  /** Where normal FHIRcast status shows. Warnings always use the notice row. */
  readonly fhircastStatus: FhircastStatusPlacement;
  /** Whether Saved and Saving… sit inside the status chip or beside it. */
  readonly saveStatus: SaveStatusPlacement;
  /** Popover template picker, or a native select. */
  readonly templatePicker: TemplatePickerMode;
  /** Whether Auto-generate and Auto-check sit in split-button menus or beside their buttons. */
  readonly autoOptions: AutoOptionsPlacement;
  /** Whether an out-of-date preview is shown on Generate/Update or in a hint row above the footer. */
  readonly stalePreview: StalePreviewPlacement;
  /** How long (ms) a loaded DICOM SR entry stays in its banner. 0 keeps it. */
  readonly dicomSrLoadedDismissMs: number;
  /** Where Report Check results show. */
  readonly reportCheckResults: ReportCheckPlacement;
  /** Largest share (percent) of the panel height the Report Check results take. */
  readonly reportCheckMaxHeight: number;
  /** 'compact': lock in the Assistant bar, message in the chat composer, signed footer. 'banner': the earlier banners. */
  readonly signedPresentation: SignedPresentation;
  /** Overrides of the shared panel style variables, keyed by CSS variable name. */
  readonly theme: Readonly<Record<string, string>>;
}

export type HartrenPresentationConfig = Partial<Omit<ResolvedPresentationConfig, 'theme'>> & {
  /** Overrides of the shared panel style variables, for example `{ accent: '#c4a574', radius: '8px' }`. */
  theme?: Partial<Record<PanelThemeKey, string>>;
};

export const DEFAULT_PRESENTATION: ResolvedPresentationConfig = {
  formattingToolbar: 'contextual',
  expandedLayout: 'single',
  showLayoutControls: true,
  splitMinWidth: 640,
  narrowPanelWidth: 420,
  notices: 'shared',
  autoOpenOrderDetails: true,
  fhircastStatus: 'header',
  saveStatus: 'chip',
  templatePicker: 'popover',
  autoOptions: 'menu',
  stalePreview: 'button',
  dicomSrLoadedDismissMs: 4000,
  reportCheckResults: 'drawer',
  reportCheckMaxHeight: 35,
  signedPresentation: 'compact',
  theme: {},
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find(option => option === value) ?? fallback;
}

const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

const within = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;

/** A plain CSS value: no declarations, urls or markup. */
const isThemeValue = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 100 && /^[#a-zA-Z0-9.,%()\s-]+$/.test(value) && !/url\s*\(/i.test(value);

function resolveTheme(value: unknown): Record<string, string> {
  const theme: Record<string, string> = {};
  if (!isRecord(value)) return theme;
  for (const key of Object.keys(PANEL_THEME_VARIABLES) as PanelThemeKey[]) {
    const entry = value[key];
    if (isThemeValue(entry)) theme[PANEL_THEME_VARIABLES[key]] = entry.trim();
  }
  return theme;
}

export function resolvePresentationConfig(value: unknown): ResolvedPresentationConfig {
  const raw = isRecord(value) ? value : {};
  const d = DEFAULT_PRESENTATION;
  return {
    formattingToolbar: oneOf(raw.formattingToolbar, ['contextual', 'pinned'], d.formattingToolbar),
    expandedLayout: oneOf(raw.expandedLayout, ['single', 'split'], d.expandedLayout),
    showLayoutControls: flag(raw.showLayoutControls, d.showLayoutControls),
    splitMinWidth: within(raw.splitMinWidth, 0, 4000, d.splitMinWidth),
    narrowPanelWidth: within(raw.narrowPanelWidth, 0, 4000, d.narrowPanelWidth),
    notices: oneOf(raw.notices, ['shared', 'stacked'], d.notices),
    autoOpenOrderDetails: flag(raw.autoOpenOrderDetails, d.autoOpenOrderDetails),
    fhircastStatus: oneOf(raw.fhircastStatus, ['header', 'notice'], d.fhircastStatus),
    saveStatus: oneOf(raw.saveStatus, ['chip', 'separate'], d.saveStatus),
    templatePicker: oneOf(raw.templatePicker, ['popover', 'select'], d.templatePicker),
    autoOptions: oneOf(raw.autoOptions, ['menu', 'inline'], d.autoOptions),
    stalePreview: oneOf(raw.stalePreview, ['button', 'hint'], d.stalePreview),
    dicomSrLoadedDismissMs: within(raw.dicomSrLoadedDismissMs, 0, 600000, d.dicomSrLoadedDismissMs),
    reportCheckResults: oneOf(raw.reportCheckResults, ['drawer', 'popover', 'inline'], d.reportCheckResults),
    reportCheckMaxHeight: within(raw.reportCheckMaxHeight, 10, 100, d.reportCheckMaxHeight),
    signedPresentation: oneOf(raw.signedPresentation, ['compact', 'banner'], d.signedPresentation),
    theme: resolveTheme(raw.theme),
  };
}
