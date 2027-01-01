import { srSourceKeyOfItem } from '../measurementDisplay';
import { candidateReviewState, isExternalAiCandidateItem } from '../externalAi';
import { PubSubService } from '@ohif/core';
import { OrderStatus } from '../orders/OrderStatus';
import { accessionOf, isActiveOrder } from '../orders/orderMatch';
import type { OrderMatch } from '../orders/orderMatch';
import { resolveHartrenConfig } from '../../sdk/hartrenConfig';
import {
  FHIR_PRIOR_SOURCE,
  HL7_PRIOR_SOURCE,
  classifySmartPriorsError,
  filterAndDeduplicatePriors,
  readStoredSmartPriorsContext,
  resolveSmartPriorsContext,
  studyPriorFilterOf,
  type SmartPriorsContext,
  type SmartPriorsContextProvider,
} from '../autoLoadPriors';
import { ReportApiClient } from '../api/ReportApiClient';
import { ReportApiError, toFailure } from '../api/ReportApiError';
import { blobToDataUrl, isStoredImageSrc, itemIdOfStoredSrc } from '../editor/images';
import type { EditorPort } from '../editor/EditorPort';
import { hasClinicalFindings, isAutomaticStudyItem, isImageItem, itemKey, parseMeasurement, viewType } from '../itemGroups';
import {
  LetterAction,
  LetterStatus,
  ReportLockedError,
  STATUS_AFTER,
  hasLetterContent,
  normaliseLetterStatus,
  stripHiddenLetterNodes,
  stripStatusLines,
} from '../letter';
import { priorReportKind, readPriorReportText } from '../priorReport';
import {
  DICOM_SR_SOURCE,
  buildDicomSrReportItems,
  filterNewDicomSrItems,
  normalizeDicomSrPriorText,
  parseDicomSrFile,
  resolveDicomSrReferences,
  resolvePriorStudyExamMetadata,
  type ParsedDicomSr,
} from '../dicomSr';
import type { PriorFileLike } from '../priorReport';
import { extractConfirmedOrderRecommendContext, extractNonPhiStudyContext, studyHeaderOf, studyLineOf, withOrderHeader } from '../studyMetadata';
import {
  AUTO_CHECK_BEFORE_SIGN_KEY,
  findUnreferencedSyncedMeasurements,
  isReportCheckPayload,
  isReportCheckResultCurrent,
  normalizeReportCheckResult,
  reportCheckItemsFingerprint,
  type ReportCheckResult,
  type UnreferencedMeasurement,
} from '../reportCheck';
import {
  extractRecommendSignal,
  hasRecommendSignal,
  normalizeTemplateRecommendResponse,
  shouldTriggerTemplateRecommendation,
  type TemplateRecommendation,
} from '../templateRecommendation';
import {
  applyAiHighlightsAfterGenerate,
  captureAiHighlightSnapshot,
} from '../aiHighlight';
import {
  buildStructuredReportExport,
  hasStructuredContent,
  structuredReportCsv,
  structuredReportJson,
} from '../exportStructured';
import { injectExportHeaderIntoHtml } from '@hartren/reporting';
import { buildExportHtml, downloadHtml, downloadPdf, embedImages, exportFileName, printHtml, saveBlob } from '../template/exportHtml';
import { downloadBlob } from '../downloadFile';
import {
  buildClientDicomSrDisplaySet,
  buildDicomSrMetadataFromStudy,
  type ClientDicomSrDisplaySet,
  type DicomSrExportResponse,
  type DicomSrStowRsResponse,
} from '../dicomSrDisplaySet';
import { jumpToField, requiredFieldCheck, requiredFieldMessage } from '../template/omitEmptyOptional';
import { reportClipboardHtml, reportPlainText, writeReportToClipboard } from '../copyReport';
import { renderPdf } from '../template/exportPdf';
import { findListedTemplate, normalizeTemplateChoiceState, pickInitialTemplate, savedTemplateMissingMessage } from '../template/templateOwner';
import type { TemplateChoiceState } from '../template/templateOwner';
import type { TemplateDefaultNotice, TemplateDefaults } from '../template/templateOwner';
import { normaliseTemplates, withGenerativeContainers } from '../template/normaliseTemplates';
import { formatDateIso, formatSignedAtIso, readPath, readUserPath, resolvePlaceholders, type ServerMergeContextResponse } from '../template/placeholders';
import { syncTemplateFromDom } from '../template/syncFromDom';
import { buildEditorHtml, renderKeyImages } from '../template/templateHtml';
import type {
  ApplyOutcome,
  EvidenceLinkChange,
  RenderFailure,
  Report,
  ReportItem,
  ReportSession,
  ReportTemplate,
  StaleChange,
  StaleReason,
} from '../types';
import { reportStudyOf } from '../findingLinks';
import { linkGeneratedFindings } from '../letterFindingLinks';
import { REPORTING_EVENTS } from './events';
import {
  comparisonFactsForRows,
  hasPriorForComparison,
  hasReviewedCurrentCandidate,
  parsePriorComparisonRows,
  type PriorComparisonRow,
  type PriorLesionLinkRequest,
} from '../priorComparison';
import { StaleTracker } from './StaleTracker';
import { errorLabel } from '../../utils/errorLabel';
import { MAX_IMAGE_BYTES, isAllowedImageType } from '../imageLimits';

const RENDER_FAILURE_TITLE = 'Generate failed';
const GENERATE_FAILURE_MESSAGE = 'Generate failed. Your report is still here, try again.';

/** Long enough for the sanitizer sentence; short enough that a stack trace is not shown. */
const DETAIL_MAX_LENGTH = 300;

/**
 * True when Generate should show the server's own sentence: a problem+json
 * `PromptSanitizationFailed` title, or a 503 problem+json body, and only when
 * that sentence is at most DETAIL_MAX_LENGTH characters.
 */
function hasServerProvidedDetail(error: ReportApiError): boolean {
  const message = error.messages?.[0];
  if (!message || message.length > DETAIL_MAX_LENGTH) {
    return false;
  }
  if (message === 'Something went wrong. Your report is still here, try again.') {
    return false;
  }
  if (error.status !== undefined && message === `The server answered ${error.status}.`) {
    return false;
  }
  if (error.title === 'PromptSanitizationFailed') {
    return true;
  }
  return error.status === 503 && error.problemJson === true;
}

const LETTER_FAILURE_TITLES: Record<LetterAction | 'autosave', string> = {
  SaveDraft: 'The report could not be saved',
  Prelim: 'The preliminary could not be issued',
  Sign: 'The report could not be signed',
  autosave: 'The report could not be saved',
};

/** How long the letter waits after the last change before it is saved on its own. */
export const AUTOSAVE_DELAY_MS = 1500;

/** A left letter that failed to save is retried on its own this many times, from this delay, doubling. */
export const LEFT_RETRY_LIMIT = 4;
export let LEFT_RETRY_BASE_MS = 2000;
/** Tests only. */
export function setLeftRetryBaseMs(ms: number): void {
  LEFT_RETRY_BASE_MS = ms;
}

/** Where the letter stands with the server, as the panel shows it next to the actions. */
export type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';

/** The letter as it was when a save was asked for: what gets sent, and for which session. */
interface LetterCopy {
  session: ReportSession;
  reportId: string | null;
  letterHtml: string;
  templateId: string;
  epoch: number;
  revision: number;
  /** A preliminary letter stays preliminary when it saves itself. */
  preliminary: boolean;
  /** The sign-in it was written under (see forgetKeptLetters): a copy from before a sign-out is never sent. */
  account: number;
  handEdited: boolean;
}

/**
 * A left letter is not kept or tried again after these answers: they will not change by trying again
 * (400 refused, 403 not allowed, 404 no such report, 409 signed, 413 too large).
 */
const FINAL_SAVE_STATUSES = new Set([400, 403, 404, 409, 413]);

/** Prelim or Sign refused because required fields are empty. */
export const REQUIRED_FIELDS_TITLE = 'Fill in the required fields';

export type RequiredFieldAction = 'sign' | 'prelim';

/** What omitEmptyOptional.js requiredFieldCheck returns. */
export interface RequiredFieldCheck {
  mode: 'block' | 'warn' | 'off';
  missing: { label: string; field: Element }[];
  blocked: boolean;
}

function isFinalSaveError(error: unknown): boolean {
  return (error instanceof ReportApiError && error.status !== undefined && FINAL_SAVE_STATUSES.has(error.status)) || isReportGone(error);
}

/** How long the Assistant's delete waits for the radiologist's answer before the item is kept. */
export const REMOVAL_QUESTION_TIMEOUT_MS = 120_000;
const LEFT_NOT_SAVED_TITLE = 'Your last changes to the previous report were not saved';
const CHANGED_ELSEWHERE_MESSAGE = 'That report was changed somewhere else after you left it, so the newer version was kept.';
const SIGNED_OUT_MESSAGE = 'You signed out or switched accounts before they could be saved, so they were not kept.';
const CHOOSE_FIRST: RenderFailure = {
  title: 'Choose which version to keep first',
  messages: ['This report was changed somewhere else. Keep yours or show the newer one, then try again.'],
};
const NEWER_SHOWN: RenderFailure = {
  title: 'This report was changed somewhere else',
  messages: ['The newer version is now shown. Check it, then try again.'],
};

/** What reading the server's letter of the open report found (see checkOpenLetter). */
type OpenLetterCheck = 'same' | 'reloaded' | 'conflict' | 'stale';

/** The server's letter replaced the one on screen (see checkOpenLetter): the panel says so. */
export interface LetterReplaced {
  /** It was signed somewhere else. */
  signed: boolean;
  /** Changes on screen that the server did not have were dropped (only when it was signed). */
  lost: boolean;
}

/**
 * A kept letter's report does not exist under the account it is sent with: 404, or the server's own
 * "not found" (the API answers a report missing from the tenant with a 500 for now).
 */
function isReportGone(error: unknown): boolean {
  if (!(error instanceof ReportApiError)) {
    return false;
  }
  if (error.status === 404 || error.code === 'not_found' || error.code === 'report_not_found') {
    return true;
  }
  return error.status !== undefined && error.status >= 500 && error.messages.some(message => /\bnot found\b/i.test(message));
}

/** Server times (`letterUpdatedAt`) in order. Unreadable times count as different, not older. */
function isLaterServerTime(server: string | null | undefined, known: string | null | undefined): boolean {
  if (!server) {
    return false;
  }
  if (!known) {
    return true;
  }
  const a = Date.parse(server);
  const b = Date.parse(known);
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return server !== known;
  }
  return a > b;
}

/** The open study as the placeholders see it. */
export interface StudyMetadata {
  studyInstanceUID: string;
  /** A naturalised DICOM instance of the study (tag name -> value). */
  instance: unknown;
}

export interface ReportingDataServiceDeps {
  api: ReportApiClient;
  /** Reads the study that is open in the viewer, for `{{D:...}}` placeholders. */
  getStudyMetadata?: () => StudyMetadata | null | undefined;
  /** Reads the display sets loaded in the viewer, to resolve SR references on manually uploaded .dcm files. */
  getDisplaySets?: () => readonly unknown[];
  /** The template uid the site asked this study to open in, if any (`template=<uid>`). */
  getPreferredTemplateId?: () => string | null | undefined;
  /** Host-configured fallback template ID when no saved, preferred, default, or recently chosen template applies. */
  getFallbackTemplateId?: () => string | null | undefined;
  now?: () => Date;
  /** Makes a `blob:` URL for fetched picture bytes. Replaced in tests. */
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  /** Delay before a change to the letter is saved on its own. Default {@link AUTOSAVE_DELAY_MS}. */
  autosaveDelayMs?: number;
  /** The confirmed HL7 orders' exam reason changed (null: none), for the Assistant's Study context. */
  onOrderExamReason?: (reason: string | null, reportId: string | null) => void;
  /** Automatically load HL7 order priors and FHIR SMART priors on study/order open. Defaults to config (`true`). */
  autoLoadPriors?: boolean;
  /** Optional lookback window in years for FHIR SMART prior lookups. Defaults to config (server default when omitted). */
  priorLookbackYears?: number;
  /**
   * Reads active SMART launch credentials for FHIR prior lookups; may be async and should return a fresh
   * (refreshed) token. Defaults to the non-expired SMART launch in this viewer's own sessionStorage.
   */
  getSmartPriorsContext?: SmartPriorsContextProvider;
}

export type InitState = 'idle' | 'loading' | 'ready' | 'error';

export interface RenderFinished {
  outcome: ApplyOutcome;
  /** Ids of the report items the model says it used. */
  citedItemIds: string[];
  /** Findings that fit no AI field. */
  unplacedFindings: ReportItem[];
  /** False when there is no **Other** field to list them in. */
  unplacedShown: boolean;
}

/** The letter as the panel needs to know it. */
export interface LetterState {
  /** The server's status. `Draft` until a letter has been saved. */
  status: LetterStatus;
  /** A letter has been saved on the server (in any status). */
  saved: boolean;
  /** UTC time of the last save. */
  updatedAt: string | null;
  /** There is a letter on screen: generated, restored or saved. */
  hasLetter: boolean;
  /** Signed: nothing can be changed any more. */
  locked: boolean;
  /** Hand edits since the letter was last generated or saved. */
  edited: boolean;
  /**
   * The letter may hold hand-typed text that Generate could replace: edited since the last Generate
   * (a save does not clear it), or a saved letter loaded from the server, whose edits cannot be told apart.
   */
  handEdited: boolean;
  /**
   * The user typed in the preview since the last Generate (or since the letter was opened). Generate
   * carries a warning while it is true. A saved letter loaded back does not set it.
   */
  previewEdited: boolean;
  /** The preview is read-only until the user presses Edit and confirms (always false once signed). */
  previewLocked: boolean;
  /** Prelim or Sign (or a save the user asked for) is running: the panel waits for it. */
  saving: boolean;
  /** The letter on screen has changes the server does not have yet. */
  unsaved: boolean;
  /** The letter saves itself: where that stands. `failed` stays until a save succeeds. */
  autosave: AutosaveStatus;
  /** Save state of the draft's template choice. */
  templateSave?: 'saving' | 'saved' | 'failed';
  /**
   * Edits of a report that was left (another study or session opened) could not be saved yet. They
   * are kept and retried; the panel says so until they are saved. Saves of the open letter do not
   * clear this.
   */
  leftUnsaved: boolean;
  /**
   * The server has a newer letter of this report than the one on screen (saved somewhere else while
   * the viewer was hidden), and the screen has changes of its own. Nothing is saved until the user
   * keeps theirs (keepMyLetter) or takes the newer one (showNewerLetter).
   */
  newerElsewhere: boolean;
}

export interface LetterFailed {
  action: LetterAction | 'autosave';
  failure: RenderFailure;
  /** About a report that was left, not the open letter: saves of the open letter do not clear it. */
  left?: boolean;
  /** Trying again unchanged will not help (refused, not allowed, gone, signed, too large). */
  final?: boolean;
  /** A save conflict with a newer version elsewhere, not an ordinary failure. */
  conflict?: boolean;
}

const itemId = itemKey;

/**
 * Everything the Reporting panel knows about the report of the current session: its items, the
 * templates, the working template, the letter and its status, the stale state, and the render.
 *
 * It is the object the rest of the extension talks to. It does not touch the DOM: the editor is
 * attached through {@link EditorPort}.
 * Requests that finish after the session or template changed are discarded.
 */

/**
 * One section of the printable report, the same rule as the standalone report editor's letterCopyRoot: the
 * section with that data-section-name, or null when it is not there or holds only its title.
 */
function sectionCopyRoot(body: HTMLElement, sectionName: string): HTMLElement | null {
  const section = Array.from(body.querySelectorAll<HTMLElement>('section[data-section-name]')).find(
    node => node.getAttribute('data-section-name') === sectionName
  );
  if (!section) {
    return null;
  }
  const words = Array.from(section.childNodes)
    .filter(node => !(node.nodeType === 1 && /^(H[1-6]|HEADER)$/i.test((node as Element).tagName)))
    .map(node => node.textContent ?? '')
    .join('')
    .trim();
  return words ? section : null;
}
export default class ReportingDataService extends PubSubService {
  static EVENTS = REPORTING_EVENTS;

  private readonly api: ReportApiClient;
  /** The open report's HL7 order(s). */
  private readonly orders: OrderStatus;
  private readonly getStudyMetadata?: () => StudyMetadata | null | undefined;
  private readonly getDisplaySets?: () => readonly unknown[];
  private readonly getPreferredTemplateId?: () => string | null | undefined;
  private readonly getFallbackTemplateId?: () => string | null | undefined;
  private readonly autoLoadPriorsOption?: boolean;
  private readonly priorLookbackYearsOption?: number;
  private readonly getSmartPriorsContext: SmartPriorsContextProvider;
  private priorNotice: string | null = null;
  /** Lookups that succeeded for the open report. A failed lookup is not recorded, so it is tried again. */
  private readonly loadedOrderPriorKeys = new Set<string>();
  private readonly loadedSmartPriorKeys = new Set<string>();
  /** Lookups in flight, so concurrent triggers do not send the same request twice. */
  private readonly pendingOrderPriorKeys = new Set<string>();
  private readonly pendingSmartPriorKeys = new Set<string>();
  private readonly now: () => Date;
  private readonly createObjectUrl: (blob: Blob) => string;
  private readonly revokeObjectUrl: (url: string) => void;

  private session: ReportSession | null = null;
  private reportId: string | null = null;
  /** The report's StudyID when it is a DICOM UID; otherwise null (manual links are refused). */
  private reportStudy: string | null = null;
  /** Bumped whenever the session changes; answers that belong to an older value are dropped. */
  private epoch = 0;

  private items: ReportItem[] = [];
  private templates: ReportTemplate[] = [];
  private selected: ReportTemplate | undefined;
  /**
   * Kept across sessions: a new session starts on the template the radiologist last used, but only when no
   * default applies (a set default always wins for a new report).
   */
  private lastTemplateId: string | null = null;
  /** GET /TemplateDefaults, the same server-side preference the standalone report editor reads. Null when unavailable. */
  private templateDefaults: TemplateDefaults | null = null;
  /** The one-time fallback notice on screen (acknowledged when shown), or null. */
  private templateNotice: TemplateDefaultNotice | null = null;
  /**
   * The saved letter's template could not be found (404): the warning the panel shows, naming it. While it is
   * set and no template is picked, the saved letter is shown read-only and nothing is generated or saved.
   */
  private templateWarning: { templateId: string; message: string } | null = null;
  private readonly acknowledgedNotices = new Set<string>();
  private userData: Record<string, unknown> = {};
  private mergeContext: ServerMergeContextResponse | null = null;

  private editor: EditorPort | null = null;
  private readonly stale = new StaleTracker();
  private lastStale = false;

  private initState: InitState = 'idle';
  private initFailure: RenderFailure | null = null;
  private initPromise: Promise<void> | null = null;

  private renderPromise: Promise<boolean> | null = null;
  private zeroFindingsConfirmPending = false;
  private renderAbort: AbortController | null = null;

