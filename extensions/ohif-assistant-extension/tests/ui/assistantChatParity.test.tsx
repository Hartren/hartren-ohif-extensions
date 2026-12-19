/**
 * The viewer chat on the shared Assistant chat session: every duplicate-reply rule, end to end
 * through OHIFAssistantService and the synthetic assistant client. No microphone, no speech service.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService, {
  ASSISTANT_TURN_FAILED,
  EXECUTION_ERROR_MESSAGE,
} from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel, { REPLY_PENDING } from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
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

async function mountChat(props: Record<string, unknown> = { typeOutReplies: false }) {
  const assistantStateService = stateBus();
  const servicesManager: any = {
    services: {
      assistantStateService,
      viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
    },
  };
  const service = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  servicesManager.services.ohifAssistantService = service;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AssistantChatPanel servicesManager={servicesManager} {...props} />);
  });
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    if (container.querySelector('.htrn-aw-welcome') && container.querySelector('.composer textarea')) {
      break;
    }
  }
  const agent = created[0] as any;
  return { container, root, agent, service, bus: assistantStateService };
}

const lines = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('.log .me, .log .ai, .log .err')).map(n => n.className + ':' + n.textContent);
const box = (c: HTMLElement) => c.querySelector('.composer textarea') as HTMLTextAreaElement;
const sendButton = (c: HTMLElement) => c.querySelector('button[type="submit"]') as HTMLButtonElement;

async function type(c: HTMLElement, text: string) {
  const area = box(c);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function send(c: HTMLElement, text: string) {
  await type(c, text);
  await act(async () => {
    sendButton(c).click();
  });
}

describe('viewer chat on the shared session: duplicate replies', () => {
  it('a typed message shows once and its reply once', async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'liver normal');
    await act(async () => agent.emitResult({ result: 'Recorded: liver normal.' }));
    expect(lines(container)).toEqual(['me:liver normal', 'ai:Recorded: liver normal.']);
    await act(async () => root.unmount());
  });

  it('a tool-only turn shows "Updated the report." once; an empty turn shows nothing', async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'add a nodule');
    await act(async () => agent.emitResult({ result: '', toolCalls: 2 } as any));
    await send(container, 'thanks');
    await act(async () => agent.emitResult({ result: '' }));
    expect(lines(container)).toEqual(['me:add a nodule', 'ai:Updated the report.', 'me:thanks']);
    await act(async () => root.unmount());
  });

  it('a tool that threw with no reply text shows one failure line', async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'measure it');
    await act(async () => {
      agent.emitError({ message: EXECUTION_ERROR_MESSAGE });
      agent.emitResult({ result: '', toolCalls: 0, failed: false } as any);
    });
    expect(lines(container)).toEqual(['me:measure it', 'err:' + ASSISTANT_TURN_FAILED]);
    await act(async () => root.unmount());
  });

  it('a failed turn is shown once, even after a tool error in the same turn', async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'generate');
    await act(async () => {
      agent.emitError({ message: EXECUTION_ERROR_MESSAGE });
      agent.emitResult({ result: '', failed: true } as any);
    });
    expect(lines(container)).toEqual(['me:generate', 'err:' + ASSISTANT_TURN_FAILED]);
    await send(container, 'again');
    await act(async () => agent.emitResult({ result: '', failed: true } as any));
    expect(lines(container).filter(l => l.startsWith('err:'))).toHaveLength(2);
    await act(async () => root.unmount());
  });

  it('one bubble per spoken turn, and a clearLast resend replaces it', async () => {
    const { container, root, bus } = await mountChat();
    await act(async () => bus.publishUserMessage('no effusion', 1));
    expect(lines(container)).toEqual(['me:no effusion']);
    await act(async () => bus.publishUserMessageRevised('no effusion', 'no effusion or pneumothorax', 2));
    expect(lines(container)).toEqual(['me:no effusion or pneumothorax']);
    await act(async () => bus.publishUserMessage('heart normal', 3));
    await act(async () => bus.publishUserMessage('heart normal', 4));
    expect(lines(container)).toEqual(['me:no effusion or pneumothorax', 'me:heart normal']);
    await act(async () => root.unmount());
  });

  it('a reply to a turn of another study is not shown', async () => {
    const { container, root, agent, service } = await mountChat();
    await send(container, 'question for study A');
    jest.spyOn(service, 'getClientId').mockReturnValue('9.9.9');
    await act(async () => agent.emitResult({ result: 'answer for study A' }));
    expect(container.textContent).not.toContain('answer for study A');
    await act(async () => root.unmount());
  });
});

describe('viewer chat options: typed-out replies and the input lock', () => {
  it('the composer waits for the reply, then takes input again', async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'first');
    expect(box(container).disabled).toBe(true);
    expect(sendButton(container).disabled).toBe(true);
    expect(container.textContent).toContain(REPLY_PENDING);
    await act(async () => agent.emitResult({ result: 'ok' }));
    expect(box(container).disabled).toBe(false);
    expect(container.textContent).not.toContain(REPLY_PENDING);
    await act(async () => root.unmount());
  });

  it("a late reply for the previous study does not unlock the new study's turn", async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'question for study A');
    expect(box(container).disabled).toBe(true);
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=9.9.9');
    await send(container, 'question for study B');
    expect(box(container).disabled).toBe(true);
    // Study A's turn ends late: its reply is not for the chat on screen.
    await act(async () => agent.emitResult({ result: 'answer for study A' }));
    expect(container.textContent).not.toContain('answer for study A');
    expect(box(container).disabled).toBe(true);
    await act(async () => root.unmount());
  });

  it('a turn that will get no reply (the agent was torn down) releases the composer', async () => {
    const { container, root, bus } = await mountChat();
    await send(container, 'first');
    expect(box(container).disabled).toBe(true);
    await act(async () =>
      bus.publishTurnEnded({ result: '', toolCalls: 0, failed: false, hadExecutionError: false, forOpenChat: true, abandoned: true }),
    );
    expect(box(container).disabled).toBe(false);
    expect(lines(container)).toEqual(['me:first']);
    await act(async () => root.unmount());
  });

  it('replies are typed out, and a new line finishes the reply still typing', async () => {
    const { container, root, agent, bus } = await mountChat({ typeOutStepMs: 5 });
    const reply = 'Recorded a 3.3 cm nodule in the right upper lobe.';
    await act(async () => agent.emitResult({ result: reply }));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    const partial = lines(container)[0];
    expect(partial.length).toBeLessThan(('ai:' + reply).length);
    await act(async () => bus.publishUserMessage('and no effusion', 1));
    expect(lines(container)).toEqual(['ai:' + reply, 'me:and no effusion']);
    await act(async () => root.unmount());
  });
});
