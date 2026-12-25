/**
 * Playground mode: the public Playground page frames this viewer and marks its URLs with
 * `playground=1` in the query string. Only then the viewer:
 *   - leaves out the investigational-use dialog,
 *   - starts the microphone when the page asks (`hartren:playground-start-mic`),
 *   - tells the page when the first image is displayed (`hartren:playground-study-displayed`).
 *
 * Messages are accepted only from the parent window at an origin listed in
 * `hartrenAuthHostOrigins` (see hostOrigins.ts), and replies go only to such an origin.
 */
import { hostOrigins, isTrustedHostMessage } from './hostOrigins';
import {
  PLAYGROUND_PARAM,
  isPlaygroundMode,
  resolveHartrenConfig,
} from '../../../ohif-reporting-extension/src/sdk/hartrenConfig';

export { PLAYGROUND_PARAM, isPlaygroundMode };
export const PLAYGROUND_START_MIC_MESSAGE = 'hartren:playground-start-mic';
export const PLAYGROUND_STUDY_DISPLAYED_MESSAGE = 'hartren:playground-study-displayed';
/** Dispatched by Cornerstone on a viewport element once an image has been drawn. */
export const IMAGE_RENDERED_EVENT = 'CORNERSTONE_IMAGE_RENDERED';

type AnyWindow = any;

const currentWindow = (): AnyWindow => (typeof window === 'undefined' ? undefined : window);

/** The investigational-use dialog setting: suppressed when `showInvestigationalUseDialog === false` (including `preset: 'playground'`), otherwise the configured one. */
export function investigationalUseDialogConfiguration(configured: unknown, win: AnyWindow = currentWindow()): unknown {
  return resolveHartrenConfig(win).showInvestigationalUseDialog === false ? { option: 'never' } : configured;
}

/** True for a host request to start the microphone, from a trusted parent window when `hostMicControl` is enabled. */
export function isPlaygroundStartMicMessage(event: MessageEvent, win: AnyWindow = currentWindow()): boolean {
  if (!resolveHartrenConfig(win).hostMicControl || !isTrustedHostMessage(event, win)) {
    return false;
  }
  const data: unknown = event?.data;
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === PLAYGROUND_START_MIC_MESSAGE;
}

/**
 * The origin of the page that frames this viewer, when it is listed in `hartrenAuthHostOrigins`:
 * from `location.ancestorOrigins` or the referrer. Null when it cannot be told.
 */
export function trustedParentOrigin(win: AnyWindow = currentWindow()): string | null {
  if (!win || win.parent === win) {
    return null;
  }
  const allowed = hostOrigins(win.config);
  const candidates: string[] = [];
  try {
    const ancestor = win.location?.ancestorOrigins?.[0];
    if (typeof ancestor === 'string') candidates.push(ancestor);
  } catch {
    // not available
  }
  try {
    if (win.document?.referrer) candidates.push(new URL(win.document.referrer).origin);
  } catch {
    // not a URL
  }
  return candidates.find(origin => allowed.includes(origin)) ?? null;
}

/**
 * Tells the Playground page that the study is displayed, once. Returns an unsubscribe function.
 * Does nothing outside the Playground, or when the parent origin cannot be confirmed as trusted.
 */
export function notifyPlaygroundStudyDisplayed(win: AnyWindow = currentWindow()): () => void {
  const noop = () => {};
  if (!win || !resolveHartrenConfig(win).hostMicControl) {
    return noop;
  }
  const target = trustedParentOrigin(win);
  if (!target) {
    return noop;
  }
  let sent = false;
  const onRendered = () => {
    if (sent) return;
    sent = true;
    win.document.removeEventListener(IMAGE_RENDERED_EVENT, onRendered, true);
    try {
      win.parent.postMessage({ type: PLAYGROUND_STUDY_DISPLAYED_MESSAGE }, target);
    } catch {
      // the page went away
    }
  };
  win.document.addEventListener(IMAGE_RENDERED_EVENT, onRendered, true);
  return () => win.document.removeEventListener(IMAGE_RENDERED_EVENT, onRendered, true);
}

/**
 * Starts the microphone for a Playground request, once per viewer document. A denied microphone
 * permission or an autoplay refusal is ignored: the viewer keeps its usual microphone button.
 * The start is automatic (startListeningAutomatically), so a microphone failure on load shows no
 * error toast; the failure is explained when the user tries the microphone.
 */
export function createPlaygroundMicStarter(service: {
  startListening?: () => unknown;
  /** Preferred when present: marks the start as automatic, so its failure shows no toast. */
  startListeningAutomatically?: () => unknown;
  isAssistantEnabled?: () => boolean;
  setAssistantEnabled?: (enabled: boolean) => void;
  isReportLocked?: () => boolean;
},
  win: AnyWindow = currentWindow()
): (event: MessageEvent) => void {
  let started = false;
  return (event: MessageEvent) => {
    if (started || !isPlaygroundStartMicMessage(event, win)) {
      return;
    }
    started = true;
    if (service?.isReportLocked?.()) {
      return;
    }
    try {
      if (service?.isAssistantEnabled && !service.isAssistantEnabled()) {
        service.setAssistantEnabled?.(true);
      }
      const start = typeof service?.startListeningAutomatically === 'function'
        ? service.startListeningAutomatically
        : service?.startListening;
      const result = start?.call(service) as { catch?: (fn: () => void) => void } | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // permission denied or autoplay refused
    }
  };
}