  private pending = { create: 0, write: 0 };
  /** Item writes in flight, so Generate can wait for them. */
  private inflightWrites = new Set<Promise<unknown>>();
  /** Open add and edit rows: each saves what it holds when asked (see `flushPendingEdits`). */
  private pendingEdits = new Set<() => Promise<boolean>>();
  private cited = new Set<string>();
  /** The Assistant's delete waiting on the radiologist: the item and how to answer. */
  private removalQuestion: { item: ReportItem; answer: (confirmed: boolean) => void } | null = null;
  /** Items added, changed or removed since the last render: id -> type. */
  private dirty = new Map<string, string>();

  // the letter
  private letterStatus: LetterStatus | null = null;
  private letterUpdatedAt: string | null = null;
  /**
   * The report's order header (patient name, MRN, accession) as the server saved it when an order was confirmed, for the
   * CSV and JSON export only. Kept from the last report read, and read again when the order status settles, so the export
   * itself never waits on the network (a phone only opens the saved file from the tap itself).
   */
  private orderHeader: Report['header'] = null;
  private reportStudyMetadata: Report['studyMetadata'] = null;
  private reportStudyInstanceUid: string | null = null;
  /** A letter loaded from the server, waiting for the editor and the template it was written in. */
  private restored: { html: string; templateId: string | null } | null = null;
  private edited = false;
  private handEdited = false;
  private previewEdited = false;
  /** Edit was pressed and confirmed: the preview takes typing until Generate or another report. */
  private previewUnlocked = true;
  private reportCheckResult: ReportCheckResult | null = null;
  private reportCheckLoading = false;
  private reportCheckDismissed = false;
  private reportCheckError = '';
  private reportCheckCache: { key: string; result: ReportCheckResult } | null = null;
  /** Content fingerprint the displayed check result belongs to; null when none is displayed. */
  private reportCheckShownFingerprint: string | null = null;
  private templateRecommendations: TemplateRecommendation[] = [];
  private templateRecDismissed = false;
  private manualTemplatePick = false;
  private templateRecRequestedKey = '';
  private saving = false;
  private lastLetterKey = '';
  /**
   * Saves run one after the other, in the order they were asked for. Each one reads the letter when
   * it starts, so a save asked for while another is running sends the newer letter, never the old one.
   */
  private saveChain: Promise<unknown> = Promise.resolve();
  /** A draft save that is queued and has not started yet: a second request joins it. */
  private queuedDraft: Promise<boolean> | null = null;
  private readonly autosaveDelayMs: number;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped on every change to the letter, so a save knows whether it caught the latest one. */
  private letterRevision = 0;
  private savedRevision = 0;
  private autosaveStatus: AutosaveStatus = 'idle';
  /** Letters of reports that were left and could not be saved yet, by report id: retried until saved. */
  private leftCopies = new Map<string, LetterCopy>();
  private leftRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private leftRetryCount = 0;
  /**
   * By report id: every save of that report still queued or running (see setSession). A left letter
   * is sent after them, so an older letter of the same report never lands last. Reports do not wait
   * for each other.
   */
  private leftChains = new Map<string, Promise<unknown>>();
  /**
   * By report id: the server's `letterUpdatedAt` of the last letter this tab saved or loaded. A kept
   * letter is not sent, or opened, over a letter the server saved later (the standalone report editor).
   */
  private knownLetterTimes = new Map<string, string | null>();
  /** Kept letters whose first save failed: before each retry the server's letter is checked first. */
  private failedOnce = new WeakSet<LetterCopy>();
  /** Bumped on sign-out and tenant change: kept letters from before are dropped, never sent. */
  private accountEpoch = 0;
  /** The sign-in the open letter's changes were made under. */
  private sessionAccount = 0;
  /** Reads the tenant picked in this tab (see watchAccount). */
  private accountKeyOf: (() => string | null) | null = null;
  private lastAccountKey: string | null = null;
  /** The letter just loaded is a left letter that the server does not have yet: save it once shown. */
  private adoptLeftLetter: LetterCopy | null = null;
  /** The newest left letter queued for each report: an older one still queued is not sent. */
  private latestLeft = new Map<string, LetterCopy>();
  /**
   * The viewer was hidden (the tab, or a hosting page hiding it with CSS while the standalone report editor is
   * open). The letter on screen was read from the server before that and may be older than the
   * server's now: before the next save of the open letter, or when the viewer is shown or used
   * again, the server's letter is read first (see checkOpenLetter).
   */
  private letterCheckNeeded = false;
  /** The read started by refreshIfChangedElsewhere, so several triggers share one. */
  private letterCheckRun: Promise<void> | null = null;
  /**
   * refreshIfChangedElsewhere already found the server's letter unchanged since the viewer was hidden.
   * Further focus or clicks do not read it again; the next save still does, once (a focus event can
   * come while the app still hides the viewer, before the standalone report editor saved).
   */
  private refreshedSinceHidden = false;
  /** See LetterState.newerElsewhere: the server's time of that newer letter. */
  private newerElsewhere: { serverTime: string | null } | null = null;
  /** The queued draft save reads the server's letter first (queued after the viewer was hidden). */
  private queuedDraftChecks = false;

  /** Pictures of stored images, by item id. A failed fetch is not kept, so it can be tried again. */
  private imageUrls = new Map<string, Promise<string | null>>();

  constructor(deps: ReportingDataServiceDeps) {
    super(ReportingDataService.EVENTS);
    this.api = deps.api;
    this.getStudyMetadata = deps.getStudyMetadata;
    this.getDisplaySets = deps.getDisplaySets;
    this.getPreferredTemplateId = deps.getPreferredTemplateId;
    this.getFallbackTemplateId = deps.getFallbackTemplateId ?? (() => resolveHartrenConfig().reporting.fallbackTemplateId);
    this.autoLoadPriorsOption = deps.autoLoadPriors;
    this.priorLookbackYearsOption = deps.priorLookbackYears;
    this.getSmartPriorsContext = deps.getSmartPriorsContext ?? (() => readStoredSmartPriorsContext());
    this.now = deps.now ?? (() => new Date());
    this.createObjectUrl = deps.createObjectUrl ?? (blob => URL.createObjectURL(blob));
    this.revokeObjectUrl = deps.revokeObjectUrl ?? (url => URL.revokeObjectURL(url));
    this.autosaveDelayMs = deps.autosaveDelayMs ?? AUTOSAVE_DELAY_MS;
    this.orders = new OrderStatus({
      api: deps.api,
      getReportId: () => this.reportId,
      getStudyMetadata: deps.getStudyMetadata,
      onExamReason: deps.onOrderExamReason,
    });
    // A confirmed order writes the report header on the server: read it again once the order status settles.
    this.subscribeOrders();
  }

  /**
   * Subscribes to the order status for the order-header refresh. Idempotent: a second call while subscribed does nothing.
   * The service is registered once and outlives onModeExit, which calls destroy(); mode enter calls this again.
   */
  subscribeOrders(): void {
    if (this.unsubscribeOrders) {
      return;
    }
    this.unsubscribeOrders = this.orders.subscribe(state => {
      if (state.kind === 'ready' && !state.confirming) {
        void this.refreshOrderHeader(state.reportId);
        void this.autoLoadOrderPriorsForState(state.reportId, state.match);
        void this.triggerTemplateRecommendation();
      }
    });
  }

  /** Reads the report's order header again. Best effort: a failed read keeps the last one. */
  private async refreshOrderHeader(reportId: string): Promise<void> {
    const session = this.session;
    if (!session || this.reportId !== reportId || typeof this.api.getReport !== 'function') {
      return;
    }
    try {
      const report = await this.api.getReport(session.sessionId, reportId);
      if (this.session?.sessionId === session.sessionId && this.reportId === reportId) {
        this.orderHeader = report?.header ?? null;
        this.reportStudyMetadata = report?.studyMetadata ?? null;
        this.reportStudyInstanceUid = typeof report?.studyID === 'string' && report.studyID.trim() ? report.studyID.trim() : null;
      }
    } catch {
      // Keep the last header; the export falls back to the DICOM values for anything missing.
    }
  }

  /** The open report's HL7 order status. The panel asks it to check when a report opens. */
  getOrders(): OrderStatus {
    return this.orders;
  }

  // ---- session ----------------------------------------------------------------------------

  getSession(): ReportSession | null {
    return this.session;
  }

  getReportId(): string | null {
    return this.reportId;
  }

  /**
   * Points the service at a session (or at none). Everything that belonged to the previous session
   * is dropped, and any request still running for it is cancelled and its answer ignored.
   */
  setSession(session: ReportSession | null): void {
    const sameSession =
      this.session?.sessionId === session?.sessionId &&
      (this.session?.reportId ?? null) === (session?.reportId ?? null);
    if (sameSession) {
      return;
    }

    // Edits not saved yet belong to the session being left: send them before it is let go, but only
    // after every save of that report already queued or running, so an older letter can never land
    // last and overwrite them.
    const leaving = this.hasUnsavedLetter() ? this.copyLetter() : null;
    if (leaving && (this.newerElsewhere || this.letterCheckNeeded)) {
      // The server may have a newer letter of that report (saved while the viewer was hidden): read
      // it first, as before a retry, so these edits are not sent over it.
      this.failedOnce.add(leaving);
    }
    const previousSaves = this.saveChain;
    const leftReportId = this.reportId;
    this.cancelAutosave();
    this.cancelLinkRefresh();
    this.letterCheckNeeded = false; // the next report is read from the server when it opens
    this.letterCheckRun = null;
    this.refreshedSinceHidden = false;
    this.newerElsewhere = null;

    // A delete question belongs to the report it was asked on.
    this.removalQuestion?.answer(false);
    this.epoch += 1;
    this.renderAbort?.abort();
    this.renderAbort = null;
    this.renderPromise = null;
    this.saveChain = Promise.resolve();
    this.queuedDraft = null;
    this.queuedDraftChecks = false;
    this.adoptLeftLetter = null;
    this.saving = false;
    this.letterRevision = 0;
    this.savedRevision = 0;
    this.autosaveStatus = 'idle';
    this.templateSave = null;
    this.editor?.setLoading(false);

    this.session = session ? { ...session } : null;
    this.reportId = session?.reportId ?? null;
    this.orders.reset();
    this.loadedOrderPriorKeys.clear();
    this.loadedSmartPriorKeys.clear();
    this.pendingOrderPriorKeys.clear();
    this.pendingSmartPriorKeys.clear();
    this.setPriorNotice(null);
    this.items = [];
    // The previous report's prior lesion comparison must not stay visible or be sent with Generate,
    // and a response still on its way for it is dropped.
    this.priorComparisonSeq += 1;
    this.priorComparisonRows = [];
    this.priorComparisonReportId = null;
    this.priorComparisonItemsKey = null;
    this.priorComparisonFresh = false;
    this.reportStudy = null;
    this.templates = [];
    this.selected = undefined;
    this.templateWarning = null;
    this.userData = {};
    this.mergeContext = null;
    this.cited = new Set();
    this.dirty = new Map();
    this.letterStatus = null;
    this.letterUpdatedAt = null;
    this.orderHeader = null;
    this.reportStudyMetadata = null;
    this.reportStudyInstanceUid = null;
    this.restored = null;
    this.edited = false;
    this.handEdited = false;
    this.previewEdited = false;
    this.previewUnlocked = true;
    this.reportCheckResult = null;
    this.reportCheckLoading = false;
    this.reportCheckDismissed = false;
    this.reportCheckError = '';
    this.reportCheckCache = null;
    this.reportCheckShownFingerprint = null;
    this.templateRecommendations = [];
    this.templateRecDismissed = false;
    this.manualTemplatePick = false;
    this.templateRecRequestedKey = '';
    this.releaseImages();
    this.initPromise = null;
    this.initFailure = null;
    this.setInitState('idle');
    this.stale.reset();
    this.emitStale('reset');
    this.pending = { create: 0, write: 0 };
    this.broadcast(ReportingDataService.EVENTS.BUSY_CHANGED, this.getBusy());
    this.editor?.setLocked(false);
    // A new report opens read-only: the empty editor cannot be typed in before its template loads.
    this.editor?.setReadOnly?.(true);
    this.editor?.setHtml('');
    this.emitLetter();

    this.sessionAccount = this.accountEpoch;
    this.broadcast(ReportingDataService.EVENTS.SESSION_CHANGED, { session: this.session });

    if (leftReportId) {
      // Opening that report again waits for these (and only these) before it reads the letter.
      this.chainLeft(leftReportId, previousSaves);
    }
    if (leaving) {
      void this.queueLeftLetter(leaving);
    }
  }

  // ---- loading ----------------------------------------------------------------------------

  getInitState(): InitState {
    return this.initState;
  }

  getInitFailure(): RenderFailure | null {
    return this.initFailure;
  }

  /**
   * Loads the report, the templates and the user's placeholder data, then selects a template and
   * shows it. A letter saved earlier is shown in the template it was written in. Safe to call
   * repeatedly: one load runs at a time, and a failed load can be retried.
   */
  initialize(): Promise<void> {
    if (!this.session) {
      return Promise.resolve();
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    const epoch = this.epoch;
    const session = this.session;
    this.initFailure = null;
    this.setInitState('loading');

    const load = async () => {
      try {
        const [report, templates, userData, defaults] = await Promise.all([
          this.loadReport(session),
          this.api.listTemplates(),
          // Placeholders are a nicety: a failure here must not stop the editor from opening.
          this.api.getUserData().catch(() => ({} as Record<string, unknown>)),
          // So are the defaults: without them (an older API) the picker opens as before.
          this.loadTemplateDefaults(),
        ]);
        if (epoch !== this.epoch) {
          return;
        }

        this.items = report.items;
        this.orderHeader = report.header ?? null;
        this.reportStudyMetadata = report.studyMetadata ?? null;
        this.reportStudyInstanceUid = typeof report.studyID === 'string' && report.studyID.trim() ? report.studyID.trim() : this.reportStudyInstanceUid;
        this.adoptReportStudy(report);
        this.stale.reset();
        this.dirty = new Map();
        this.userData = userData;
        const isSignedReport = normaliseLetterStatus(report?.letterStatus) === 'Signed';
        const loadedReportId = report?.reportID ?? null;
        let mergeContext: ServerMergeContextResponse | null = null;
        if (!isSignedReport && loadedReportId && typeof this.api.getReportMergeContext === 'function') {
          mergeContext = await this.api.getReportMergeContext(loadedReportId).catch(() => null);
        }
        // Another report opened while its merge context loaded: nothing of this load may reach it.
        if (epoch !== this.epoch) {
          return;
        }
        this.mergeContext = mergeContext;
        this.templates = normaliseTemplates(templates);
        // Pickers list published (ACTIVE) templates only. A letter written in a draft or a retired template
        // reopens in that template, fetched by its exact id, and is never moved to another one on its own.
        // A network or server error fails the load (initFailure, and the panel's retry); a 404 opens the
        // report with a warning and no template picked.
        const savedTemplateId = report.templateId;
        let missingTemplateId: string | null = null;
        if (savedTemplateId && !findListedTemplate(this.templates, savedTemplateId)) {
          const fetched = await this.api.getTemplate(savedTemplateId);
          if (epoch !== this.epoch) {
            return;
          }
          if (fetched) {
            this.templates = normaliseTemplates([...this.templates, fetched]);
          } else {
            missingTemplateId = savedTemplateId;
          }
        }
        this.templateWarning = missingTemplateId
          ? { templateId: missingTemplateId, message: savedTemplateMissingMessage(missingTemplateId) }
          : null;
        this.takeLetterFrom(report);
        const adopted = this.adoptLeftLetter;
        this.adoptLeftLetter = null;
        if (adopted && adopted.reportId === this.reportId) {
          // The open letter carries these edits now: they save as the open letter, not as a left one.
          this.forgetLeft(adopted.reportId as string, adopted);
          this.latestLeft.delete(adopted.reportId as string);
          // The server copy does not include the unsaved edits: keep whether they were hand edits.
          if (typeof adopted.handEdited === 'boolean') {
            this.handEdited = adopted.handEdited;
          }
          this.letterRevision += 1; // unsaved until the server has it
        }
        this.emitStale('loaded');
        this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });

        this.setTemplateDefaults(defaults);

        // The template the saved letter was written in comes first, so it is never shown in another one.
        // Then the one the site asked for (`template=<uid>`), the user's own default, the organization
        // default (each only while published), then, only when no default applies, the last used and the
        // flagged one, then the first.
        // The saved template could not be found: no template is picked for this letter until the user picks one.
        const persistedChoice = normalizeTemplateChoiceState(report.templateChoiceState);
        if (persistedChoice === 'manual' || persistedChoice === 'accepted') {
          this.manualTemplatePick = true;
          this.templateRecDismissed = true;
        } else if (persistedChoice === 'dismissed') {
          this.templateRecDismissed = true;
        }

        const initial = missingTemplateId
          ? undefined
          : pickInitialTemplate(this.templates, {
              savedTemplateId: report.templateId,
              preferredTemplateId: this.getPreferredTemplateId?.(),
              defaults: this.templateDefaults,
              lastTemplateId: this.lastTemplateId,
              fallbackTemplateId: this.getFallbackTemplateId?.(),
            });

        // The saved letter's template can be listed under another form of its id ("{userId}/{uid}" saved, a bare
        // personal uid listed): it is the same template, so the saved letter is shown in it, not an empty one
        // (which the next automatic save would have written over the saved letter).
        if (initial && this.restored?.templateId && initial === findListedTemplate(this.templates, this.restored.templateId)) {
          this.restored = { ...this.restored, templateId: initial.templateId };
        }

        this.setInitState('ready');
        if (initial) {
          this.selectTemplate(initial.templateId, { quiet: true, choiceState: 'automatic' });
          if (!report.templateId && !this.isLocked()) {
            void this.persistTemplateChoice(initial.templateId, 'automatic');
          }
        } else if (missingTemplateId) {
          this.showTemplate();
          this.syncEditorLock();
        }
        this.emitLetter();
        if (this.isAutoLoadPriorsEnabled() && !this.isLocked()) {
          void this.autoLoadSmartPriorsFromContext(epoch);
        }
        void this.triggerTemplateRecommendation();
      } catch (error) {
        if (epoch !== this.epoch) {
          return;
        }
        this.initFailure = toFailure(error, 'The report could not be loaded');
        this.initPromise = null;
        this.setInitState('error');
      }
    };

