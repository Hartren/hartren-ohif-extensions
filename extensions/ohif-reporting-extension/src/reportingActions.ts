import { readStowRsConfig, readUserDelegatedAuthorizationHeader } from './reporting/dicomSrDisplaySet';
/**
 * Actions shared by the Reporting panel buttons and the commands, so a click and a voice command
 * take exactly the same path.
 */
import { captureActiveViewport } from './reporting/assistant/captureViewport';
import { imageIdentityFromActiveViewport } from './reporting/assistant/captureMeasurementImage';
import { isMeasurementSyncEnabled } from './reporting/measurementSync';
import { createAssistantCommands } from './reporting/assistant/commands';
import { REPORTING_EVENTS } from './reporting/service/events';
import {
  AUTO_GENERATE_KEY,
  WARN_HAND_EDITS_KEY,
  readSetting,
  shouldRegenerateAfterTurn,
  writeSetting,
  type TurnResult,
} from './reporting/assistantEdits';
import { errorLabel } from './utils/errorLabel';
import { ReportApiError } from './reporting/api/ReportApiError';

/** Same text the Reporting UI shows when a DICOM SR export fails because the report has no DICOM study. */
const STUDY_INSTANCE_UID_REQUIRED = 'study_instance_uid_required';
const DICOM_SR_NO_STUDY_MESSAGE =
  'DICOM SR export needs a DICOM study. This report has no valid Study Instance UID.';
import { getViewerAuth } from './ReportingColumn/viewerAuth';
import { ALREADY_SIGNED_MESSAGE, signBlockedMessage } from './services/ReportingStateService/reportingState';
import { resolveHartrenConfig, signDisabledReason } from './sdk/hartrenConfig';
import { requiredFieldMessage } from './reporting/template/omitEmptyOptional';
import { isTrustedHostMessage } from '../../ohif-assistant-extension/src/utils/hostOrigins';

const READY_TIMEOUT_MS = 20000;
const READY_POLL_MS = 200;

type Services = {
  reportingStateService: any;
  reportingDataService: any;
  ohifAssistantService: any;
  assistantStateService: any;
  uiNotificationService?: any;
};

const getServices = (servicesManager): Services => servicesManager.services;

export function notifyReporting(
  servicesManager,
  type: 'warning' | 'error' | 'success',
  message: string
): void {
  getServices(servicesManager).uiNotificationService?.show({
    title: 'Reporting',
    message,
    type,
  });
}

/** Polls until `predicate` is true. Resolves false if it is still false after `timeoutMs`. */
function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const startedAt = Date.now();
    const tick = () => {
      if (predicate()) {
        resolve(true);
      } else if (Date.now() - startedAt >= timeoutMs) {
        resolve(false);
      } else {
        setTimeout(tick, READY_POLL_MS);
      }
    };
    tick();
  });
}

/**
 * Viewer sign-in states with no usable session: signed out, a tenant still to pick, the Terms still to accept,
 * or no access. The panel shows its prompt for these, so starting a session would only fail (a 401) and show an
 * error on top of it. Inside hartren.com, signed in, or without the viewer's own sign-in (a configured token or
 * the popup sign-in), a session is started as before.
 */
const NO_SESSION_STATUSES: ReadonlySet<string> = new Set(['signed-out', 'select-tenant', 'terms-required', 'no-access']);

/** False while the viewer says there is no usable sign-in; then the panel's prompt is the next step. */
export function viewerCanStartSession(win?: any): boolean {
  const auth = getViewerAuth(win);
  if (!auth) {
    return true;
  }
  try {
    return !NO_SESSION_STATUSES.has(auth.getStatus());
  } catch {
    return true;
  }
}

/** The viewer status, or null when the viewer does not publish one (or reading it fails). */
function viewerAuthStatus(): string | null {
  try {
    return getViewerAuth()?.getStatus() ?? null;
  } catch {
    return null;
  }
}

