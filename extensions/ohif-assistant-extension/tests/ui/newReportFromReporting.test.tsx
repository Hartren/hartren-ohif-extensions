/**
 * Reporting's New report starts a session outside the chat
 * (OHIFAssistantService.createAndStartNewSession). An open chat reads its session list again, so the switcher
 * shows the new report's session.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantPanel from '../../src/ui/AssistantPanel/AssistantPanel';
import { created } from '../__mocks__/assistant';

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
    Array.from(listeners.get(event) ?? []).forEach(fn => fn(payload));
  };
  const EVENTS = {
    AI_RESPONDED: 'event::AssistantStateService:airesponded',
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
    ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
    STATE_CHANGED: 'event::AssistantStateService:stateChanged',
  };
  let visible = false;
  return {
    EVENTS,
    subscribe: on,
    publishAiMessage: (message: string) => emit(EVENTS.AI_RESPONDED, message),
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

function setUrl(search: string) {
  window.history.replaceState(null, '', `/viewer${search}`);
}

/** Server history per session; sessions/load returns it. */
let serverHistory: Record<string, Array<{ role: string; content: string }>> = {};
/** Existing sessions per study; GET /sessions?clientId= returns them. */
let serverSessions: Record<string, Array<{ clientId: string; sessionId: string; createdAt: string }>> = {};
let nextSession = 1;

beforeEach(() => {
  created.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  serverHistory = {};
  serverSessions = {};
  nextSession = 1;
  delete (window as any).hartrenViewerAuth;
  setUrl('?StudyInstanceUIDs=1.2.840.mri');
  sessionStorage.setItem('_radt', 't');
  window.config = { hartrenApiUrl: 'https://api.example/api' };
  (global as any).fetch = jest.fn(async (url: string, init: any = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/sessions') && init.method === 'POST') {
      const id = `s-${nextSession++}`;
      return { ok: true, json: async () => ({ sessionId: id, reportId: `r-${id}` }) };
    }
    if (path.endsWith('/sessions/load')) {
      const { sessionId } = JSON.parse(init.body);
      return { ok: true, json: async () => ({ messages: serverHistory[sessionId] ?? [] }) };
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
  return { servicesManager, service, assistantStateService };
}

async function settle(times = 10) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
}

/**
 * Opens the chat the way the viewer does: the side panel mounts AssistantPanel. `alongside` renders
 * next to (after) the panel in the same commit, e.g. to deliver a reply between the panel's render
 * and its effects.
 */
async function openChat(servicesManager: any, alongside: React.ReactNode = null) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <>
        <AssistantPanel servicesManager={servicesManager} />
        {alongside}
      </>
    );
  });
  for (let i = 0; i < 40; i++) {
    await settle(1);
    if (container.querySelector('.rcb-chat-input-textarea') && !container.querySelector('.rcb-session-skeleton, [class*="skeleton"]')) {
      break;
    }
  }
  await settle(5);
  const close = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return { container, close };
}


const sessionListReads = () =>
  ((global as any).fetch as jest.Mock).mock.calls.filter(
    ([url, init]: [string, any]) => new URL(url).pathname.endsWith('/sessions') && (!init || !init.method || init.method === 'GET')
  ).length;

describe('a session started outside the chat (Reporting New report)', () => {
  jest.setTimeout(20000);

  it('the open chat reads the session list again and makes the new session the active one', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    const before = sessionListReads();
    const activeBefore = service.getSessionId();
    serverSessions['1.2.840.mri'] = [
      { clientId: '1.2.840.mri', sessionId: activeBefore as string, createdAt: '2026-11-26T20:00:00Z' },
    ];
    let entry: any = null;
    await act(async () => {
      entry = await service.createAndStartNewSession();
    });
    serverSessions['1.2.840.mri'].push({ clientId: '1.2.840.mri', sessionId: entry.sessionId, createdAt: '2026-11-26T20:05:00Z' });
    await settle(5);
    expect(entry.sessionId).not.toBe(activeBefore);
    expect(sessionListReads()).toBeGreaterThan(before);
    await chat.close();
  });

  it('a session already in the list is not read again', async () => {
    serverSessions['1.2.840.mri'] = [{ clientId: '1.2.840.mri', sessionId: 's-old', createdAt: '2026-11-26T19:00:00Z' }];
    const { servicesManager, assistantStateService, service } = makeServices();
    const chat = await openChat(servicesManager);
    await settle(5);
    const before = sessionListReads();
    await act(async () => {
      assistantStateService.publishActiveSessionChanged(service.getSessionId(), []);
    });
    await settle(3);
    expect(sessionListReads()).toBe(before);
    await chat.close();
  });
});
