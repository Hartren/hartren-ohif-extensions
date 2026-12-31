/**
 * Opt-in parent-application postMessage bridge for embedding hosts.
 *
 * Activated strictly when `window.config.hartren.hostBridge` sets `enabled: true` and lists
 * one or more exact trusted origins in `allowedOrigins`. Incoming messages are accepted only
 * from `window.parent` at an origin in `allowedOrigins`, and outgoing events are posted only
 * to that verified parent origin.
 */
import { ASSISTANT_PANEL_ID } from '../commands/activateAssistant';
import { resolveHartrenConfig } from '../../../ohif-reporting-extension/src/sdk/hartrenConfig';

/** Dispatched by Cornerstone on a viewport element once an image has been drawn. */
export const IMAGE_RENDERED_EVENT = 'CORNERSTONE_IMAGE_RENDERED';

export const HOST_BRIDGE_SOURCE_HOST = 'hartren-host' as const;
export const HOST_BRIDGE_SOURCE_VIEWER = 'hartren-viewer' as const;
export const HOST_BRIDGE_VERSION = 1 as const;

export const HOST_VIEWER_EVENT_NAME = 'hartren:host-viewer-event' as const;
export const HOST_HIGHLIGHT_ATTR = 'data-hartren-highlight' as const;
export const HOST_SLOT_ATTR = 'data-hartren-slot' as const;

export const HOST_COMPOSER_MAX_LENGTH = 4000;
export const HOST_ALLOWED_TOOLS: readonly string[] = [
  'Length', 'Angle', 'EllipticalROI', 'Zoom', 'Pan', 'WindowLevel', 'StackScroll',
];
export const HOST_ALLOWED_PANELS: readonly string[] = [
  'assistant', 'reporting', 'reporting-data', 'reporting-preview',
];

export const HOST_BRIDGE_BASE_CAPABILITIES = [
  'highlight',
  'composer.insert',
  'tool.select',
  'panel.open',
] as const;

export interface HostComposerInsertion {
  readonly text: string;
  readonly submit: boolean;
}

/** 'deferred' keeps the insertion until the mounted panel is ready and flushes it. */
export type HostComposerReceiver = (
  insertion: HostComposerInsertion
) => 'applied' | 'deferred' | 'ignored';

type AnyWindow = any;

const currentWindow = (): AnyWindow => (typeof window === 'undefined' ? undefined : window);

const composerBridges = new WeakMap<object, () => void>();
// Panels may mount before the persistent bridge, or the bridge may be recreated.
const mountedComposers = new WeakMap<object, HostComposerReceiver>();

/** Connects a mounted Assistant chat panel to the persistent host bridge. */
export function registerHostComposer(
  receive: HostComposerReceiver,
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

export type HostViewerEvent =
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
      readonly type: 'slot.status';
      readonly slotId: string;
      readonly found: boolean;
    }
  | {
      readonly type: 'slot.clicked';
      readonly slotId: string;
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
      readonly type: 'measurement.linked';
      readonly findingId?: string;
    }
  | {
      readonly type: 'report.drafted';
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
      readonly type: 'report.signed';
    };

export type HostBridgeCommand =
  | { readonly type: 'bridge.ping' }
  | { readonly type: 'bridge.teardown' }
  | { readonly type: 'mic.start' }
  | { readonly type: 'highlight.show'; readonly slotId: string }
  | { readonly type: 'highlight.clear' }
  | { readonly type: 'viewport.cue.show'; readonly cue: unknown }
  | { readonly type: 'viewport.cue.clear' }
  | { readonly type: 'composer.insert'; readonly text: string; readonly submit?: boolean }
  | { readonly type: 'tool.select'; readonly toolName: string }
  | { readonly type: 'panel.open'; readonly panelId: string };

export interface HostCommandEnvelope {
  readonly source: typeof HOST_BRIDGE_SOURCE_HOST;
  readonly version: typeof HOST_BRIDGE_VERSION;
  readonly command: HostBridgeCommand;
}

export interface HostViewerEnvelope {
  readonly source: typeof HOST_BRIDGE_SOURCE_VIEWER;
  readonly version: typeof HOST_BRIDGE_VERSION;
  readonly event: HostViewerEvent;
}

export interface HostMicService {
  startListening?: () => unknown;
  /** Preferred when present: marks the start as automatic, so its failure shows no toast. */
  startListeningAutomatically?: () => unknown;
  isAssistantEnabled?: () => boolean;
  setAssistantEnabled?: (enabled: boolean) => void;
  isReportLocked?: () => boolean;
}

