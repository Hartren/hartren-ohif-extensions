/**
 * Playground mode: the public Playground page frames this viewer and marks its URLs with
 * `playground=1` in the query string. Only then the viewer:
 *   - leaves out the investigational-use dialog,
 *   - starts the microphone when the page asks (`hartren:playground-start-mic`),
 *   - tells the page when the first image is displayed (`hartren:playground-study-displayed`),
 *   - runs the tutorial-agnostic v1 host bridge (`hartren-tutorial-host` / `hartren-tutorial-viewer`).
 *
 * Messages are accepted only from the parent window at an origin listed in
 * `hartrenAuthHostOrigins` (see hostOrigins.ts), and replies go only to such an origin.
 */
import { hostOrigins, isTrustedHostMessage } from './hostOrigins';
import { ASSISTANT_PANEL_ID } from '../commands/activateAssistant';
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

export const TUTORIAL_BRIDGE_SOURCE_HOST = 'hartren-tutorial-host' as const;
export const TUTORIAL_BRIDGE_SOURCE_VIEWER = 'hartren-tutorial-viewer' as const;
export const TUTORIAL_BRIDGE_VERSION = 1 as const;

export const PLAYGROUND_VIEWER_EVENT_NAME = 'hartren:playground-viewer-event' as const;
export const PLAYGROUND_SPOTLIGHT_ATTR = 'data-playground-spotlight' as const;

export const PLAYGROUND_COMPOSER_MAX_LENGTH = 4000;
export const PLAYGROUND_ALLOWED_TOOLS: readonly string[] = [
  'Length', 'Angle', 'EllipticalROI', 'Zoom', 'Pan', 'WindowLevel', 'StackScroll',
];
export const PLAYGROUND_ALLOWED_PANELS: readonly string[] = [
  'assistant', 'reporting', 'reporting-data', 'reporting-preview',
];

export interface PlaygroundComposerInsertion {
  readonly text: string;
  readonly submit: boolean;
}

/** 'deferred' keeps the insertion until the mounted panel is ready and flushes it. */
export type PlaygroundComposerReceiver = (
  insertion: PlaygroundComposerInsertion
) => 'applied' | 'deferred' | 'ignored';

const composerBridges = new WeakMap<object, () => void>();
// Panels may mount before the persistent bridge, or the bridge may be recreated.
const mountedComposers = new WeakMap<object, PlaygroundComposerReceiver>();

/** Connects a mounted Assistant chat panel to the persistent Playground bridge. */
export function registerPlaygroundComposer(
  receive: PlaygroundComposerReceiver,
  win: AnyWindow = currentWindow()
): { flush: () => void; unregister: () => void } {
  if (!win || typeof win !== 'object') return { flush: () => {}, unregister: () => {} };
  mountedComposers.set(win, receive);
  const flush = () => {
    if (mountedComposers.get(win) === receive) composerBridges.get(win)?.();
  };
  flush();
  return {
    flush,
    unregister: () => {
      if (mountedComposers.get(win) === receive) mountedComposers.delete(win);
    },
  };
}

export const PLAYGROUND_BRIDGE_CAPABILITIES = [
  'spotlight',
  'composer.insert',
  'tool.select',
  'panel.open',
] as const;

export type TutorialViewerEvent =
  | {
      readonly type: 'bridge.ready';
      readonly version?: number;
      readonly capabilities?: readonly string[];
    }
  | {
      readonly type: 'study.displayed';
      readonly studyInstanceUid?: string;
    }
  | {
      readonly type: 'assistant.submitted';
      readonly textLength?: number;
    }
  | {
      readonly type: 'assistant.replied';
      readonly messageId?: string;
    }
  | {
      readonly type: 'tool.activated';
      readonly toolName: string;
    }
  | {
      readonly type: 'measurement.completed';
      readonly toolName?: string;
      readonly measurementId?: string;
    }
  | {
      readonly type: 'measurement.tracked';
      readonly measurementId?: string;
    }
  | {
      readonly type: 'findingLink.accepted';
      readonly findingId?: string;
    }
  | {
      readonly type: 'report.generated';
      readonly sectionCount?: number;
    }
  | {
      readonly type: 'report.edited';
      readonly sectionId?: string;
    }
  | {
      readonly type: 'report.checked';
      readonly issueCount?: number;
    }
  | {
      readonly type: 'report.checkItemJumped';
      readonly itemId?: string;
      readonly category?: string;
    }
  | {
      readonly type: 'report.checkItemResolved';
      readonly itemId?: string;
      readonly action?: 'resolved' | 'dismissed';
    }
  | {
      readonly type: 'anchor.clicked';
      readonly anchorId: string;
    }
  | {
      readonly type: 'anchor.status';
      readonly anchorId: string;
      readonly found: boolean;
    };