    this.initPromise = load();
    return this.initPromise;
  }

  /** Tries a failed load again. */
  retryInitialize(): Promise<void> {
    if (this.initState === 'error') {
      this.initPromise = null;
    }
    return this.initialize();
  }

  private async loadReport(session: ReportSession): Promise<Report> {
    if (this.reportId) {
      // Coming back to a report whose last edits are still waiting to be saved: send them first, so
      // what loads is the newest letter.
      // Only this report's saves are waited for, not those of other reports that were left.
      const reportId = this.reportId;
      this.checkAccount();
      const pending = this.leftChains.get(reportId);
      if (pending) {
        await pending;
      }
      if (this.leftCopies.has(reportId)) {
        await this.retryLeftLetter(reportId);
      }
      const report = await this.api.getReport(session.sessionId, reportId);
      const unsaved = this.leftCopies.get(reportId);
      if (unsaved) {
        if (normaliseLetterStatus(report.letterStatus) === 'Signed' || this.changedElsewhere(reportId, report)) {
          // Signed, or saved later somewhere else (the standalone report editor): the server's letter wins.
          const signed = normaliseLetterStatus(report.letterStatus) === 'Signed';
          this.dropLeftLetter(
            unsaved,
            signed ? 'It has been signed.' : 'It was changed somewhere else after you left it, so the newer version is shown.',
            'Your last changes to this report were not applied'
          );
          return report;
        }
        // Still not on the server: open the letter as it was left, and let it save itself from here.
        this.adoptLeftLetter = unsaved;
        return { ...report, letterHtml: unsaved.letterHtml, templateId: unsaved.templateId };
      }
      return report;
    }
    const created = await this.api.createReport(session.sessionId);
    this.reportId = created.reportID ?? null;
    return created;
  }

  private async ensureReportId(): Promise<string> {
    if (!this.session) {
      throw new Error('There is no reporting session.');
    }
    if (!this.reportId) {
      const created = await this.api.createReport(this.session.sessionId);
      if (!created.reportID) {
        throw new Error('The server did not create a report.');
      }
      this.reportId = created.reportID;
    }
    return this.reportId;
  }

  private setInitState(state: InitState): void {
    this.initState = state;
    this.broadcast(ReportingDataService.EVENTS.INIT_STATE_CHANGED, {
      state,
      failure: this.initFailure,
    });
  }

  // ---- templates --------------------------------------------------------------------------

  getTemplates(): ReportTemplate[] {
    return this.templates;
  }

  getSelectedTemplate(): ReportTemplate | undefined {
    return this.selected;
  }

  // ---- template defaults ------------------------------------------------------------------------

  /** The defaults for new reports, or null when the API has none. Picking a template never changes them. */
  getTemplateDefaults(): TemplateDefaults | null {
    return this.templateDefaults;
  }

  /** The one-time fallback notice to show, or null. */
  getTemplateNotice(): TemplateDefaultNotice | null {
    return this.templateNotice;
  }

  /** The warning for a saved letter whose template could not be found, or null. */
  getTemplateWarning(): { templateId: string; message: string } | null {
    return this.templateWarning;
  }

  dismissTemplateNotice(): void {
    if (!this.templateNotice) return;
    this.templateNotice = null;
    this.broadcast(ReportingDataService.EVENTS.TEMPLATE_DEFAULTS_CHANGED, { defaults: this.templateDefaults });
  }

  private async loadTemplateDefaults(): Promise<TemplateDefaults | null> {
    try {
      return typeof this.api.getTemplateDefaults === 'function' ? (await this.api.getTemplateDefaults()) ?? null : null;
    } catch {
      return null;
    }
  }

  private setTemplateDefaults(defaults: TemplateDefaults | null): void {
    this.templateDefaults = defaults ?? null;
    const notice = defaults?.notice;
    if (notice?.key && notice.message && !this.acknowledgedNotices.has(notice.key)) {
      // Shown once: acknowledged as soon as it is on screen; it stays until dismissed.
      this.acknowledgedNotices.add(notice.key);
      this.templateNotice = notice;
      void Promise.resolve(this.api.acknowledgeTemplateNotice?.(notice.key)).catch(() => undefined);
    }
    this.broadcast(ReportingDataService.EVENTS.TEMPLATE_DEFAULTS_CHANGED, { defaults: this.templateDefaults });
  }

  /**
   * Switches the template. What was typed into the current one is kept (it stays in that template's
   * working copy) and the editor is rebuilt for the new one. A signed report keeps its template.
   */
  selectTemplate(templateId: string, options: { quiet?: boolean; choiceState?: TemplateChoiceState } = {}): boolean {
    if (this.isLocked() && !options.quiet) {
      return false;
    }
    const next = this.templates.find(template => template.templateId === templateId);
    if (!next) {
      return false;
    }
    this.syncFromEditor();

    if (this.templateWarning && !this.selected) {
      // The saved letter's template could not be found and the user picked this one: the letter on screen
      // stays and is saved with this template from now on.
      if (this.restored) {
        this.restored = { ...this.restored, templateId: next.templateId };
      }
      this.templateWarning = null;
    }
    const previous = this.selected;
    this.selected = next;
    const explicitChoice = options.choiceState === 'manual' || options.choiceState === 'accepted' || (!options.quiet && options.choiceState === undefined);
    if (explicitChoice) {
      // Only explicit (manual or accepted) picks carry over to the next report; automatic/fallback picks never do.
      this.lastTemplateId = next.templateId;
    }
    if (!options.quiet && !this.isLocked()) {
      const stateToSave: TemplateChoiceState = options.choiceState ?? 'manual';
      void this.persistTemplateChoice(next.templateId, stateToSave);
    }
    this.showTemplate();
    this.syncEditorLock();
    this.broadcast(ReportingDataService.EVENTS.TEMPLATE_CHANGED, { selectedTemplate: next });

    // A different template shows a skeleton that holds no captured data yet.
    if (previous && previous.templateId !== next.templateId && !options.quiet) {
      this.stale.invalidateRendered();
      this.edited = false;
      this.handEdited = false;
      this.previewEdited = false;
      this.emitStale('template');
      this.emitLetter();
    }
    return true;
  }

  onTemplateChange(callback: (template: ReportTemplate | undefined) => void): () => void {
    return this.subscribe(ReportingDataService.EVENTS.TEMPLATE_CHANGED, (payload: any) =>
      callback(payload?.selectedTemplate)
    ).unsubscribe;
  }

  /**
   * Shows the selected template in the editor: the letter saved with it when there is one waiting,
   * else a fresh document built from the template.
   */
  private showTemplate(): void {
    if (this.editor && !this.selected && this.templateWarning && this.restored) {
      // No template picked (the saved one could not be found): show the saved letter as it is, read-only.
      this.editor.setHtml(this.restored.html, { resetHistory: true });
      return;
    }
    if (!this.editor || !this.selected) {
      return;
    }

    const restored = this.restored;
    if (restored && (!restored.templateId || restored.templateId === this.selected.templateId)) {
      this.restored = null;
      this.editor.setHtml(restored.html, { resetHistory: true });
      this.syncFromEditor();
      if (this.hasUnsavedLetter()) {
        this.scheduleAutosave(); // a left letter that was opened again before it could be saved
      }
      // A saved letter is a rendered report: it is current until captured data changes.
      this.stale.markRendered(this.stale.beginRender());
      this.syncEditorLock();
      this.emitStale('loaded');
      this.emitLetter();
      return;
    }

    const study = this.getStudyMetadata?.();
    const html = resolvePlaceholders(
      buildEditorHtml(this.selected),
      {
        getDicomValue: path => (study ? readPath(study.instance, path) : undefined),
        getUserValue: path => readUserPath(this.userData, path),
        dicomInstance: (study?.instance as Record<string, unknown>) ?? null,
        serverContext: this.mergeContext,
        userFields: this.userData as Record<string, string>,
        mode: 'draft',
        highlightUnresolved: true,
        skipReportTokens: true,
        now: this.now,
      }
    );
    this.editor.setHtml(html, { resetHistory: true });
    this.syncEditorLock();
    this.editor.setKeyImages(renderKeyImages(this.items));
  }

  /** Copies what is in the editor back into the working template. */
  syncFromEditor(): void {
    if (this.editor && this.selected) {
      syncTemplateFromDom(this.selected, this.editor.getRoot());
    }
  }

  // ---- editor -----------------------------------------------------------------------------

  /** Attaches the editor (or detaches it with `null`). A newly attached editor is filled at once. */
  attachEditor(editor: EditorPort | null): void {
    // The editor is going away (the panel unmounts): what it shows and the server lacks is saved now,
    // while it can still be read.
    const leaving = this.editor && this.editor !== editor && this.hasUnsavedLetter() ? this.copyLetter() : null;
    if (leaving) {
      this.cancelAutosave();
      void this.saveLetter('SaveDraft', { automatic: true, copy: leaving });
    }
    this.editor?.setImageResolver(null);
    this.editor = editor;
    if (editor) {
      editor.setImageResolver((storedSrc, id) => this.resolveStoredImage(storedSrc, id));
      this.showTemplate();
      this.syncEditorLock();
    }
  }

  hasEditor(): boolean {
    return this.editor !== null;
  }

  /** A template is selected and the editor holds its document: Generate can run. */
  isReady(): boolean {
    return (
      this.initState === 'ready' && !!this.selected && !!this.editor && this.editor.hasContent()
    );
  }

  /**
   * The live editor's HTML as it is, including hidden template guides. This is
   * only a window into the on-screen letter (tests restore a draft through
   * setRawContent). Print, PDF, and save strip the guides themselves; Generate
   * reads the working template, not this string. Empty before the editor is ready.
   */
  getRawContent(): string {
    return this.editor?.getHtml() ?? '';
  }

  /** Puts saved HTML into the editor. */
  setRawContent(html: string): void {
    if (!this.editor || typeof html !== 'string') {
      return;
    }
    this.editor.setHtml(html, { resetHistory: true });
    this.syncFromEditor();
  }

  focusSection(sectionName: string): boolean {
    return this.editor?.focusSection(sectionName) ?? false;
  }

  clearSectionFocus(): void {
    this.editor?.clearSectionFocus();
  }

  getSectionRect(sectionName: string) {
    return this.editor?.getSectionRect(sectionName) ?? null;
  }

  private syncEditorLock(): void {
    // Without a template (the saved one could not be found) an edit could not be saved: read-only until one is picked.
    this.editor?.setLocked(this.isLocked() || (!this.selected && !!this.templateWarning));
    this.editor?.setReadOnly?.(!this.previewUnlocked);
  }

  /** The preview takes typing (always, unless the report is signed). */
  isPreviewUnlocked(): boolean {
    return this.previewUnlocked && !this.isLocked();
  }

  /** Kept for compatibility: the preview is already editable unless signed. */
  unlockPreview(): void {
    if (this.isLocked() || this.previewUnlocked) {
      return;
    }
    this.previewUnlocked = true;
    this.syncEditorLock();
    this.emitLetter();
  }

  /** Kept for compatibility: locking the preview is no longer part of the normal flow. */
  lockPreview(): void {
    if (!this.previewUnlocked) {
      return;
    }
    this.previewUnlocked = true;
    this.syncEditorLock();
    this.emitLetter();
  }

  // ---- the letter -------------------------------------------------------------------------

  /** The line that identifies the report's own bound study (patient, id, date), falling back to the active viewport study when unbound. */
  getStudyLine(): string {
    const boundUid = this.reportStudyInstanceUid ?? this.reportStudy ?? null;
    const bound = this.dicomStudyForExport(boundUid);
    if (bound?.instance) {
      return studyLineOf(bound.instance);
    }
    return studyLineOf(this.getStudyMetadata?.()?.instance);
  }

  /** Signed: nothing can be changed any more. */
  isLocked(): boolean {
    return this.letterStatus === 'Signed';
  }

  getLetterState(): LetterState {
    return {
      status: this.letterStatus ?? 'Draft',
      saved: this.letterStatus !== null,
      updatedAt: this.letterUpdatedAt,
      hasLetter: this.stale.hasRendered(),
      locked: this.isLocked(),
      edited: this.edited,
      handEdited: this.handEdited,
      previewEdited: this.previewEdited && !this.isLocked(),
      previewLocked: !this.isLocked() && !this.previewUnlocked,
      saving: this.saving,
      unsaved: this.hasUnsavedLetter(),
      autosave: this.autosaveStatus,
      ...(this.currentTemplateSave() ? { templateSave: this.currentTemplateSave()!.status } : {}),
      leftUnsaved: this.leftCopies.size > 0,
      newerElsewhere: this.newerElsewhere !== null,
    };
  }

  /**
   * The user changed the letter by hand (typing, picking, formatting, undo). The letter saves itself
   * a moment after the last change: there is no Save button to press.
   */
  noteEdited(): void {
    if (this.isLocked()) {
      return;
    }
    this.edited = true;
    this.handEdited = true;
    this.previewEdited = true;
    this.scheduleAutosave();
    if (this.reportCheckShownFingerprint !== null) {
      const before = this.reportCheckResult;
      this.dropStaleReportCheck();
      if (before !== this.reportCheckResult) {
        this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
      }
    }
  }

  /**
   * Saves the letter now, as a draft (the panel's Try again after a failed save). Any automatic save
   * still waiting is folded into this one. A failure is reported with LETTER_FAILED.
   */
  saveDraft(): Promise<boolean> {
    this.cancelAutosave();
    return this.saveLetter('SaveDraft');
  }

  /**
   * Try again, after a save that failed: saves the open letter now, and the letters of reports that
   * were left and are still unsaved. Reported like any automatic save (the notice and the header).
   */
  retrySave(): Promise<boolean> {
    const templateSave = this.currentTemplateSave();
    this.cancelAutosave();
    this.leftRetryCount = 0; // asked for: the automatic retries start over if this fails too
    const left = this.leftCopies.size > 0 ? this.retryLeftLetters() : Promise.resolve(true);
    const open = this.hasUnsavedLetter() || this.autosaveStatus === 'failed'
      ? this.saveLetter('SaveDraft', { automatic: true })
      : Promise.resolve(true);
    const templateRetry = templateSave?.status === 'failed'
      ? templateSave.retry().then(() => this.currentTemplateSave()?.status !== 'failed')
      : Promise.resolve(true);
    return Promise.all([left, open, templateRetry]).then(([a, b, c]) => a && b && c);
  }

  /** Letters of reports that were left still have changes the server does not have (they are retried). */
  hasUnsavedLeftLetters(): boolean {
    return this.leftCopies.size > 0;
  }

  /** The letter on screen has changes the server does not have yet (waiting, saving, or failed). */
  hasUnsavedLetter(): boolean {
    return !this.isLocked() && this.letterRevision !== this.savedRevision;
  }

  /**
   * Saves a change that is still waiting for its delay right away, e.g. when the page is hidden or
   * closed. Resolves true when nothing is left unsaved.
   */
  flushAutosave(): Promise<boolean> {
    if (!this.hasUnsavedLetter()) {
      return Promise.resolve(true);
    }
    this.cancelAutosave();
    return this.saveLetter('SaveDraft', { automatic: true });
  }

  /** A change to the letter: mark it unsaved and save it after the delay (a newer change restarts it). */
  private scheduleAutosave(): void {
    if (this.isLocked() || !this.session) {
      return;
    }
    this.letterRevision += 1;
    this.sessionAccount = this.accountEpoch; // a change made now is made under the current sign-in
    if (this.newerElsewhere) {
      // Not saved over the newer letter on the server until the user picks (see newerElsewhere).
      this.emitLetter();
      return;
    }
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
    }
    if (this.autosaveStatus !== 'failed') {
      this.autosaveStatus = 'pending';
    }
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      void this.saveLetter('SaveDraft', { automatic: true });
    }, this.autosaveDelayMs);
    this.emitLetter();
  }

  private cancelAutosave(): void {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  /** The letter as it is on screen now, ready to send. Null without a session, an editor or a template. */
  private copyLetter(): LetterCopy | null {
    const session = this.session;
    const editor = this.editor;
    const template = this.selected;
    if (!session || !editor || !template) {
      return null;
    }
    this.syncFromEditor();
    return {
      session,
      reportId: this.reportId,
      // The server adds its own status line on every save: do not send the previous one back.
      letterHtml: stripStatusLines(stripHiddenLetterNodes(editor.getHtml())),
      templateId: template.templateId,
      epoch: this.epoch,
      revision: this.letterRevision,
      preliminary: this.letterStatus === 'Preliminary',
      account: this.sessionAccount,
      // Whether the letter has hand edits since the last Generate, as it is when the copy is taken.
      handEdited: this.handEdited,
    };
  }

  /** Every save of this report still queued or running, as one promise that never rejects. */
  private leftChainOf(reportId: string): Promise<unknown> {
    return this.leftChains.get(reportId) ?? Promise.resolve();
  }

  /** Adds a save of this report to its chain. Other reports' chains are not touched. */
  private chainLeft(reportId: string, step: Promise<unknown>): void {
    const tail: Promise<unknown> = Promise.allSettled([this.leftChainOf(reportId), step]);
    this.leftChains.set(reportId, tail);
    void tail.then(() => {
      if (this.leftChains.get(reportId) === tail) {
        this.leftChains.delete(reportId);
      }
    });
  }

  /**
   * Saves the edits of a report that was just left, after every save of that report already queued
   * or running. The panel already shows the next report, so nothing here touches its state.
   */
  private queueLeftLetter(copy: LetterCopy): Promise<boolean> {
    if (!copy.reportId || !hasLetterContent(copy.letterHtml) || copy.account !== this.accountEpoch) {
      return Promise.resolve(true);
    }
    const reportId = copy.reportId;
    this.latestLeft.set(reportId, copy);
    const run = this.leftChainOf(reportId).then(() => this.saveLeftLetter(copy));
    this.chainLeft(reportId, run);
    return run;
  }

  /** The server's letter of this report was saved after the last one this tab saved or loaded. */
  private changedElsewhere(reportId: string, report: Report): boolean {
    return isLaterServerTime(report.letterUpdatedAt ?? null, this.knownLetterTimes.get(reportId) ?? null);
  }

  /** A kept letter that will not be sent: forgotten, and the panel says why. */
  private dropLeftLetter(copy: LetterCopy, message: string, title = LEFT_NOT_SAVED_TITLE): void {
    this.forgetLeft(copy.reportId as string, copy);
    this.failLetter('autosave', { title, messages: [message] }, { left: true });
  }

  /** This copy is no longer the one to send: a newer letter of its report was queued, or the user signed out. */
  private isSuperseded(copy: LetterCopy): boolean {
    return copy.account !== this.accountEpoch || this.latestLeft.get(copy.reportId as string) !== copy;
  }

  /**
   * One attempt to save a left letter. A failure keeps the copy, says so in the panel until it is
   * saved (saves of the open letter do not clear it), and retries it on its own a few times. Before a
   * retry, the server's letter is read: if it was signed, or saved later somewhere else (the standalone
   * report editor), the kept copy is dropped rather than sent over it.
   */
  private async saveLeftLetter(copy: LetterCopy): Promise<boolean> {
    const reportId = copy.reportId as string;
    this.checkAccount();
    if (this.isSuperseded(copy)) {
      return true; // a newer letter of this report was queued after this one: it is the one to send
    }
    try {
      if (this.failedOnce.has(copy)) {
        const server = await this.api.getReport(copy.session.sessionId, reportId);
        if (this.isSuperseded(copy)) {
          return true;
        }
        if (normaliseLetterStatus(server.letterStatus) === 'Signed') {
          this.dropLeftLetter(copy, 'That report has been signed.');
          return false;
        }
        if (this.changedElsewhere(reportId, server)) {
          this.dropLeftLetter(copy, CHANGED_ELSEWHERE_MESSAGE);
          return false;
        }
      }
      const saved = await this.api.saveLetter(copy.session.sessionId, reportId, copy.preliminary ? 'Prelim' : 'SaveDraft', {
        letterHtml: copy.letterHtml,
        templateId: copy.templateId,
        handEdited: copy.handEdited,
      });
      if (copy.account === this.accountEpoch) {
        this.knownLetterTimes.set(reportId, saved?.letterUpdatedAt ?? null);
      }
      this.forgetLeft(reportId, copy);
      return true;
    } catch (error) {
      if (copy.account !== this.accountEpoch) {
        // Signed out while it ran: not kept or retried, and the panel says so.
        this.failLetter('autosave', { title: LEFT_NOT_SAVED_TITLE, messages: [SIGNED_OUT_MESSAGE] }, { left: true });
        return false;
      }
      if (this.isSuperseded(copy)) {
        return true; // superseded while it ran
      }
      if (isFinalSaveError(error)) {
        // Signed meanwhile, too large, refused, not allowed or gone: trying again would not change it.
        this.dropLeftLetter(copy, this.leftFailureMessage(error));
        return false;
      }
      this.failedOnce.add(copy);
      this.leftCopies.set(reportId, copy);
      this.emitLetter();
      this.scheduleLeftRetry();
      return false;
    }
  }

  private leftFailureMessage(error: unknown): string {
    if (error instanceof ReportApiError && error.isConflict) {
      return 'That report has been signed.';
    }
    return this.toLetterFailure(error, 'autosave').messages[0] ?? 'The server refused it.';
  }

  private keepLeftLetter(copy: LetterCopy): void {
    const reportId = copy.reportId;
    if (!reportId || !hasLetterContent(copy.letterHtml)) {
      return;
    }
    if (copy.account !== this.accountEpoch) {
      // Not kept after a sign-out (it would stay in memory, or be sent, under the next sign-in): say so.
      this.failLetter('autosave', { title: LEFT_NOT_SAVED_TITLE, messages: [SIGNED_OUT_MESSAGE] }, { left: true });
      return;
    }
    const newer = this.latestLeft.get(reportId);
    if (newer && newer !== copy) {
      return;
    }
    this.failedOnce.add(copy);
    this.latestLeft.set(reportId, copy);
    this.leftCopies.set(reportId, copy);
    this.emitLetter();
    this.scheduleLeftRetry();
  }

  private forgetLeft(reportId: string, copy: LetterCopy): void {
    if (this.latestLeft.get(reportId) === copy) {
      this.latestLeft.delete(reportId);
    }
    this.leftCopies.delete(reportId);
    if (this.leftCopies.size === 0) {
      this.leftRetryCount = 0;
      if (this.leftRetryTimer !== null) {
        clearTimeout(this.leftRetryTimer);
        this.leftRetryTimer = null;
      }
    }
    this.emitLetter();
  }

  /** Retries every left letter still unsaved. Resolves true when none is left. */
  retryLeftLetters(): Promise<boolean> {
    this.checkAccount();
    if (this.leftRetryTimer !== null) {
      clearTimeout(this.leftRetryTimer);
      this.leftRetryTimer = null;
    }
    const copies = [...this.leftCopies.values()];
    copies.forEach(copy => void this.queueLeftLetter(copy));
    return Promise.all([...this.leftChains.values()]).then(() => this.leftCopies.size === 0);
  }

  /** Retries the kept letter of one report, after that report's other saves only. */
  private retryLeftLetter(reportId: string): Promise<unknown> {
    const copy = this.leftCopies.get(reportId);
    if (copy) {
      void this.queueLeftLetter(copy);
    }
    return this.leftChainOf(reportId);
  }

  /**
   * Sign-out or a change of tenant: letters of left reports that were kept to be saved later are
   * dropped from memory, never sent under the next sign-in, and their retries stop. Saves still
   * running finish, but a failure is not kept. The open letter is not touched.
   */
  forgetKeptLetters(): void {
    const dropped = this.leftCopies.size > 0;
    this.accountEpoch += 1;
    this.lastAccountKey = this.readAccountKey();
    this.leftCopies.clear();
    this.latestLeft.clear();
    // leftChains stay: a save still running must still finish before that report is opened again.
    // The open letter is not touched, so its known time stays: its later saves (and a failed save
    // when it is left) still compare with the letter it was opened with, not with nothing.
    const openTime = this.reportId ? this.knownLetterTimes.get(this.reportId) : undefined;
    this.knownLetterTimes.clear();
    if (this.reportId && openTime !== undefined) {
      this.knownLetterTimes.set(this.reportId, openTime);
    }
    if (dropped) {
      this.failLetter('autosave', { title: LEFT_NOT_SAVED_TITLE, messages: [SIGNED_OUT_MESSAGE] }, { left: true });
    }
    this.adoptLeftLetter = null;
    this.leftRetryCount = 0;
    if (this.leftRetryTimer !== null) {
      clearTimeout(this.leftRetryTimer);
      this.leftRetryTimer = null;
    }
    this.emitLetter();
  }

  /**
   * Tells the service how to read the tenant picked in this tab (null to stop). If it changes, kept
   * letters are forgotten before anything is sent.
   */
  watchAccount(keyOf: (() => string | null) | null): void {
    this.accountKeyOf = keyOf;
    this.lastAccountKey = this.readAccountKey();
  }

  private readAccountKey(): string | null {
    try {
      return this.accountKeyOf?.() ?? null;
    } catch {
      return null;
    }
  }

  /** The tenant changed since kept letters were taken: forget them (see forgetKeptLetters). */
  private checkAccount(): void {
    if (!this.accountKeyOf) {
      return;
    }
    const key = this.readAccountKey();
    if (key !== this.lastAccountKey) {
      const hadTenant = this.lastAccountKey !== null;
      this.lastAccountKey = key;
      if (hadTenant) {
        this.forgetKeptLetters();
      }
    }
  }

  /** A failed left letter is tried again after 2, 4, 8 and 16 s, then waits for Try again, the page being hidden, or that report being opened again. */
  private scheduleLeftRetry(): void {
    if (this.leftRetryTimer !== null || this.leftRetryCount >= LEFT_RETRY_LIMIT) {
      return;
    }
    const delay = LEFT_RETRY_BASE_MS * 2 ** this.leftRetryCount;
    this.leftRetryCount += 1;
    this.leftRetryTimer = setTimeout(() => {
      this.leftRetryTimer = null;
      void this.retryLeftLetters();
    }, delay);
  }

  // ---- coming back to the viewer -----------------------------------------------------------

  /**
   * The viewer was hidden: the tab, the page, or a hosting page hiding it with CSS while another page
   * (the standalone report editor) is open. Call after flushAutosave, so that save is not taken for the check.
   */
  noteViewerHidden(): void {
    if (this.session) {
      this.letterCheckNeeded = true;
      this.refreshedSinceHidden = false;
    }
  }

  /**
   * The viewer is shown or used again after it was hidden: reads the server's letter now, after any
   * save still queued, so a newer letter (the standalone report editor) is on screen before the user types.
   * Nothing to do when the viewer was not hidden. A failed read is left for the next save to retry.
   */
  refreshIfChangedElsewhere(): Promise<void> {
    if (!this.letterCheckNeeded || this.refreshedSinceHidden || this.newerElsewhere || !this.session) {
      return Promise.resolve();
    }
    if (this.letterCheckRun) {
      return this.letterCheckRun;
    }
    const epoch = this.epoch;
    const run: Promise<void> = this.saveChain.then(async () => {
      if (epoch === this.epoch && this.letterCheckNeeded && !this.newerElsewhere) {
        try {
          await this.checkOpenLetter({ keepArmed: true });
        } catch {
          // Still needed: the next save of the open letter reads it again before it sends anything.
        }
      }
    });
    this.letterCheckRun = run;
    this.saveChain = run.catch(() => undefined);
    void run.finally(() => {
      if (this.letterCheckRun === run) {
        this.letterCheckRun = null;
      }
    });
    return run;
  }

  /**
   * Reads the server's letter of the open report and compares its time (`letterUpdatedAt`, the
   * server's clock only) with the one this tab last saved or loaded (knownLetterTimes, the same check
   * kept letters use):
   * - not newer: nothing to do (`same`);
   * - newer (or signed) and nothing on screen is unsaved: the server's letter is shown (`reloaded`);
   * - newer and the screen has unsaved changes: nothing is saved, and the panel asks (`conflict`).
   * Signed always reloads: the server refuses changes to it anyway. Throws when it cannot be read.
   * Runs inside the save chain (or before any save of the open letter), never alongside a save.
   */
  private async checkOpenLetter(options: { keepArmed?: boolean } = {}): Promise<OpenLetterCheck> {
    const session = this.session;
    const reportId = this.reportId;
    const epoch = this.epoch;
    if (!session || !reportId) {
      // No report on the server yet: nothing there to overwrite.
      this.letterCheckNeeded = false;
      return 'same';
    }
    const report = await this.api.getReport(session.sessionId, reportId);
    if (epoch !== this.epoch) {
      return 'stale';
    }
    const signed = normaliseLetterStatus(report.letterStatus) === 'Signed';
    if (!signed && !this.changedElsewhere(reportId, report)) {
      if (options.keepArmed) {
        this.refreshedSinceHidden = true; // the next save still reads it once
      } else {
        this.letterCheckNeeded = false;
      }
      return 'same';
    }
    const unsaved = this.hasUnsavedLetter();
    if (!unsaved || signed) {
      this.letterCheckNeeded = false;
      this.showServerLetter(report);
      this.broadcast(ReportingDataService.EVENTS.LETTER_REPLACED, { signed, lost: unsaved } as LetterReplaced);
      return 'reloaded';
    }
    this.cancelAutosave();
    this.letterCheckNeeded = false;
    this.newerElsewhere = { serverTime: typeof report.letterUpdatedAt === 'string' ? report.letterUpdatedAt : null };
    if (this.autosaveStatus !== 'failed') {
      this.autosaveStatus = 'idle';
    }
    this.emitLetter();
    return 'conflict';
  }

  /** Puts the server's letter on screen in place of the one shown: nothing on screen stays unsaved. */
  private showServerLetter(report: Report): void {
    this.cancelAutosave();
    this.takeLetterFrom(report);
    this.savedRevision = this.letterRevision;
    if (this.autosaveStatus !== 'saving') {
      this.autosaveStatus = 'idle';
    }
    const templateId = this.restored?.templateId ?? null;
    if (this.restored && templateId && templateId !== this.selected?.templateId && this.templates.some(t => t.templateId === templateId)) {
      this.selectTemplate(templateId, { quiet: true });
    } else if (this.restored) {
      this.restored = { ...this.restored, templateId: this.selected?.templateId ?? templateId };
      this.showTemplate();
    }
    this.syncEditorLock();
    this.emitLetter();
  }

  /**
   * The user keeps the letter on screen over the newer one on the server (see newerElsewhere): it is
   * saved now, replacing it.
   */
  keepMyLetter(): Promise<boolean> {
    const newer = this.newerElsewhere;
    if (!newer) {
      return Promise.resolve(true);
    }
    this.newerElsewhere = null;
    this.letterCheckNeeded = false;
    if (this.reportId) {
      this.knownLetterTimes.set(this.reportId, newer.serverTime);
    }
    this.cancelAutosave();
    this.emitLetter();
    return this.saveLetter('SaveDraft', { automatic: true });
  }

  /**
   * The user takes the newer letter on the server (see newerElsewhere): it is read again and shown,
   * and the changes on screen are dropped. Resolves false when it could not be read (still asking).
   */
  async showNewerLetter(): Promise<boolean> {
    const session = this.session;
    const reportId = this.reportId;
    const epoch = this.epoch;
    if (!this.newerElsewhere || !session || !reportId) {
      return true;
    }
    try {
      const report = await this.api.getReport(session.sessionId, reportId);
      if (epoch !== this.epoch || !this.newerElsewhere) {
        return false;
      }
      this.newerElsewhere = null;
      this.showServerLetter(report);
      return true;
    } catch (error) {
      if (epoch === this.epoch) {
        this.failLetter('autosave', this.toLetterFailure(error, 'autosave'), { conflict: true });
      }
      return false;
    }
  }

  /**
   * The required fields still empty on the letter, for Prelim or Sign: REQUIRED_FIELD_POLICY in
   * omitEmptyOptional.js (shared with the standalone report editor) decides per action. Sign blocks, Prelim warns.
   */
  getRequiredFieldCheck(action: RequiredFieldAction): RequiredFieldCheck {
    return requiredFieldCheck(this.editor?.getRoot() ?? null, action) as RequiredFieldCheck;
  }

  /** Scrolls the letter to a field and puts the cursor in it. */
  jumpToField(field: Element): boolean {
    return jumpToField(field);
  }

  /** True (and the panel says why) when the policy blocks `action` because required fields are empty. */
  private refusedForRequiredFields(action: RequiredFieldAction): boolean {
    const check = this.getRequiredFieldCheck(action);
    if (!check.blocked) {
      return false;
    }
    this.failLetter(action === 'sign' ? 'Sign' : 'Prelim', {
      title: REQUIRED_FIELDS_TITLE,
      messages: [requiredFieldMessage(check, action), ...check.missing.map(entry => entry.label)],
    });
    return true;
  }

  /** Marks the letter preliminary. The server writes the status line. */
  issuePrelim(): Promise<boolean> {
    if (this.refusedForRequiredFields('prelim')) {
      return Promise.resolve(false);
    }
    this.cancelAutosave(); // this save carries the letter
    return this.saveLetter('Prelim');
  }

  /**
   * Signs the letter. Only a letter that is current can be signed: generated, and no captured data
   * newer than it. Once signed, the server refuses every change to the report.
   */
  sign(): Promise<boolean> {
    if (!this.stale.hasRendered() || this.isReportStale()) {
      this.failLetter('Sign', {
        title: 'Update the report before signing',
        messages: ['Captured data is newer than the report. Update the report, then sign, so the signature covers what is on screen.'],
      });
      return Promise.resolve(false);
    }
    if (this.refusedForRequiredFields('sign')) {
      return Promise.resolve(false);
    }
    this.cancelAutosave(); // this save carries the letter
    const signing = this.reportId;
    return this.saveLetter('Sign').then(signed => {
      if (signed && signing !== null && signing === this.reportId && this.isLocked()) {
        // The orders are frozen with the signature: show "Signed with orders" now, in this view.
        void this.orders.refreshIfShown();
      }
      return signed;
    });
  }

  /**
   * Queues a save. Saves run one at a time, in order, and each reads the letter when it starts: a save
   * asked for while another runs is never answered with the older one. Draft saves that are still
   * waiting to start are one save (they would send the same letter).
   */
  private saveLetter(
    action: LetterAction,
    options: { automatic?: boolean; copy?: LetterCopy | null } = {}
  ): Promise<boolean> {
    const coalesce = action === 'SaveDraft' && !options.copy;
    // Asked for after the viewer was hidden: read the server's letter before saving over it. Fixed
    // when asked, so the save that ran when the viewer was hidden is not mistaken for the check.
    const check = this.letterCheckNeeded;
    if (coalesce && this.queuedDraft && (!check || this.queuedDraftChecks)) {
      return this.queuedDraft;
    }
    const epoch = this.epoch;
    let run!: Promise<boolean>;
    run = this.saveChain.then(async () => {
      if (this.queuedDraft === run) {
        this.queuedDraft = null; // started: a later request queues a new save, which sees a newer letter
        this.queuedDraftChecks = false;
      }
      if (epoch !== this.epoch) {
        // The session changed before this save started. A save that carries its own copy of the
        // letter (the panel closed first) still belongs to the report it was copied from.
        const copy = options.copy;
        if (copy?.reportId && copy.epoch === epoch) {
          if (!this.latestLeft.has(copy.reportId)) {
            this.latestLeft.set(copy.reportId, copy);
          }
          return this.saveLeftLetter(copy);
        }
        return false;
      }
      const label = options.automatic ? 'autosave' : action;
      if (this.newerElsewhere) {
        if (!options.automatic) {
          this.failLetter(label, CHOOSE_FIRST, { conflict: true });
        }
        return false;
      }
      if (check && this.letterCheckNeeded) {
        let found: OpenLetterCheck;
        try {
          found = await this.checkOpenLetter();
        } catch (error) {
          if (epoch !== this.epoch) {
            return false;
          }
          // Could not read the server's letter: not saved blind. Try again (or the next change) reads it again.
          if (action === 'SaveDraft') {
            this.autosaveStatus = 'failed';
          }
          this.failLetter(label, this.toLetterFailure(error, label));
          this.emitLetter();
          return false;
        }
        if (found === 'stale') {
          return false;
        }
        if (found === 'reloaded') {
          // The newer letter is on screen now and nothing here is unsaved. Prelim or Sign was asked
          // for a letter the user has not seen: not done.
          if (!options.automatic) {
            this.failLetter(label, NEWER_SHOWN, { conflict: true });
          }
          return action === 'SaveDraft' && !!options.automatic;
        }
        if (found === 'conflict') {
          if (!options.automatic) {
            this.failLetter(label, CHOOSE_FIRST, { conflict: true });
          }
          return false;
        }
      }
      return this.runSave(action, options);
    });
    if (coalesce) {
      this.queuedDraft = run;
      this.queuedDraftChecks = check;
    }
    this.saveChain = run.catch(() => undefined);
    return run;
  }

  private async runSave(requested: LetterAction, options: { automatic?: boolean; copy?: LetterCopy | null }): Promise<boolean> {
    const label = options.automatic ? 'autosave' : requested;
    const copy = options.copy ?? this.copyLetter();
    if (!copy) {
      return false;
    }
    // Saving on its own never lowers the status: a preliminary letter is saved as preliminary.
    const action: LetterAction = requested === 'SaveDraft' && copy.preliminary ? 'Prelim' : requested;
    if (this.isLocked()) {
      if (!options.automatic) {
        this.failLetter(label, { title: 'This report is signed', messages: [new ReportLockedError().message] });
      }
      return false;
    }
    const { session, letterHtml } = copy;
    if (!hasLetterContent(letterHtml)) {
      if (!options.automatic) {
        this.failLetter(label, { title: LETTER_FAILURE_TITLES[action], messages: ['There is nothing on the report to save yet.'] });
      } else if (this.savedRevision < copy.revision) {
        // Nothing to keep yet (an empty letter): not a failure, and nothing left waiting.
        this.savedRevision = copy.revision;
        this.autosaveStatus = this.autosaveStatus === 'failed' ? 'failed' : 'idle';
        this.emitLetter();
      }
      return false;
    }

    const epoch = this.epoch;
    // Prelim and Sign hold the panel while they run. A draft save runs in the background: typing,
    // Generate and the other actions go on.
    const background = requested === 'SaveDraft';
    if (background) {
      this.autosaveStatus = 'saving';
    } else {
      this.saving = true;
    }
    this.emitLetter();
    try {
      // Read this report's merge inputs before any await, so a report switch cannot swap them.
      const resolvesMergeFields = !background && (action === 'Sign' || action === 'Prelim');
      const study = resolvesMergeFields ? this.getStudyMetadata?.() : undefined;
      const mergeContext = this.mergeContext;
      const userData = this.userData;
      const reportId = copy.reportId ?? (await this.ensureReportId());
      if (epoch !== this.epoch) {
        return false;
      }
      let finalLetterHtml = letterHtml;
      if (resolvesMergeFields) {
        const nowDate = this.now();
        finalLetterHtml = resolvePlaceholders(letterHtml, {
          getDicomValue: path => (study ? readPath(study.instance, path) : undefined),
          getUserValue: path => readUserPath(userData, path),
          dicomInstance: (study?.instance as Record<string, unknown>) ?? null,
          serverContext: mergeContext,
          userFields: userData as Record<string, string>,
          report: {
            date: formatDateIso(nowDate),
            signedAt: formatSignedAtIso(nowDate),
            status: action === 'Sign' ? 'Signed' : 'Preliminary',
          },
          mode: 'final',
          // Prelim stays editable: its report.* values are stored in markers that keep the token, so a
          // later Sign resolves them again (Preliminary -> Signed, and the Sign time).
          keepReportTokens: action === 'Prelim',
          now: () => nowDate,
        });
      }
      const report = await this.api.saveLetter(session.sessionId, reportId, action, {
        letterHtml: finalLetterHtml,
        templateId: copy.templateId,
        handEdited: copy.handEdited,
      });
      if (copy.account === this.accountEpoch) {
        // This tab's own save: a kept letter of this report is not mistaken for one written elsewhere.
        this.knownLetterTimes.set(reportId, report?.letterUpdatedAt ?? null);
      }
      if (epoch !== this.epoch) {
        return false;
      }

      this.letterStatus = normaliseLetterStatus(report.letterStatus) ?? STATUS_AFTER[action];
      this.letterUpdatedAt = report.letterUpdatedAt ?? null;
      this.savedRevision = Math.max(this.savedRevision, copy.revision);
      if (!this.hasUnsavedLetter()) {
        this.edited = false;
      }
      this.autosaveStatus = this.autosaveTimer !== null ? 'pending' : 'saved';
      // The letter save includes the template; a later successful letter save replaces an older template indicator.
      if (this.templateSave?.status === 'saved') this.templateSave = null;
      if (!background && typeof report.letterHtml === 'string' && report.letterHtml.trim() !== '') {
        // What the server stored: sanitised, with the status line it wrote.
        this.editor?.setHtml(report.letterHtml, { resetHistory: true });
        this.syncFromEditor();
      }
      this.syncEditorLock();
      return true;
    } catch (error) {
      if (epoch !== this.epoch) {
        // The session changed while this draft save ran. Unless a newer letter of that report was
        // queued when it was left, these edits are now a left letter: kept, shown, and retried.
        if (background) {
          const newer = copy.reportId ? this.latestLeft.get(copy.reportId) : undefined;
          if (!isFinalSaveError(error)) {
            this.keepLeftLetter(copy);
          } else if (copy.reportId && (!newer || newer === copy) && copy.account === this.accountEpoch) {
            // Will not change by trying again: not kept, and the panel says why.
            this.failLetter(
              'autosave',
              { title: LEFT_NOT_SAVED_TITLE, messages: [this.leftFailureMessage(error)] },
              { left: true }
            );
          }
        }
        return false;
      }
      if (error instanceof ReportApiError && error.isConflict) {
        // The server says the report is signed: take its word for it.
        this.letterStatus = 'Signed';
        this.syncEditorLock();
        void this.refreshLetter();
      }
      if (background) {
        // Stays on screen until a save succeeds: the next change, or Try again, saves again.
        this.autosaveStatus = 'failed';
      }
      this.failLetter(label, this.toLetterFailure(error, label), label === 'autosave' && isFinalSaveError(error) ? { final: true } : {});
      return false;
    } finally {
      if (epoch === this.epoch) {
        if (!background) {
          this.saving = false;
        } else if (this.autosaveStatus === 'saving') {
          this.autosaveStatus = 'idle';
        }
        this.emitLetter();
      }
    }
  }

  /** Reads the letter back from the server and shows it (after the server said the report is signed). */
  private async refreshLetter(): Promise<void> {
    const session = this.session;
    const epoch = this.epoch;
    if (!session || !this.reportId) {
      return;
    }
    try {
      const report = await this.api.getReport(session.sessionId, this.reportId);
      if (epoch !== this.epoch) {
        return;
      }
      // The server already said (409) that the report is signed: reading it back may add to what is
      // known, but never lowers the lock.
      this.takeLetterFrom(report, { keepLock: true });
      if (this.restored && this.editor) {
        this.restored = { ...this.restored, templateId: this.selected?.templateId ?? this.restored.templateId };
        this.showTemplate();
      }
      this.emitLetter();
    } catch {
      // The lock is already in place; the letter stays as it is on screen.
    }
  }

  /** Takes the letter fields of a report as the server's state, and keeps the saved text for the editor. */
  private takeLetterFrom(report: Report, options: { keepLock?: boolean } = {}): void {
    const status = normaliseLetterStatus(report.letterStatus);
    this.letterStatus = options.keepLock && this.letterStatus === 'Signed' ? 'Signed' : status;
    this.letterUpdatedAt = typeof report.letterUpdatedAt === 'string' ? report.letterUpdatedAt : null;
    if (this.reportId) {
      this.knownLetterTimes.set(this.reportId, this.letterUpdatedAt);
    }
    const html = typeof report.letterHtml === 'string' ? report.letterHtml : '';
    this.restored = html.trim() !== '' ? { html, templateId: report.templateId ?? null } : null;
    this.edited = false;
    this.handEdited = typeof report.handEdited === 'boolean' ? report.handEdited : this.restored !== null;
    this.previewEdited = false;
  }

  private toLetterFailure(error: unknown, action: LetterAction | 'autosave'): RenderFailure {
    const failure = toFailure(error, LETTER_FAILURE_TITLES[action]);
    if (error instanceof ReportApiError) {
      if (error.isRequiredFieldsEmpty) {
        // The server's own check: nothing changed, the report is not signed.
        return {
          title: REQUIRED_FIELDS_TITLE,
          messages: [`${action === 'Sign' ? 'Not signed' : 'Not issued'}: these required fields are empty.`, ...(error.missingFields ?? [])],
        };
      }
      if (error.isConflict) {
        return { title: 'This report is signed', messages: failure.messages };
      }
      if (error.status === 413) {
        return {
          title: 'The report is too large to save',
          messages: [...failure.messages, 'Take out or shrink the images placed on the report, then save again.'],
        };
      }
    }
    return failure;
  }

  private toRenderFailure(error: unknown): RenderFailure {
    const failure = toFailure(error, RENDER_FAILURE_TITLE);
    if (error instanceof ReportApiError && error.isConflict) {
      return { title: 'This report is signed', messages: failure.messages };
    }
    // Keep auth / not-found / connection copy; replace cryptic 5xx and unknown errors with a plain retry hint.
    if (error instanceof ReportApiError) {
      if (error.status === 401 || error.status === 403 || error.status === 404) {
        return failure;
      }
      if (error.title === 'Connection problem') {
        return failure;
      }
      // Show a server-provided problem+json detail (e.g. PromptSanitizationFailed 503)
      // instead of swallowing it into the generic generate message.
      if (hasServerProvidedDetail(error)) {
        return { title: RENDER_FAILURE_TITLE, messages: failure.messages };
      }
    }
    return { title: RENDER_FAILURE_TITLE, messages: [GENERATE_FAILURE_MESSAGE] };
  }

  private failLetter(action: LetterAction | 'autosave', failure: RenderFailure, extra: Pick<LetterFailed, 'left' | 'final' | 'conflict'> = {}): void {
    this.broadcast(ReportingDataService.EVENTS.LETTER_FAILED, { action, failure, ...extra } as LetterFailed);
  }

  private emitLetter(): void {
    const state = this.getLetterState();
    const key = JSON.stringify(state);
    if (key === this.lastLetterKey) {
      return;
    }
    this.lastLetterKey = key;
    this.broadcast(ReportingDataService.EVENTS.LETTER_CHANGED, state);
  }

  private assertEditable(): void {
    if (this.isLocked()) {
      throw new ReportLockedError();
    }
  }

  /** A write the server refused because the report is signed: the lock is real, show it. */
  private noteConflict(error: unknown): void {
    if (error instanceof ReportApiError && error.isConflict) {
      this.letterStatus = 'Signed';
      this.syncEditorLock();
      this.emitLetter();
      void this.refreshLetter();
    }
  }

  // ---- items ------------------------------------------------------------------------------

  getItems(): ReportItem[] {
    return [...this.items];
  }

  private priorComparisonRows: PriorComparisonRow[] = [];
  private priorComparisonSeq = 0;
  /** Report the stored rows were loaded for. */
  private priorComparisonReportId: string | null = null;
  /** Report data the stored rows were loaded from, to notice review edits made since. */
  private priorComparisonItemsKey: string | null = null;
  /** False while the rows are being reloaded, so Generate does not send rows from before an edit. */
  private priorComparisonFresh = false;

  /** Key of the report data the comparison depends on, including every review-state field it reads. */
  private comparisonItemsKey(): string {
    return JSON.stringify(
      (this.items as unknown[]).map(raw => {
        const i = (raw ?? {}) as Record<string, unknown>;
        return [i.itemID, i.itemType, i.itemText, i.review ?? null, i.Review ?? null, i.reviewDecision ?? null, i.ReviewDecision ?? null, i.tracking ?? i.Tracking ?? null];
      })
    );
  }

  /** True when the stored rows belong to the open report and were loaded from its current report data. */
  private priorComparisonIsCurrent(): boolean {
    const reportId = this.getReportId();
    return (
      this.priorComparisonFresh &&
      reportId !== null &&
      this.priorComparisonReportId === reportId &&
      this.priorComparisonItemsKey === this.comparisonItemsKey()
    );
  }

  /** Rows of the prior lesion comparison for the open report; empty when there is nothing to compare. */
  getPriorComparisonRows(): PriorComparisonRow[] {
    const reportId = this.getReportId();
    if (reportId === null || this.priorComparisonReportId !== reportId) {
      return [];
    }
    return [...this.priorComparisonRows];
  }

  /**
   * Reloads the prior lesion comparison when the report has a prior and reviewed current lesions.
   * Broadcasts ITEMS_CHANGED when the rows change so the Report data view re-renders.
   */
  async refreshPriorComparison(): Promise<void> {
    const seq = ++this.priorComparisonSeq;
    const reportId = this.getReportId();
    const itemsKey = this.comparisonItemsKey();
    const items = this.getItems() as unknown[];
    // Until the response arrives the stored rows may predate a review edit: keep showing them for this
    // report, but do not send them with Generate.
    this.priorComparisonFresh = false;
    let rows: PriorComparisonRow[] = [];
    if (reportId && hasPriorForComparison(items) && hasReviewedCurrentCandidate(items)) {
      try {
        rows = parsePriorComparisonRows(await this.api.comparePriorLesions(reportId));
      } catch {
        rows = [];
      }
    }
    // A newer refresh, a session change, another report, or report data edited meanwhile: drop it.
    if (seq !== this.priorComparisonSeq || reportId !== this.getReportId() || itemsKey !== this.comparisonItemsKey()) {
      return;
    }
    const changed =
      JSON.stringify(rows) !== JSON.stringify(this.priorComparisonRows) || this.priorComparisonReportId !== reportId;
    this.priorComparisonReportId = reportId;
    this.priorComparisonItemsKey = itemsKey;
    this.priorComparisonFresh = true;
    if (changed) {
      this.priorComparisonRows = rows;
      this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });
    }
  }

  /** Report id of the stored prior comparison rows, or null. */
  getPriorComparisonReportId(): string | null {
    const reportId = this.getReportId();
    return reportId !== null && this.priorComparisonReportId === reportId ? reportId : null;
  }

  /**
   * Records a reader's prior-link decision on the open report and returns the updated comparison.
   * When the response carries rows, they replace the stored rows; otherwise the comparison is reloaded.
   */
  async setPriorLesionLink(request: PriorLesionLinkRequest): Promise<unknown> {
    const session = this.session;
    const reportId = this.getReportId();
    if (!session?.sessionId || !reportId) {
      throw new Error('The prior link could not be saved.');
    }
    const response = await this.api.setPriorLesionLink(session.sessionId, { ...request, reportId });
    if (session.sessionId !== this.session?.sessionId || reportId !== this.getReportId()) {
      return response;
    }
    const rows = parsePriorComparisonRows(response);
    if (rows.length === 0) {
      await this.refreshPriorComparison();
      return response;
    }
    // Supersede any comparison refresh still in flight so it cannot overwrite the updated rows.
    this.priorComparisonSeq += 1;
    const changed = JSON.stringify(rows) !== JSON.stringify(this.priorComparisonRows);
    this.priorComparisonRows = rows;
    this.priorComparisonReportId = reportId;
    this.priorComparisonItemsKey = this.comparisonItemsKey();
    this.priorComparisonFresh = true;
    if (changed) {
      this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });
    }
    return response;
  }

  /**
   * Asks the radiologist whether the Assistant may delete `item`. The Report data view shows the
   * question (the same dialog as its own delete buttons); nothing is deleted here. Resolves true
   * only for Delete. Keep, a newer question, another session, the item going away, the report being
   * signed (here or elsewhere), or no answer within `timeoutMs` resolves false.
   */
  askToRemove(item: ReportItem, timeoutMs = REMOVAL_QUESTION_TIMEOUT_MS): Promise<boolean> {
    this.removalQuestion?.answer(false);
    return new Promise<boolean>(resolve => {
      const question = {
        item,
        answer: (confirmed: boolean) => {
          if (this.removalQuestion !== question) {
            return;
          }
          clearTimeout(timer);
          this.removalQuestion = null;
          this.broadcast(ReportingDataService.EVENTS.REMOVAL_QUESTION_CHANGED, { item: null });
          resolve(confirmed);
        },
      };
      const timer = setTimeout(() => question.answer(false), timeoutMs);
      this.removalQuestion = question;
      this.broadcast(ReportingDataService.EVENTS.REMOVAL_QUESTION_CHANGED, { item });
    });
  }

  private dropStaleRemovalQuestion(): void {
    const question = this.removalQuestion;
    if (question && (this.isLocked() || !this.items.some(item => itemKey(item) === itemKey(question.item)))) {
      question.answer(false);
    }
  }

  /** The item the Assistant asked to delete, while the radiologist has not answered. */
  getRemovalQuestion(): ReportItem | null {
    return this.removalQuestion?.item ?? null;
  }

  /** The radiologist's answer to `askToRemove`: true for Delete, false for Keep. */
  answerRemoval(confirmed: boolean): void {
    this.removalQuestion?.answer(confirmed);
  }

  /** Items that count as captured data: everything except images. */
  getDataItems(): ReportItem[] {
    return this.items.filter(item => !isImageItem(item));
  }

  getKeyImages(): ReportItem[] {
    return this.items.filter(isImageItem);
  }

  getBusy(): { creating: boolean; writing: boolean } {
    return { creating: this.pending.create > 0, writing: this.pending.create + this.pending.write > 0 };
  }

  getCitedItemIds(): string[] {
    return [...this.cited];
  }

  /** Ids of the items added, changed or removed since the last Generate. */
  getDirtyItemIds(): string[] {
    return [...this.dirty.keys()];
  }

  /** The types of those items, including the ones that were removed. */
  getDirtyTypes(): string[] {
    return [...new Set(this.dirty.values())];
  }

  /**
   * The frame every write of an item shares: refused on a signed report, needs a session, counts as
   * busy (`kind`) while it runs, and a refusal because the report is signed elsewhere locks this panel.
   * `run` is also given the epoch: an answer that arrives after the session changed must not touch the
   * new one.
   */
  private writeItem<T>(
    kind: 'create' | 'write',
    run: (session: ReportSession, reportId: string, epoch: number) => Promise<T>
  ): Promise<T> {
    const write = this.runWrite(kind, run);
    this.inflightWrites.add(write);
    write.then(
      () => this.inflightWrites.delete(write),
      () => this.inflightWrites.delete(write)
    );
    return write;
  }

  private async runWrite<T>(
    kind: 'create' | 'write',
    run: (session: ReportSession, reportId: string, epoch: number) => Promise<T>
  ): Promise<T> {
    this.assertEditable();
    const session = this.requireSession();
    const epoch = this.epoch;
    this.track(kind, 1);
    try {
      return await run(session, await this.ensureReportId(), epoch);
    } catch (error) {
      this.noteConflict(error);
      throw error;
    } finally {
      this.track(kind, -1);
    }
  }

  /**
   * An open add or edit row in Report data registers how to save what it holds. Generate calls every
   * one of them first (`flushPendingEdits`), so text typed and not yet saved is on the server before
   * the report is rendered. Returns the unregister function.
   */
  registerPendingEdit(flush: () => Promise<boolean>): () => void {
    this.pendingEdits.add(flush);
    return () => {
      this.pendingEdits.delete(flush);
    };
  }

  /**
   * Saves what the open add and edit rows hold, then waits for every item write still in flight.
   * Resolves `false` when one of those saves failed (the row shows why): the report must not be
   * rendered as if that item were there.
   */
  async flushPendingEdits(): Promise<boolean> {
    const saved = await Promise.all([...this.pendingEdits].map(flush => flush().catch(() => false)));
    while (this.inflightWrites.size > 0) {
      await Promise.allSettled([...this.inflightWrites]);
    }
    return saved.every(Boolean);
  }

  createItem(
    input: {
      itemType: string;
      itemText: string;
      organ?: string;
      imageId?: string;
      source?: string;
      toolName?: string;
      provenance?: Record<string, unknown>;
      review?: Record<string, unknown>;
      tracking?: Record<string, unknown>;
      image?: Record<string, unknown>;
      geometry?: Record<string, unknown>;
    },
    options: { fromAssistant?: boolean; preview?: Blob } = {}
  ): Promise<ReportItem> {
    return this.writeItem('create', async (session, reportId, epoch) => {
      const item = await this.api.createItem(session.sessionId, reportId, input);
      if (epoch !== this.epoch) {
        return item;
      }
      // An image we have the bytes of is shown from them, everywhere (letter, key images, Report
      // data), before anything asks for it: fetching the copy the moment it is saved can miss and
      // leave a broken image.
      const id = itemId(item);
      if (options.preview && isStoredImageSrc(String(item.itemText ?? '').trim()) && !this.imageUrls.has(id)) {
        this.imageUrls.set(id, Promise.resolve(this.createObjectUrl(options.preview)));
      }
      this.upsertItem(item);
      this.markDirty(item);
      this.afterItemWrite(item);
      this.refreshLinksAfter(item);
      if (options.fromAssistant) {
        this.broadcast(ReportingDataService.EVENTS.NEW_ITEM_FROM_ASSISTANT, { item });
      }
      return item;
    });
  }

  updateItem(
    itemID: string,
    changes: {
      itemText?: string;
      itemType?: string;
      organ?: string;
      imageId?: string;
      source?: string;
      links?: EvidenceLinkChange[];
      review?: { state: string; reviewedBy?: string; reviewedAt?: string };
    }
  ): Promise<ReportItem> {
    const existing = this.items.find(item => itemId(item) === String(itemID));
    return this.writeItem('write', async (session, reportId, epoch) => {
      const body: Record<string, unknown> = { ...(existing ?? {}), ...changes, itemID };
      // The stored links are server-owned: only send link changes, never the links read back.
      if (changes.links === undefined) {
        delete body.links;
      }
      if (changes.organ !== undefined) {
        body.Organ = changes.organ;
      }
      const item = await this.api.updateItem(session.sessionId, reportId, body as any);
      if (epoch !== this.epoch) {
        return item;
      }
      this.upsertItem(item);
      if (changes.links === undefined || changes.itemText !== undefined) {
        this.markDirty(item);
        this.afterItemWrite(item, { alwaysData: true });
      } else {
        // A link decision changes no text the letter is written from.
        this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });
      }
      this.refreshLinksAfter(item);
      return item;
    });
  }

  /**
   * Accepts or rejects a suggested link, removes a link, or links a measurement by hand.
   * A decision sends only `{ linkId, state }`. A remove sends only `{ linkId, remove: true }`.
   * A manual pick sends only `{ measurementItemId }`. Never send a stored link back (both ids);
   * the server ignores that as an echo.
   */
  changeFindingLinks(itemID: string, links: EvidenceLinkChange[]): Promise<ReportItem> {
    return this.updateItem(itemID, { links });
  }

  private linkRefresh: ReturnType<typeof setTimeout> | null = null;

  /**
   * A measurement write can add a suggestion to a finding, and a delete marks links removed: the server does it,
   * so read the items back once the writes settle.
   */
  private cancelLinkRefresh(): void {
    if (this.linkRefresh) {
      clearTimeout(this.linkRefresh);
      this.linkRefresh = null;
    }
  }

  private refreshLinksAfter(item: ReportItem | undefined): void {
    if (!item || item.itemType !== 'Measurement' || !this.items.some(each => each.itemType === 'Finding')) {
      return;
    }
    this.cancelLinkRefresh();
    this.linkRefresh = setTimeout(() => {
      this.linkRefresh = null;
      this.reloadItems().catch(() => undefined);
    }, ReportingDataService.LINK_REFRESH_MS);
  }

  static LINK_REFRESH_MS = 1500;

  /** The report's StudyID when it is a DICOM UID, else null. Manual links need this and a matching row. */
  getReportStudy(): string | null {
    return this.reportStudy;
  }

  /** The open report's Study Instance UID when known, or null. */
  getStudyId(): string | null {
    return this.reportStudy;
  }

  private adoptReportStudy(report: { studyID?: string | null } | null | undefined): void {
    this.reportStudy = reportStudyOf(report?.studyID);
  }

  /** Unsubscribes from the order status (set in the constructor). */
  private unsubscribeOrders: (() => void) | null = null;

  /**
   * Drops a pending link refresh, the order status subscription and the viewer jump. Call from onModeExit.
   * The order status subscription is restored by subscribeOrders() on the next mode enter.
   */
  destroy(): void {
    this.unsubscribeOrders?.();
    this.unsubscribeOrders = null;
    this.cancelLinkRefresh();
    this.measurementNavigator = null;
  }

  private measurementNavigator: ((sourceUid: string) => boolean) | null = null;

  /** Set by the measurement sync: shows a viewer measurement by its viewer id. `null` clears it. */
  setMeasurementNavigator(navigate: ((sourceUid: string) => boolean) | null): void {
    this.measurementNavigator = navigate;
  }

  /** Shows a linked measurement in the viewer. False when it is not on screen any more (or the sync is off). */
  jumpToMeasurement(measurementItemId: string): boolean {
    const row = this.items.find(item => itemId(item) === String(measurementItemId));
    const sourceUid = row ? parseMeasurement(String(row.itemText ?? '')).sourceUid : undefined;
    if (!sourceUid || !this.measurementNavigator) {
      return false;
    }
    try {
      return this.measurementNavigator(sourceUid);
    } catch {
      return false;
    }
  }

  /** Findings that still have a suggested link. Sign never accepts them; the Sign dialog says so. */
  getSuggestedLinkCount(): number {
    return this.items
      .filter(item => item.itemType === 'Finding')
      .reduce((count, item) => count + (Array.isArray(item.links) ? item.links.filter(link => link?.state === 'suggested').length : 0), 0);
  }

  deleteItem(itemID: string): Promise<void> {
    const existing = this.items.find(item => itemId(item) === String(itemID));
    return this.writeItem('write', async (session, reportId, epoch) => {
      await this.api.deleteItem(session.sessionId, reportId, String(itemID));
      if (epoch !== this.epoch) {
        return;
      }
      this.items = this.items.filter(item => itemId(item) !== String(itemID));
      this.cited.delete(String(itemID));
      // The letter stops citing it now, not at the next save.
      this.editor?.removeSourceItem?.(String(itemID));
      this.refreshLinksAfter(existing);
      if (existing) {
        this.markDirty(existing);
      }
      this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });
      if (existing && isImageItem(existing)) {
        this.editor?.removeImage(String(itemID));
        this.releaseImage(String(itemID));
        if (this.stale.hasRendered() || this.letterStatus !== null) {
          this.scheduleAutosave(); // the picture may have been on the letter: keep the server's copy in step
        }
        this.refreshKeyImages();
      } else if (existing) {
        this.stale.markDataChanged();
        this.emitStale('data');
      }
    });
  }

  /**
   * Reads a prior report (a PDF or a text file) and stores its text as an item the draft reads.
   * Throws a `PriorReportError` with a message safe to show when the file cannot be read.
   */
  async addPriorReport(file: PriorFileLike): Promise<{ item: ReportItem; truncated: boolean }> {
    this.assertEditable();
    const kind = priorReportKind(file);
    const { text, truncated } = await readPriorReportText(file, pdf => this.api.extractText(pdf as unknown as Blob));
    const item = await this.createItem({
      itemType: 'PriorReport',
      itemText: text,
      ...(kind === 'dcm' ? { source: DICOM_SR_SOURCE } : {}),
    });
    return { item, truncated };
  }

  /** Non-blocking notice about automatic prior report loading (for example EHR auth failure), or null. */
  getPriorNotice(): string | null {
    return this.priorNotice;
  }

  private setPriorNotice(message: string | null): void {
    if (this.priorNotice === message) {
      return;
    }
    this.priorNotice = message;
    this.broadcast(ReportingDataService.EVENTS.PRIOR_NOTICE_CHANGED, { notice: message });
  }

  private isAutoLoadPriorsEnabled(): boolean {
    if (typeof this.autoLoadPriorsOption === 'boolean') {
      return this.autoLoadPriorsOption;
    }
    return resolveHartrenConfig().reporting.autoLoadPriors;
  }

  private getPriorLookbackYears(): number | undefined {
    if (typeof this.priorLookbackYearsOption === 'number' && this.priorLookbackYearsOption > 0) {
      return this.priorLookbackYearsOption;
    }
    return resolveHartrenConfig().reporting.priorLookbackYears;
  }

  private async autoLoadOrderPriorsForState(reportId: string, match: OrderMatch): Promise<void> {
    if (
      !this.isAutoLoadPriorsEnabled() ||
      match.status !== 'matched' ||
      typeof this.api.getOrderPriors !== 'function'
    ) {
      return;
    }
    const epoch = this.epoch;
    if (this.initPromise) {
      await this.initPromise.catch(() => undefined);
    }
    if (epoch !== this.epoch || !this.session || this.reportId !== reportId || this.isLocked()) {
      return;
    }
    const confirmed = match.orders.filter(order => order.confirmed);
    const active = match.orders.filter(order => isActiveOrder(order));
    const selected = confirmed.length > 0 ? confirmed : active;
    for (const order of selected) {
      const cacheKey = `${reportId}:${order.orderKey}`;
      if (this.loadedOrderPriorKeys.has(cacheKey) || this.pendingOrderPriorKeys.has(cacheKey)) {
        continue;
      }
      this.pendingOrderPriorKeys.add(cacheKey);
      let result;
      try {
        result = await this.api.getOrderPriors(order.orderKey);
      } catch {
        // HL7 priors are best-effort: disabled, forbidden, missing, or unavailable fails silently.
        // Not recorded as loaded, so a later order check tries again.
        continue;
      } finally {
        if (epoch === this.epoch) {
          this.pendingOrderPriorKeys.delete(cacheKey);
        }
      }
      if (epoch !== this.epoch || !this.session || this.reportId !== reportId || this.isLocked()) {
        return;
      }
      this.loadedOrderPriorKeys.add(cacheKey);
      if (result.status === 'disabled' || result.priors.length === 0) {
        continue;
      }
      const unique = filterAndDeduplicatePriors(result.priors, this.items);
      for (const prior of unique) {
        if (epoch !== this.epoch || !this.session || this.reportId !== reportId || this.isLocked()) {
          return;
        }
        try {
          await this.createItem({
            itemType: 'PriorReport',
            itemText: prior.text,
            source: HL7_PRIOR_SOURCE,
          });
        } catch {
          // Never stall reporting if an individual prior write fails.
        }
      }
    }
  }

  /** Reads the SMART context (host provider or session storage fallback) and loads FHIR priors when one is active. */
  private async autoLoadSmartPriorsFromContext(epoch: number): Promise<void> {
    const smartContext = await resolveSmartPriorsContext(this.getSmartPriorsContext);
    if (!smartContext || epoch !== this.epoch) {
      return;
    }
    await this.loadSmartPriors(smartContext);
  }

  /**
   * Automatically loads FHIR radiology prior reports for an active SMART on FHIR launch into
   * Report data as standard PriorReport items. Errors (401/403/502) set a non-blocking notice
   * and never throw.
   */
  async loadSmartPriors(context: SmartPriorsContext): Promise<void> {
    if (
      !this.isAutoLoadPriorsEnabled() ||
      typeof this.api.fetchSmartPriors !== 'function' ||
      !context.accessToken?.trim() ||
      !context.patientId?.trim()
    ) {
      return;
    }
    const epoch = this.epoch;
    if (this.initPromise) {
      await this.initPromise.catch(() => undefined);
    }
    const reportId = this.reportId;
    if (epoch !== this.epoch || !this.session || !reportId || this.isLocked()) {
      return;
    }
    const cacheKey = `${reportId}:${context.hubId ?? ''}:${context.patientId.trim()}`;
    if (this.loadedSmartPriorKeys.has(cacheKey) || this.pendingSmartPriorKeys.has(cacheKey)) {
      return;
    }
    this.pendingSmartPriorKeys.add(cacheKey);

    const study = this.getStudyMetadata?.();
    const studyFilter = studyPriorFilterOf(study?.instance);
    const excludeAccession = context.excludeAccession ?? accessionOf(study?.instance);
    const modality = context.modality ?? studyFilter.modality;
    const bodyPart = context.bodyPart ?? studyFilter.bodyPart;
    const lookbackYears = context.lookbackYears ?? this.getPriorLookbackYears();

    let result;
    try {
      result = await this.api.fetchSmartPriors({
        ...(context.hubId ? { hubId: context.hubId } : {}),
        accessToken: context.accessToken.trim(),
        patientId: context.patientId.trim(),
        ...(modality ? { modality } : {}),
        ...(bodyPart ? { bodyPart } : {}),
        ...(lookbackYears ? { lookbackYears } : {}),
        ...(excludeAccession ? { excludeAccession } : {}),
      });
    } catch (error) {
      if (epoch !== this.epoch || this.reportId !== reportId) {
        return;
      }
      // Not recorded as loaded, so the lookup can be tried again.
      this.setPriorNotice(classifySmartPriorsError(error).message);
      return;
    } finally {
      if (epoch === this.epoch) {
        this.pendingSmartPriorKeys.delete(cacheKey);
      }
    }

    if (epoch !== this.epoch || !this.session || this.reportId !== reportId || this.isLocked()) {
      return;
    }
    this.loadedSmartPriorKeys.add(cacheKey);
    this.setPriorNotice(null);
    const unique = filterAndDeduplicatePriors(result.priors, this.items);
    for (const prior of unique) {
      if (epoch !== this.epoch || !this.session || this.reportId !== reportId || this.isLocked()) {
        return;
      }
      try {
        await this.createItem({
          itemType: 'PriorReport',
          itemText: prior.text,
          source: FHIR_PRIOR_SOURCE,
        });
      } catch {
        // Never stall reporting if an individual prior write fails.
      }
    }
  }

  /** Accepts an unverified DICOM SR candidate item while preserving immutable provenance. Never auto-signs. */
  acceptDicomSrItem(itemID: string): Promise<ReportItem> {
    return this.acceptCandidateItem(itemID);
  }

  /** Accepts an external image-AI or DICOM SR candidate item while preserving immutable provenance. Never auto-signs. */
  acceptCandidateItem(itemID: string): Promise<ReportItem> {
    this.assertEditable();
    return this.updateItem(itemID, { review: { state: 'accepted' } });
  }

  /** Rejects an external image-AI or DICOM SR candidate item (reversible while draft). */
  rejectCandidateItem(itemID: string): Promise<ReportItem> {
    this.assertEditable();
    return this.updateItem(itemID, { review: { state: 'rejected' } });
  }

  /** Restores a rejected external image-AI or DICOM SR candidate item back to pending. */
  restoreCandidateItem(itemID: string): Promise<ReportItem> {
    this.assertEditable();
    return this.updateItem(itemID, { review: { state: 'pending' } });
  }

  /**
   * Accepts every pending candidate item belonging to `sourceId` (e.g. a DICOM SR SOPInstanceUID).
   * Already-reviewed items and items from other sources are not touched.
   */
  acceptAllCandidatesBySource(sourceId: string): Promise<ReportItem[]> {
    return this.bulkReviewCandidatesBySource(sourceId, 'accept');
  }

  /**
   * Rejects every pending candidate item belonging to `sourceId` (e.g. a DICOM SR SOPInstanceUID).
   * Already-reviewed items and items from other sources are not touched.
   */
  rejectAllCandidatesBySource(sourceId: string): Promise<ReportItem[]> {
    return this.bulkReviewCandidatesBySource(sourceId, 'reject');
  }

  private async bulkReviewCandidatesBySource(sourceId: string, action: 'accept' | 'reject'): Promise<ReportItem[]> {
    this.assertEditable();
    const key = sourceId.trim();
    if (!key) return [];
    const targets = this.items.filter(
      item =>
        isExternalAiCandidateItem(item) &&
        candidateReviewState(item) === 'pending' &&
        srSourceKeyOfItem(item) === key,
    );
    const updated: ReportItem[] = [];
    const attempted: typeof targets = [];
    const epoch = this.epoch;
    try {
      for (const item of targets) {
        attempted.push(item);
        const result =
          action === 'accept'
            ? await this.acceptCandidateItem(item.itemID)
            : await this.rejectCandidateItem(item.itemID);
        updated.push(result);
      }
    } catch (error) {
      const rollbackFailures: string[] = [];
      if (epoch === this.epoch) {
        for (const item of [...attempted].reverse()) {
          try {
            await this.updateItem(item.itemID, { review: { state: 'pending' } });
          } catch {
            rollbackFailures.push(item.itemID);
          }
        }
      } else {
        rollbackFailures.push(...attempted.map(item => item.itemID));
      }
      if (rollbackFailures.length > 0) {
        throw new Error(
          `Could not review the candidates, and ${rollbackFailures.length} item(s) could not be restored to pending.`,
        );
      }
      throw error;
    }
    if (updated.length > 0) {
      this.broadcast(ReportingDataService.EVENTS.CANDIDATES_BULK_REVIEWED, {
        sourceId: key,
        action,
        items: updated,
        count: updated.length,
      });
    }
    return updated;
  }

  /** Imports a parsed TID 1500 DICOM SR into Report Data as unverified candidate items. */
  async importDicomSrToReportData(parsed: ParsedDicomSr): Promise<{ added: ReportItem[]; skipped: number }> {
    this.assertEditable();
    const candidates = buildDicomSrReportItems(parsed);
    const fresh = filterNewDicomSrItems(candidates, this.items);
    const added: ReportItem[] = [];
    for (const candidate of fresh) {
      const created = await this.createItem({
        itemType: candidate.itemType,
        itemText: candidate.itemText,
        source: candidate.source,
        review: candidate.review,
        ...(candidate.provenance ? { provenance: { ...candidate.provenance } } : {}),
        ...(candidate.tracking ? { tracking: { ...candidate.tracking } } : {}),
        ...(candidate.image ? { image: { ...candidate.image } } : {}),
        ...(candidate.geometry ? { geometry: { ...candidate.geometry } } : {}),
      });
      added.push(created);
    }
    return { added, skipped: candidates.length - fresh.length };
  }

  /** Imports a parsed TID 1500 or TID 2000 DICOM SR into Priors, persisting typed prior lesions & exam name and enriching existing text-only priors without duplicating. */
  async importDicomSrToPriors(parsed: ParsedDicomSr): Promise<{ item: ReportItem; alreadyLoaded: boolean }> {
    this.assertEditable();
    const displaySets = this.getDisplaySets?.() ?? [];
    const resolved = displaySets.length > 0
      ? resolvePriorStudyExamMetadata(parsed, displaySets as unknown as Record<string, unknown>[])
      : parsed;
    const target = normalizeDicomSrPriorText(resolved.priorText);
    const existing = this.items.find((it) => {
      if (it.itemType !== 'PriorReport') return false;
      const rec = it as unknown as Record<string, unknown>;
      if (resolved.sopInstanceUid && rec.srSopInstanceUid === resolved.sopInstanceUid) return true;
      return normalizeDicomSrPriorText(it.itemText ?? '') === target;
    });
    const typedMeta: Record<string, unknown> = {
      ...(resolved.priorLesions && resolved.priorLesions.length > 0 ? { priorLesions: resolved.priorLesions } : {}),
      ...(resolved.examName ? { examName: resolved.examName } : {}),
      ...(resolved.examMetadata ? { examMetadata: resolved.examMetadata } : {}),
      ...(resolved.studyDate ? { studyDate: resolved.studyDate } : {}),
      ...(resolved.sopInstanceUid ? { srSopInstanceUid: resolved.sopInstanceUid } : {}),
    };
    if (existing) {
      const existingRec = existing as unknown as Record<string, unknown>;
      const needsEnrich =
        (Array.isArray(resolved.priorLesions) && resolved.priorLesions.length > 0 && !Array.isArray(existingRec.priorLesions)) ||
        (!!resolved.examName && !existingRec.examName);
      if (needsEnrich) {
        const id = itemId(existing);
        if (id && typeof this.updateItem === 'function') {
          const enriched = await this.updateItem(id, {
            itemText: resolved.priorText,
            ...typedMeta,
          } as Parameters<ReportingDataService['updateItem']>[1]);
          return { item: enriched ?? existing, alreadyLoaded: true };
        }
      }
      return { item: existing, alreadyLoaded: true };
    }
    const created = await this.createItem({
      itemType: 'PriorReport',
      itemText: resolved.priorText,
      source: DICOM_SR_SOURCE,
      ...typedMeta,
    } as Parameters<ReportingDataService['createItem']>[0]);
    return { item: created, alreadyLoaded: false };
  }

  /** Parses a user-uploaded .dcm file and imports its TID 1500 candidates into Report Data. */
  async importDicomSrFileToReportData(file: File): Promise<{ added: ReportItem[]; skipped: number; template: ParsedDicomSr['template'] }> {
    this.assertEditable();
    let parsed = await parseDicomSrFile(file);
    // Resolve image/SEG references against the loaded display sets, as auto-detected SR display sets do.
    const displaySets = this.getDisplaySets?.() ?? [];
    if (displaySets.length > 0) {
      parsed = resolveDicomSrReferences(parsed, displaySets);
    }
    if (parsed.template === 'TID2000' && parsed.measurements.length === 0 && parsed.findings.length === 0) {
      return { added: [], skipped: 0, template: 'TID2000' };
    }
    const result = await this.importDicomSrToReportData(parsed);
    return { ...result, template: parsed.template };
  }

  /** Reloads the items from the server (after the recorder wrote some). */
  async reloadItems(options?: { ignoreIds?: ReadonlySet<string> }): Promise<void> {
    const session = this.requireSession();
    const epoch = this.epoch;
    const reportId = await this.ensureReportId();
    const report = await this.api.getReport(session.sessionId, reportId);
    if (epoch !== this.epoch) {
      return;
    }
    const ignoreIds = options?.ignoreIds;
    const keyOf = (item: ReportItem) => `${item.itemType}:${item.itemText}`;
    const before = new Map(this.items.map(item => [itemId(item), item]));
    const after = new Map(report.items.map(item => [itemId(item), item]));
    let changed = false;
    for (const [id, item] of after) {
      const old = before.get(id);
      if (!old || keyOf(old) !== keyOf(item)) {
        if (ignoreIds?.has(id)) {
          continue;
        }
        this.markDirty(item);
        changed = changed || (!isImageItem(item) && !isAutomaticStudyItem(item));
      }
    }
    for (const [id, item] of before) {
      if (!after.has(id)) {
        this.markDirty(item);
        changed = changed || (!isImageItem(item) && !isAutomaticStudyItem(item));
      }
    }
    this.items = report.items;
    this.orderHeader = report.header ?? null;
    this.reportStudyMetadata = report.studyMetadata ?? null;
    this.reportStudyInstanceUid = typeof report.studyID === 'string' && report.studyID.trim() ? report.studyID.trim() : this.reportStudyInstanceUid;
    this.adoptReportStudy(report);
    this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });
    this.refreshKeyImages();
    if (changed) {
      this.stale.markDataChanged();
      this.emitStale('data');
    }
  }

  private upsertItem(item: ReportItem): void {
    const index = this.items.findIndex(existing => itemId(existing) === itemId(item));
    if (index >= 0) {
      this.items = [...this.items.slice(0, index), { ...this.items[index], ...item }, ...this.items.slice(index + 1)];
    } else {
      this.items = [...this.items, item];
    }
  }

  private markDirty(item: ReportItem): void {
    // An older Instruction / ContentInstruction item marks the Report instructions group.
    this.dirty.set(itemId(item), viewType(item.itemType));
  }

  private afterItemWrite(item: ReportItem, options: { alwaysData?: boolean } = {}): void {
    this.broadcast(ReportingDataService.EVENTS.ITEMS_CHANGED, { items: this.getItems() });
    if (isImageItem(item) && !options.alwaysData) {
      this.refreshKeyImages();
      return;
    }
    this.stale.markDataChanged();
    this.emitStale('data');
  }

  private refreshKeyImages(): void {
    this.editor?.setKeyImages(renderKeyImages(this.items));
    this.broadcast(ReportingDataService.EVENTS.KEY_IMAGES_CHANGED, { images: this.getKeyImages() });
  }

  private track(kind: 'create' | 'write', delta: number): void {
    this.pending[kind] += delta;
    this.broadcast(ReportingDataService.EVENTS.BUSY_CHANGED, this.getBusy());
  }

  private requireSession(): ReportSession {
    if (!this.session) {
      throw new Error('There is no reporting session.');
    }
    return this.session;
  }

  // ---- images -----------------------------------------------------------------------------

  /**
   * A URL the browser can show for an image item: the item's own data or web address, or a `blob:` URL
   * of the stored picture (fetched with the token). `null` when there is no picture.
   */
  getImageUrl(item: ReportItem): Promise<string | null> {
    const text = typeof item.itemText === 'string' ? item.itemText.trim() : '';
    if (/^data:image\//i.test(text) || /^https?:\/\//i.test(text)) {
      return Promise.resolve(text);
    }
    if (isStoredImageSrc(text)) {
      return this.storedPicture(itemId(item));
    }
    return Promise.resolve(null);
  }

  /** What the editor asks for each stored image it finds in the document. */
  private resolveStoredImage(storedSrc: string, id: string | null): Promise<string | null> {
    const wanted = id ?? itemIdOfStoredSrc(storedSrc);
    return wanted ? this.storedPicture(wanted) : Promise.resolve(null);
  }

  private storedPicture(id: string): Promise<string | null> {
    const cached = this.imageUrls.get(id);
    if (cached) {
      return cached;
    }
    const session = this.session;
    if (!session) {
      return Promise.resolve(null);
    }
    const epoch = this.epoch;
    const load = (async () => {
      const reportId = await this.ensureReportId();
      const blob = await this.api.fetchImage(session.sessionId, reportId, id);
      return this.createObjectUrl(blob);
    })()
      .then(url => {
        if (epoch !== this.epoch) {
          this.revokeObjectUrl(url);
          return null;
        }
        return url;
      })
      .catch(() => null)
      .then(url => {
        if (url === null && this.imageUrls.get(id) === load) {
          this.imageUrls.delete(id); // not kept: the next request tries again
        }
        return url;
      });
    this.imageUrls.set(id, load);
    return load;
  }

  private releaseImage(id: string): void {
    const kept = this.imageUrls.get(id);
    this.imageUrls.delete(id);
    void kept?.then(url => url && this.revokeObjectUrl(url));
  }

  private releaseImages(): void {
    const kept = [...this.imageUrls.values()];
    this.imageUrls = new Map();
    kept.forEach(pending => void pending.then(url => url && this.revokeObjectUrl(url)));
  }

  /**
   * Places an image item on the letter: inside `target` when it is a field or section, else at the
   * cursor or the end. Resolves false when there is nothing to place (no such image, no picture, the
   * report is signed, or no editor).
   */
  async insertImageIntoLetter(id: string, target?: EventTarget | null): Promise<boolean> {
    if (this.isLocked() || !this.editor) {
      return false;
    }
    const item = this.items.find(candidate => itemId(candidate) === String(id) && isImageItem(candidate));
    if (!item) {
      return false;
    }
    const displaySrc = await this.getImageUrl(item);
    if (!displaySrc || !this.editor || this.isLocked()) {
      return false;
    }
    const placed = this.editor.insertImage(
      { itemId: itemId(item), storedSrc: String(item.itemText).trim(), displaySrc },
      target
    );
    if (placed) {
      this.scheduleAutosave();
    }
    return placed;
  }

  /**
   * Uploads an image file (or a pasted image) the same way Report data does, then places it
   * on the letter at `target` (the drop placeholder, caret, or field).
   */
  async addImageFromFile(file: File | Blob, target?: EventTarget | null): Promise<boolean> {
    if (this.isLocked() || !this.editor || (this.editor.isEditable && !this.editor.isEditable())) {
      return false;
    }
    const type = 'type' in file ? String(file.type || '') : '';
    if (!isAllowedImageType(type)) {
      return false;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return false;
    }
    const dataUrl = await blobToDataUrl(file);
    const item = await this.createItem({ itemType: 'Image', itemText: dataUrl }, { preview: file });
    return this.insertImageIntoLetter(itemId(item), target);
  }

  /**
   * True when switching templates would clear a generated, loaded, or edited report
   * and the user must confirm first.
   */
  shouldWarnBeforeTemplateSwitch(): boolean {
    if (this.isLocked()) {
      return false;
    }
    if (this.stale.hasRendered() || this.handEdited || this.previewEdited || this.restored) {
      return true;
    }
    const root = this.editor?.getRoot?.();
    if (!root) {
      return false;
    }
    // Pictures in the editor's own Key images block come back from Report data in any template.
    if (Array.from(root.querySelectorAll('img')).some(image => !image.closest('[data-key-images]'))) {
      return true;
    }
    return Array.from(root.querySelectorAll('[data-generative]')).some(node => (node.textContent || '').trim().length > 0);
  }

  // ---- stale state ------------------------------------------------------------------------

  isReportStale(): boolean {
    // Study details the server added on its own are not new data waiting for Generate.
    return this.stale.isStale(this.getDataItems().filter(item => !isAutomaticStudyItem(item)).length);
  }

  hasRendered(): boolean {
    return this.stale.hasRendered();
  }

  onStaleChange(callback: (change: StaleChange) => void): () => void {
    return this.subscribe(ReportingDataService.EVENTS.REPORT_STALE_CHANGED, (payload: any) =>
      callback(payload as StaleChange)
    ).unsubscribe;
  }

  private emitStale(reason: StaleReason): void {
    const isStale = this.isReportStale();
    if (isStale === this.lastStale) {
      return;
    }
    this.lastStale = isStale;
    this.broadcast(ReportingDataService.EVENTS.REPORT_STALE_CHANGED, { isStale, reason });
  }

  // ---- generate ---------------------------------------------------------------------------

  /**
   * Generate / Update report. Sends the whole working template to the server, writes the suggestions
   * into the editor, marks the report as rendered and saves the result as a draft.
   *
   * Resolves `true` when suggestions were applied. Resolves `false` when nothing could be done (no
   * template or editor, or the report is signed), when it failed (a `RENDER_FAILED` event carries the
   * reason) or when the session or template changed meanwhile (the answer is dropped). One render
   * runs at a time.
   */
  updateReport(options: { allowZeroFindings?: boolean } = {}): Promise<boolean> {
    if (this.renderPromise) {
      return this.renderPromise;
    }
    this.zeroFindingsConfirmPending = false;
    const run = this.render(options.allowZeroFindings === true).finally(() => {
      if (this.renderPromise === run) {
        this.renderPromise = null;
      }
    });
    this.renderPromise = run;
    return run;
  }

  /**
   * True when Generate would run with no clinical findings. The caller asks the radiologist first
   * and, on confirm, calls `updateReport({ allowZeroFindings: true })`.
   */
  needsZeroFindingsConfirm(): boolean {
    return !hasClinicalFindings(this.items);
  }

  /** True when the last Generate sent nothing because it is waiting for the zero-findings confirmation. */
  isZeroFindingsConfirmPending(): boolean {
    return this.zeroFindingsConfirmPending;
  }

  /** Asks the Reporting column to confirm generating from template defaults (no findings dictated). */
  requestZeroFindingsConfirm(): void {
    this.zeroFindingsConfirmPending = true;
    this.broadcast(ReportingDataService.EVENTS.ZERO_FINDINGS_CONFIRM_REQUESTED, {});
  }

  private async render(allowZeroFindings = false): Promise<boolean> {
    const template = this.selected;
    const session = this.session;
    const editor = this.editor;
    if (!template || !session || !editor || this.isLocked()) {
      return false;
    }
    // No clinical findings and not confirmed: ask first instead of letting the server refuse it.
    if (!allowZeroFindings && this.needsZeroFindingsConfirm()) {
      this.requestZeroFindingsConfirm();
      return false;
    }

    const epoch = this.epoch;
    const templateId = template.templateId;
    const superseded = () => epoch !== this.epoch || this.selected?.templateId !== templateId;
    const abort = new AbortController();
    this.renderAbort = abort;

    editor.setLoading(true);
    this.broadcast(ReportingDataService.EVENTS.RENDER_STARTED, {});

    try {
      const reportId = await this.ensureReportId();
      if (superseded()) {
        return this.discardRender(editor);
      }

      this.syncFromEditor();
      const revision = this.stale.beginRender();
      // Rows already loaded by the Report data view; the server derives the same facts itself when a
      // prior report is attached, so Generate is not delayed by a comparison request.
      // Only rows loaded for this report from its current report data; otherwise the server derives them.
      const comparisonFacts = this.priorComparisonIsCurrent() ? comparisonFactsForRows(this.priorComparisonRows) : [];
      const results = await this.api.render(session.sessionId, reportId, withGenerativeContainers(template), abort.signal, {
        allowZeroFindings,
        ...(comparisonFacts.length > 0 ? { comparisonFacts } : {}),
      });

      if (superseded() || this.editor !== editor) {
        return this.discardRender(editor);
      }

      editor.setLoading(false);
      const preHighlightSnapshot = this.isAiHighlightEnabled()
        ? captureAiHighlightSnapshot(editor.getRoot())
        : null;
      const outcome = editor.applyResults(results);

      const itemsById = new Map(this.items.map(item => [itemId(item), item]));
      const unplacedFindings = outcome.unplacedItemIds
        .map(id => itemsById.get(String(id)))
        .filter((item): item is ReportItem => !!item && item.itemType === 'Finding');
      const unplacedShown = editor.showUnplacedFindings(unplacedFindings);
      // Key images are on every generated letter, also one opened from before the images block
      // existed, and they are in the draft saved below, so exports have them.
      editor.setKeyImages(renderKeyImages(this.items));

      // Every item the model says it used, including Impression and Recommendation citations.
      // This is the "used in the last report update" mark on the Report data list, not the
      // orphan filter: applyResults decides what is unplaced (Findings-field citations only).
      this.cited = new Set(results.filter(result => result.xpath).flatMap(result => result.itemIds ?? []).map(String));
      this.dirty = new Map();
      this.edited = false;
      this.handEdited = false;
      // A new letter: manual edits are cleared; the preview stays editable (no Edit step).
      this.previewEdited = false;
      this.previewUnlocked = true;
      this.syncEditorLock();
      // A new letter: it is saved right below, not after the delay.
      this.cancelAutosave();
      this.letterRevision += 1;
      this.sessionAccount = this.accountEpoch;
      this.syncFromEditor();
      this.stale.markRendered(revision);
      this.emitStale('rendered');
      this.emitLetter();

      this.broadcast(ReportingDataService.EVENTS.CITED_ITEMS_CHANGED, { itemIds: this.getCitedItemIds() });
      const finished: RenderFinished = {
        outcome,
        citedItemIds: this.getCitedItemIds(),
        unplacedFindings,
        unplacedShown,
      };
      this.broadcast(ReportingDataService.EVENTS.RENDER_FINISHED, finished);

      // The generated letter is kept on the server as a draft, so a reload, or the standalone report editor,
      // opens it. A save still running for the letter before Generate does not stand in for this one.
      // Finding links in the draft: Generate may have suggested links on the server, so read the items
      // back first. A sentence that renders a finding linked to a viewer measurement keeps that link; links to
      // deleted measurements are removed. The draft saved below then carries the links.
      if (this.items.some(item => item.itemType === 'Finding') && this.items.some(item => item.itemType === 'Measurement')) {
        await this.reloadItems({ ignoreIds: this.cited }).catch(() => undefined);
      }
      if (!superseded() && this.editor === editor) {
        try {
          linkGeneratedFindings(editor.getRoot(), this.items);
          this.syncFromEditor();
        } catch {
          // Links are best effort: the generated letter is kept as it is.
        }
      }
      await this.saveLetter('SaveDraft', { automatic: true });
      if (preHighlightSnapshot && !superseded() && this.editor === editor) {
        try {
          applyAiHighlightsAfterGenerate(editor.getRoot(), preHighlightSnapshot);
        } catch {
          // Pure visual highlight is best effort.
        }
      }
      // Report instructions stay saved and apply on every Generate:
      // nothing is deleted here.
      if (!superseded()) {
        this.broadcast(ReportingDataService.EVENTS.REPORT_GENERATED, {});
        if (this.isAutoCheckBeforeSign() && this.isReportCheckEnabled()) {
          void this.checkReport({ background: true });
        }
        void this.triggerTemplateRecommendation();
        // Generate can suggest finding ↔ measurement links on the server (its value went into the finding's sentence):
        // read the items back so the chips show without a reload.
      }
      return true;
    } catch (error) {
      if (superseded()) {
        return this.discardRender(editor);
      }
      editor.setLoading(false);
      // Signed in another tab or client: lock this pane too, as a refused save or item write does.
      this.noteConflict(error);
      this.broadcast(ReportingDataService.EVENTS.RENDER_FAILED, this.toRenderFailure(error));
      return false;
    } finally {
      if (this.renderAbort === abort) {
        this.renderAbort = null;
      }
    }
  }

  /**
   * Changes whenever captured data changes (not images). Compared at the
   * start and end of an Assistant turn to tell whether the turn changed Report data.
   */
  getDataRevision(): number {
    return this.stale.revision();
  }

  /** True while a Generate runs. */
  isGenerating(): boolean {
    return this.renderPromise !== null;
  }

  /** The letter was typed in by hand since the last Generate (or a saved letter was opened). */
  isHandEdited(): boolean {
    return this.handEdited;
  }

  /** Asks the Reporting column to show the hand-edit warning before a regenerate. */
  requestGenerateConfirm(): void {
    this.broadcast(ReportingDataService.EVENTS.GENERATE_CONFIRM_REQUESTED, {});
  }

  /**
   * Asks the Reporting column to open its Sign confirmation (the Assistant's signReport).
   * Only opens the popup: the report is signed when the radiologist presses Sign in it.
   */
  requestSignConfirm(): void {
    this.broadcast(ReportingDataService.EVENTS.SIGN_CONFIRM_REQUESTED, {});
  }

  /**
   * The askReportExpert answer: the letter on screen is saved first, then the
   * server answers it from the saved letter. A read, so it also works on a signed report.
   */
  async askReportExpert(question: string): Promise<string> {
    const session = this.requireSession();
    await this.flushAutosave();
    const reportId = await this.ensureReportId();
    return this.api.askReportExpert(session.sessionId, reportId, question);
  }

  // ---- report check, template recommendations & AI highlight ------------------------------

  isReportCheckEnabled(): boolean {
    return resolveHartrenConfig().reporting.enableReportCheck;
  }

  isTemplateRecommendationsEnabled(): boolean {
    return resolveHartrenConfig().reporting.enableTemplateRecommendations;
  }

  isAiHighlightEnabled(): boolean {
    return resolveHartrenConfig().reporting.enableAiHighlight;
  }

  isAutoCheckBeforeSign(): boolean {
    try {
      return typeof window !== 'undefined' && window.localStorage?.getItem(AUTO_CHECK_BEFORE_SIGN_KEY) === 'true';
    } catch {
      return false;
    }
  }

  setAutoCheckBeforeSign(enabled: boolean): void {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem(AUTO_CHECK_BEFORE_SIGN_KEY, enabled ? 'true' : 'false');
      }
    } catch {
      // Ignore storage errors
    }
    this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
  }

  /** Clears the displayed check result once the letter or report data differs from what was checked. */
  private dropStaleReportCheck(): void {
    if (this.reportCheckShownFingerprint === null && this.reportCheckCache === null) {
      return;
    }
    const current = this.computeCheckFingerprint();
    if (this.reportCheckCache && !isReportCheckResultCurrent(this.reportCheckCache.key, current)) {
      this.reportCheckCache = null;
    }
    if (this.reportCheckShownFingerprint === null) {
      return;
    }
    if (isReportCheckResultCurrent(this.reportCheckShownFingerprint, current)) {
      return;
    }
    this.reportCheckShownFingerprint = null;
    this.reportCheckResult = null;
  }

  getReportCheckState(): {
    result: ReportCheckResult | null;
    loading: boolean;
    dismissed: boolean;
    error: string;
  } {
    this.dropStaleReportCheck();
    return {
      result: this.reportCheckResult,
      loading: this.reportCheckLoading,
      dismissed: this.reportCheckDismissed,
      error: this.reportCheckError,
    };
  }

  dismissReportCheck(): void {
    this.reportCheckDismissed = true;
    this.reportCheckError = '';
    this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
  }

  getUnreferencedSyncedMeasurements(): UnreferencedMeasurement[] {
    if (!this.isReportCheckEnabled() || !resolveHartrenConfig().reporting.measurementSync) {
      return [];
    }
    const html = this.editor ? this.editor.getHtml() : '';
    const studyUid = this.getStudyMetadata?.()?.instance?.StudyInstanceUID ?? null;
    return findUnreferencedSyncedMeasurements(this.items, html, typeof studyUid === 'string' ? studyUid : null);
  }

  private computeCheckFingerprint(): string {
    const html = this.editor ? this.editor.getHtml() : '';
    const itemSig = reportCheckItemsFingerprint(this.items);
    return `${this.session?.sessionId ?? ''}::${this.reportId ?? ''}::${html}::${itemSig}`;
  }

  async checkReport(options: { background?: boolean } = {}): Promise<ReportCheckResult | null> {
    if (!this.isReportCheckEnabled()) return null;
    const session = this.session;
    if (!session) {
      this.reportCheckResult = null;
      this.reportCheckError = "Couldn't check the report right now.";
      this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
      return null;
    }
    const epoch = this.epoch;
    const background = options.background === true;

    const fingerprint = this.computeCheckFingerprint();
    if (this.reportCheckCache && this.reportCheckCache.key === fingerprint) {
      this.reportCheckShownFingerprint = fingerprint;
      this.reportCheckResult = this.reportCheckCache.result;
      this.reportCheckError = '';
      if (!background) this.reportCheckDismissed = false;
      this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
      return this.reportCheckCache.result;
    }

    if (!background) {
      this.reportCheckLoading = true;
      this.reportCheckError = '';
      this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
    }

    try {
      await this.flushAutosave();
      const reportId = await this.ensureReportId();
      if (epoch !== this.epoch) return null;
      const flushedFingerprint = this.computeCheckFingerprint();
      const raw = await this.api.checkReport(session.sessionId, reportId);
      if (epoch !== this.epoch) return null;
      if (!isReportCheckPayload(raw)) {
        throw new Error('Report check failed');
      }
      const normalized = normalizeReportCheckResult(raw);
      // Edited while the check ran: the result describes the earlier content, so it is neither shown nor cached.
      if (!isReportCheckResultCurrent(flushedFingerprint, this.computeCheckFingerprint())) {
        return null;
      }
      this.reportCheckCache = { key: flushedFingerprint, result: normalized };
      this.reportCheckShownFingerprint = flushedFingerprint;
      this.reportCheckResult = normalized;
      this.reportCheckError = '';
      if (!background) this.reportCheckDismissed = false;
      return normalized;
    } catch {
      if (epoch === this.epoch) {
        this.reportCheckResult = null;
        this.reportCheckError = "Couldn't check the report right now.";
      }
      return null;
    } finally {
      if (epoch === this.epoch && !background) {
        this.reportCheckLoading = false;
      }
      if (epoch === this.epoch) {
        this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
      }
    }
  }

  getTemplateRecommendations(): { recommendations: TemplateRecommendation[]; dismissed: boolean } {
    return {
      recommendations: this.templateRecommendations,
      dismissed: this.templateRecDismissed,
    };
  }

  private templateChoiceChain = new Map<string, Promise<void>>();
  private templateChoiceExplicitSeq = new Map<string, number>();
  private templateSaveSeq = 0;
  private templateSave: { reportId: string; status: 'saving' | 'saved' | 'failed'; retry: () => Promise<void> } | null = null;

  private currentTemplateSave() {
    return this.templateSave && this.templateSave.reportId === this.reportId ? this.templateSave : null;
  }

  private persistTemplateChoice(templateId: string | null | undefined, choiceState: TemplateChoiceState): Promise<void> {
    const session = this.session;
    const reportId = this.reportId;
    if (!session || !reportId || typeof this.api.saveTemplateChoice !== 'function') {
      return Promise.resolve();
    }
    if (choiceState !== 'automatic') {
      this.templateChoiceExplicitSeq.set(reportId, (this.templateChoiceExplicitSeq.get(reportId) ?? 0) + 1);
    }
    const capturedExplicitSeq = this.templateChoiceExplicitSeq.get(reportId) ?? 0;
    const saveSeq = ++this.templateSaveSeq;
    const epoch = this.epoch;
    const retry = () => this.epoch === epoch && this.reportId === reportId
      ? this.persistTemplateChoice(templateId, choiceState)
      : Promise.resolve();
    const show = (status: 'saving' | 'saved' | 'failed') => {
      if (saveSeq !== this.templateSaveSeq || epoch !== this.epoch || this.reportId !== reportId) return;
      this.templateSave = { reportId, status, retry };
      this.emitLetter();
    };
    show('saving');
    const run = async (): Promise<void> => {
      // Drop a late automatic write if an explicit choice (manual/accepted/dismissed) superseded it.
      if (choiceState === 'automatic' && (this.templateChoiceExplicitSeq.get(reportId) ?? 0) !== capturedExplicitSeq) {
        return;
      }
      try {
        await this.api.saveTemplateChoice(session.sessionId, reportId, templateId, choiceState);
        show('saved');
      } catch {
        // Non-blocking: older APIs or transient errors never block editing.
        show('failed');
      }
    };
    const prev = this.templateChoiceChain.get(reportId);
    const task = prev ? prev.catch(() => undefined).then(run) : run();
    this.templateChoiceChain.set(reportId, task);
    void task.finally(() => {
      if (this.templateChoiceChain.get(reportId) === task) {
        this.templateChoiceChain.delete(reportId);
      }
    });
    this.chainLeft(reportId, task);
    return task;
  }

  markManualTemplatePick(): void {
    this.manualTemplatePick = true;
    this.templateRecommendations = [];
    this.templateRecDismissed = true;
    this.broadcast(ReportingDataService.EVENTS.TEMPLATE_RECOMMENDATIONS_CHANGED, {});
  }

  dismissTemplateRecommendations(): void {
    this.templateRecDismissed = true;
    this.templateRecommendations = [];
    this.broadcast(ReportingDataService.EVENTS.TEMPLATE_RECOMMENDATIONS_CHANGED, {});
    if (!this.isLocked()) {
      void this.persistTemplateChoice(this.selected?.templateId ?? null, 'dismissed');
    }
  }

  /**
   * Switches to a suggested template. When switching would replace a generated, loaded or edited
   * report, the caller must first ask for confirmation and pass
   * confirmed: true; otherwise nothing changes. Report data (dictated findings) is kept, and a
   * report that was already generated is generated again into the new template.
   */
  async switchToRecommendedTemplate(templateId: string, options: { confirmed?: boolean } = {}): Promise<boolean> {
    if (this.shouldWarnBeforeTemplateSwitch() && options.confirmed !== true) {
      return false;
    }
    const hadRendered = this.stale.hasRendered();
    this.manualTemplatePick = true;
    this.templateRecDismissed = true;
    this.templateRecommendations = [];
    this.broadcast(ReportingDataService.EVENTS.TEMPLATE_RECOMMENDATIONS_CHANGED, {});
    const switched = this.selectTemplate(templateId, { choiceState: 'accepted' });
    if (switched && hadRendered) {
      await this.render(!this.items.some(i => i.itemType === 'Finding'));
    }
    return switched;
  }

  async triggerTemplateRecommendation(): Promise<void> {
    const hasUrlTemplateHint = Boolean(this.getPreferredTemplateId?.());
    if (
      !shouldTriggerTemplateRecommendation({
        enabled: this.isTemplateRecommendationsEnabled(),
        hasManualPick: this.manualTemplatePick,
        hasUrlTemplateHint,
        isRestoredSavedReport: Boolean(this.restored?.html),
        dismissed: this.templateRecDismissed,
        editLocked: this.isLocked(),
      })
    ) {
      return;
    }
    if (!this.templates.length) return;
    const meta = this.getStudyMetadata?.();
    const studyCtx = extractNonPhiStudyContext(meta?.instance, meta?.seriesDescriptions);
    const baseSignal = extractRecommendSignal(studyCtx, this.items);
    const orderState = this.orders.getState();
    const orderContext =
      orderState.kind === 'ready' && !orderState.confirming && orderState.reportId === this.reportId
        ? extractConfirmedOrderRecommendContext(orderState.match)
        : null;
    const signal = orderContext ? { ...baseSignal, orderContext } : baseSignal;
    if (!orderContext && !hasRecommendSignal(baseSignal)) return;

    const epoch = this.epoch;
    const sigKey = `${epoch}:${JSON.stringify(signal)}`;
    if (this.templateRecRequestedKey === sigKey) return;
    this.templateRecRequestedKey = sigKey;

    try {
      const candidates = this.templates.map(t => ({
        id: t.templateId,
        name: t.name || '',
        modality: (t as any).modality || '',
      }));
      const raw = await this.api.recommendTemplates({ ...signal, templates: candidates });
      if (epoch !== this.epoch || this.templateRecRequestedKey !== sigKey || this.templateRecDismissed || this.manualTemplatePick) return;
      const normalized = normalizeTemplateRecommendResponse(raw);
      if (normalized.recommendations.length > 0 || (orderContext && this.templateRecommendations.length > 0)) {
        this.templateRecommendations = normalized.recommendations;
        this.broadcast(ReportingDataService.EVENTS.TEMPLATE_RECOMMENDATIONS_CHANGED, {});
      }
    } catch {
      // Non-blocking: recommendation failures never block study open or Generate.
    }
  }

  private discardRender(editor: EditorPort): false {
    editor.setLoading(false);
    this.broadcast(ReportingDataService.EVENTS.RENDER_DISCARDED, {});
    return false;
  }

  // ---- export -----------------------------------------------------------------------------

  /** DICOM values for the report's own study, even when another study is in the active viewport. */
  private dicomStudyForExport(reportUid: string | null): StudyMetadata | null {
    if (!reportUid) {
      return null;
    }
    const active = this.getStudyMetadata?.() ?? null;
    if (active?.studyInstanceUID === reportUid && active.instance) {
      return active;
    }
    const displaySets = this.getDisplaySets?.() ?? [];
    for (const raw of displaySets) {
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const displaySet = raw as { StudyInstanceUID?: unknown; instances?: unknown; instance?: unknown };
      if (displaySet.StudyInstanceUID !== reportUid) {
        continue;
      }
      const instances = Array.isArray(displaySet.instances) ? displaySet.instances : null;
      const instance = instances?.[0] ?? displaySet.instance;
      if (!instance) {
        continue;
      }
      return { studyInstanceUID: reportUid, instance };
    }
    return null;
  }

  /** The report as a standalone document: controls as text, export header applied, pictures inside the file. */
  private async buildPrintableHtml(): Promise<string | null> {
    if (!this.editor || !this.editor.hasContent()) {
      return null;
    }
    const baseDoc = buildExportHtml(this.editor.getHtml());
    const studyMeta = this.dicomStudyForExport(this.reportStudyInstanceUid ?? this.reportStudy ?? null);
    const dicomHeader = studyMeta?.instance ? studyHeaderOf(studyMeta.instance) : null;
    const document = injectExportHeaderIntoHtml(
      baseDoc,
      {
        reportStudyInstanceUid: this.reportStudyInstanceUid ?? this.reportStudy ?? null,
        reportHeader: this.orderHeader
          ? {
              patientName: this.orderHeader.patientName ?? undefined,
              patientId: this.orderHeader.patientId ?? undefined,
              accessionNumber: this.orderHeader.accessionNumber ?? undefined,
              studyDate: this.orderHeader.studyDate ?? undefined,
              modality: this.orderHeader.modality ?? undefined,
              studyDescription: this.orderHeader.studyDescription ?? undefined,
            }
          : null,
        reportStudyMetadata: this.reportStudyMetadata
          ? {
              studyDate: this.reportStudyMetadata.studyDate ?? undefined,
              modality: this.reportStudyMetadata.modality ?? undefined,
              studyDescription: this.reportStudyMetadata.studyDescription ?? undefined,
            }
          : null,
        dicom: dicomHeader
          ? {
              studyInstanceUid: studyMeta?.studyInstanceUID ?? null,
              patientName: dicomHeader.patientName,
              patientId: dicomHeader.patientId,
              accessionNumber: dicomHeader.accessionNumber,
              studyDate: dicomHeader.studyDate,
              modality: dicomHeader.modality,
              studyDescription: dicomHeader.studyDescription,
            }
          : null,
      },
      resolveHartrenConfig().reporting.exportHeader,
    );
    return embedImages(document, (storedSrc, id) => this.fetchPictureBytes(storedSrc, id));
  }

  private async fetchPictureBytes(storedSrc: string, id: string | null): Promise<Blob | null> {
    const wanted = id ?? itemIdOfStoredSrc(storedSrc);
    const session = this.session;
    if (!wanted || !session) {
      return null;
    }
    const reportId = await this.ensureReportId();
    return this.api.fetchImage(session.sessionId, reportId, wanted);
  }

  /**
   * Saves the report as HTML. `false` means there is nothing to export; `'not-saved'` means the
   * user dismissed the phone Save button, so nothing was written and this is not a success.
   */
  async exportHtml(): Promise<boolean | 'not-saved'> {
    const html = await this.buildPrintableHtml();
    if (html === null) {
      return false;
    }
    const outcome = await downloadHtml(html);
    return outcome === 'shared' || outcome === 'downloaded' ? true : 'not-saved';
  }

  /**
   * Saves the report as a PDF (A4, selectable text). `false` means there is nothing to export;
   * `'not-saved'` means the user dismissed the phone Save button.
   */
  async exportPdf(): Promise<boolean | 'not-saved'> {
    const html = await this.buildPrintableHtml();
    if (html === null) {
      return false;
    }
    const outcome = await downloadPdf(await renderPdf(html));
    return outcome === 'shared' || outcome === 'downloaded' ? true : 'not-saved';
  }

  /** Opens the browser's print dialog for the report. Returns false when there is nothing to print yet. */
  async printReport(): Promise<boolean> {
    const html = await this.buildPrintableHtml();
    if (html === null) {
      return false;
    }
    // In an iOS Home Screen app print() does nothing, so the report is shared as this PDF instead.
    await printHtml(html, document, { pdfFileName: exportFileName(new Date(), 'pdf') });
    return true;
  }

  /**
   * Copy (the same copy as the standalone report editor): the printable report, or one of its sections
   * (by its data-section-name), as rich text and plain text on the clipboard. Pictures are left
   * out. `false` means there is nothing to copy: no report yet, no such section, or a section with
   * only its title. A clipboard that cannot be written rejects. Download and Print are not changed.
   */
  async copyReport(sectionName: string | null = null): Promise<'rich' | 'text' | false> {
    if (!this.editor || !this.editor.hasContent()) {
      return false;
    }
    const body = new DOMParser().parseFromString(buildExportHtml(this.editor.getHtml()), 'text/html').body;
    const root = sectionName === null ? body : sectionCopyRoot(body, sectionName);
    if (!root) {
      return false;
    }
    const text = reportPlainText(root);
    if (!text) {
      return false;
    }
    return writeReportToClipboard({ text, html: reportClipboardHtml(root) });
  }

  /**
   * Saves the structured report as a JSON or CSV file, built in the browser from the report items, the
   * letter (as PDF, HTML and Copy export it) and the open study's header, with the confirmed order's patient name, MRN
   * and accession from the report's order header when it has one. `false` means there is nothing
   * to export: no letter and no findings, impression, recommendations or measurements. `'not-saved'` means
   * the user dismissed the phone Save button (JSON only).
   *
   * JSON is saved by the shared `saveBlob`, unchanged: on iOS it opens in a new tab, which shows the JSON
   * as text. CSV uses `downloadBlob`, a plain `<a download>` in this page, because on iOS a `text/csv` blob
   * opened in a new tab stays blank with its loading bar stuck (see downloadFile.ts).
   */
  async exportStructured(format: 'json' | 'csv'): Promise<boolean | 'not-saved'> {
    const letterHtml = this.editor && this.editor.hasContent() ? buildExportHtml(this.editor.getHtml()) : null;
    // One clock reading for `exportedAt` and the file name, so they agree across a minute boundary.
    const now = this.now();
    const data = buildStructuredReportExport({
      items: this.getItems(),
      letterHtml,
      reportId: this.reportId,
      letterStatus: this.letterStatus,
      letterUpdatedAt: this.letterUpdatedAt,
      template: this.selected,
      header: withOrderHeader(studyHeaderOf(this.getStudyMetadata?.()?.instance), this.orderHeader),
      now,
    });
    if (!hasStructuredContent(data)) {
      return false;
    }
    if (format === 'csv') {
      downloadBlob(new Blob([structuredReportCsv(data)], { type: 'text/csv;charset=utf-8' }), exportFileName(now, 'csv'));
      return true;
    }
    const outcome = await saveBlob(
      new Blob([structuredReportJson(data)], { type: 'application/json;charset=utf-8' }),
      exportFileName(now, 'json')
    );
    return outcome === 'shared' || outcome === 'downloaded' ? true : 'not-saved';
  }

  /**
   * Generates a TID 1500 DICOM SR (.dcm) for the current report, builds an OHIF client-side
   * displaySet, and optionally downloads the .dcm file. Read-only; never signs the report.
   * The returned displaySet is kept for existing callers and is not added to OHIF's displaySetService.
   */
  async exportDicomSr(options: {
    download?: boolean;
    displaySetService?: { getActiveDisplaySets?: () => any[] };
  } = {}): Promise<{ exported: DicomSrExportResponse; displaySet: ClientDicomSrDisplaySet } | false> {
    if (!this.session || !this.reportId) {
      return false;
    }
    const studyMetadata = this.getStudyMetadata?.();
    const metadata = buildDicomSrMetadataFromStudy(studyMetadata, this.orderHeader, options.displaySetService);
    const exported = await this.api.exportDicomSr(this.session.sessionId, this.reportId, metadata);
    const displaySet = buildClientDicomSrDisplaySet({
      reportId: this.reportId,
      studyInstanceUid: metadata.studyInstanceUid ?? studyMetadata?.instance?.StudyInstanceUID ?? null,
      items: this.getItems(),
      letterStatus: this.letterStatus,
      exported,
    });
    if (options.download !== false) {
      downloadBlob(new Blob([exported.bytes], { type: 'application/dicom' }), exported.fileName);
    }
    return { exported, displaySet };
  }

  /**
   * Sends the generated TID 1500 DICOM SR to a configured STOW-RS archive (Paid plans only).
   * Never signs or un-signs the report.
   */
  async stowDicomSr(
    stowRsUrl: string,
    options: {
      authorizationHeader?: string;
      displaySetService?: { getActiveDisplaySets?: () => any[] };
    } = {}
  ): Promise<DicomSrStowRsResponse | null> {
    if (!this.session || !this.reportId) {
      return null;
    }
    const studyMetadata = this.getStudyMetadata?.();
    const metadata = buildDicomSrMetadataFromStudy(studyMetadata, this.orderHeader, options.displaySetService);
    return this.api.stowDicomSr(this.session.sessionId, this.reportId, stowRsUrl, {
      authorizationHeader: options.authorizationHeader,
      metadata,
    });
  }

  // ---- internals --------------------------------------------------------------------------

  private broadcast(event: string, payload: unknown): void {
    // Every change of items or lock is broadcast: an open delete question whose item is gone, or
    // whose report is now signed (here or elsewhere), is answered Keep, so nothing is deleted.
    this.dropStaleRemovalQuestion();
    try {
      this._broadcastEvent(event, payload);
    } catch (error) {
      // A failing subscriber must not break the service or the other subscribers' state.
      console.error(`[Reporting] A listener of ${event} failed:`, errorLabel(error));
    }
    if (event === ReportingDataService.EVENTS.ITEMS_CHANGED) {
      const before = this.reportCheckShownFingerprint;
      this.dropStaleReportCheck();
      if (before !== this.reportCheckShownFingerprint) {
        this.broadcast(ReportingDataService.EVENTS.REPORT_CHECK_CHANGED, {});
      }
    }
  }
}