/** Why Generate cannot run while the viewer has no usable session, and what to do next. */
export function generateBlockedMessage(status: string | null = viewerAuthStatus()): string {
  switch (status) {
    case 'select-tenant':
      return 'The report was not generated. Choose a tenant in the Reporting panel first.';
    case 'terms-required':
      return 'The report was not generated. Accept the current Terms of Use first, then try again.';
    case 'no-access':
      return 'The report was not generated. Your account has no access to Reporting on this viewer.';
    default:
      return 'The report was not generated because your reporting session ended. Sign in again, or reopen the study from the site that opened this viewer.';
  }
}

/**
 * Opens Reporting docked, turns the assistant on (dictation needs it) and makes sure a session
 * exists. Returns false when Reporting is not available (no user token), or when the viewer is
 * not signed in yet: the panel then shows its sign-in prompt and no session is started.
 */
export async function openReporting(servicesManager): Promise<boolean> {
  const { reportingStateService, ohifAssistantService } = getServices(servicesManager);

  if (!reportingStateService.getState().available) {
    notifyReporting(
      servicesManager,
      'warning',
      'Reporting is unavailable: no access token is configured.'
    );
    return false;
  }

  reportingStateService.open();
  if (!viewerCanStartSession()) {
    return false;
  }
  if (!ohifAssistantService.isAssistantEnabled()) {
    ohifAssistantService.setAssistantEnabled(true);
  }

  const hasSession = await ohifAssistantService.ensureSession();
  if (!hasSession) {
    notifyReporting(
      servicesManager,
      'error',
      ohifAssistantService.getSessionError?.() ??
        'Could not start a reporting session. Please try again.'
    );
  }
  return hasSession;
}

async function flushPendingEdits(reportingDataService): Promise<boolean> {
  try {
    return (await reportingDataService.flushPendingEdits?.()) ?? true;
  } catch {
    return false;
  }
}

/**
 * Auto-generate: at the end of an Assistant turn that itself changed Report data, one
 * regenerate through the normal Update report path. With hand edits and the warning on, the Reporting
 * column asks first (the same "Generate may overwrite edits" warning). Returns an unbind function.
 */
export function regenerateAfterAssistantTurns(servicesManager): () => void {
  const { reportingStateService, reportingDataService, ohifAssistantService } = getServices(servicesManager);
  // The data revision when the current turn started (a typed send or a spoken line), or at the last turn end.
  const dataRevision = (): number => reportingDataService.getDataRevision?.() ?? 0;
  let turnStartRevision = dataRevision();
  const stopStart = ohifAssistantService?.onTurnStart?.(() => {
    turnStartRevision = dataRevision();
  });
  const stopEnd = ohifAssistantService?.onTurnEnd?.((turn: TurnResult) => {
    const revision = dataRevision();
    const turnChangedData = revision !== turnStartRevision;
    turnStartRevision = revision;
    const state = reportingStateService.getState();
    const regenerate = shouldRegenerateAfterTurn(turn, {
      autoGenerate: readSetting(AUTO_GENERATE_KEY, true),
      signed: reportingDataService.isLocked(),
      generating: !!state.updating || reportingDataService.isGenerating(),
      hasLetter: !!state.hasRendered || !!reportingDataService.getLetterState()?.hasLetter,
      dataChanged: reportingDataService.isReportStale(),
      turnChangedData,
    });
    if (!regenerate) {
      return;
    }
    if (reportingDataService.isHandEdited() && readSetting(WARN_HAND_EDITS_KEY, true)) {
      reportingDataService.requestGenerateConfirm();
      return;
    }
    void updateReport(servicesManager);
  });
  return () => {
    if (typeof stopStart === 'function') {
      stopStart();
    }
    if (typeof stopEnd === 'function') {
      stopEnd();
    }
  };
}

/**
 * The Reporting column's Confirm on the "Generate may overwrite edits" warning: with "Do not show this
 * again" checked the warning is turned off, then Update report runs.
 */
export async function confirmGenerate(servicesManager, dontShowAgain: boolean): Promise<void> {
  if (dontShowAgain) {
    writeSetting(WARN_HAND_EDITS_KEY, false);
  }
  await updateReport(servicesManager);
}

/**
 * Generate / Update report: re-renders the template from the captured data. This is the only
 * thing that updates the rendered report.
 */