export type TutorialHostCommand =
  | { readonly type: 'bridge.ping' }
  | { readonly type: 'spotlight.set'; readonly anchorId: string | null }
  | { readonly type: 'viewport.cue.show'; readonly cue: unknown }
  | { readonly type: 'viewport.cue.clear' }
  | { readonly type: 'composer.insert'; readonly text: string; readonly submit?: boolean }
  | { readonly type: 'tool.select'; readonly toolName: string }
  | { readonly type: 'panel.open'; readonly panelId: string }
  | { readonly type: 'bridge.teardown' };

export interface TutorialHostEnvelope {
  readonly source: typeof TUTORIAL_BRIDGE_SOURCE_HOST;
  readonly version: typeof TUTORIAL_BRIDGE_VERSION;
  readonly command: TutorialHostCommand;
}

export interface TutorialViewerEnvelope {
  readonly source: typeof TUTORIAL_BRIDGE_SOURCE_VIEWER;
  readonly version: typeof TUTORIAL_BRIDGE_VERSION;
  readonly event: TutorialViewerEvent;
}

export interface PlaygroundHostBridgeHandlers {
  readonly insertComposerText?: (text: string, submit: boolean) => void;
  readonly selectTool?: (toolName: string) => void;
  readonly openPanel?: (panelId: string) => void;
  readonly getStudyInstanceUid?: () => string | undefined;
}

export interface PlaygroundHostBridgeOptions {
  readonly servicesManager?: any;
  readonly commandsManager?: any;
  readonly handlers?: PlaygroundHostBridgeHandlers;
}

export interface PlaygroundHostBridge {
  readonly emit: (event: TutorialViewerEvent) => void;
  readonly destroy: () => void;
}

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
 * Reads the active StudyInstanceUID from OHIF services when available, falling back to the
 * `StudyInstanceUIDs` query parameter in the viewer URL.
 */
export function readActiveStudyInstanceUid(
  servicesManager?: any,
  win: AnyWindow = currentWindow()
): string | undefined {
  try {
    const displaySetService = servicesManager?.services?.displaySetService;
    const activeSets = displaySetService?.getActiveDisplaySets?.();
    if (Array.isArray(activeSets)) {
      for (const ds of activeSets) {
        if (typeof ds?.StudyInstanceUID === 'string' && ds.StudyInstanceUID.trim()) {
          return ds.StudyInstanceUID.trim();
        }
      }
    }
  } catch {
    // fall through to URL search params
  }
  try {
    const search = win?.location?.search;
    if (typeof search === 'string' && search.length > 0) {
      const params = new URLSearchParams(search);
      const raw = params.get('StudyInstanceUIDs') ?? params.get('studyInstanceUids');
      if (raw) {
        const first = raw
          .split(',')
          .map(s => s.trim())
          .find(Boolean);
        if (first) return first;
      }
    }
  } catch {
    // invalid query string
  }
  return undefined;
}

/**
 * Dispatches a semantic viewer event on the current window so the Playground host bridge can
 * forward it to the trusted parent when running in Playground mode. Safe no-op outside a browser.
 */
