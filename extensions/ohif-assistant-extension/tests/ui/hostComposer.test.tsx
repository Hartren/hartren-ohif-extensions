/**
 * Host bridge commands against the real Assistant chat panel. Synthetic data only.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
import {
  createHostBridge,
  type HostBridge,
} from '../../src/utils/hostBridge';
import { ASSISTANT_PANEL_ID } from '../../src/commands/activateAssistant';
import { created, control } from '../__mocks__/assistant';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function stateBus() {
  const listeners = new Map<string, Set<(value: any) => void>>();
  const on = (event: string, fn: (value: any) => void) => {
    if (!listeners.has(event)) {
      listeners.set(event, new Set());
    }
    listeners.get(event)!.add(fn);
    return { unsubscribe: () => listeners.get(event)!.delete(fn) };
  };
  const emit = (event: string, payload: any) => {
    listeners.get(event)?.forEach(fn => fn(payload));
  };
  const EVENTS = {
    AI_RESPONDED: 'event::AssistantStateService:airesponded',
    TURN_ENDED: 'event::AssistantStateService:turnended',
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
    USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
    ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
    STATE_CHANGED: 'event::AssistantStateService:stateChanged',
  };
  return {
    EVENTS,
    subscribe: on,
    publishAiMessage: (message: string) => emit(EVENTS.AI_RESPONDED, message),
    publishTurnEnded: (turn: any) => emit(EVENTS.TURN_ENDED, turn),
    publishUserMessage: (message: string, turnId?: number) =>
      emit(EVENTS.USER_MESSAGE, typeof turnId === 'number' ? { text: message, turnId } : message),
    publishUserMessageRevised: (previous: string, text: string, turnId?: number) =>
      emit(EVENTS.USER_MESSAGE_REVISED, { previous, text, turnId }),
    publishActiveSessionChanged: (sessionId: string | null, messages: Array<{ role: string; content: string }>) =>
      emit(EVENTS.ACTIVE_SESSION_CHANGED, { sessionId, messages }),
    publishSessionHistory: (messages: Array<{ role: string; content: string }>) =>
      emit(EVENTS.SESSION_HISTORY_LOADED, messages),
    setAssistantState: () => undefined,
    publishAssistantChanged: () => undefined,
  };
}

beforeEach(() => {
  created.length = 0;
  control.throwOnCreate = false;
  control.omitRecognition = false;
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3');
  sessionStorage.setItem('_radt', 't');
  window.config = { hartrenApiUrl: 'https://api.example/api' };
  (global as any).fetch = jest.fn(async (url: string, init: any = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/sessions') && init.method === 'POST') {
      return { ok: true, json: async () => ({ sessionId: 's-1', reportId: 'r-1' }) };
    }
    return { ok: true, json: async () => (path.endsWith('/sessions') ? [] : { messages: [] }) };
  });
});


const HOST = 'https://portal.example.org';
let cleanup: Array<() => Promise<void> | void> = [];

beforeEach(() => {
  window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3');
  (window as any).config = { hartrenApiUrl: 'https://api.example/api', hartren: { hostBridge: { enabled: true, allowedOrigins: [HOST] } } };
});

afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup = [];
  document.body.innerHTML = '';
  jest.restoreAllMocks();
});

async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
}

function setup(options: { holdSessions?: boolean; bridgeFirst?: boolean } = {}) {
  const parent = { postMessage: jest.fn() };
  jest.spyOn(window, 'parent', 'get').mockReturnValue(parent as any);
  const assistantStateService: any = stateBus();
  let visible = false;
  assistantStateService.isChatPanelVisible = () => visible;
  assistantStateService.requestChatPanel = jest.fn();
  assistantStateService.setChatPanelVisible = jest.fn();

  const reporting = { status: 'draft', mode: 'docked' };
  const reportingListeners = new Set<() => void>();
  const reportingStateService = {
    EVENTS: { STATE_CHANGED: 'changed' },
    getState: () => reporting,
    subscribe: (_e: string, fn: () => void) => {
      reportingListeners.add(fn);
      return { unsubscribe: () => reportingListeners.delete(fn) };
    },
    open: jest.fn(),
    dock: jest.fn(),
    setView: jest.fn(),
  };
  const servicesManager: any = {
    services: {
      assistantStateService,
      reportingStateService,
      panelService: { activatePanel: jest.fn(), getPanels: () => [] },
      viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
    },
  };

  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  servicesManager.services.ohifAssistantService = service;
  if (options.holdSessions) {
    const fetchSessions = service.fetchSessions.bind(service);
    jest.spyOn(service, 'fetchSessions').mockImplementation(async (...args) => {
      await gate;
      return fetchSessions(...args);
    });
  }
  const added = jest.spyOn(service, 'addMessage').mockImplementation(() => undefined);

  let bridge: HostBridge | null = null;
  const startBridge = () => {

    Object.defineProperty(document, 'referrer', { configurable: true, value: HOST + '/embed' });
    bridge = createHostBridge({ servicesManager });
  };

  let mounted: { container: HTMLDivElement; root: ReturnType<typeof createRoot> } | null = null;
  const unmount = async () => {
    if (!mounted) return;
    const m = mounted;
    mounted = null;
    visible = false;
    await act(async () => m.root.unmount());
  };
  const mount = async (wait = true) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { container, root };
    visible = true;
    await act(async () => {
      root.render(<AssistantChatPanel servicesManager={servicesManager} typeOutReplies={false} />);
    });
    if (wait) await flush();
  };

  if (options.bridgeFirst !== false) startBridge();
  cleanup.push(async () => {
    release();
    await unmount();
    bridge?.destroy();
    delete (document as any).referrer;
  });

  const command = async (commandValue: unknown) => {
    const event = new MessageEvent('message', {
      origin: HOST,
      data: { source: 'hartren-host', version: 1, command: commandValue },
    });
    Object.defineProperty(event, 'source', { value: parent });
    await act(async () => {
      window.dispatchEvent(event);
    });
  };
  const box = () => mounted!.container.querySelector('.composer textarea') as HTMLTextAreaElement;
  const type = async (text: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const events = () => parent.postMessage.mock.calls.map((call: any[]) => call[0].event);

  return {
    service, servicesManager, assistantStateService, added, reporting,
    mount, unmount, command, box, type, events, release, startBridge, restartBridge: () => { bridge?.destroy(); startBridge(); },
  };
}

describe('Host bridge commands and the real Assistant chat panel', () => {
  it('opens a closed panel and inserts the queued text after the panel mounts and loads', async () => {
    const t = setup({ holdSessions: true });
    await t.command({ type: 'panel.open', panelId: 'assistant' });
    await t.command({ type: 'composer.insert', text: '<b>plain text</b> lung finding' });
    expect(t.servicesManager.services.assistantStateService.requestChatPanel).toHaveBeenCalledWith(true);
    expect(t.servicesManager.services.panelService.activatePanel).toHaveBeenCalledWith(ASSISTANT_PANEL_ID, true);

    await t.mount(false);
    expect(t.box()?.value ?? '').toBe('');
    expect(t.added).not.toHaveBeenCalled();

    await act(async () => { t.release(); });
    await flush();
    expect(t.box().value).toBe('<b>plain text</b> lung finding');
    expect(t.added).not.toHaveBeenCalled();
  });

  it('inserts into an already mounted panel even if it mounted before the bridge', async () => {
    const t = setup({ bridgeFirst: false });
    await t.mount();
    t.startBridge();
    const setOwner = jest.spyOn(t.service, 'getClientId');
    await t.command({ type: 'composer.insert', text: 'inserted' });
    expect(t.box().value).toBe('inserted');
    expect(setOwner).toHaveBeenCalled();
  });

  it('keeps unsent user text and ignores insertions into a signed report', async () => {
    const t = setup();
    await t.mount();
    await t.type('my own draft');
    await t.command({ type: 'composer.insert', text: 'replacement', submit: true });
    expect(t.box().value).toBe('my own draft');
    expect(t.added).not.toHaveBeenCalled();

    await t.type('');
    t.reporting.status = 'signed';
    await t.command({ type: 'composer.insert', text: 'locked', submit: true });
    expect(t.box().value).toBe('');
    expect(t.added).not.toHaveBeenCalled();
  });

  it('reports a reply only when the Assistant turn actually finishes', async () => {
    const t = setup();
    await t.mount();
    await t.command({ type: 'composer.insert', text: 'send this', submit: true });
    expect(t.added).toHaveBeenCalledWith('send this');
    expect(t.events()).toContainEqual({ type: 'assistant.submitted', textLength: 9 });
    expect(t.events()).not.toContainEqual({ type: 'assistant.replied' });

    await act(async () => {
      t.assistantStateService.publishTurnEnded({
        result: 'Recorded the finding.', toolCalls: 0, failed: false,
        hadExecutionError: false, forOpenChat: true,
      });
    });
    expect(t.events().filter((e: any) => e.type === 'assistant.replied')).toHaveLength(1);
  });

  it('discards a closed panel insertion when the bridge tears down', async () => {
    const t = setup();
    await t.command({ type: 'composer.insert', text: 'discard me', submit: true });
    await t.command({ type: 'bridge.teardown' });
    await t.mount();
    expect(t.box().value).toBe('');
    expect(t.added).not.toHaveBeenCalled();
  });
});

describe('Host bridge and real Assistant service clearing', () => {
  it('discards a closed panel insertion on local clearChatTranscripts()', async () => {
    const t = setup();
    await t.command({ type: 'composer.insert', text: 'previous account', submit: true });
    t.service.clearChatTranscripts();
    await t.mount();
    expect(t.box().value).toBe('');
    expect(t.added).not.toHaveBeenCalled();
  });

  it.each(['signed-out', 'tenant-changed'])('discards a loading panel insertion when auth status becomes %s', async status => {
    const w = window as any;
    let notify: (status: string) => void = () => {};
    w.hartrenViewerAuth = {
      getStatus: () => 'signed-in',
      subscribe: (fn: (status: string) => void) => { notify = fn; return () => {}; },
    };
    try {
      const t = setup({ holdSessions: true });
      await t.command({ type: 'composer.insert', text: 'previous account', submit: true });
      await t.mount(false);
      await act(async () => { notify(status); });
      await act(async () => { t.release(); });
      await flush();
      expect(t.box().value).toBe('');
      expect(t.added).not.toHaveBeenCalled();
    } finally {
      delete w.hartrenViewerAuth;
    }
  });

  it('discards a loading panel insertion when the bridge is destroyed', async () => {
    const t = setup({ holdSessions: true });
    await t.command({ type: 'composer.insert', text: 'discard me', submit: true });
    await t.mount(false);
    t.restartBridge();
    await act(async () => { t.release(); });
    await flush();
    expect(t.box().value).toBe('');
    expect(t.added).not.toHaveBeenCalled();
  });
});

describe('Assistant chat panel when hostBridge is disabled', () => {
  it('does not apply host insertions or emit local bridge events', async () => {
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3');
    (window as any).config.hartren = { hostBridge: { enabled: false, allowedOrigins: [HOST], allowMicControl: true } };
    const t = setup();
    await t.mount();
    await t.command({ type: 'composer.insert', text: 'not allowed', submit: true });
    expect(t.box().value).toBe('');
    expect(t.added).not.toHaveBeenCalled();

    const local = jest.fn();
    window.addEventListener('hartren:host-viewer-event', local);
    try {
      await t.type('typed by user');
      await act(async () => {
        (document.querySelector('.composer button[type="submit"]') as HTMLButtonElement).click();
      });
      expect(t.added).toHaveBeenCalledWith('typed by user');
      expect(local).not.toHaveBeenCalled();
      expect(t.events()).toEqual([]);
    } finally {
      window.removeEventListener('hartren:host-viewer-event', local);
    }
  });
});