export interface HostBridgeHandlers {
  readonly insertComposerText?: (text: string, submit: boolean) => void;
  readonly selectTool?: (toolName: string) => void;
  readonly openPanel?: (panelId: string) => void;
  readonly startMic?: () => void;
  readonly getStudyInstanceUid?: () => string | undefined;
}

export interface HostBridgeOptions {
  readonly servicesManager?: any;
  readonly commandsManager?: any;
  readonly handlers?: HostBridgeHandlers;
}

export interface HostBridge {
  readonly emit: (event: HostViewerEvent) => void;
  readonly destroy: () => void;
}

/** True when `window.config.hartren.hostBridge` is explicitly enabled with at least one allowed origin. */
export function isHostBridgeEnabled(win: AnyWindow = currentWindow()): boolean {
  const hb = resolveHartrenConfig(win).hostBridge;
  return hb.enabled && hb.allowedOrigins.length > 0;
}

/** True for a postMessage from `window.parent` whose origin is in `hostBridge.allowedOrigins`. */
export function isTrustedHostBridgeMessage(event: MessageEvent, win: AnyWindow = currentWindow()): boolean {
  if (!win || win.parent === win || event?.source !== win.parent) {
    return false;
  }
  const hb = resolveHartrenConfig(win).hostBridge;
  if (!hb.enabled || hb.allowedOrigins.length === 0) {
    return false;
  }
  return hb.allowedOrigins.includes(event.origin);
}

/**
 * The investigational-use dialog setting: suppressed when `showInvestigationalUseDialog === false`,
 * otherwise the configured setting is preserved.
 */
export function investigationalUseDialogConfiguration(configured: unknown, win: AnyWindow = currentWindow()): unknown {
  return resolveHartrenConfig(win).showInvestigationalUseDialog === false ? { option: 'never' } : configured;
}

/**
 * The origin of the page that frames this viewer when `hostBridge` is enabled and the origin
 * matches `hostBridge.allowedOrigins`, resolved from `location.ancestorOrigins` or `document.referrer`.
 * Returns null when the bridge is disabled or the parent origin cannot be verified.
 */
