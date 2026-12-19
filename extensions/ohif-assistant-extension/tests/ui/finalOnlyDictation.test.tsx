/**
 * Dictation in the chat shows final results only. Interim (partial) results are not shown while
 * the radiologist talks, never become a user bubble, and are never sent. Each final shows exactly
 * once. The assistant client is the synthetic mock: no microphone, no speech service. Synthetic
 * text only.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
import { created, control } from '../__mocks__/assistant';
import { userMessageOf } from '../../src/utils/reviseUserBubble';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function stateBus() {
  // Records any draft a service might still publish, so the tests can assert none is.
  const drafts: string[] = [];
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
    USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
    INTERIM_DRAFT: 'event::AssistantStateService:interimdraft',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    TURN_ENDED: 'event::AssistantStateService:turnended',
    ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
    ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
    STATE_CHANGED: 'event::AssistantStateService:stateChanged',
  };
  return {
    EVENTS,
    subscribe: on,
    publishAiMessage: (message: string) => emit(EVENTS.AI_RESPONDED, message),
    publishTurnEnded: (turn: any) => emit(EVENTS.TURN_ENDED, turn),
    // The same payloads as AssistantStateService: a spoken turn's bubble carries its turn id.
    publishUserMessage: (message: string, turnId?: number) =>
      emit(EVENTS.USER_MESSAGE, typeof turnId === 'number' ? { text: message, turnId } : message),
    publishUserMessageRevised: (previous: string, text: string, turnId?: number) =>
      emit(EVENTS.USER_MESSAGE_REVISED, { previous, text, turnId }),
    publishInterimDraft: (transcript: string) => {
      drafts.push(transcript);
      emit(EVENTS.INTERIM_DRAFT, transcript);
    },
    drafts,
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
  control.userTurns = false;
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
  return { container, root, agent: created[0] as any, service: ohifAssistantService, bus: assistantStateService };
}

function userBubbles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.log .me')).map(node => node.textContent ?? '');
}

function noDraftShown(container: HTMLElement): void {
  expect(container.querySelector('[data-testid="interim-draft"]')).toBeNull();
  expect(container.querySelector('.rcb-interim-draft')).toBeNull();
}

describe('Dictation shows and records final results only', () => {
  it('the service does not subscribe to interim results', async () => {
    const { root, agent, service } = await mountChat();
    service.startListening();
    expect(agent.interimHandlers).toHaveLength(0);
    expect(agent.recognitionHandlers.length).toBeGreaterThan(0);
    await act(async () => root.unmount());
  });

  it('interim results add no draft text, no user bubble, no user message and no send', async () => {
    const { container, root, agent, service, bus } = await mountChat();
    const addMessage = jest.spyOn(agent, 'addMessage');
    const userMessages: string[] = [];
    bus.subscribe(bus.EVENTS.USER_MESSAGE, (m: unknown) => userMessages.push(userMessageOf(m).text));
    service.startListening();
    await act(async () => {
      agent.emitInterim({ transcript: 'small left' });
      agent.emitInterim({ transcript: 'small left pleural' });
      agent.emitInterim({ transcript: 'small left pleural effusion' });
    });
    noDraftShown(container);
    expect(bus.drafts.filter(Boolean)).toEqual([]);
    expect(container.textContent).not.toContain('small left');
    expect(container.textContent).toContain("Hi, I'm your Assistant");
    expect(userBubbles(container)).toEqual([]);
    expect(userMessages).toEqual([]);
    expect(addMessage).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('one final after its interims is exactly one user bubble and one user message', async () => {
    const { container, root, agent, service, bus } = await mountChat();
    const addMessage = jest.spyOn(agent, 'addMessage');
    const userMessages: string[] = [];
    bus.subscribe(bus.EVENTS.USER_MESSAGE, (m: unknown) => userMessages.push(userMessageOf(m).text));
    service.startListening();
    await act(async () => {
      agent.emitInterim({ transcript: 'small left' });
      agent.emitInterim({ transcript: 'small left pleural' });
      agent.emitRecognition({ transcript: 'small left pleural effusion', timestamp: 100 });
      agent.emitInterim({ transcript: 'small left pleural effusion' });
    });
    noDraftShown(container);
    expect(bus.drafts.filter(Boolean)).toEqual([]);
    expect(userBubbles(container)).toEqual(['small left pleural effusion']);
    expect(userMessages).toEqual(['small left pleural effusion']);
    // The client sends the final itself; the chat never sends a dictated line again.
    expect(addMessage).not.toHaveBeenCalled();

    // The same final delivered twice is still one bubble.
    await act(async () => {
      agent.emitRecognition({ transcript: 'small left pleural effusion', timestamp: 100 });
    });
    expect(userBubbles(container)).toEqual(['small left pleural effusion']);
    expect(userMessages).toEqual(['small left pleural effusion']);
    await act(async () => root.unmount());
  });

  it('a study switch keeps the mic on: a late final of the old study is not shown, new speech is', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const { container, root, agent, service } = await mountChat();
    service.startListening();
    const genA = agent.transportGeneration;

    setUrl('?StudyInstanceUIDs=2.2');
    await act(async () => {
      await service.ensureSession();
    });
    expect(agent.getState().isListening).toBe(true);
    expect(agent.transportGeneration).toBe(genA + 1);
    await act(async () => {
      agent.emitInterim({ transcript: 'study two' });
      agent.emitRecognition({ transcript: 'study one finding continued', timestamp: Date.now() }, genA);
    });
    noDraftShown(container);
    expect(userBubbles(container)).toEqual([]);

    await act(async () => {
      agent.emitRecognition({ transcript: 'study two finding', timestamp: Date.now() + 1 });
    });
    expect(userBubbles(container)).toEqual(['study two finding']);
    await act(async () => root.unmount());
  });
});

/**
 * with assistant-js 2.6.0 the chat shows one user bubble per turn sent (onUserTurn), with
 * the exact grouped text, instead of one per final speech piece.
 */
