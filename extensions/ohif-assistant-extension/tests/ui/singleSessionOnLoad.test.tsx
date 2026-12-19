/**
 * Opening a study for the first time on a desktop-size window starts a report session from two places
 * at once: Reporting docks by itself and calls ensureSession(), and the Assistant chat panel, open on
 * load, starts one from its own mount effect. Both asked the server "does this study have a session?"
 * before either had created one, and both created one, so the study got two sessions and two empty
 * Draft reports. The chat panel now starts its session through ensureSession() too, so the two paths
 * share one attempt.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantPanel from '../../src/ui/AssistantPanel/AssistantPanel';
import { created } from '../__mocks__/assistant';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const STUDY = '1.2.840.mri';
const LATENCY_MS = 30;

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
    Array.from(listeners.get(event) ?? []).forEach(fn => fn(payload));
  };
  const EVENTS = {
    AI_RESPONDED: 'event::AssistantStateService:airesponded',
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    TURN_ENDED: 'event::AssistantStateService:turnended',
    USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
    ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
    ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
    STATE_CHANGED: 'event::AssistantStateService:stateChanged',
  };
  let visible = false;
  return {
    EVENTS,
    subscribe: on,
    publishAiMessage: (message: string) => emit(EVENTS.AI_RESPONDED, message),
    publishTurnEnded: (turn: any) => emit(EVENTS.TURN_ENDED, turn),
    publishUserMessage: (message: string) => emit(EVENTS.USER_MESSAGE, message),
    publishActiveSessionChanged: (sessionId: string | null, messages: Array<{ role: string; content: string }>) =>
      emit(EVENTS.ACTIVE_SESSION_CHANGED, { sessionId, messages }),
    publishSessionHistory: (messages: Array<{ role: string; content: string }>) =>
      emit(EVENTS.SESSION_HISTORY_LOADED, messages),
    setAssistantState: () => undefined,
    publishAssistantChanged: () => undefined,
    isChatPanelVisible: () => visible,
    setChatPanelVisible: (value: boolean) => {
      visible = value;
    },
  };
}

type Entry = { clientId: string; sessionId: string; createdAt: string };
/** Sessions the server holds per study; a POST adds one, as the API does. */
let serverSessions: Record<string, Entry[]> = {};
let nextSession = 1;

const posts = () =>
  (global.fetch as jest.Mock).mock.calls.filter(
    ([url, init]) => String(url).endsWith('/sessions') && init?.method === 'POST'
  ).length;

beforeEach(() => {
  created.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  serverSessions = {};
  nextSession = 1;
  delete (window as any).hartrenViewerAuth;
  window.history.replaceState(null, '', `/viewer?StudyInstanceUIDs=${STUDY}`);
  sessionStorage.setItem('_radt', 't');
  window.config = { hartrenApiUrl: 'https://api.example/api' };
  // Every call answers after LATENCY_MS, so a second caller can ask before the first one's POST returns.
  (global as any).fetch = jest.fn(async (url: string, init: any = {}) => {
    await new Promise(resolve => setTimeout(resolve, LATENCY_MS));
    const path = new URL(url).pathname;
    if (path.endsWith('/sessions') && init.method === 'POST') {
      const { clientId } = JSON.parse(init.body);
      const id = `s-${nextSession++}`;
      (serverSessions[clientId] ??= []).push({ clientId, sessionId: id, createdAt: new Date().toISOString() });
      return { ok: true, json: async () => ({ sessionId: id, reportId: `r-${id}` }) };
    }
    if (path.endsWith('/sessions/load')) {
      return { ok: true, json: async () => ({ messages: [] }) };
    }
    if (path.endsWith('/sessions')) {
      const clientId = new URL(url).searchParams.get('clientId') ?? '';
      return { ok: true, json: async () => serverSessions[clientId] ?? [] };
    }
    return { ok: true, json: async () => ({}) };
  });
});

