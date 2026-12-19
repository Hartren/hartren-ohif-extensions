import { connectAssistantOpenCloseEvents } from '../../src/commands/assistantOpenCloseEvents';

/** A stand-in for the Assistant UI's events object: same on() and notifyPresented(). */
function makeEvents() {
  const listeners: Record<string, Array<(e: any) => void>> = {};
  const presented: boolean[] = [];
  return {
    presented,
    on(type: string, listener: (e: any) => void) {
      (listeners[type] ||= []).push(listener);
      return () => {
        listeners[type] = listeners[type].filter((l) => l !== listener);
      };
    },
    notifyPresented(open: boolean) {
      presented.push(open);
    },
    request(open?: boolean) {
      let cancelled = false;
      const event = { detail: { open }, preventDefault: () => { cancelled = true; } };
      (listeners['assistant:toggleRequested'] || []).forEach((l) => l(event));
      return cancelled;
    },
    count() {
      return (listeners['assistant:toggleRequested'] || []).length;
    },
  };
}

function makePanel(visible = false) {
  const handlers: Array<(p: { visible?: boolean }) => void> = [];
  const panel = {
    visible,
    requests: [] as boolean[],
    EVENTS: { CHAT_PANEL_VISIBILITY_CHANGED: 'visibility' },
    isChatPanelVisible: () => panel.visible,
    requestChatPanel: (open: boolean) => {
      panel.requests.push(open);
    },
    subscribe: (_event: string, handler: (p: { visible?: boolean }) => void) => {
      handlers.push(handler);
      return { unsubscribe: () => handlers.splice(handlers.indexOf(handler), 1) };
    },
    /** The panel mounted or unmounted. */
    show(next: boolean) {
      panel.visible = next;
      handlers.slice().forEach((h) => h({ visible: next }));
    },
    handlers,
  };
  return panel;
}

describe('Assistant open/close events drive this viewer\'s own chat panel', () => {
  it('cancels an open request and opens the panel; reports it once the panel is shown', () => {
    const events = makeEvents();
    const panel = makePanel(false);
    const openPanel = jest.fn();
    connectAssistantOpenCloseEvents(events as any, { assistantStateService: panel as any, openPanel });

    expect(events.request(true)).toBe(true);
    expect(panel.requests).toEqual([true]);
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(events.presented).toEqual([]);

    panel.show(true);
    expect(events.presented).toEqual([true]);
  });

  it('cancels a close request and closes the panel; reports it once the panel is hidden', () => {
    const events = makeEvents();
    const panel = makePanel(true);
    connectAssistantOpenCloseEvents(events as any, { assistantStateService: panel as any });

    expect(events.request(false)).toBe(true);
    expect(panel.requests).toEqual([false]);
    panel.show(false);
    expect(events.presented).toEqual([false]);
  });

  it('a request without a state asks for the other state', () => {
    const events = makeEvents();
    const panel = makePanel(true);
    connectAssistantOpenCloseEvents(events as any, { assistantStateService: panel as any });
    events.request(undefined);
    expect(panel.requests).toEqual([false]);
  });

  it('a request for the state the panel already has is reported at once', () => {
    const events = makeEvents();
    const panel = makePanel(true);
    connectAssistantOpenCloseEvents(events as any, { assistantStateService: panel as any });
    events.request(true);
    expect(panel.requests).toEqual([]);
    expect(events.presented).toEqual([true]);
  });

  it('follows the panel when the user closes it in the viewer itself', () => {
    const events = makeEvents();
    const panel = makePanel(true);
    connectAssistantOpenCloseEvents(events as any, { assistantStateService: panel as any });
    panel.show(false);
    expect(events.presented).toEqual([false]);
  });

  it('disconnect removes the listener and stops following the panel', () => {
    const events = makeEvents();
    const panel = makePanel(false);
    const disconnect = connectAssistantOpenCloseEvents(events as any, { assistantStateService: panel as any });
    disconnect();
    expect(events.count()).toBe(0);
    expect(panel.handlers).toHaveLength(0);
    expect(events.request(true)).toBe(false);
  });
});