export function trustedParentOrigin(win: AnyWindow = currentWindow()): string | null {
  if (!win || win.parent === win) {
    return null;
  }
  const hb = resolveHartrenConfig(win).hostBridge;
  if (!hb.enabled || hb.allowedOrigins.length === 0) {
    return null;
  }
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
  return candidates.find(origin => hb.allowedOrigins.includes(origin)) ?? null;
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
 * Dispatches a semantic viewer event on the current window so the active host bridge can
 * forward it to the trusted parent. Safe no-op outside a browser or when the bridge is disabled.
 */
export function emitHostViewerEvent(
  event: HostViewerEvent,
  win: AnyWindow = currentWindow()
): void {
  if (!win || typeof win.dispatchEvent !== 'function' || !isHostBridgeEnabled(win)) {
    return;
  }
  try {
    const CustomEventCtor = win.CustomEvent ?? (typeof CustomEvent !== 'undefined' ? CustomEvent : null);
    if (!CustomEventCtor) return;
    win.dispatchEvent(new CustomEventCtor(HOST_VIEWER_EVENT_NAME, { detail: event }));
  } catch {
    // ignore dispatch failures
  }
}

/**
 * Notifies a trusted parent host once that the first study image has been rendered.
 * Returns an unsubscribe function. Does nothing when `hostBridge` is disabled or parent origin is untrusted.
 */
export function notifyHostStudyDisplayed(
  servicesManager?: any,
  win: AnyWindow = currentWindow()
): () => void {
  const noop = () => {};
  const target = trustedParentOrigin(win);
  if (!win || !target) {
    return noop;
  }
  let sent = false;
  const onRendered = () => {
    if (sent) return;
    sent = true;
    win.document.removeEventListener(IMAGE_RENDERED_EVENT, onRendered, true);
    const envelope: HostViewerEnvelope = {
      source: HOST_BRIDGE_SOURCE_VIEWER,
      version: HOST_BRIDGE_VERSION,
      event: {
        type: 'study.displayed',
        studyInstanceUid: readActiveStudyInstanceUid(servicesManager, win),
      },
    };
    try {
      win.parent.postMessage(envelope, target);
    } catch {
      // parent window went away
    }
  };
  win.document.addEventListener(IMAGE_RENDERED_EVENT, onRendered, true);
  return () => win.document.removeEventListener(IMAGE_RENDERED_EVENT, onRendered, true);
}

/**
 * Starts the microphone once per viewer document for a host `mic.start` command.
 * Uses `startListeningAutomatically` when present so a load-time failure does not show a toast.
 */
export function createHostMicStarter(
  service: HostMicService | undefined
): () => void {
  let started = false;
  return () => {
    if (started) return;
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

const SLOT_ID_PATTERN = /^[a-z0-9._-]{1,64}$/;

function parseHostCommand(value: unknown, allowMicControl: boolean): HostBridgeCommand | null {
  if (!isPlainRecord(value) || typeof value.type !== 'string') {
    return null;
  }
  switch (value.type) {
    case 'bridge.ping':
      return { type: 'bridge.ping' };
    case 'bridge.teardown':
      return { type: 'bridge.teardown' };
    case 'mic.start':
      return allowMicControl ? { type: 'mic.start' } : null;
    case 'highlight.show':
      if (typeof value.slotId === 'string' && SLOT_ID_PATTERN.test(value.slotId)) {
        return { type: 'highlight.show', slotId: value.slotId };
      }
      return null;
    case 'highlight.clear':
      return { type: 'highlight.clear' };
    case 'viewport.cue.show':
      return { type: 'viewport.cue.show', cue: value.cue };
    case 'viewport.cue.clear':
      return { type: 'viewport.cue.clear' };
    case 'composer.insert':
      if (
        typeof value.text === 'string' &&
        value.text.trim().length > 0 &&
        value.text.length <= HOST_COMPOSER_MAX_LENGTH &&
        (value.submit === undefined || typeof value.submit === 'boolean')
      ) {
        return { type: 'composer.insert', text: value.text, submit: value.submit };
      }
      return null;
    case 'tool.select':
      if (typeof value.toolName === 'string' && HOST_ALLOWED_TOOLS.includes(value.toolName)) {
        return { type: 'tool.select', toolName: value.toolName };
      }
      return null;
    case 'panel.open':
      if (typeof value.panelId === 'string' && HOST_ALLOWED_PANELS.includes(value.panelId)) {
        return { type: 'panel.open', panelId: value.panelId };
      }
      return null;
    default:
      return null;
  }
}

export function parseHostCommandEnvelope(
  event: MessageEvent,
  win: AnyWindow = currentWindow()
): HostCommandEnvelope | null {
  if (!isTrustedHostBridgeMessage(event, win)) {
    return null;
  }
  const data = event?.data;
  if (!isPlainRecord(data)) {
    return null;
  }
  if (data.source !== HOST_BRIDGE_SOURCE_HOST || data.version !== HOST_BRIDGE_VERSION) {
    return null;
  }
  const allowMicControl = resolveHartrenConfig(win).hostBridge.allowMicControl;
  const command = parseHostCommand(data.command, allowMicControl);
  if (!command) {
    return null;
  }
  return {
    source: HOST_BRIDGE_SOURCE_HOST,
    version: HOST_BRIDGE_VERSION,
    command,
  };
}

function findSlotElement(doc: Document, slotId: string): HTMLElement | null {
  for (const el of Array.from(doc.querySelectorAll(`[${HOST_SLOT_ATTR}]`))) {
    if (el.getAttribute(HOST_SLOT_ATTR) === slotId && el instanceof HTMLElement) {
      return el;
    }
  }
  return null;
}

/**
 * Passive DOM highlight ring rendered inside the viewer iframe.
 * Uses `pointer-events: none` so the user always interacts directly with the real control.
 */
function createHighlightController(
  win: AnyWindow,
  emit: (event: HostViewerEvent) => void
) {
  let activeSlotId: string | null = null;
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
    el.setAttribute(HOST_HIGHLIGHT_ATTR, 'true');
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

  const onSlotClick = () => {
    if (activeSlotId) {
      emit({ type: 'slot.clicked', slotId: activeSlotId });
    }
  };

  const detachElement = () => {
    if (activeElement) {
      activeElement.removeEventListener('click', onSlotClick, true);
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
    el.addEventListener('click', onSlotClick, true);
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

  const syncSlot = (forceEmitStatus: boolean) => {
    if (!activeSlotId || !win?.document) {
      return;
    }
    const el = findSlotElement(win.document, activeSlotId);
    const found = Boolean(el);
    if (el) {
      attachElement(el);
    } else {
      detachElement();
    }
    if (forceEmitStatus || lastFoundState !== found) {
      lastFoundState = found;
      emit({ type: 'slot.status', slotId: activeSlotId, found });
    }
  };

  const onViewportChange = () => positionRing();

  const clear = () => {
    activeSlotId = null;
    lastFoundState = null;
    detachElement();
    mutationObserver?.disconnect();
    mutationObserver = null;
    win?.removeEventListener?.('resize', onViewportChange);
    win?.document?.removeEventListener?.('scroll', onViewportChange, true);
  };

  const show = (slotId: string) => {
    clear();
    const trimmed = slotId.trim();
    if (!trimmed) return;
    activeSlotId = trimmed;
    win?.addEventListener?.('resize', onViewportChange);
    win?.document?.addEventListener?.('scroll', onViewportChange, true);
    syncSlot(true);

    const MutationObs = win.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (MutationObs && win?.document?.body) {
      mutationObserver = new MutationObs((records: MutationRecord[]) => {
        const onlyRing =
          Array.isArray(records) &&
          records.length > 0 &&
          records.every(r => {
            const t = r.target;
            return t === ringEl || (t instanceof Element && t.hasAttribute(HOST_HIGHLIGHT_ATTR));
          });
        if (onlyRing) return;
        syncSlot(false);
      });
      mutationObserver.observe(win.document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [HOST_SLOT_ATTR, 'hidden', 'style', 'class'],
      });
    }
  };

  return { show, clear };
}

/**
 * Creates the opt-in v1 parent-application host bridge.
 * Active ONLY when `window.config.hartren.hostBridge.enabled === true` and the framing parent
 * origin matches `hostBridge.allowedOrigins`.
 */
export function createHostBridge(
  options: HostBridgeOptions = {},
  win: AnyWindow = currentWindow()
): HostBridge {
  const noop: HostBridge = {
    emit: () => {},
    destroy: () => {},
  };

  if (!win || !isHostBridgeEnabled(win)) {
    return noop;
  }

  const targetOrigin = trustedParentOrigin(win);
  if (!targetOrigin) {
    return noop;
  }

  let destroyed = false;
  let lastDisplayedStudyUid: string | undefined;
  let studyDisplayedOnce = false;
  let wasSigned = false;

  const capabilities = (): readonly string[] => {
    const hb = resolveHartrenConfig(win).hostBridge;
    return hb.allowMicControl
      ? [...HOST_BRIDGE_BASE_CAPABILITIES, 'mic.start']
      : [...HOST_BRIDGE_BASE_CAPABILITIES];
  };

  const emit = (event: HostViewerEvent) => {
    if (destroyed) return;
    const envelope: HostViewerEnvelope = {
      source: HOST_BRIDGE_SOURCE_VIEWER,
      version: HOST_BRIDGE_VERSION,
      event,
    };
    try {
      win.parent.postMessage(envelope, targetOrigin);
    } catch {
      // parent window went away
    }
  };

  const highlight = createHighlightController(win, emit);
  const { servicesManager, commandsManager, handlers } = options;
  const startMicOnce = createHostMicStarter(servicesManager?.services?.ohifAssistantService);

  const getStudyUid = (): string | undefined =>
    handlers?.getStudyInstanceUid?.() ?? readActiveStudyInstanceUid(servicesManager, win);

  let pendingComposer: { insertion: HostComposerInsertion; context: string } | null = null;

  const composerContext = (): string => {
    try {
      const assistant = servicesManager?.services?.ohifAssistantService;
      if (typeof assistant?.getClientId === 'function') return String(assistant.getClientId());
    } catch {
      // fall through to study UID
    }
    return getStudyUid() ?? '';
  };

  let lastKnownSessionId: string | null = null;
  const readActiveSessionId = (): string | null => {
    try {
      const id = servicesManager?.services?.ohifAssistantService?.getSessionId?.();
      return typeof id === 'string' && id.trim() ? id.trim() : null;
    } catch {
      return null;
    }
  };
  lastKnownSessionId = readActiveSessionId();

  const clearPendingComposer = () => {
    pendingComposer = null;
  };

  const checkComposerContext = () => {
    if (pendingComposer && pendingComposer.context !== composerContext()) {
      pendingComposer = null;
    }
  };

  const onSessionChanged = () => {
    checkComposerContext();
    const nextSessionId = readActiveSessionId();
    if (lastKnownSessionId && nextSessionId !== lastKnownSessionId) {
      pendingComposer = null;
    }
    lastKnownSessionId = nextSessionId;
  };

  const reportLocked = (): boolean =>
    servicesManager?.services?.reportingStateService?.getState?.()?.status === 'signed' ||
    Boolean(servicesManager?.services?.ohifAssistantService?.isReportLocked?.());

  wasSigned = reportLocked();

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

  const handleCommand = (command: HostBridgeCommand) => {
    switch (command.type) {
      case 'bridge.ping':
        emit({
          type: 'bridge.ready',
          version: HOST_BRIDGE_VERSION,
          capabilities: capabilities(),
        });
        if (studyDisplayedOnce) {
          emit({ type: 'study.displayed', studyInstanceUid: lastDisplayedStudyUid ?? getStudyUid() });
        }
        return;

      case 'mic.start':
        if (!resolveHartrenConfig(win).hostBridge.allowMicControl) return;
        if (handlers?.startMic) {
          handlers.startMic();
        } else {
          startMicOnce();
        }
        return;

      case 'highlight.show':
        highlight.show(command.slotId);
        return;

      case 'highlight.clear':
        highlight.clear();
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
        if (!HOST_ALLOWED_TOOLS.includes(command.toolName)) return;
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
        if (!HOST_ALLOWED_PANELS.includes(command.panelId)) return;
        if (handlers?.openPanel) {
          handlers.openPanel(command.panelId);
        } else {
          openDefaultPanel(command.panelId);
        }
        return;

      case 'viewport.cue.show':
      case 'viewport.cue.clear':
        return;

      case 'bridge.teardown':
        pendingComposer = null;
        highlight.clear();
        return;
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (isPlainRecord(event?.data) && event.data.type === 'hartren:viewer-account-changed') {
      if (isTrustedHostBridgeMessage(event, win)) {
        clearPendingComposer();
      }
      return;
    }
    const envelope = parseHostCommandEnvelope(event, win);
    if (!envelope) return;
    handleCommand(envelope.command);
  };

  const onImageRendered = () => {
    emitStudyDisplayed();
  };

  const onCustomViewerEvent = (event: Event) => {
    const detail = (event as CustomEvent<HostViewerEvent>).detail;
    if (isPlainRecord(detail) && typeof detail.type === 'string') {
      emit(detail as HostViewerEvent);
    }
  };

  win.addEventListener('message', onMessage);
  win.document?.addEventListener?.(IMAGE_RENDERED_EVENT, onImageRendered, true);
  win.addEventListener(HOST_VIEWER_EVENT_NAME, onCustomViewerEvent);

  const subscriptions: Array<{ unsubscribe?: () => void }> = [];
  const assistantService = servicesManager?.services?.ohifAssistantService;
  if (typeof assistantService?.onChatCleared === 'function') {
    const unsubscribe = assistantService.onChatCleared(clearPendingComposer);
    subscriptions.push({ unsubscribe });
  }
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
      onSessionChanged
    );
    subscribe(services?.reportingDataService, 'event::ReportingDataService:sessionChanged', onSessionChanged);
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
          emit({ type: 'report.drafted' });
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
      subscriptions.push(
        reportingDataService.subscribe('event::ReportingDataService:letterChanged', () => {
          const signedNow =
            reportingDataService.isSigned?.() === true ||
            services?.reportingStateService?.getState?.()?.status === 'signed';
          if (signedNow && !wasSigned) {
            wasSigned = true;
            emit({ type: 'report.signed' });
          } else if (!signedNow) {
            wasSigned = false;
          }
        })
      );
    }
    const reportingStateService = services?.reportingStateService;
    if (reportingStateService?.subscribe) {
      const stateChangedEvent =
        reportingStateService.EVENTS?.STATE_CHANGED ?? 'event::ReportingStateService:stateChanged';
      subscriptions.push(
        reportingStateService.subscribe(stateChangedEvent, () => {
          const signedNow = reportingStateService.getState?.()?.status === 'signed';
          if (signedNow && !wasSigned) {
            wasSigned = true;
            emit({ type: 'report.signed' });
          } else if (!signedNow) {
            wasSigned = false;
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
    version: HOST_BRIDGE_VERSION,
    capabilities: capabilities(),
  });

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    pendingComposer = null;
    if (composerBridges.get(win) === flushComposer) composerBridges.delete(win);
    highlight.clear();
    win.removeEventListener('message', onMessage);
    win.removeEventListener('hashchange', checkComposerContext);
    win.removeEventListener('popstate', checkComposerContext);
    win.document?.removeEventListener?.(IMAGE_RENDERED_EVENT, onImageRendered, true);
    win.removeEventListener(HOST_VIEWER_EVENT_NAME, onCustomViewerEvent);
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
