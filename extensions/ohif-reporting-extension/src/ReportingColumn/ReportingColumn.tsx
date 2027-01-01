import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePanelLayout } from './usePanelLayout';
import { NoticeRow, PanelChromeProvider, PanelNotice, usePanelChromeHost } from '../reporting/ui/PanelNotices';
import SplitButton from '../reporting/ui/SplitButton';
import { SingleViewIcon, SplitViewIcon, TickIcon } from '../reporting/ui/panelIcons';
import { signInPrompt, useViewerAuthStatus } from './viewerAuth';
import TenantPicker from './TenantPicker';
import { getPopupViewerAuth } from '../../../ohif-assistant-extension/src/utils/popupSignIn';
import { popupSignInView, waitsForPopupSignIn } from './popupSignInView';
import { useReportingState } from '../hooks/useReportingState';
import { useNewReportGuard } from '../hooks/useNewReportGuard';
import { ColumnResizeHandle, useDockedWidth } from './ColumnResizeHandle';
import {
  confirmGenerate,
  exportReport,
  issuePrelim,
  notifyReporting,
  openReporting,
  retrySave,
  signReport,
  startNewReport,
  updateReport,
} from '../reportingActions';
import {
  type AutosaveStatus,
  canGenerate,
  canPrelim,
  canSign,
  isSigned,
  signBlockedMessage,
} from '../services/ReportingStateService/reportingState';
import { ReportingMark, ExpandIcon, DockIcon, NewReportIcon, OpenChevronIcon } from './ReportingMark';
import { blockEnterWhileCreating, useReportItemBusy } from './useReportItemBusy';
import { currentImageSourceFromServices } from '../reporting/currentImage';
import ReportContent from '../reporting/ui/ReportContent';
import { detectOhifDicomSrDisplaySets, type DetectedDicomSr } from '../reporting/dicomSr';
import { getActiveStudyMetadata } from '../reporting/studyMetadata';
import { REPORT_CHECK_HEADING } from '../reporting/reportCheck';
import ConfirmDialog from '../reporting/ui/ConfirmDialog';
import TemplateDropdown from '../reporting/ui/TemplateDropdown';
import { formatLetterTime } from '../reporting/ui/ReportView';
import OrderStatusCard from '../reporting/orders/OrderStatusCard';
import '../reporting/ui/reporting.css';
import './ReportingColumn.css';
import FhircastStatus from './FhircastStatus';
import { resolveHartrenConfig, signDisabledReason } from '../sdk/hartrenConfig';
import { CandidateViewportBridge } from '../sdk/CandidateViewportBridge';
import { OhifViewerAdapter } from '../sdk/OhifViewerAdapter';
import { createOhifSrAxisAnnotationManager, type SrAxisItemInput } from '../sdk/srAxisAnnotations';
import { candidateReviewState, candidateViewportTarget, isExternalAiCandidateItem } from '../reporting/externalAi';
import { imageReferenceFromItem, srSourceKeyOfItem } from '../reporting/measurementDisplay';
import { parseMeasurement } from '../reporting/itemGroups';
import { REPORT_PREVIEW_LABEL } from '../reporting/ui/labels';
import { AUTO_GENERATE_KEY, WARN_HAND_EDITS_KEY, readSetting, writeSetting } from '../reporting/assistantEdits';
import { REPORTING_EVENTS } from '../reporting/service/events';
import type { RequiredFieldAction, RequiredFieldCheck } from '../reporting/service/ReportingDataService';
import { requiredFieldMessage } from '../reporting/template/omitEmptyOptional';
import { CopyIcon, FileDownIcon, PrinterIcon } from '../reporting/ui/menuIcons';
import { openReportHasData } from '../../../ohif-assistant-extension/src/utils/openReportHasData';

/**
 * Report preview's Auto-generate option and the hand-edit warning's checkbox. Same as
 * the standalone report editor. The warning's on/off choice is made only on the warning popup.
 */
export const AUTO_GENERATE_LABEL = 'Auto-generate';
export const DONT_SHOW_AGAIN_LABEL = 'Do not show this again';

type Dialog = 'generate' | 'zeroFindings' | 'prelim' | 'sign' | 'newReport' | null;

/**
 * The Download menu: a PDF file, an HTML file, the browser's print dialog, Copy, or the structured report
 * as a JSON or CSV file. Each item has its icon, and Copy is called Copy, as in the standalone report
 * editor's menu.
 */
export const DOWNLOADS = [
  { kind: 'pdf', label: 'PDF', Icon: FileDownIcon },
  { kind: 'html', label: 'HTML', Icon: FileDownIcon },
  { kind: 'print', label: 'Print', Icon: PrinterIcon },
  { kind: 'copy', label: 'Copy', Icon: CopyIcon },
  { kind: 'json', label: 'JSON', Icon: FileDownIcon },
  { kind: 'csv', label: 'CSV', Icon: FileDownIcon },
  { kind: 'dicom-sr', label: 'DICOM SR', Icon: FileDownIcon },
] as const;

export type DownloadKind = (typeof DOWNLOADS)[number]['kind'];