export async function updateReport(servicesManager, options: { allowZeroFindings?: boolean } = {}): Promise<void> {
  const { reportingStateService, reportingDataService } = getServices(servicesManager);

  if (reportingStateService.getState().updating) {
    return;
  }
  if (reportingDataService.isLocked()) {
    notifyReporting(servicesManager, 'warning', 'This report is signed and cannot be changed.');
    return;
  }
  if (!viewerCanStartSession()) {
    // Opening the panel passively stays silent (the panel shows its sign-in prompt), but an explicit
    // Generate must say why nothing happened.
    reportingStateService.open();
    notifyReporting(servicesManager, 'warning', generateBlockedMessage());
    return;
  }
  if (!(await openReporting(servicesManager))) {
    return;
  }

  reportingStateService.setUpdating(true);

  try {
    // A finding typed in Report data and not yet saved (the add or edit box is still open, or its
    // save is still on its way) is saved first, so the report is rendered from it. When that save
    // fails Report data stays in view, where the row keeps the text and the banner says why.
    if (!(await flushPendingEdits(reportingDataService))) {
      reportingStateService.setView('data');
      notifyReporting(
        servicesManager,
        'error',
        'A report item could not be saved, so the report was not updated. Check Report data and try again.'
      );
      return;
    }
    reportingStateService.setView('reporting');
    // Starts loading even if the panel has not mounted yet. One load runs at a time.
    reportingDataService.initialize();
    const settled = await waitUntil(
      () => reportingDataService.isReady() || reportingDataService.getInitState() === 'error',
      READY_TIMEOUT_MS
    );
    if (reportingDataService.getInitState() === 'error') {
      const failure = reportingDataService.getInitFailure();
      notifyReporting(
        servicesManager,
        'error',
        `The report could not be loaded${failure?.messages?.[0] ? `: ${failure.messages[0]}` : '.'}`
      );
      return;
    }
    if (!settled) {
      notifyReporting(servicesManager, 'warning', 'The report is still loading. Try again in a moment.');
      return;
    }

    const rendered = await reportingDataService.updateReport({ allowZeroFindings: options.allowZeroFindings === true });
    if (rendered) {
      // Data added or changed during Generate, including while its draft was saving, is still pending.
      reportingStateService.markRendered(reportingDataService.isReportStale());
    } else if (reportingDataService.isZeroFindingsConfirmPending?.()) {
      // Nothing was sent: the Reporting column is showing the "No findings dictated" confirmation.
    } else {
      notifyReporting(servicesManager, 'warning', 'The report could not be updated. Please try again.');
    }
  } catch (error) {
    console.error('[Reporting] updateReport failed:', errorLabel(error));
    notifyReporting(servicesManager, 'error', 'The report could not be updated. Please try again.');
  } finally {
    // markRendered() already cleared it; this covers the early returns and failures.
    reportingStateService.setUpdating(false);
  }
}

/**
 * Try again, after a save that failed (the header's red "Not saved"). There is no Save button: the
 * letter saves itself after Generate and after every change. This is the same Try again as the
 * panel's notice, and is reported like any automatic save: "Saved" in the header, or the failure again.
 */
export function retrySave(servicesManager): Promise<boolean> {
  return getServices(servicesManager).reportingDataService.retrySave();
}

/**
 * Prelim and Sign. The data service does the saving and tells the panel how it went (a failure
 * arrives as a LETTER_FAILED event, which the panel shows in a dialog), so these only add the
 * confirmation message on success.
 */
export async function issuePrelim(servicesManager): Promise<boolean> {
  const issued = await getServices(servicesManager).reportingDataService.issuePrelim();
  if (issued) {
    notifyReporting(servicesManager, 'success', 'The report is marked preliminary.');
  }
  return issued;
}

/** What the Assistant's signReport says. */
export const SIGN_CONFIRM_ANSWERS = {
  opened: 'The Sign confirmation is open. The report is signed only when you press Sign.',
  unavailable: 'The Sign confirmation could not be opened.',
} as const;

