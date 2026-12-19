/**
 * Typed-out (simulated stream) Assistant replies: a reply that arrives while the previous one is
 * still typing must get its own bubble with its own text. The assistant client is the synthetic
 * mock: these tests never open a microphone or call the speech service.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
import { created, control } from '../__mocks__/assistant';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const STREAM_MS = 5;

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
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    TURN_ENDED: 'event::AssistantStateService:turnended',
    USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
    ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
    ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
    STATE_CHANGED: 'event::AssistantStateService:stateChanged',
  };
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
  };
}

function setUrl(search: string) {
  window.history.replaceState(null, '', `/viewer${search}`);
}

beforeEach(() => {
  created.length = 0;
  control.throwOnCreate = false;
  control.omitRecognition = false;
  sessionStorage.clear();
  localStorage.clear();
  setUrl('?StudyInstanceUIDs=1.2.3');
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

async function mountChat() {
  const assistantStateService = stateBus();
  const servicesManager = {
    services: {
      assistantStateService,
      viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
    },
  };
  const ohifAssistantService = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  (servicesManager.services as any).ohifAssistantService = ohifAssistantService;

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <AssistantChatPanel servicesManager={servicesManager} typeOutStepMs={STREAM_MS} />
    );
  });

  const ready = async () => {
    for (let i = 0; i < 20; i++) {
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
      });
      if (container.querySelector('.htrn-aw-welcome') && container.querySelector('button[type="submit"]')) {
        return;
      }
    }
    throw new Error(`chat did not settle: ${container.textContent}`);
  };
  await ready();
  return { container, root, agent: created[0] as any, service: ohifAssistantService };
}



const R1 =
  'Recorded contrast-enhanced chest CT technique and lung findings, including a mass with no other consolidation, pleural effusion, or bulky adenopathy and more words to be long.';
const R2 = 'Recorded patent airways.';
const R3 = 'Recorded small calcified granuloma at the right apex.';
const wait = (ms: number) =>
  act(async () => {
    await new Promise(r => setTimeout(r, ms));
  });
const botBubbles = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('.log .ai, .log .err')).map(n => n.textContent ?? '');
const order = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('.log .me, .log .ai, .log .err')).map(n =>
    n.className === 'me' ? `U:${n.textContent}` : `B:${n.textContent}`
  );

describe('typed-out replies that overlap', () => {
  it('a reply that arrives while the previous one is still typing keeps its own text', async () => {
    const { container, root, agent, service } = await mountChat();
    const state = (service as any)._assistantStateService;
    await act(async () => {
      agent.emitResult({ result: R1 });
      state.publishUserMessage('airways patent', 2);
    });
    // The user's line arrived while the first reply was typing: the reply is shown in full first,
    // so the new line is never typed over.
    expect(botBubbles(container)[0]).toBe(R1);
    expect(order(container)).toEqual([`B:${R1}`, 'U:airways patent']);
    await act(async () => {
      agent.emitResult({ result: R1 });
    });
    await wait(STREAM_MS * 10);
    expect(botBubbles(container)[1].length).toBeLessThan(R1.length);
    await act(async () => {
      agent.emitResult({ result: R2 });
    });
    // The reply still typing is shown in full straight away, and never written into the new bubble.
    expect(botBubbles(container)[1]).toBe(R1);
    for (let i = 0; i < 6; i++) {
      await wait(STREAM_MS * 4);
      const now = botBubbles(container);
      expect(now[1]).toBe(R1);
      expect(R2.startsWith(now[2] ?? '')).toBe(true);
    }
    await wait(STREAM_MS * (R1.length + 20));
    expect(botBubbles(container)).toEqual([R1, R1, R2]);
    expect(order(container)).toEqual([`B:${R1}`, 'U:airways patent', `B:${R1}`, `B:${R2}`]);
    await act(async () => root.unmount());
  });

  it('three replies back to back each keep their own text, in order', async () => {
    const { container, root, agent } = await mountChat();
    await act(async () => {
      agent.emitResult({ result: R1 });
    });
    await wait(STREAM_MS * 10);
    await act(async () => {
      agent.emitResult({ result: R2 });
    });
    await wait(STREAM_MS * 3);
    await act(async () => {
      agent.emitResult({ result: R3 });
    });
    await wait(STREAM_MS * (R3.length + 20));
    expect(botBubbles(container)).toEqual([R1, R2, R3]);
    await act(async () => root.unmount());
  });

  it('control: a reply that arrives after the previous one finished typing', async () => {
    const { container, root, agent, service } = await mountChat();
    const state = (service as any)._assistantStateService;
    await act(async () => {
      agent.emitResult({ result: R1 });
      state.publishUserMessage('airways patent', 2);
    });
    await wait(STREAM_MS * (R1.length + 20));
    await act(async () => {
      agent.emitResult({ result: R2 });
    });
    await wait(STREAM_MS * 60);
    expect(botBubbles(container)).toEqual([R1, R2]);
    await act(async () => root.unmount());
  });
});