function makeServices() {
  const assistantStateService = stateBus();
  const servicesManager: any = {
    services: {
      assistantStateService,
      viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
    },
  };
  const service = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  servicesManager.services.ohifAssistantService = service;
  return { servicesManager, service };
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

const mounted: Array<() => Promise<void>> = [];

afterEach(async () => {
  // Also after a failed expectation, so one test cannot leave a panel running for the next.
  while (mounted.length) {
    await mounted.pop()!();
  }
});

/**
 * Mounts the chat panel the way the viewer does, and returns at once, without waiting for its session
 * (a synchronous act, so a wait() or another call can run while the panel is starting).
 */
function mountChat(servicesManager: any) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(<AssistantPanel servicesManager={servicesManager} />);
  });
}

describe('one report session per study on load', () => {
  jest.setTimeout(20000);

  it('chat panel mount and Reporting (ensureSession) together on a first open create one session', async () => {
    const { servicesManager, service } = makeServices();
    // Reporting docks on load and starts its session in the same moment the chat panel mounts and starts its own.
    mountChat(servicesManager);
    await service.ensureSession();
    await wait(10 * LATENCY_MS);

    expect(posts()).toBe(1);
    expect(serverSessions[STUDY]).toHaveLength(1);
    expect(service.getSessionId()).toBe('s-1');
  });

  it('Reporting starting just after the chat panel mounts also creates one session', async () => {
    const { servicesManager, service } = makeServices();
    mountChat(servicesManager);
    await wait(LATENCY_MS - 10); // the chat panel has asked for the sessions and is waiting
    const reporting = service.ensureSession();
    await reporting;
    await wait(10 * LATENCY_MS);

    expect(posts()).toBe(1);
    expect(service.getSessionId()).toBe('s-1');
  });

  it('Reporting first, then the chat panel while Reporting is still starting, create one session', async () => {
    const { servicesManager, service } = makeServices();
    const reporting = service.ensureSession();
    await wait(LATENCY_MS + 5); // Reporting has listed the sessions (none) and is about to create one
    mountChat(servicesManager);
    await act(async () => {
      await reporting;
    });
    await wait(10 * LATENCY_MS);

    expect(posts()).toBe(1);
    expect(service.getSessionId()).toBe('s-1');
  });

  it('two chat panel mounts together (a remount) create one session', async () => {
    const { servicesManager, service } = makeServices();
    mountChat(servicesManager);
    mountChat(servicesManager);
    await wait(10 * LATENCY_MS);

    expect(posts()).toBe(1);
    expect(service.getSessionId()).toBe('s-1');
  });

  it('the chat panel alone creates one session', async () => {
    const { servicesManager, service } = makeServices();
    mountChat(servicesManager);
    await wait(10 * LATENCY_MS);

    expect(posts()).toBe(1);
    expect(service.getSessionId()).toBe('s-1');
  });

  it('a study that already has a session is resumed by both, with no new session', async () => {
    serverSessions[STUDY] = [
      { clientId: STUDY, sessionId: 'old', createdAt: '2026-11-01T00:00:00Z' },
    ];
    const { servicesManager, service } = makeServices();
    mountChat(servicesManager);
    await act(async () => {
      await service.ensureSession();
    });
    await wait(10 * LATENCY_MS);

    expect(posts()).toBe(0);
    expect(service.getSessionId()).toBe('old');
  });

  it('a start that must not resume (the chat panel with saved bubbles) shares the attempt already running', async () => {
    const { service } = makeServices();
    const reporting = service.ensureSession();
    const chat = service.ensureSession({ resumeLatest: false });
    await expect(Promise.all([reporting, chat])).resolves.toEqual([true, true]);

    expect(posts()).toBe(1);
    expect(service.getSessionId()).toBe('s-1');
  });

  it('a start that must not resume leaves an existing session alone and creates one', async () => {
    serverSessions[STUDY] = [{ clientId: STUDY, sessionId: 'old', createdAt: '2026-11-01T00:00:00Z' }];
    const { service } = makeServices();
    await service.ensureSession({ resumeLatest: false });

    expect(service.getSessionId()).toBe('s-1');
    expect(posts()).toBe(1);
  });
});