/**
 * The Assistant's signReport: opens the Reporting column's Sign confirmation, the
 * same popup as the Sign button. It never signs; the radiologist presses Sign in the popup. When
 * the report can't be signed it shows and returns the Sign button's message and opens nothing.
 */
export async function openSignConfirmation(servicesManager): Promise<string> {
  // Never throws: the Assistant is told a thrown error's message, so any failure answers in fixed words.
  if (!resolveHartrenConfig().allowSign) {
    return signDisabledReason();
  }
  try {
    const { reportingStateService, reportingDataService } = getServices(servicesManager);
    const blocked = signBlockedMessage(reportingStateService.getState());
    if (blocked) {
      if (blocked !== ALREADY_SIGNED_MESSAGE) {
        notifyReporting(servicesManager, 'warning', blocked);
      }
      return blocked;
    }
    // The popup lives in the open panel: from the rail, open it first.
    if (reportingStateService.getState().mode === 'rail' && !(await openReporting(servicesManager))) {
      return SIGN_CONFIRM_ANSWERS.unavailable;
    }
    reportingDataService.requestSignConfirm();
    // Sign is blocked while required fields are empty: the popup lists them; the Assistant says which.
    const required = reportingDataService.getRequiredFieldCheck?.('sign');
    if (required?.blocked) {
      return `${requiredFieldMessage(required, 'sign')} Empty: ${required.missing.map(entry => entry.label).join(', ')}.`;
    }
    return SIGN_CONFIRM_ANSWERS.opened;
  } catch {
    return SIGN_CONFIRM_ANSWERS.unavailable;
  }
}

/** What the panel says when a new report could not be started. */
export const NEW_REPORT_FAILED = 'A new report could not be started. Please try again.';

/**
 * New report from the Reporting header: the same path as the chat's New, for the study on
 * screen. What is on screen is saved to the current report first; the new session's report then opens in the
 * panel (bindReporting follows ACTIVE_SESSION_CHANGED). No new endpoint. Never throws.
 */
export async function startNewReport(servicesManager): Promise<boolean> {
  try {
    const { reportingDataService, ohifAssistantService } = getServices(servicesManager);
    if (typeof ohifAssistantService?.createAndStartNewSession !== 'function') {
      notifyReporting(servicesManager, 'error', NEW_REPORT_FAILED);
      return false;
    }
    await reportingDataService.flushAutosave?.();
    const entry = await ohifAssistantService.createAndStartNewSession();
    if (!entry) {
      notifyReporting(servicesManager, 'error', NEW_REPORT_FAILED);
      return false;
    }
    return true;
  } catch {
    notifyReporting(servicesManager, 'error', NEW_REPORT_FAILED);
    return false;
  }
}

export async function signReport(servicesManager): Promise<boolean> {
  if (!resolveHartrenConfig().allowSign) {
    return false;
  }
  const { reportingDataService } = getServices(servicesManager);
  const signed = await reportingDataService.sign();
  if (signed) {
    notifyReporting(servicesManager, 'success', 'The report is signed.');
    void stowDicomSrAfterSign(servicesManager);
  }
  return signed;
}

/**
 * Performs optional STOW-RS write-back of the DICOM SR after Sign, when configured. The server
 * generates the SR it stores, so nothing is exported here. Any failure is surfaced visibly and
 * never un-signs. Resolves true only when the archive stored the SR.
 */
export async function stowDicomSrAfterSign(servicesManager): Promise<boolean> {
  const { reportingDataService } = getServices(servicesManager);
  const services = servicesManager?.services ?? {};
  const stowConfig = readStowRsConfig();
  if (!stowConfig || typeof reportingDataService?.stowDicomSr !== 'function') {
    return false;
  }
  try {
    const outcome = await reportingDataService.stowDicomSr(stowConfig.stowRsUrl, {
      authorizationHeader: readUserDelegatedAuthorizationHeader(servicesManager),
      displaySetService: services.displaySetService,
    });
    if (outcome && !outcome.stored) {
      notifyReporting(
        servicesManager,
        'warning',
        `DICOM SR STOW-RS write-back failed (${outcome.error ?? `HTTP ${outcome.statusCode}`}). The report remains signed.`
      );
    }
    return Boolean(outcome?.stored);
  } catch (err: any) {
    notifyReporting(
      servicesManager,
      'warning',
      `DICOM SR STOW-RS write-back failed (${err?.message ?? 'archive error'}). The report remains signed.`
    );
    return false;
  }
}