export function emitPlaygroundViewerEvent(
  event: TutorialViewerEvent,
  win: AnyWindow = currentWindow()
): void {
  if (!win || typeof win.dispatchEvent !== 'function' || !isPlaygroundMode(win)) {
    return;
  }
  try {
    const CustomEventCtor = win.CustomEvent ?? (typeof CustomEvent !== 'undefined' ? CustomEvent : null);
    if (!CustomEventCtor) return;
    win.dispatchEvent(new CustomEventCtor(PLAYGROUND_VIEWER_EVENT_NAME, { detail: event }));
  } catch {
    // ignore dispatch failures
  }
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
export function createPlaygroundMicStarter(
  service: {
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
      const start =
        typeof service?.startListeningAutomatically === 'function'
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseHostCommand(value: unknown): TutorialHostCommand | null {
  if (!isPlainRecord(value) || typeof value.type !== 'string') {
    return null;
  }
  switch (value.type) {
    case 'bridge.ping':
      return { type: 'bridge.ping' };
    case 'spotlight.set':
      if (value.anchorId === null || (typeof value.anchorId === 'string' && /^[a-z0-9-]{1,64}$/.test(value.anchorId))) {
        return { type: 'spotlight.set', anchorId: value.anchorId };
      }
      return null;
    case 'viewport.cue.show':
      return { type: 'viewport.cue.show', cue: value.cue };
    case 'viewport.cue.clear':
      return { type: 'viewport.cue.clear' };
    case 'composer.insert':
      if (
        typeof value.text === 'string' &&
        value.text.trim().length > 0 &&
        value.text.length <= PLAYGROUND_COMPOSER_MAX_LENGTH &&
        (value.submit === undefined || typeof value.submit === 'boolean')
      ) {
        return { type: 'composer.insert', text: value.text, submit: value.submit };
      }
      return null;
    case 'tool.select':
      if (typeof value.toolName === 'string' && PLAYGROUND_ALLOWED_TOOLS.includes(value.toolName)) {
        return { type: 'tool.select', toolName: value.toolName };
      }
      return null;
    case 'panel.open':
      if (typeof value.panelId === 'string' && PLAYGROUND_ALLOWED_PANELS.includes(value.panelId)) {
        return { type: 'panel.open', panelId: value.panelId };
      }
      return null;
    case 'bridge.teardown':
      return { type: 'bridge.teardown' };
    default:
      return null;
  }
}

export function parseTutorialHostEnvelope(
  event: MessageEvent,
  win: AnyWindow = currentWindow()
): TutorialHostEnvelope | null {
  if (!isPlaygroundMode(win)) {
    return null;
  }
  if (!isTrustedHostMessage(event, win)) {
    return null;
  }
  const data = event?.data;
  if (!isPlainRecord(data)) {
    return null;
  }
  if (data.source !== TUTORIAL_BRIDGE_SOURCE_HOST || data.version !== TUTORIAL_BRIDGE_VERSION) {
    return null;
  }
  const command = parseHostCommand(data.command);
  if (!command) {
    return null;
  }
  return {
    source: TUTORIAL_BRIDGE_SOURCE_HOST,
    version: TUTORIAL_BRIDGE_VERSION,
    command,
  };
}

function findAnchorElement(doc: Document, anchorId: string): HTMLElement | null {
  for (const el of Array.from(doc.querySelectorAll('[data-tour]'))) {
    if (el.getAttribute('data-tour') === anchorId && el instanceof HTMLElement) {
      return el;
    }
  }
  return null;
}

/**
 * Lightweight, tutorial-agnostic DOM spotlight ring rendered inside the viewer iframe.
 * Uses pointer-events: none so the user always interacts directly with the real control.
 */
function createSpotlightController(
  win: AnyWindow,
  emit: (event: TutorialViewerEvent) => void
) {
  let activeAnchorId: string | null = null;
  let activeElement: HTMLElement | null = null;
  let ringEl: HTMLDivElement | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let lastFoundState: boolean | null = null;

  const removeRing = () => {
    if (ringEl && ringEl.parentNode) {
      ringEl.parentNode.removeChild(ringEl);
    }
    ringEl = null;
  };

  const ensureRing = (): HTMLDivElement | null => {
    const doc = win?.document as Document | undefined;
    if (!doc?.body) return null;
    if (ringEl && doc.body.contains(ringEl)) {
      return ringEl;
    }
    const el = doc.createElement('div');
    el.setAttribute(PLAYGROUND_SPOTLIGHT_ATTR, 'true');
    el.setAttribute('aria-hidden', 'true');
    el.style.position = 'fixed';
    el.style.pointerEvents = 'none';
    el.style.zIndex = '2147483000';
    el.style.borderRadius = '8px';
    el.style.border = '2px solid #c4a574';
    el.style.boxShadow = '0 0 0 4px rgba(196, 165, 116, 0.28), 0 0 18px rgba(196, 165, 116, 0.45)';
    el.style.transition = 'top 120ms ease, left 120ms ease, width 120ms ease, height 120ms ease';
    el.style.boxSizing = 'border-box';
    doc.body.appendChild(el);
    ringEl = el;
    return el;
  };

  const positionRing = () => {
    if (!activeElement || !win?.document?.contains(activeElement)) {
      return;
    }
    const ring = ensureRing();
    if (!ring) return;
    const rect = activeElement.getBoundingClientRect();
    const pad = 4;
    const nextTop = `${Math.max(0, rect.top - pad)}px`;
    const nextLeft = `${Math.max(0, rect.left - pad)}px`;
    const nextWidth = `${Math.max(0, rect.width + pad * 2)}px`;
    const nextHeight = `${Math.max(0, rect.height + pad * 2)}px`;
    if (ring.style.top !== nextTop) ring.style.top = nextTop;
    if (ring.style.left !== nextLeft) ring.style.left = nextLeft;
    if (ring.style.width !== nextWidth) ring.style.width = nextWidth;
    if (ring.style.height !== nextHeight) ring.style.height = nextHeight;
  };

  const onAnchorClick = () => {
    if (activeAnchorId) {
      emit({ type: 'anchor.clicked', anchorId: activeAnchorId });
    }
  };

  const detachElement = () => {
    if (activeElement) {
      activeElement.removeEventListener('click', onAnchorClick, true);
    }
    activeElement = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    removeRing();
  };

  const attachElement = (el: HTMLElement) => {
    if (activeElement === el) {
      positionRing();
      return;
    }
    detachElement();
    activeElement = el;
    el.addEventListener('click', onAnchorClick, true);
    try {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    } catch {
      // jsdom or non-scrollable element
    }
    positionRing();
    const ResizeObs = win.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
    if (ResizeObs) {
      resizeObserver = new ResizeObs(() => positionRing());
      resizeObserver.observe(el);
    }
  };

  const syncAnchor = (forceEmitStatus: boolean) => {
    if (!activeAnchorId || !win?.document) {
      return;
    }
    const el = findAnchorElement(win.document, activeAnchorId);
    const found = Boolean(el);
    if (el) {
      attachElement(el);
    } else {
      detachElement();
    }
    if (forceEmitStatus || lastFoundState !== found) {
      lastFoundState = found;
      emit({ type: 'anchor.status', anchorId: activeAnchorId, found });
    }
  };

  const onViewportChange = () => positionRing();

  const clear = () => {
    activeAnchorId = null;
    lastFoundState = null;
    detachElement();
    mutationObserver?.disconnect();
    mutationObserver = null;
    win?.removeEventListener?.('resize', onViewportChange);
    win?.document?.removeEventListener?.('scroll', onViewportChange, true);
  };

  const set = (anchorId: string | null) => {
    clear();
    if (!anchorId || !anchorId.trim()) {
      return;
    }
    activeAnchorId = anchorId.trim();
    win?.addEventListener?.('resize', onViewportChange);
    win?.document?.addEventListener?.('scroll', onViewportChange, true);
    syncAnchor(true);

    const MutationObs = win.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (MutationObs && win?.document?.body) {
      mutationObserver = new MutationObs((records: MutationRecord[]) => {
        const onlyRing =
          Array.isArray(records) &&
          records.length > 0 &&
          records.every(r => {
            const t = r.target;
            return t === ringEl || (t instanceof Element && t.hasAttribute(PLAYGROUND_SPOTLIGHT_ATTR));
          });
        if (onlyRing) return;
        syncAnchor(false);
      });
      mutationObserver.observe(win.document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-tour', 'hidden', 'style', 'class'],
      });
    }
  };

  return { set, clear };
}

/**
 * Creates the tutorial-agnostic v1 Playground host bridge. Active ONLY in Playground mode
 * when the framing parent origin is trusted.
 */
export function createPlaygroundHostBridge(
  options: PlaygroundHostBridgeOptions = {},
  win: AnyWindow = currentWindow()
): PlaygroundHostBridge {
  const noop: PlaygroundHostBridge = {
    emit: () => {},
    destroy: () => {},
  };

  if (!win || !isPlaygroundMode(win)) {
    return noop;
  }

  const targetOrigin = trustedParentOrigin(win);
  if (!targetOrigin) {
    return noop;
  }

  let destroyed = false;
  let lastDisplayedStudyUid: string | undefined;
  let studyDisplayedOnce = false;

  const emit = (event: TutorialViewerEvent) => {
    if (destroyed) return;
    const envelope: TutorialViewerEnvelope = {
      source: TUTORIAL_BRIDGE_SOURCE_VIEWER,
      version: TUTORIAL_BRIDGE_VERSION,
      event,
    };
    try {
      win.parent.postMessage(envelope, targetOrigin);
    } catch {
      // parent window went away
    }
  };

  const spotlight = createSpotlightController(win, emit);
  const { servicesManager, commandsManager, handlers } = options;

  const getStudyUid = (): string | undefined =>
    handlers?.getStudyInstanceUid?.() ?? readActiveStudyInstanceUid(servicesManager, win);

  let pendingComposer: { insertion: PlaygroundComposerInsertion; context: string } | null = null;

  const composerContext = (): string => {
    try {
      const assistant = servicesManager?.services?.ohifAssistantService;
      if (typeof assistant?.getClientId === 'function') return String(assistant.getClientId());
    } catch {
      // use the viewport or address below
    }
    return getStudyUid() ?? '';
  };
  const checkComposerContext = () => {
    if (pendingComposer && pendingComposer.context !== composerContext()) {
      pendingComposer = null;
    }
  };
  const reportLocked = (): boolean =>
    servicesManager?.services?.reportingStateService?.getState?.()?.status === 'signed' ||
    Boolean(servicesManager?.services?.ohifAssistantService?.isReportLocked?.());

  const flushComposer = () => {
    if (destroyed || !pendingComposer) return;
    checkComposerContext();
    const receiver = mountedComposers.get(win);
    if (!pendingComposer || composerBridges.get(win) !== flushComposer) return;
    if (!receiver) return;
    if (reportLocked()) {
      pendingComposer = null;
      return;
    }
    const pending = pendingComposer;
    try {
      const result = receiver(pending.insertion);
      if (result !== 'deferred' && pendingComposer === pending) {
        pendingComposer = null;
      }
    } catch {
      if (pendingComposer === pending) pendingComposer = null;
    }
  };

  const openDefaultPanel = (panelId: string) => {
    const services = servicesManager?.services;
    const reportingState = services?.reportingStateService;
    const assistantState = services?.assistantStateService;
    const panelService = services?.panelService;
    if (panelId === 'assistant') {
      // An expanded report hides the side panels that hold the Assistant chat.
      if (reportingState?.getState?.()?.mode === 'expanded') {
        reportingState.dock?.();
      }
      if (!assistantState?.isChatPanelVisible?.()) {
        assistantState?.requestChatPanel?.(true);
        panelService?.activatePanel?.(ASSISTANT_PANEL_ID, true);
      }
      return;
    }
    if (panelId !== 'reporting' && panelId !== 'reporting-data' && panelId !== 'reporting-preview') {
      return;
    }
    // Reporting is normally its own column. Some layouts may also register it as an OHIF side panel.
    reportingState?.open?.();
    if (panelId === 'reporting-data') reportingState?.setView?.('data');
    if (panelId === 'reporting-preview') reportingState?.setView?.('reporting');
    const reportingPanelId = '@hartren/ohif-reporting-extension.panelModule.reporting';
    if (typeof panelService?.getPanels === 'function') {
      const registered = ['left', 'right'].some(side =>
        (panelService.getPanels(side) || []).some((panel: { id?: string }) => panel?.id === reportingPanelId)
      );
      if (registered) panelService.activatePanel?.(reportingPanelId, true);
    }
  };

  composerBridges.set(win, flushComposer);

  const emitStudyDisplayed = () => {
    checkComposerContext();
    const uid = getStudyUid();
    if (studyDisplayedOnce && uid === lastDisplayedStudyUid) {
      return;
    }
    studyDisplayedOnce = true;
    lastDisplayedStudyUid = uid;
    emit({ type: 'study.displayed', studyInstanceUid: uid });
  };

  const handleCommand = (command: TutorialHostCommand) => {
    switch (command.type) {
      case 'bridge.ping':
        emit({
          type: 'bridge.ready',
          version: TUTORIAL_BRIDGE_VERSION,
          capabilities: [...PLAYGROUND_BRIDGE_CAPABILITIES],
        });
        if (studyDisplayedOnce) {
          emit({ type: 'study.displayed', studyInstanceUid: lastDisplayedStudyUid ?? getStudyUid() });
        }
        return;

      case 'spotlight.set':
        spotlight.set(command.anchorId);
        return;

      case 'composer.insert': {
        const submit = Boolean(command.submit);
        if (reportLocked()) {
          pendingComposer = null;
          return;
        }
        if (handlers?.insertComposerText) {
          handlers.insertComposerText(command.text, submit);
          return;
        }
        pendingComposer = { insertion: { text: command.text, submit }, context: composerContext() };
        if (mountedComposers.has(win)) {
          // If the mounted panel is still loading its session, nothing is applied now:
          // the single pending insertion waits until that session has loaded.
          flushComposer();
        } else {
          try {
            openDefaultPanel('assistant');
          } catch {
            pendingComposer = null;
          }
        }
        return;
      }

      case 'tool.select':
        if (!PLAYGROUND_ALLOWED_TOOLS.includes(command.toolName)) return;
        if (handlers?.selectTool) {
          handlers.selectTool(command.toolName);
        } else {
          try {
            commandsManager?.runCommand?.('setToolActive', { toolName: command.toolName });
          } catch {
            // ignore if tool not available
          }
        }
        return;

      case 'panel.open':
        if (!PLAYGROUND_ALLOWED_PANELS.includes(command.panelId)) return;
        if (handlers?.openPanel) {
          handlers.openPanel(command.panelId);
        } else {
          openDefaultPanel(command.panelId);
        }
        return;

      case 'viewport.cue.show':
      case 'viewport.cue.clear':
        // Image-space viewport cues are wired in Phase 2 (not advertised in capabilities yet).
        return;

      case 'bridge.teardown':
        pendingComposer = null;
        spotlight.clear();
        return;
    }
  };

  const onMessage = (event: MessageEvent) => {
    const envelope = parseTutorialHostEnvelope(event, win);
    if (!envelope) return;
    handleCommand(envelope.command);
  };

  const onImageRendered = () => {
    emitStudyDisplayed();
  };

  const onCustomViewerEvent = (event: Event) => {
    const detail = (event as CustomEvent<TutorialViewerEvent>).detail;
    if (isPlainRecord(detail) && typeof detail.type === 'string') {
      emit(detail as TutorialViewerEvent);
    }
  };

  win.addEventListener('message', onMessage);
  win.document?.addEventListener?.(IMAGE_RENDERED_EVENT, onImageRendered, true);
  win.addEventListener(PLAYGROUND_VIEWER_EVENT_NAME, onCustomViewerEvent);

  const subscriptions: Array<{ unsubscribe?: () => void }> = [];
  win.addEventListener('hashchange', checkComposerContext);
  win.addEventListener('popstate', checkComposerContext);
  const subscribe = (service: any, event: string | undefined, handler: (payload: any) => void) => {
    if (service && typeof service.subscribe === 'function' && event) {
      const sub = service.subscribe(event, handler);
      if (sub) subscriptions.push(sub);
    }
  };
  try {
    const services = servicesManager?.services;
    const assistantState = services?.assistantStateService;
    subscribe(
      assistantState,
      assistantState?.EVENTS?.TURN_ENDED ?? 'event::AssistantStateService:turnended',
      (turn: unknown) => {
        if (!isPlainRecord(turn)) return;
        if (turn.forOpenChat !== true || turn.failed || turn.abandoned || turn.notSent) return;
        const hasResult = typeof turn.result === 'string' && turn.result.trim().length > 0;
        const hasToolCalls = typeof turn.toolCalls === 'number' && turn.toolCalls > 0;
        if (!hasResult && (!hasToolCalls || turn.hadExecutionError)) return;
        emit({ type: 'assistant.replied' });
      }
    );
    subscribe(
      assistantState,
      assistantState?.EVENTS?.ACTIVE_SESSION_CHANGED ?? 'event::AssistantStateService:activeSessionChanged',
      checkComposerContext
    );
    subscribe(services?.reportingDataService, 'event::ReportingDataService:sessionChanged', checkComposerContext);
    for (const service of [services?.viewportGridService, services?.displaySetService]) {
      for (const name of [
        'ACTIVE_VIEWPORT_ID_CHANGED',
        'GRID_STATE_CHANGED',
        'DISPLAY_SETS_ADDED',
        'DISPLAY_SETS_CHANGED',
        'DISPLAY_SETS_REMOVED',
      ]) {
        subscribe(service, service?.EVENTS?.[name], checkComposerContext);
      }
    }
    const toolGroupService = services?.toolGroupService;
    if (toolGroupService?.subscribe && toolGroupService?.EVENTS?.TOOL_ACTIVATED) {
      subscriptions.push(
        toolGroupService.subscribe(toolGroupService.EVENTS.TOOL_ACTIVATED, (evt: any) => {
          const toolName = evt?.toolName;
          if (typeof toolName === 'string' && toolName.length > 0) {
            emit({ type: 'tool.activated', toolName });
          }
        })
      );
    }
    const measurementService = services?.measurementService;
    if (measurementService?.subscribe && measurementService?.EVENTS?.MEASUREMENT_ADDED) {
      subscriptions.push(
        measurementService.subscribe(measurementService.EVENTS.MEASUREMENT_ADDED, (evt: any) => {
          const m = evt?.measurement;
          emit({
            type: 'measurement.completed',
            toolName: typeof m?.toolName === 'string' ? m.toolName : undefined,
            measurementId: typeof m?.uid === 'string' ? m.uid : undefined,
          });
        })
      );
    }
    const reportingDataService = services?.reportingDataService;
    if (reportingDataService?.subscribe) {
      subscriptions.push(
        reportingDataService.subscribe('event::ReportingDataService:reportGenerated', () => {
          emit({ type: 'report.generated' });
        })
      );
      subscriptions.push(
        reportingDataService.subscribe('event::ReportingDataService:reportCheckChanged', () => {
          const state = reportingDataService.getReportCheckState?.();
          if (state && !state.loading && state.result) {
            emit({
              type: 'report.checked',
              issueCount: Array.isArray(state.result.items) ? state.result.items.length : 0,
            });
          }
        })
      );
    }
  } catch {
    // defensive: optional OHIF services
  }

  // Proactively announce readiness on mount as well as responding to bridge.ping.
  emit({
    type: 'bridge.ready',
    version: TUTORIAL_BRIDGE_VERSION,
    capabilities: [...PLAYGROUND_BRIDGE_CAPABILITIES],
  });

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    pendingComposer = null;
    if (composerBridges.get(win) === flushComposer) composerBridges.delete(win);
    spotlight.clear();
    win.removeEventListener('message', onMessage);
    win.removeEventListener('hashchange', checkComposerContext);
    win.removeEventListener('popstate', checkComposerContext);
    win.document?.removeEventListener?.(IMAGE_RENDERED_EVENT, onImageRendered, true);
    win.removeEventListener(PLAYGROUND_VIEWER_EVENT_NAME, onCustomViewerEvent);
    for (const sub of subscriptions) {
      try {
        sub?.unsubscribe?.();
      } catch {
        // ignore
      }
    }
  };

  return { emit, destroy };
}
