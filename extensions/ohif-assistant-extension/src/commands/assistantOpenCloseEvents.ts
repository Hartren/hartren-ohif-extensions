/**
 * Connects the Assistant UI's open/close events to this viewer's own Assistant chat panel.
 *
 * The Assistant UI (the inline chat window of the Reporting UI library) emits a cancelable
 * "assistant:toggleRequested" { open?, source } when the user asks to open or close the chat, and
 * "assistant:opened" / "assistant:closed" { by } once the chat is shown or hidden. This viewer keeps its
 * own chat panel, so it takes every request over: it cancels the default (the UI's own window stays
 * shut), opens or closes its chat panel the same way the Assistant icon does, and then reports what
 * the panel shows with notifyPresented(open), which the UI needs to emit opened/closed and to keep its
 * icon state right.
 *
 * The panel's visibility follows the panel itself (set when the panel mounts and unmounts), so
 * notifyPresented is sent from the visibility change, not from the request. If the panel is already in
 * the requested state, it is reported at once.
 *
 * Nothing calls this yet: it is wired when the viewer mounts the shared Reporting UI.
 */

export interface AssistantEventsLike {
  on(type: string, listener: (event: { detail?: { open?: boolean }; preventDefault(): void }) => void): () => void;
  notifyPresented(open: boolean): void;
}

export interface AssistantPanelStateLike {
  isChatPanelVisible?(): boolean;
  requestChatPanel?(open: boolean): void;
  subscribe?(event: string, handler: (payload: { visible?: boolean }) => void): { unsubscribe(): void } | void;
  EVENTS?: { CHAT_PANEL_VISIBILITY_CHANGED?: string };
}

export interface ConnectOptions {
  assistantStateService: AssistantPanelStateLike;
  /** Opens the side that holds the chat tab, as the Assistant icon does. Defaults to requestChatPanel(true). */
  openPanel?: () => void;
}

const VISIBILITY_CHANGED = 'event::AssistantStateService:chatPanelVisibilityChanged';

/** Returns a function that disconnects the events and stops following the panel. */
export function connectAssistantOpenCloseEvents(
  events: AssistantEventsLike,
  { assistantStateService, openPanel }: ConnectOptions
): () => void {
  const isVisible = () => !!assistantStateService.isChatPanelVisible?.();

  const offRequest = events.on('assistant:toggleRequested', (event) => {
    event.preventDefault();
    const want = typeof event.detail?.open === 'boolean' ? event.detail.open : !isVisible();
    if (want === isVisible()) {
      events.notifyPresented(want);
      return;
    }
    if (want && openPanel) {
      assistantStateService.requestChatPanel?.(true);
      openPanel();
    } else {
      assistantStateService.requestChatPanel?.(want);
    }
  });

  const visibilityEvent = assistantStateService.EVENTS?.CHAT_PANEL_VISIBILITY_CHANGED ?? VISIBILITY_CHANGED;
  const subscription = assistantStateService.subscribe?.(visibilityEvent, ({ visible }) => {
    events.notifyPresented(!!visible);
  });

  return () => {
    offRequest?.();
    subscription?.unsubscribe?.();
  };
}