/** Download as PDF, HTML, JSON or CSV, open the print dialog (which also saves as PDF), or copy the report. */
export async function exportReport(
  servicesManager,
  kind: 'pdf' | 'html' | 'print' | 'copy' | 'json' | 'csv' | 'dicom-sr'
): Promise<boolean> {
  const { reportingDataService } = getServices(servicesManager);
  if (kind === 'copy') {
    try {
      if (!(await reportingDataService.copyReport())) {
        notifyReporting(servicesManager, 'warning', 'There is nothing to copy yet.');
        return false;
      }
      notifyReporting(servicesManager, 'success', 'Report copied.');
      return true;
    } catch {
      notifyReporting(servicesManager, 'error', 'Could not copy. Select the text and copy it instead.');
      return false;
    }
  }
  if (kind === 'dicom-sr') {
    try {
      const services = servicesManager?.services ?? {};
      const result = await reportingDataService.exportDicomSr({
        download: true,
        displaySetService: services.displaySetService,
      });
      if (!result) {
        notifyReporting(servicesManager, 'warning', 'There is nothing to export yet.');
        return false;
      }
      return true;
    } catch (error) {
      const noStudy = error instanceof ReportApiError && error.status === 400 && error.code === STUDY_INSTANCE_UID_REQUIRED;
      notifyReporting(
        servicesManager,
        'error',
        noStudy ? DICOM_SR_NO_STUDY_MESSAGE : 'The DICOM SR could not be exported.'
      );
      return false;
    }
  }
  try {
    const done =
      kind === 'pdf'
        ? await reportingDataService.exportPdf()
        : kind === 'html'
          ? await reportingDataService.exportHtml()
          : kind === 'json' || kind === 'csv'
            ? await reportingDataService.exportStructured(kind)
            : await reportingDataService.printReport();
    if (done === 'not-saved') {
      return false;
    }
    if (!done) {
      notifyReporting(servicesManager, 'warning', 'There is nothing to export yet.');
      return false;
    }
    return true;
  } catch (error) {
    notifyReporting(
      servicesManager,
      'error',
      kind === 'print' ? 'The report could not be printed.' : 'The report could not be exported.'
    );
    return false;
  }
}

/** Opens Reporting on Report data, where the Assistant's delete question shows. False when it cannot open. */
export async function showReportData(servicesManager): Promise<boolean> {
  const { reportingStateService } = getServices(servicesManager);
  if (!(await openReporting(servicesManager))) {
    return false;
  }
  // Expanded shows both views; docked shows the chosen one.
  reportingStateService.setView('data');
  return true;
}

/** The assistant points at a template section: opens the Reporting view and outlines it. */
export async function focusReportSection(servicesManager, section: string): Promise<boolean> {
  const { reportingStateService, reportingDataService } = getServices(servicesManager);

  if (!section || !(await openReporting(servicesManager))) {
    return false;
  }

  reportingStateService.setView('reporting');
  const focused = await waitUntil(() => !!reportingDataService.focusSection(section), 3000);
  if (focused) {
    reportingStateService.pointAt(section);
  }
  return focused;
}

/** Agents that already have the report commands, so they are registered once however often the mode is entered. */
const agentsWithReportCommands = new WeakSet<object>();

/**
 * Keeps the data service and the panel state in step with the active session, including while the
 * panel is collapsed (the rail shows the asterisk), and gives the assistant its report commands.
 * Returns an unbind function.
 */