describe('One user bubble per turn sent (onUserTurn)', () => {
  beforeEach(() => {
    control.userTurns = true;
  });

  it('three finals inside the grouping window: one bubble with the joined text', async () => {
    const { container, root, agent, service, bus } = await mountChat();
    const addMessage = jest.spyOn(agent, 'addMessage');
    const userMessages: string[] = [];
    bus.subscribe(bus.EVENTS.USER_MESSAGE, (m: unknown) => userMessages.push(userMessageOf(m).text));
    service.startListening();
    await act(async () => {
      agent.emitRecognition({ transcript: 'three point three centimeter spiculated', timestamp: 100 });
      agent.emitRecognition({ transcript: 'cavitary mass', timestamp: 400 });
      agent.emitRecognition({ transcript: 'right lower lobe', timestamp: 800 });
    });
    expect(userBubbles(container)).toEqual([]);
    const joined = 'three point three centimeter spiculated cavitary mass right lower lobe';
    await act(async () => agent.emitUserTurn({ text: joined }));
    expect(userBubbles(container)).toEqual([joined]);
    expect(userMessages).toEqual([joined]);
    expect(addMessage).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('a dropped turn resent with clearLast replaces its bubble; the next turn is its own', async () => {
    const { container, root, agent, service } = await mountChat();
    service.startListening();
    await act(async () => {
      agent.emitRecognition({ transcript: '3.3 cm nodule', timestamp: 100 });
      agent.emitUserTurn({ text: '3.3 cm nodule' });
    });
    expect(userBubbles(container)).toEqual(['3.3 cm nodule']);
    await act(async () => {
      agent.emitRecognition({ transcript: 'in the right upper lobe', timestamp: 2000 });
      agent.emitUserTurn({ text: '3.3 cm nodule in the right upper lobe', clearLast: true });
    });
    expect(userBubbles(container)).toEqual(['3.3 cm nodule in the right upper lobe']);
    await act(async () => {
      agent.emitRecognition({ transcript: 'no effusion', timestamp: 4000 });
      agent.emitUserTurn({ text: 'no effusion' });
    });
    expect(userBubbles(container)).toEqual(['3.3 cm nodule in the right upper lobe', 'no effusion']);
    await act(async () => root.unmount());
  });

  it('a resend revises its own bubble by turn id, not another bubble with the same words', async () => {
    const { container, root, agent, service, bus } = await mountChat();
    service.startListening();
    await act(async () => {
      agent.emitRecognition({ transcript: 'no effusion', timestamp: 100 });
      agent.emitUserTurn({ text: 'no effusion' });
    });
    // A later bubble that is not this turn's (an older client's final piece).
    await act(async () => bus.publishUserMessage('and no edema'));
    expect(userBubbles(container)).toEqual(['no effusion', 'and no edema']);
    await act(async () => {
      agent.emitRecognition({ transcript: 'or pneumothorax', timestamp: 2000 });
      agent.emitUserTurn({ text: 'no effusion or pneumothorax', clearLast: true });
    });
    expect(userBubbles(container)).toEqual(['no effusion or pneumothorax', 'and no edema']);
    await act(async () => root.unmount());
  });

  it('a typed turn adds no second bubble; a mixed turn shows only its spoken part', async () => {
    const { container, root, agent, service } = await mountChat();
    service.startListening();
    await act(async () => agent.emitUserTurn({ text: 'typed words', spokenText: '' }));
    expect(userBubbles(container)).toEqual([]);
    await act(async () => agent.emitUserTurn({ text: 'typed words spleen normal', spokenText: 'spleen normal', clearLast: true }));
    expect(userBubbles(container)).toEqual(['spleen normal']);
    await act(async () => root.unmount());
  });

  it('no listening period (mic never started here) or another study: the turn is not shown', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const { container, root, agent, service } = await mountChat();
    await act(async () => agent.emitUserTurn({ text: 'not ours' }));
    expect(userBubbles(container)).toEqual([]);
    service.startListening();
    setUrl('?StudyInstanceUIDs=2.2');
    await act(async () => agent.emitUserTurn({ text: 'study one words' }));
    expect(userBubbles(container)).toEqual([]);
    await act(async () => root.unmount());
  });
});
