/**
 * Spoken turns show up as user bubbles in the Assistant chat. The assistant client is the
 * synthetic mock: these tests never open a microphone or call the speech service.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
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
      <AssistantChatPanel servicesManager={servicesManager} typeOutReplies={false} />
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

function userBubbles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.log .me')).map(node => node.textContent ?? '');
}

describe('Assistant chat spoken turns', () => {
  it('shows a spoken final before the reply, and ignores an empty or duplicate event', async () => {
    const { container, root, agent, service } = await mountChat();
    expect(agent.options.threshold).toBe(1000);
    service.startListening();
    const t = Date.now();
    await act(async () => {
      agent.emitRecognition({ transcript: '   ', timestamp: t });
      agent.emitRecognition({ transcript: 'compare the prior study', timestamp: t + 1 });
      agent.emitRecognition({ transcript: 'compare the prior study', timestamp: t + 1 });
    });
    expect(userBubbles(container)).toEqual(['compare the prior study']);
    expect(container.querySelector('.log .ai, .log .err')).toBeNull();

    jest.useFakeTimers();
    try {
      await act(async () => {
        jest.advanceTimersByTime(agent.options.threshold);
        agent.emitResult({ result: 'No change on the prior.' });
      });
    } finally {
      jest.useRealTimers();
    }
    expect(userBubbles(container)).toEqual(['compare the prior study']);
    expect(container.textContent).toContain('No change on the prior.');
    const bubbles = Array.from(container.querySelectorAll('.log .me, .log .ai, .log .err'));
    expect(bubbles[0].className).toBe('me');
    await act(async () => root.unmount());
  });

  it('keeps the mic on across a study switch: the service clears the draft and rebinds, the package drops stale old-study finals, and new speech shows', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const { container, root, agent, service } = await mountChat();
    service.startListening();
    const transport = agent.transportGeneration;
    await act(async () => {
      agent.emitRecognition({ transcript: 'compare the prior study', timestamp: Date.now() });
    });
    expect(userBubbles(container)).toEqual(['compare the prior study']);

    setUrl('?StudyInstanceUIDs=2.2');
    await act(async () => {
      await service.ensureSession();
    });
    expect(agent.getState().isListening).toBe(true);
    expect(agent.transportGeneration).toBe(transport + 1);
    // The other study's bubbles are not shown in this study's chat.
    expect(userBubbles(container)).toEqual([]);
    await act(async () => {
      agent.emitRecognition({ transcript: 'compare the prior study', timestamp: Date.now() }, transport);
    });
    expect(userBubbles(container)).toEqual([]);

    await act(async () => {
      agent.emitRecognition({ transcript: 'describe the lesion', timestamp: 5000 });
    });
    expect(userBubbles(container)).toEqual(['describe the lesion']);
    await act(async () => root.unmount());
  });

  it('still shows one bubble for a typed message', async () => {
    const { container, root, agent } = await mountChat();
    const addMessage = jest.spyOn(agent, 'addMessage');
    const input = container.querySelector('.composer textarea') as HTMLTextAreaElement;
    const send = container.querySelector('button[type="submit"]') as HTMLElement;
    jest.useFakeTimers();
    try {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'compare the prior study');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        send.click();
      });
      expect(userBubbles(container)).toEqual(['compare the prior study']);

      await act(async () => {
        jest.advanceTimersByTime(500);
      });
      expect(addMessage).toHaveBeenCalledTimes(1);
      expect(addMessage).toHaveBeenCalledWith('compare the prior study', true);
      expect(userBubbles(container)).toEqual(['compare the prior study']);
    } finally {
      jest.useRealTimers();
    }
    await act(async () => root.unmount());
  });
});
