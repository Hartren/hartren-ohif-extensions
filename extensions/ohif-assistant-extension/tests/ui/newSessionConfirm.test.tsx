/**
 * Chat + New asks before leaving a report with data, and the empty-chat suggestion chips
 * come from window.config.hartren (none by default).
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
      // A new array per response, as a real fetch returns.
      return { ok: true, json: async () => [...(serverSessions[clientId] ?? [])] };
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
    if (container.querySelector('.composer textarea') && !container.querySelector('.rcb-session-skeleton, [class*="skeleton"]')) {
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

describe('chat + New asks before leaving a report with data', () => {
  jest.setTimeout(20000);
  const newBtn = (c: HTMLElement) => c.querySelector('.rcb-session-new-btn') as HTMLButtonElement;
  const dialog = () => document.body.querySelector('[role="dialog"]');
  const dialogButton = (label: string) =>
    Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(b => b.textContent === label) as HTMLButtonElement;
  const posts = () =>
    ((global as any).fetch as jest.Mock).mock.calls.filter(
      ([url, init]: [string, any]) => new URL(url).pathname.endsWith('/sessions') && init?.method === 'POST'
    ).length;

  async function open(reportingDataService?: any) {
    const services = makeServices();
    if (reportingDataService) services.servicesManager.services.reportingDataService = reportingDataService;
    const chat = await openChat(services.servicesManager);
    await settle(5);
    return { ...services, chat };
  }

  it('report with data: + New asks first, Cancel keeps the report and starts nothing', async () => {
    const { chat, service } = await open({ getItems: () => [{ itemType: 'Finding', itemText: 'Small nodule.' }] });
    const before = service.getSessionId();
    const posted = posts();
    await act(async () => newBtn(chat.container).click());
    await settle(3);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Start a new report?');
    expect(posts()).toBe(posted);
    await act(async () => dialogButton('Cancel').click());
    await settle(3);
    expect(dialog()).toBeNull();
    expect(posts()).toBe(posted);
    expect(service.getSessionId()).toBe(before);
    await chat.close();
  });

  it('report with data: confirming Start new report starts the new session', async () => {
    const { chat, service } = await open({ getItems: () => [{ itemType: 'Impression', itemText: 'No acute finding.' }] });
    const before = service.getSessionId();
    await act(async () => newBtn(chat.container).click());
    await settle(3);
    expect(dialog()).not.toBeNull();
    await act(async () => dialogButton('Start new report').click());
    await settle(8);
    expect(dialog()).toBeNull();
    expect(service.getSessionId()).not.toBe(before);
    await chat.close();
  });

  it('empty report, or study metadata only: + New starts a new session without asking', async () => {
    for (const items of [[], [{ itemType: 'ClinicalInfo', itemText: 'Cough' }]]) {
      const { chat, service } = await open({ getItems: () => items });
      const before = service.getSessionId();
      await act(async () => newBtn(chat.container).click());
      await settle(8);
      expect(dialog()).toBeNull();
      expect(service.getSessionId()).not.toBe(before);
      await chat.close();
    }
  });
});

describe('Assistant suggestion chips come from configuration', () => {
  jest.setTimeout(20000);
  const chips = (c: HTMLElement) => Array.from(c.querySelectorAll('.htrn-aw-chip')).map(n => n.textContent);

  async function openWith(hartren?: Record<string, unknown>) {
    if (hartren) (window as any).config = { ...(window as any).config, hartren };
    const { servicesManager } = makeServices();
    const chat = await openChat(servicesManager);
    await settle(5);
    return chat;
  }

  it('no suggestions configured: the chip row is hidden', async () => {
    const chat = await openWith();
    expect(chat.container.querySelector('.htrn-aw-welcome')).not.toBeNull();
    expect(chips(chat.container)).toEqual([]);
    await chat.close();
  });

  it('configured suggestions are shown as chips', async () => {
    const chat = await openWith({ reporting: { suggestions: ['Phrase one', 'Phrase two'] } });
    expect(chips(chat.container)).toEqual(['Phrase one', 'Phrase two']);
    await chat.close();
  });
});