export function bindReporting(servicesManager): () => void {
  const { reportingStateService, reportingDataService, ohifAssistantService, assistantStateService } =
    getServices(servicesManager);

  // No agent means no user token was available when the app started.
  const agent = ohifAssistantService?.getAgent?.();
  const available = !!agent && !!reportingDataService;
  reportingStateService.setAvailable(available);
  if (!available) {
    return () => {};
  }

  if (!agentsWithReportCommands.has(agent)) {
    agentsWithReportCommands.add(agent);
    const commands = createAssistantCommands(reportingDataService, {
      captureActiveViewport: () => captureActiveViewport(servicesManager),
      imageIdentity: () => imageIdentityFromActiveViewport(servicesManager),
      measurementSyncEnabled: () => isMeasurementSyncEnabled(),
      showReportData: () => showReportData(servicesManager),
      openSignConfirmation: () => openSignConfirmation(servicesManager),
      isAssistantSilent: () => {
        try {
          return agent.isSilent?.() === true;
        } catch {
          return false;
        }
      },
    });
    // A turn started on another study (still running after this one was opened) must not write
    // into this study's report: each command is skipped then.
    agent.registerCommands(ohifAssistantService.guardCommandsForStudyOnScreen?.(commands) ?? commands);
  }

  const syncSession = () => {
    const sessionId = ohifAssistantService.getSessionId();
    reportingDataService.setSession(
      sessionId ? { sessionId, reportId: ohifAssistantService.getReportId() } : null
    );
  };

  // Opening another study without reloading the page: its report is not the previous study's.
  if (ohifAssistantService.forgetSessionOfOtherStudy?.()) {
    reportingStateService.resetReport();
  }
  let lastSessionId: string | null = ohifAssistantService.getSessionId() ?? null;
  syncSession();

  // The letter's status, time, hand edits and saving come from the data service, which learns them
  // from the server; the panel only shows them.
  const syncLetter = (letter = reportingDataService.getLetterState()) =>
    reportingStateService.setLetter({
      status: letter.status,
      updatedAt: letter.updatedAt,
      hasLetter: letter.hasLetter,
      edited: letter.edited,
      handEdited: letter.handEdited,
      previewEdited: letter.previewEdited,
      saving: letter.saving,
      autosave: letter.autosave,
      templateSave: letter.templateSave,
      unsaved: letter.unsaved,
    });
  reportingStateService.setStale(reportingDataService.isReportStale());
  reportingStateService.setTemplateName(reportingDataService.getSelectedTemplate()?.name ?? '');
  syncLetter();

  const unsubscribers: Array<() => void> = [
    reportingDataService.onStaleChange(({ isStale }) => reportingStateService.setStale(isStale)),
    reportingDataService.onTemplateChange(template =>
      reportingStateService.setTemplateName(template?.name ?? '')
    ),
    reportingDataService.subscribe(REPORTING_EVENTS.LETTER_CHANGED, (letter: any) => syncLetter(letter))
      .unsubscribe,
  ];

  const { unsubscribe } = assistantStateService.subscribe(
    assistantStateService.EVENTS.ACTIVE_SESSION_CHANGED,
    ({ sessionId }: { sessionId: string | null }) => {
      // A different session is a different report: nothing rendered or signed carries over.
      if (lastSessionId && sessionId && sessionId !== lastSessionId) {
        reportingStateService.resetReport();
      }
      lastSessionId = sessionId ?? lastSessionId;
      syncSession();
      syncLetter();
    }
  );
  unsubscribers.push(unsubscribe);
  unsubscribers.push(saveWhenLeaving(reportingDataService));
  unsubscribers.push(forgetKeptLettersOnSignOut(reportingDataService));
  // After each successful Generate the Assistant is told a report now exists.
  unsubscribers.push(
    reportingDataService.subscribe(REPORTING_EVENTS.REPORT_GENERATED, () => {
      void ohifAssistantService.sendReportGeneratedContext?.();
    }).unsubscribe
  );
  unsubscribers.push(regenerateAfterAssistantTurns(servicesManager));

  return () => unsubscribers.forEach(stop => stop());
}

/**
 * The letter saves itself a moment after each change. When the tab is hidden or the page is left
 * inside that moment, the change is saved at once; closing or reloading the page with a change the
 * server does not have yet asks the browser to confirm. Returns an unbind function.
 */