/** The open Download menu. Picking an item closes it first (the caller's onPick does both). */
export function DownloadMenu({ onPick }: { onPick: (kind: DownloadKind) => void }) {
  return (
    <div className="rpt-export-menu" role="menu">
      {DOWNLOADS.map(({ kind, label, Icon }) => (
        <button key={kind} type="button" role="menuitem" data-kind={kind} onClick={() => onPick(kind)}>
          <Icon />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

const STATUS_LABEL = { draft: 'Draft', preliminary: 'Preliminary', signed: 'Signed' } as const;

/** Sign never turns a suggested finding link into a link: say so when some are still open. */
export function SuggestedLinksNotice({ count }: { count: number }) {
  if (!count) {
    return null;
  }
  return (
    <p className="rr-sign-links-note" role="note">
      {count === 1 ? '1 suggested measurement link is' : `${count} suggested measurement links are`} not confirmed. Signing keeps
      {count === 1 ? ' it' : ' them'} as suggestions; only confirmed links go with the signed report.
    </p>
  );
}

/**
 * The required fields still empty, in the Prelim and Sign dialogs. Each name closes the dialog
 * and puts the cursor in that field. Same words as the standalone report editor.
 */
export function RequiredFieldsNotice({
  check,
  action,
  onJump,
}: {
  check: RequiredFieldCheck | null;
  action: RequiredFieldAction;
  onJump: (field: Element) => void;
}) {
  if (!check || check.missing.length === 0) {
    return null;
  }
  return (
    <div className="rpt-required-warning" role="alert" data-testid="required-fields-warning">
      <p>{requiredFieldMessage(check, action)}</p>
      <ul>
        {check.missing.map(({ label, field }) => (
          <li key={label}>
            <button type="button" className="rpt-field-jump" onClick={() => onJump(field)}>
              {label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The New report question, asked when the report on screen has data or changes not saved yet. */
export const NEW_REPORT_UNSAVED_BODY =
  'This report has data. It stays saved in the session list, and a new report opens for this study.';

/** Shown when captured data is newer than the letter, until the next successful Generate. */
export const PREVIEW_STALE_HINT = 'New dictation not yet in report. Press Generate.';

const STALE_TIP = 'Captured data is newer than the report. Update report to refresh.';

/** The short form shown on Generate/Update. */
export const PREVIEW_STALE_SHORT = 'new dictation';

/** A small, non-blocking hint next to Generate when the preview is out of date. `quiet` only announces it. */
export function PreviewStaleHint({ show, quiet = false }: { show: boolean; quiet?: boolean }) {
  if (!show) {
    return null;
  }
  return (
    <p className={quiet ? 'rpt-sr-only' : 'rpt-stale-hint'} role="status" data-cy="preview-stale-hint">
      {PREVIEW_STALE_HINT}
    </p>
  );
}

/** The tooltip on Generate while the preview has manual edits. */
export const GENERATE_OVERWRITE_TIP = 'Manual preview edits may get overwritten.';

/** The small warning mark on Generate while the preview has manual edits. */
function WarnIcon() {
  return (
    <svg className="rpt-generate-warn" data-cy="generate-warn" width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.2 14.3 13.2H1.7Z" />
      <path d="M8 6.5v3" />
      <path d="M8 11.4h.01" />
    </svg>
  );
}

/** Generate's mark, as in the standalone report editor: the one gold action of the panel. */
function SparkleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="currentColor">
      <path d="M8 1.5 9.3 5.6a1.6 1.6 0 0 0 1.1 1.1L14.5 8l-4.1 1.3a1.6 1.6 0 0 0-1.1 1.1L8 14.5l-1.3-4.1a1.6 1.6 0 0 0-1.1-1.1L1.5 8l4.1-1.3a1.6 1.6 0 0 0 1.1-1.1Z" />
    </svg>
  );
}

/**
 * Generate / Update. While the preview has manual edits it carries a small warning mark, with a
 * tooltip on hover and keyboard focus (also read by screen readers through aria-describedby).
 */
export function GenerateButton({
  label,
  emphasis,
  warn,
  stale = false,
  disabled,
  onClick,
}: {
  label: string;
  emphasis: boolean;
  warn: boolean;
  stale?: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const tipId = useId();
  const tip = [stale ? PREVIEW_STALE_HINT : '', warn ? GENERATE_OVERWRITE_TIP : ''].filter(Boolean).join(' ');
  return (
    <span className="rpt-generate-wrap">
      <button
        type="button"
        data-hartren-slot="reporting.generate"
        className="rpt-outline-button rpt-generate"
        data-emphasis={emphasis ? 'true' : undefined}
        onClick={onClick}
        disabled={disabled}
        data-stale={stale ? 'true' : undefined}
        aria-label={stale ? `${label} · ${PREVIEW_STALE_SHORT}` : undefined}
        aria-describedby={tip ? tipId : undefined}
      >
        <SparkleIcon />
        <span>{label}</span>
        {stale && <span className="rpt-generate-stale"><span className="rpt-generate-sep">· </span>{PREVIEW_STALE_SHORT}</span>}
        {warn && <WarnIcon />}
      </button>
      {tip && (
        <span className="rpt-generate-tip" role="tooltip" id={tipId}>
          {tip}
        </span>
      )}
    </span>
  );
}

/**
 * Where the letter stands with the server. There is no Save button: the letter saves itself after
 * Generate and after every change, and this says so. A failed save stays here, in red, with Try again,
 * until a save succeeds.
 */
/**
 * The header's save state. Saving… and Saved change with every pause in typing, so they are not
 * announced; a failure is, and so is the Saved that ends it.
 */
function displayedSaveStatus(state: any): AutosaveStatus {
  if (state.autosave === 'pending' || state.autosave === 'saving' || state.autosave === 'failed') return state.autosave;
  return state.templateSave ?? state.autosave;
}

export function SaveStatus({ state: reportState, onRetry, detail = null, chip = false }: { state: any; onRetry: () => void; detail?: string | null; chip?: boolean }) {
  const templateShown = reportState.templateSave && !['pending', 'saving', 'failed'].includes(reportState.autosave);
  const state = { ...reportState, autosave: displayedSaveStatus(reportState) };
  if (templateShown && reportState.templateSave === 'saved') state.letterUpdatedAt = null;
  if (templateShown && reportState.templateSave === 'failed') detail = 'The template could not be saved.';
  const detailId = useId();
  const signed = isSigned(state);
  const failed = !signed && state.autosave === 'failed';
  const wasFailed = useRef(false);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (failed) {
      wasFailed.current = true;
      setAnnouncement(detail ? `The report could not be saved. ${detail}` : 'The report could not be saved.');
    } else if (wasFailed.current && state.autosave === 'saved') {
      wasFailed.current = false;
      setAnnouncement('The report is saved.');
    } else if (signed) {
      wasFailed.current = false;
      setAnnouncement('');
    }
  }, [failed, signed, state.autosave, detail]);

  let shown = null;
  if (failed) {
    shown = (
      <button
        type="button"
        className="rpt-save-status"
        data-state="failed"
        onClick={onRetry}
        title={`${detail ?? 'The report could not be saved.'} Click to try again.`}
        aria-describedby={detail ? detailId : undefined}
      >
        Not saved · Try again
      </button>
    );
  } else if (!signed && (state.autosave === 'pending' || state.autosave === 'saving')) {
    shown = (
      <span className="rpt-save-status" data-state="saving">
        Saving…
      </span>
    );
  } else if (!signed && state.autosave === 'saved') {
    const at = formatLetterTime(state.letterUpdatedAt);
    const saved = at ? `Saved ${at}` : 'Saved';
    shown = chip ? (
      <span className="rpt-save-status" data-state="saved" data-chip="true" title={saved}>
        <TickIcon size={12} />
        <span className="rpt-sr-only">{saved}</span>
      </span>
    ) : (
      <span className="rpt-save-status" data-state="saved" title={at ? saved : undefined}>
        Saved
      </span>
    );
  }
  return (
    <>
      {shown}
      {failed && detail && <span id={detailId} className="rpt-sr-only">{detail}</span>}
      <span className="rpt-sr-only" role="status" aria-live="polite" data-cy="save-announcement">
        {announcement}
      </span>
    </>
  );
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7" />
    </svg>
  );
}

// In-progress SEG preloads per adapter, shared by successive runs of the overlay effect.
const segPreloadQueues = new WeakMap<OhifViewerAdapter, Map<string, Promise<void>>>();

/** Maximum preload attempts per lesion SEG display set before giving up until the report changes. */
const MAX_SEG_PRELOAD_ATTEMPTS = 3;

export default function ReportingColumn({ servicesManager }) {
  const columnRef = useRef<HTMLElement | null>(null);
  const docked = useDockedWidth(columnRef);
  const { reportingStateService, reportingDataService, ohifAssistantService, assistantStateService } =
    servicesManager.services;
  const currentImage = useMemo(
    () => currentImageSourceFromServices(servicesManager, reportingDataService),
    [servicesManager, reportingDataService]
  );
  const viewerAdapter = useMemo(() => new OhifViewerAdapter(servicesManager), [servicesManager]);
  const candidateBridge = useMemo(() => new CandidateViewportBridge(viewerAdapter), [viewerAdapter]);
  const srAxisManager = useMemo(() => createOhifSrAxisAnnotationManager(servicesManager), [servicesManager]);
  useEffect(() => () => {
    srAxisManager.clearAll();
    candidateBridge.dispose();
  }, [candidateBridge, srAxisManager]);

  const state = useReportingState(reportingStateService);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  // The required-field check of the Prelim or Sign dialog that is open, read from the letter when it opens
  //. REQUIRED_FIELD_POLICY decides per action: Sign blocks, Prelim warns.
  const required = useMemo<RequiredFieldCheck | null>(
    () => (dialog === 'prelim' || dialog === 'sign' ? reportingDataService.getRequiredFieldCheck?.(dialog) ?? null : null),
    [dialog, reportingDataService]
  );
  // A field to jump to once the dialog has closed (it gives focus back to its opener first).
  const pendingJumpRef = useRef<Element | null>(null);
  const [acting, setActing] = useState(false);
  const [dismissedUnrefSign, setDismissedUnrefSign] = useState(false);
  const [dismissedCheckSign, setDismissedCheckSign] = useState(false);

  // One data service serves every session; the binding in reportingActions points it at the active one.
  const [sessionId, setSessionId] = useState<string | null>(() => ohifAssistantService.getSessionId());
  const config = resolveHartrenConfig();
  const noticeBanner = config.noticeBanner;
  const presentation = config.reporting.presentation;
  const [dismissedBanner, setDismissedBanner] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const panelLayout = usePanelLayout(columnRef, state.mode, presentation);
  const chrome = usePanelChromeHost({ narrow: panelLayout.narrow, hidden: state.mode === 'rail', setSaveFailure });
  const resolveCurrentStudyUid = () =>
    reportingDataService.getStudyId?.() ?? getActiveStudyMetadata(servicesManager)?.studyInstanceUID;

  const [detectedDicomSrs, setDetectedDicomSrs] = useState<DetectedDicomSr[]>(() =>
    detectOhifDicomSrDisplaySets(servicesManager, resolveCurrentStudyUid())
  );

  useEffect(() => {
    const refresh = () => {
      const currentUid = resolveCurrentStudyUid();
      setDetectedDicomSrs(detectOhifDicomSrDisplaySets(servicesManager, currentUid));
    };
    refresh();
    const displaySetService = servicesManager?.services?.displaySetService ?? servicesManager?.services?.DisplaySetService;
    const viewportGridService = servicesManager?.services?.viewportGridService;
    const subs: Array<{ unsubscribe?: () => void }> = [];
    for (const evt of [
      displaySetService?.EVENTS?.DISPLAY_SETS_ADDED,
      displaySetService?.EVENTS?.DISPLAY_SETS_CHANGED,
      displaySetService?.EVENTS?.DISPLAY_SETS_REMOVED,
    ]) {
      if (evt && typeof displaySetService?.subscribe === 'function') {
        subs.push(displaySetService.subscribe(evt, refresh));
      }
    }
    if (viewportGridService?.EVENTS?.ACTIVE_VIEWPORT_ID_CHANGED && typeof viewportGridService?.subscribe === 'function') {
      subs.push(viewportGridService.subscribe(viewportGridService.EVENTS.ACTIVE_VIEWPORT_ID_CHANGED, refresh));
    }
    // The report's own study UID is only known once the report has loaded. Until then the active viewport's
    // study stands in, so refresh when the report finishes loading (or its items reload) to keep the
    // current/prior SR labels right when a prior viewport was active first.
    if (typeof reportingDataService?.subscribe === 'function') {
      subs.push(reportingDataService.subscribe(REPORTING_EVENTS.INIT_STATE_CHANGED, refresh));
      subs.push(reportingDataService.subscribe(REPORTING_EVENTS.ITEMS_CHANGED, refresh));
    }
    return () => {
      for (const s of subs) s?.unsubscribe?.();
    };
  }, [servicesManager, sessionId]);
  // Sync locked SR axis annotations and preload referenced lesion SEGs across report load,
  // SR import (current & prior), reject/delete, display-set load, report switch, and mode exit.
  useEffect(() => {
    // SEG display sets successfully overlaid for the open report, keyed by display set UID.
    const loadedSegUids = new Set<string>();
    const inFlightSegUids = new Set<string>();
    const segAttempts = new Map<string, number>();
    let segGeneration = 0;
    let latestWantedSegUids = new Set<string>();

    const detachSeg = (dsUid: string) => {
      viewerAdapter.removePreloadedSeg(dsUid);
      loadedSegUids.delete(dsUid);
      segAttempts.delete(dsUid);
    };

    const syncSrViewerOverlays = () => {
      const items = typeof reportingDataService?.getItems === 'function' ? reportingDataService.getItems() : [];
      const activeItems = items.filter(
        (it: any) => !(isExternalAiCandidateItem(it) && candidateReviewState(it) === 'rejected')
      );

      // 1. Reconcile locked SR axis annotations
      const axisItems: SrAxisItemInput[] = [];
      for (const it of activeItems) {
        const parsed = it.itemType === 'Measurement' ? parseMeasurement(it.itemText) : null;
        const srGeometry = (parsed as any)?.srGeometry ?? (it as any)?.srGeometry;
        if (!srGeometry) continue;
        const imgRef = imageReferenceFromItem(it);
        axisItems.push({
          itemId: String(it.itemID ?? ''),
          srKey: srSourceKeyOfItem(it) ?? 'sr',
          sopInstanceUid: imgRef?.sopUid,
          seriesInstanceUid: imgRef?.seriesUid,
          studyInstanceUid: imgRef?.studyUid,
          frame: imgRef?.frame,
          label: parsed?.name,
          srGeometry,
        });
      }
      srAxisManager.reconcileItems(axisItems);

      // 2. Preload referenced lesion SEG display sets across study viewports
      const displaySetService = servicesManager?.services?.displaySetService ?? servicesManager?.services?.DisplaySetService;
      const activeSets = displaySetService?.getActiveDisplaySets?.() ?? [];

      const wantedSegSeries = new Set<string>();
      for (const it of activeItems) {
        const target = candidateViewportTarget(it);
        if (target?.geometry?.kind === 'seg' && target.geometry.seriesInstanceUid) {
          wantedSegSeries.add(target.geometry.seriesInstanceUid);
        }
        const parsed = it.itemType === 'Measurement' ? parseMeasurement(it.itemText) : null;
        if (typeof (parsed as any)?.segSeriesUid === 'string' && (parsed as any).segSeriesUid) {
          wantedSegSeries.add((parsed as any).segSeriesUid);
        }
      }

      const wantedSegUids = new Set<string>();
      const wantedSets: Array<{ dsUid: string; ds: any }> = [];
      for (const ds of activeSets) {
        const mod = typeof ds?.Modality === 'string' ? ds.Modality.toUpperCase() : '';
        const seriesUid = typeof ds?.SeriesInstanceUID === 'string' ? ds.SeriesInstanceUID : '';
        const dsUid = typeof ds?.displaySetInstanceUID === 'string' ? ds.displaySetInstanceUID : seriesUid;
        if (!dsUid) continue;
        if (wantedSegSeries.has(seriesUid) || (mod === 'SEG' && wantedSegSeries.has(dsUid))) {
          wantedSegUids.add(dsUid);
          wantedSets.push({ dsUid, ds });
        }
      }

      // Detach SEGs preloaded for a previous report or for items no longer referenced
      // (for example after a report switch to a report without SEG references).
      latestWantedSegUids = wantedSegUids;
      for (const dsUid of Array.from(loadedSegUids)) {
        if (!wantedSegUids.has(dsUid)) detachSeg(dsUid);
      }
      for (const dsUid of Array.from(segAttempts.keys())) {
        if (!wantedSegUids.has(dsUid)) segAttempts.delete(dsUid);
      }

      for (const { dsUid, ds } of wantedSets) {
        if (loadedSegUids.has(dsUid) || inFlightSegUids.has(dsUid)) continue;
        const attempts = segAttempts.get(dsUid) ?? 0;
        if (attempts >= MAX_SEG_PRELOAD_ATTEMPTS) continue;
        segAttempts.set(dsUid, attempts + 1);
        inFlightSegUids.add(dsUid);
        const generation = segGeneration;
        const obsolete = () => generation !== segGeneration || !latestWantedSegUids.has(dsUid);
        let queues = segPreloadQueues.get(viewerAdapter);
        if (!queues) {
          queues = new Map<string, Promise<void>>();
          segPreloadQueues.set(viewerAdapter, queues);
        }
        const adapterQueues = queues;
        const previous = adapterQueues.get(dsUid) ?? Promise.resolve();
        // Serialize loads of the same SEG across effect restarts, so a torn-down effect finishes
        // its cleanup before the next effect loads that SEG again.
        const loading = previous
          .then(() => (obsolete() ? null : viewerAdapter.preloadAndOverlaySeg(ds)))
          .then(result => {
            inFlightSegUids.delete(dsUid);
            if (!result) return; // Failed or unavailable: retried on the next display set or viewport change.
            if (obsolete()) {
              // The report changed or the panel closed while the SEG was loading.
              viewerAdapter.removePreloadedSeg(result.segmentationId);
              if (result.segmentationId !== dsUid) viewerAdapter.removePreloadedSeg(dsUid);
              return;
            }
            loadedSegUids.add(dsUid);
            segAttempts.delete(dsUid);
          })
          .catch(() => {
            inFlightSegUids.delete(dsUid);
          });
        adapterQueues.set(dsUid, loading);
        void loading.then(() => {
          if (adapterQueues.get(dsUid) === loading) adapterQueues.delete(dsUid);
        });
      }
    };

    syncSrViewerOverlays();

    const subs: Array<{ unsubscribe?: () => void } | undefined> = [];
    if (typeof reportingDataService?.subscribe === 'function') {
      subs.push(reportingDataService.subscribe(REPORTING_EVENTS.INIT_STATE_CHANGED, syncSrViewerOverlays));
      subs.push(reportingDataService.subscribe(REPORTING_EVENTS.ITEMS_CHANGED, syncSrViewerOverlays));
    }
    const displaySetService = servicesManager?.services?.displaySetService ?? servicesManager?.services?.DisplaySetService;
    for (const evt of [
      displaySetService?.EVENTS?.DISPLAY_SETS_ADDED,
      displaySetService?.EVENTS?.DISPLAY_SETS_CHANGED,
    ]) {
      if (evt && typeof displaySetService?.subscribe === 'function') {
        subs.push(
          displaySetService.subscribe(evt, () => {
            srAxisManager.retryPending();
            syncSrViewerOverlays();
          })
        );
      }
    }
    const csViewportService = servicesManager?.services?.cornerstoneViewportService;
    if (csViewportService?.EVENTS?.VIEWPORT_DATA_CHANGED && typeof csViewportService?.subscribe === 'function') {
      subs.push(
        csViewportService.subscribe(csViewportService.EVENTS.VIEWPORT_DATA_CHANGED, () => {
          srAxisManager.retryPending();
          syncSrViewerOverlays();
        })
      );
    }

    return () => {
      for (const s of subs) s?.unsubscribe?.();
      segGeneration += 1;
      srAxisManager.clearAll();
      viewerAdapter.clearPreloadedSegs();
    };
  }, [servicesManager, reportingDataService, sessionId, srAxisManager, viewerAdapter]);

  // A check may finish while the Sign dialog is already open.
  const [, setReportCheckVersion] = useState(0);
  useEffect(() => {
    if (typeof reportingDataService?.subscribe !== 'function') return;
    const subscription = reportingDataService.subscribe(REPORTING_EVENTS.REPORT_CHECK_CHANGED, () =>
      setReportCheckVersion(value => value + 1)
    );
    return () => subscription.unsubscribe();
  }, [reportingDataService]);
  const [sessionError, setSessionError] = useState<string | null>(() => ohifAssistantService.getSessionError?.() ?? null);
  // The column stays mounted when the active session (report or study) changes, so clear the previous
  // candidate overlay and slice label whenever the session changes, not only on unmount.
  useEffect(() => {
    candidateBridge.clear();
  }, [candidateBridge, sessionId]);
  // Report data items are saved with a backend call: show it, and refuse a second Enter while one runs.
  const { isCreating, isBusy } = useReportItemBusy(reportingDataService);

  useEffect(() => {
    const { unsubscribe } = assistantStateService.subscribe(
      assistantStateService.EVENTS.ACTIVE_SESSION_CHANGED,
      () => {
        setSessionId(ohifAssistantService.getSessionId());
        setSessionError(ohifAssistantService.getSessionError?.() ?? null);
      }
    );
    return unsubscribe;
  }, [assistantStateService, ohifAssistantService]);

  // The Download menu closes on Escape and on a click anywhere else.
  useEffect(() => {
    if (!downloadOpen) {
      return undefined;
    }
    const onPointer = (event: PointerEvent) => {
      if (!exportRef.current?.contains(event.target as Node)) {
        setDownloadOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDownloadOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [downloadOpen]);

  // "Sign in with Hartren" (config.hartren): the panel waits for the sign-in, then starts the session.
  const popupAuth = getPopupViewerAuth();
  const awaitingPopupSignIn = waitsForPopupSignIn(popupAuth);

  const notify = (type: 'success' | 'warning' | 'error', message: string) =>
    notifyReporting(servicesManager, type, message);

  // Terms of Use accepted on the website: check again here, then start Reporting.
  const [checkingTerms, setCheckingTerms] = useState(false);
  const continueAfterTerms = async () => {
    setCheckingTerms(true);
    const ready = await viewerAuth.recheckTerms();
    setCheckingTerms(false);
    if (ready) {
      openReporting(servicesManager);
    } else {
      notify('warning', 'The Terms of Use are not accepted yet. Accept them on the Hartren website, then continue.');
    }
  };

  const sessionReady = Boolean(sessionId);
  // Opened directly and not signed in: say so, with a Sign in button, instead of "Starting" forever.
  // The subscription stays live for the panel's lifetime on purpose, also once a session exists: a
  // session that ends later (refresh refused) has to bring the prompt back without a reload.
  const viewerAuth = useViewerAuthStatus();

  // The first time the panel opens there may be no session yet (the chat panel may never have been opened).
  // With the popup sign-in it starts once signed in, without a reload. While the viewer is not signed in
  // (or a tenant or the Terms are still pending) openReporting starts nothing and the prompt shows; once
  // the status changes, this runs again and starts the session.
  useEffect(() => {
    if (state.hasOpened && !sessionId && !awaitingPopupSignIn) {
      openReporting(servicesManager);
    }
  }, [state.hasOpened, sessionId, servicesManager, awaitingPopupSignIn, viewerAuth.status]);
  const { prompt, signInLabel, signingIn: popupSigningIn } = popupSignInView(
    sessionReady ? null : signInPrompt(viewerAuth.status, viewerAuth.lastError, Boolean(sessionError)),
    viewerAuth.lastError,
    popupAuth
  );
  const signed = isSigned(state);
  // Typed in the preview since the last Generate, and Generate can still rebuild it: say so on the button.
  const generateWarn = state.previewEdited && !signed && !state.updating;

  // Saved in this browser, shared with the standalone report editor. Auto-generate is read again at each turn end.
  const [autoGenerate, setAutoGenerateState] = useState(() => readSetting(AUTO_GENERATE_KEY, true));
  const setAutoGenerate = (value: boolean) => {
    writeSetting(AUTO_GENERATE_KEY, value);
    setAutoGenerateState(value);
  };
  const autoGenerateOptions = sessionReady
    ? [{ label: AUTO_GENERATE_LABEL, hint: 'after dictation', checked: autoGenerate, onChange: setAutoGenerate, testId: 'auto-generate' }]
    : [];
  // "Do not show this again" on the hand-edit warning: unchecked by default, applied when Generate is confirmed.
  const dontShowAgainRef = useRef(false);

  // An Assistant turn wants a regenerate over hand edits: the same warning first.
  useEffect(() => {
    const { unsubscribe } = reportingDataService.subscribe(REPORTING_EVENTS.GENERATE_CONFIRM_REQUESTED, () => {
      dontShowAgainRef.current = false;
      setDialog(current => current ?? 'generate');
    });
    return unsubscribe;
  }, [reportingDataService]);

  // Generate with no clinical findings: the data service asks first instead of sending the request.
  useEffect(() => {
    const { unsubscribe } = reportingDataService.subscribe(REPORTING_EVENTS.ZERO_FINDINGS_CONFIRM_REQUESTED, () => {
      setDialog(current => current ?? 'zeroFindings');
    });
    return unsubscribe;
  }, [reportingDataService]);

  const onGenerate = () => {
    // Generate may replace what was typed in the AI fields: ask first, every time the letter may hold
    // hand-typed text (edited since the last Generate, saved or not, or a saved letter loaded back),
    // unless the radiologist turned the warning off.
    if (state.hasRendered && state.handEdited && readSetting(WARN_HAND_EDITS_KEY, true)) {
      dontShowAgainRef.current = false;
      setDialog('generate');
      return;
    }
    updateReport(servicesManager);
  };

  const jumpToRequiredField = (field: Element) => {
    pendingJumpRef.current = field;
    reportingStateService.setView?.('reporting');
    setDialog(null);
  };
  useEffect(() => {
    if (dialog === null && pendingJumpRef.current) {
      const field = pendingJumpRef.current;
      pendingJumpRef.current = null;
      reportingDataService.jumpToField?.(field);
    }
  }, [dialog, reportingDataService]);

  // New report: asks first when this report has data (or changes that are not saved yet).
  const { starting: startingNew, isStarting, run: guardNewReport } = useNewReportGuard(servicesManager?.services?.ohifAssistantService);
  const runNewReport = () => guardNewReport(() => startNewReport(servicesManager));
  const onNewReport = () => {
    if (isStarting()) {
      return;
    }
    if (openReportHasData(reportingDataService) || reportingDataService.hasUnsavedLetter?.()) {
      setDialog('newReport');
      return;
    }
    void runNewReport();
  };

  const onPrelim = () => {
    if (canPrelim(state)) {
      setDialog('prelim');
    }
  };

  const signAllowed = resolveHartrenConfig().allowSign;
  const signDisabledTitle = signAllowed ? undefined : signDisabledReason();

  // Sign stays clickable when it is not allowed yet, to say what to do first.
  const onSign = () => {
    if (signed || !signAllowed) {
      return;
    }
    const blocked = signBlockedMessage(state);
    if (blocked) {
      notify('warning', blocked);
      return;
    }
    setDismissedUnrefSign(false);
    setDismissedCheckSign(false);
    setDialog('sign');
  };

  // The Assistant's signReport opens this same confirmation; it never signs.
  // Re-checked here against the state on screen, so a report that changed meanwhile is not offered.
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const { unsubscribe } = reportingDataService.subscribe(REPORTING_EVENTS.SIGN_CONFIRM_REQUESTED, () => {
      if (!resolveHartrenConfig().allowSign) {
        return;
      }
      if (canSign(stateRef.current)) {
        setDialog(current => current ?? 'sign');
      }
    });
    return unsubscribe;
  }, [reportingDataService]);

  const confirm = async () => {
    const action = dialog;
    if (!action) {
      return;
    }
    if ((action === 'prelim' || action === 'sign') && required?.blocked) {
      return;
    }
    setActing(true);
    try {
      if (action === 'newReport') {
        setDialog(null);
        await runNewReport();
      } else if (action === 'generate') {
        setDialog(null);
        await confirmGenerate(servicesManager, dontShowAgainRef.current);
      } else if (action === 'zeroFindings') {
        setDialog(null);
        await updateReport(servicesManager, { allowZeroFindings: true });
      } else if (action === 'prelim') {
        await issuePrelim(servicesManager);
        setDialog(null);
      } else {
        if (signAllowed) {
          await signReport(servicesManager);
        }
        setDialog(null);
      }
    } finally {
      setActing(false);
    }
  };

  const isRail = state.mode === 'rail';
  const isExpanded = state.mode === 'expanded';
  const studyLine = reportingDataService.getStudyLine?.() ?? '';
  const statusLabel = STATUS_LABEL[state.status];
  const signedAt = signed ? formatLetterTime(state.letterUpdatedAt) : '';
  const split = panelLayout.split;
  const stale = !!state.isStale && !state.updating && !signed;
  const emphasis = state.isStale || !state.hasRendered;
  const signedFooter = signed && presentation.signedPresentation === 'compact';
  const signedNote = `Signed${signedAt ? ` ${signedAt}` : ''} · read-only`;
  const newReportDisabled = !sessionReady || startingNew || state.updating || state.saving;
  const saveInChip = presentation.saveStatus === 'chip';
  const shownSave = displayedSaveStatus(state);
  const saveFailed = !signed && shownSave === 'failed';
  const savedAt = !signed && shownSave === 'saved' && !state.templateSave ? formatLetterTime(state.letterUpdatedAt) : '';
  const statusChip = (
    <span
      className={`rpt-status rpt-status-${state.status}`}
      title={signed && signedAt ? `Signed ${signedAt}` : saveInChip && shownSave === 'saved' ? (savedAt ? `Saved ${savedAt}` : 'Saved') : undefined}
    >
      {signed ? <LockIcon /> : !saveInChip && <i className="rpt-status-dot" aria-hidden="true" />}
      {statusLabel}
    </span>
  );
  const style = {
    ...presentation.theme,
    ...(state.mode === 'docked' && docked.width != null ? { '--rpt-docked-width': docked.width + 'px' } : {}),
  } as React.CSSProperties;

  return (
    <PanelChromeProvider value={chrome.chrome}>
    <aside
      ref={columnRef}
      className="rpt-column"
      data-mode={state.mode}
      data-layout={panelLayout.layout}
      data-narrow={panelLayout.narrow ? 'true' : undefined}
      aria-label="Reporting"
      style={style}
    >
      {state.mode === 'docked' && (
        <ColumnResizeHandle
          width={docked.current}
          stageWidth={docked.stageWidth}
          measureStage={docked.measureStage}
          onChange={next => docked.choose(next)}
          onReset={() => docked.choose(null)}
        />
      )}
      {isRail && (
        <button
          type="button"
          className="rpt-rail"
          onClick={() => reportingStateService.open()}
          aria-label={state.isStale ? 'Open Reporting (report is out of date)' : 'Open Reporting'}
        >
          <span className="rpt-rail-chevron">
            <OpenChevronIcon />
          </span>
          <span className="rpt-rail-mark">
            <ReportingMark size={20} />
          </span>
          <span className="rpt-rail-label">
            Reporting{state.isStale && <span className="rpt-star">*</span>}
          </span>
        </button>
      )}

      {state.hasOpened && (
        <div className="rpt-body" hidden={isRail}>
          <header className="rpt-header">
            <div className="rpt-title">
              <span className="rpt-mark">
                <ReportingMark size={22} />
              </span>
              <div className="rpt-title-text">
                {/* No template subtitle: the template is shown (and changed) in the dropdown below. */}
                <h2>Reporting</h2>
                {studyLine && (
                  <p className="rpt-study" title={studyLine}>
                    {studyLine}
                  </p>
                )}
              </div>
            </div>
            <div className="rpt-header-actions">
              <span className="rpt-header-slot" ref={chrome.refs.header} />
              <span className="rpt-status-group" data-chip={saveInChip && !saveFailed ? 'true' : undefined} data-status={state.status}>
                {statusChip}
                <SaveStatus state={state} onRetry={() => retrySave(servicesManager)} detail={saveFailure} chip={saveInChip} />
              </span>
              {/* New report for this study: small, beside Expand, never in the way. */}
              <button
                type="button"
                className="rpt-icon-button rpt-new-report"
                onClick={onNewReport}
                disabled={newReportDisabled}
                aria-label="Start a new report for this study"
                title="New report"
                data-testid="rpt-new-report"
              >
                <NewReportIcon />
              </button>
              {isExpanded && presentation.showLayoutControls && panelLayout.canSplit && (
                <div className="rpt-layout-switch" role="group" aria-label="Layout">
                  {([['single', 'Single view', SingleViewIcon], ['split', 'Split view', SplitViewIcon]] as const).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-label={label}
                      title={label}
                      aria-pressed={panelLayout.layout === value}
                      onMouseDown={panelLayout.keepFocus}
                      onClick={() => panelLayout.choose(value)}
                    >
                      <Icon />
                    </button>
                  ))}
                </div>
              )}
              {/* Expand ↔ Dock toggle */}
              <button
                type="button"
                className="rpt-icon-button rpt-toggle"
                onMouseDown={panelLayout.keepFocus}
                onClick={() => (isExpanded ? reportingStateService.dock() : reportingStateService.expand())}
                aria-label={isExpanded ? 'Dock Reporting beside the image' : 'Expand Reporting to full width'}
                title={isExpanded ? 'Dock beside the image' : 'Expand to full width'}
              >
                {isExpanded ? <DockIcon /> : <ExpandIcon />}
              </button>
              {/* Collapse to rail */}
              <button
                type="button"
                className="rpt-icon-button"
                onClick={() => reportingStateService.collapse()}
                aria-label="Collapse Reporting"
                title="Collapse Reporting"
              >
                ×
              </button>
            </div>
          </header>

          {noticeBanner && dismissedBanner !== noticeBanner && (
            <PanelNotice
              id="host-notice"
              priority="info"
              live="note"
              testId="reporting-notice-banner"
              detailsLabel="Notice"
              text={noticeBanner}
              onDismiss={() => setDismissedBanner(noticeBanner)}
            />
          )}

          {/* FHIRcast: one connection for the panel. Nothing while following is off. */}
          <FhircastStatus servicesManager={servicesManager} />

          {/* Order status in the shared notice row, on every view. */}
          {sessionId && <OrderStatusCard service={reportingDataService} />}

          <NoticeRow />

          {/* Template, view tabs and review controls. Expanded puts them on one row. */}
          <div className="rpt-controls" data-inline={isExpanded ? 'true' : undefined}>
            {sessionId && (
              <div className="rpt-template">
                <TemplateDropdown
                  key={sessionId}
                  service={reportingDataService}
                  disabled={state.updating || signed}
                />
              </div>
            )}
            <div className="rpt-view-row">
              <div className="rpt-chips" role="tablist" aria-label="Report view" hidden={split}>
                <div className="rpt-tab-track">
                  <button
                    type="button"
                    role="tab"
                    data-hartren-slot="reporting.data-tab"
                    aria-selected={state.view === 'data'}
                    className={`rpt-chip${state.view === 'data' ? ' rpt-chip-active' : ''}`}
                    disabled={!sessionReady}
                    onClick={() => reportingStateService.setView('data')}
                  >
                    Report data
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-hartren-slot="reporting.preview-tab"
                    aria-selected={state.view === 'reporting'}
                    className={`rpt-chip${state.view === 'reporting' ? ' rpt-chip-active' : ''}`}
                    disabled={!sessionReady}
                    onClick={() => reportingStateService.setView('reporting')}
                  >
                    {REPORT_PREVIEW_LABEL}
                    {state.isStale && (
                      <span className="rpt-star" title={STALE_TIP}>
                        *
                      </span>
                    )}
                  </button>
                </div>
              </div>
              {split && state.isStale && (
                <span className="rpt-split-stale" title={STALE_TIP} data-testid="split-stale">
                  {REPORT_PREVIEW_LABEL} out of date<span className="rpt-star" aria-hidden="true">*</span>
                </span>
              )}
              <div className="rpt-controls-slot" ref={chrome.refs.controls} />
            </div>
          </div>

          <div
            className="rpt-content"
            data-starting={sessionReady ? undefined : 'true'}
            data-item-saving={isCreating ? 'create' : isBusy ? 'write' : undefined}
            aria-busy={isBusy || state.saving}
            onKeyDownCapture={blockEnterWhileCreating(isCreating)}
          >
            {sessionId ? (
              // Both views are always mounted. In split view the pane last used becomes the current view.
              <ReportContent key={sessionId} service={reportingDataService} view={state.view} expanded={split} onViewUsed={split ? view => { if (view !== stateRef.current.view) reportingStateService.setView(view); } : undefined} currentImage={currentImage} detectedDicomSrs={detectedDicomSrs} candidateBridge={candidateBridge} />
            ) : prompt ? (
              <div className="rpt-starting rpt-signin" role="status" aria-live="polite" data-cy="reporting-signin">
                <span className="rpt-starting-mark rpt-signin-mark">
                  <ReportingMark size={22} />
                </span>
                <p className="rpt-starting-title">{prompt.title}</p>
                <p className="rpt-starting-hint">{prompt.hint}</p>
                {prompt.canSignIn && (
                  <button
                    type="button"
                    className="rpt-outline-button rpt-signin-button"
                    data-emphasis="true"
                    onClick={viewerAuth.signIn}
                    disabled={popupSigningIn}
                    aria-busy={popupSigningIn || undefined}
                  >
                    {signInLabel}
                  </button>
                )}
                {prompt.canSignUp && viewerAuth.links && (
                  <a
                    className="rpt-outline-button rpt-signin-button rpt-signin-link"
                    href={viewerAuth.links.signUp}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-cy="reporting-signup"
                  >
                    Create an account
                  </a>
                )}
                {prompt.acceptTerms && viewerAuth.links && (
                  <a
                    className="rpt-outline-button rpt-signin-button rpt-signin-link"
                    data-emphasis="true"
                    href={viewerAuth.links.acceptTerms}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-cy="reporting-accept-terms"
                  >
                    Accept the Terms of Use
                  </a>
                )}
                {prompt.acceptTerms && (
                  <button
                    type="button"
                    className="rpt-outline-button rpt-signin-button"
                    onClick={() => void continueAfterTerms()}
                    disabled={checkingTerms}
                    aria-busy={checkingTerms || undefined}
                    data-cy="reporting-terms-continue"
                  >
                    {checkingTerms ? 'Checking…' : 'Continue'}
                  </button>
                )}
                {prompt.pickTenant && <TenantPicker tenants={viewerAuth.tenants} onSelect={viewerAuth.selectTenant} />}
                {prompt.showProfile && viewerAuth.links && (
                  <a
                    className="rpt-outline-button rpt-signin-button rpt-signin-link"
                    href={viewerAuth.links.profile}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-cy="reporting-profile"
                  >
                    Your profile
                  </a>
                )}
                {prompt.canSignOut && (
                  <button type="button" className="rpt-outline-button rpt-signin-button" onClick={viewerAuth.signOut}>
                    Sign out
                  </button>
                )}
              </div>
            ) : (
              <div className="rpt-starting" role="status" aria-live="polite">
                <span className="rpt-starting-mark">
                  <ReportingMark size={22} />
                </span>
                <p className="rpt-starting-title">Starting the reporting session</p>
                <p className="rpt-starting-hint">The editor will appear here in a moment.</p>
              </div>
            )}
            <div className="rpt-overlay-slot" ref={chrome.refs.overlay} />
            {(state.updating || state.saving || isBusy) && (
              <div className="rpt-working" role="status" aria-live="polite">
                <i aria-hidden="true" />
                <span>{state.updating ? 'Generating' : state.saving ? 'Saving' : 'Saving report item'}</span>
              </div>
            )}
          </div>

          <PreviewStaleHint show={stale} quiet={presentation.stalePreview === 'button'} />
          <footer className="rpt-footer" data-signed={signedFooter ? 'true' : undefined}>
            {signedFooter ? (
              <span className="rpt-signed-note" role="status" data-testid="signed-footer" title={`${signedNote}. This report is final and cannot be changed.`}>
                <LockIcon />
                <span>{signedNote}</span>
              </span>
            ) : (
              <SplitButton menuLabel={`${state.hasRendered ? 'Update' : 'Generate'} options`} options={autoGenerateOptions} side="above" emphasis={emphasis} className="rpt-generate-split">
                <GenerateButton
                  label={state.updating ? 'Generating…' : state.hasRendered ? 'Update' : 'Generate'}
                  emphasis={emphasis}
                  warn={generateWarn}
                  stale={stale && presentation.stalePreview === 'button'}
                  disabled={!sessionReady || !canGenerate(state)}
                  onClick={onGenerate}
                />
              </SplitButton>
            )}
            {signedFooter && <span className="rpt-footer-gap" aria-hidden="true" />}
            <div className="rpt-export" ref={exportRef}>
              <button
                type="button"
                className="rpt-footer-icon"
                aria-haspopup="menu"
                aria-expanded={downloadOpen}
                aria-label="Download"
                title="Download"
                disabled={!sessionReady}
                onClick={() => setDownloadOpen(open => !open)}
              >
                <DownloadIcon />
              </button>
              {downloadOpen && (
                <DownloadMenu
                  onPick={kind => {
                    setDownloadOpen(false);
                    exportReport(servicesManager, kind);
                  }}
                />
              )}
            </div>
            {signedFooter ? (
              <button
                type="button"
                className="rpt-outline-button rpt-signed-new"
                data-emphasis="true"
                onClick={onNewReport}
                disabled={newReportDisabled}
                title={config.labels.startNewReportLabel}
              >
                <span>{startingNew ? 'Starting…' : config.labels.startNewReportLabel}</span>
              </button>
            ) : (
              <>
                <span className="rpt-footer-gap" aria-hidden="true" />
                <button
                  type="button"
                  className="rpt-outline-button rpt-prelim"
                  onClick={onPrelim}
                  disabled={!sessionReady || !canPrelim(state)}
                >
                  Prelim
                </button>
                <button
                  type="button"
                  data-hartren-slot="reporting.sign"
                  className="rpt-sign"
                  data-emphasis={signAllowed && canSign(state) ? 'true' : undefined}
                  onClick={onSign}
                  disabled={!sessionReady || !signAllowed}
                  aria-disabled={!sessionReady || !signAllowed || !canSign(state)}
                  title={signDisabledTitle ?? (signed && signedAt ? `Signed ${signedAt}` : undefined)}
                >
                  {signed ? 'Signed' : 'Sign'}
                </button>
              </>
            )}
          </footer>

          {dialog === 'generate' && (
            <ConfirmDialog
              title="Generate may overwrite edits"
              body={
                <>
                  <p>You edited the report by hand. Generate may replace those fields. The current text is sent as context, and Undo brings it back.</p>
                  <label className="rpt-dont-show">
                    <input
                      type="checkbox"
                      data-testid="dont-show-again"
                      defaultChecked={false}
                      onChange={event => {
                        dontShowAgainRef.current = event.target.checked;
                      }}
                    />
                    <span>{DONT_SHOW_AGAIN_LABEL}</span>
                  </label>
                </>
              }
              confirmLabel="Generate"
              busy={acting}
              onConfirm={confirm}
              onCancel={() => setDialog(null)}
            />
          )}
          {dialog === 'zeroFindings' && (
            <ConfirmDialog
              title="No findings dictated"
              body="No findings have been dictated yet. Generating now will fill the report using template defaults. Continue?"
              confirmLabel="Generate with defaults"
              busy={acting}
              onConfirm={confirm}
              onCancel={() => setDialog(null)}
            />
          )}
          {dialog === 'newReport' && (
            <ConfirmDialog
              title="Start a new report?"
              body={NEW_REPORT_UNSAVED_BODY}
              confirmLabel="New report"
              busy={acting}
              onConfirm={confirm}
              onCancel={() => setDialog(null)}
            />
          )}
          {dialog === 'prelim' && (
            <ConfirmDialog
              title="Issue a preliminary"
              body={
                <>
                  <p>This marks the report preliminary and saves it. You can keep editing; signing replaces the preliminary mark.</p>
                  <RequiredFieldsNotice check={required} action="prelim" onJump={jumpToRequiredField} />
                </>
              }
              confirmLabel="Issue prelim"
              confirmDisabled={!!required?.blocked}
              busy={acting}
              onConfirm={confirm}
              onCancel={() => setDialog(null)}
            />
          )}
          {dialog === 'sign' && (
            <ConfirmDialog
              title="Sign this report"
              body={
                <>
                  <p>This stores the report as signed, with your name and the time from the server, and locks further edits.</p>
                  <p>It is not a cryptographic signature, and it cannot be undone.</p>
                  <SuggestedLinksNotice count={reportingDataService.getSuggestedLinkCount?.() ?? 0} />
                  {(() => {
                    const unref = reportingDataService.getUnreferencedSyncedMeasurements?.() ?? [];
                    if (!unref.length || dismissedUnrefSign) return null;
                    return (
                      <div className="rr-sign-check-note" role="note" data-testid="sign-unreferenced-measurements">
                        <div className="rr-sign-check-head">
                          <strong>Unreferenced synced measurements ({unref.length})</strong>
                          <button type="button" className="rr-link" onClick={() => setDismissedUnrefSign(true)}>
                            Dismiss
                          </button>
                        </div>
                        <ul>
                          {unref.map(m => (
                            <li key={m.itemId}>{m.label}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}
                  {(() => {
                    const chk = reportingDataService.getReportCheckState?.();
                    const items = chk?.result?.items ?? [];
                    if (!items.length || dismissedCheckSign) return null;
                    return (
                      <div className="rr-sign-check-note" role="note" data-testid="sign-report-check-advisory">
                        <div className="rr-sign-check-head">
                          <strong>{REPORT_CHECK_HEADING} ({items.length})</strong>
                          <button type="button" className="rr-link" onClick={() => setDismissedCheckSign(true)}>
                            Dismiss
                          </button>
                        </div>
                        <ul>
                          {items.map(it => (
                            <li key={it.id}>
                              <span>{it.summary}</span>
                              {it.section ? <span> [{it.section}]</span> : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}
                  <RequiredFieldsNotice check={required} action="sign" onJump={jumpToRequiredField} />
                </>
              }
              confirmLabel="Sign"
              confirmDisabled={!!required?.blocked}
              busy={acting}
              onConfirm={confirm}
              onCancel={() => setDialog(null)}
            />
          )}
        </div>
      )}
    </aside>
    </PanelChromeProvider>
  );
}