export function saveWhenLeaving(reportingDataService): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  const unsavedLeft = () => Boolean(reportingDataService.hasUnsavedLeftLetters?.());
  /** The viewer is going out of sight: save what is waiting, then remember to check the server's letter on return. */
  const flush = () => {
    if (reportingDataService.hasUnsavedLetter?.()) {
      void reportingDataService.flushAutosave();
    }
    if (unsavedLeft()) {
      void reportingDataService.retryLeftLetters();
    }
    // After the flush above, so its save is not taken for the check. The standalone report editor may save a
    // newer letter while the viewer is out of sight; the next save, or coming back, reads it first.
    reportingDataService.noteViewerHidden?.();
  };
  /** Back in sight, or used again: a newer letter on the server is shown before anything is saved over it. */
  const refresh = () => {
    void reportingDataService.refreshIfChangedElsewhere?.();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      flush();
    } else {
      refresh();
    }
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event?.persisted) {
      refresh(); // restored from the back/forward cache
    }
  };
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!reportingDataService.hasUnsavedLetter?.() && !unsavedLeft()) {
      return;
    }
    flush();
    event.preventDefault();
    event.returnValue = '';
  };
  // A page that frames the viewer may hide it with CSS instead of unloading it, so the document stays
  // visible: that page says so with a message instead. Without `hartren:viewer-shown`, the first
  // focus, click or key in the viewer after it was hidden reads the server's report, and so does the
  // next save.
  const onMessage = (event: MessageEvent) => {
    const type = event?.data?.type;
    if (type !== 'hartren:viewer-hidden' && type !== 'hartren:viewer-shown') {
      return;
    }
    if (!isTrustedHostMessage(event)) {
      return;
    }
    if (type === 'hartren:viewer-hidden') {
      flush();
    } else {
      refresh();
    }
  };
  // Cheap when the viewer was not hidden (the service returns at once).
  const onUse = () => refresh();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', flush);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('message', onMessage);
  window.addEventListener('focus', onUse, true);
  window.addEventListener('pointerdown', onUse, true);
  window.addEventListener('keydown', onUse, true);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('focus', onUse, true);
    window.removeEventListener('pointerdown', onUse, true);
    window.removeEventListener('keydown', onUse, true);
  };
}

/**
 * Letters of left reports that could not be saved yet are kept in memory and tried again. They are
 * dropped when the viewer's own sign-in ends or another tenant is picked, so they never stay in the
 * tab, or get sent, under the next sign-in. Returns an unbind function.
 */
export function forgetKeptLettersOnSignOut(reportingDataService, win: any = typeof window === 'undefined' ? undefined : window): () => void {
  if (typeof reportingDataService?.forgetKeptLetters !== 'function') {
    return () => {};
  }
  // Inside a framing page the viewer may have no sign-in of its own, so a sign-out or account switch
  // there is not seen here. That page can post `{ type: 'hartren:viewer-account-changed' }` (from its
  // window, to the viewer's origin, like `hartren:viewer-hidden`) and kept reports are dropped.
  const onMessage = (event: MessageEvent) => {
    if (event?.data?.type === 'hartren:viewer-account-changed' && isTrustedHostMessage(event, win)) {
      reportingDataService.forgetKeptLetters();
    }
  };
  const listens = typeof win?.addEventListener === 'function';
  if (listens) {
    win.addEventListener('message', onMessage);
  }
  const stopListening = () => {
    if (listens) {
      win.removeEventListener('message', onMessage);
    }
  };
  const auth = getViewerAuth(win);
  if (!auth) {
    return stopListening;
  }
  const tenantOf = () => {
    try {
      return auth.getSelectedTenant?.() ?? null;
    } catch {
      return null;
    }
  };
  let tenant = tenantOf();
  // Picking another tenant does not always notify: the service also checks before it sends a kept letter.
  reportingDataService.watchAccount?.(tenantOf);
  const stop = auth.subscribe(status => {
    const next = tenantOf();
    const signedOut = status === 'signed-out' || status === 'no-access' || status === 'select-tenant';
    const tenantChanged = tenant !== null && next !== tenant;
    tenant = next;
    if (signedOut || tenantChanged) {
      reportingDataService.forgetKeptLetters();
    }
  });
  return () => {
    stop();
    stopListening();
    reportingDataService.watchAccount?.(null);
  };
}
