/**
 * A turn blocked by the AI service's safety filter (error code ContentFiltered) shows the
 * safety-filter message in the chat, not the generic failure line.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService, {
  ASSISTANT_TURN_FAILED,
  ASSISTANT_CONTENT_FILTERED,
} from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
import { created } from '../__mocks__/assistant';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function stateBus() {
  const listeners = new Map<string, Set<(value: any) => void>>();
  const EVENTS = {
    AI_RESPONDED: 'event::AssistantStateService:airesponded',
    TURN_ENDED: 'event::AssistantStateService:turnended',
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
    USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
  };
  const ended: any[] = [];
  return {
    ended,
    EVENTS,
    subscribe(event: string, fn: (value: any) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { unsubscribe: () => listeners.get(event)!.delete(fn) };
    },
    publishAiMessage: (m: string) => listeners.get(EVENTS.AI_RESPONDED)?.forEach(fn => fn(m)),
    publishTurnEnded: (t: any) => {
      ended.push(t);
      listeners.get(EVENTS.TURN_ENDED)?.forEach(fn => fn(t));
    },
    publishUserMessage: (m: string) => listeners.get(EVENTS.USER_MESSAGE)?.forEach(fn => fn(m)),
    setAssistantState: () => undefined,
  };
}

beforeEach(() => {
  created.length = 0;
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

async function mountChat() {
  const bus = stateBus();
  const servicesManager: any = {
    services: {
      assistantStateService: bus,
      viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
    },
  };
  const service = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  servicesManager.services.ohifAssistantService = service;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AssistantChatPanel servicesManager={servicesManager} typeOutReplies={false} />);
  });
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    if (container.querySelector('.composer textarea')) break;
  }
  return { container, root, agent: created[0] as any, bus };
}

const lines = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('.log .me, .log .ai, .log .err')).map(n => n.className + ':' + n.textContent);

async function send(c: HTMLElement, text: string) {
  const area = c.querySelector('.composer textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    (c.querySelector('button[type="submit"]') as HTMLButtonElement).click();
  });
}

describe('Assistant chat: a request blocked by the safety filter', () => {
  it('shows the safety-filter message once and ends the wait', async () => {
    const { container, root, agent, bus } = await mountChat();
    await send(container, 'first question');
    await act(async () => agent.emitResult({ result: '', toolCalls: 0, failed: true, errorCode: 'ContentFiltered' }));
    expect(bus.ended.at(-1)).toEqual(expect.objectContaining({ failed: true, errorCode: 'ContentFiltered' }));
    const shown = lines(container);
    expect(shown).toContain('ai:' + ASSISTANT_CONTENT_FILTERED);
    expect(container.textContent).not.toContain(ASSISTANT_TURN_FAILED);
    expect(shown.filter(l => l.includes('safety filter'))).toHaveLength(1);
    expect(container.textContent).not.toContain('Thinking');
    // The composer takes input again.
    expect((container.querySelector('.composer textarea') as HTMLTextAreaElement).disabled).toBe(false);
    await act(async () => root.unmount());
  });

  it('keeps the generic failure line for other error codes', async () => {
    const { container, root, agent } = await mountChat();
    await send(container, 'second question');
    await act(async () => agent.emitResult({ result: '', toolCalls: 0, failed: true, errorCode: 'ChatCompletionFailed' }));
    expect(lines(container)).toContain('err:' + ASSISTANT_TURN_FAILED);
    expect(container.textContent).not.toContain(ASSISTANT_CONTENT_FILTERED);
    await act(async () => root.unmount());
  });

  it('the service publishes the safety-filter message for a ContentFiltered turn', () => {
    const bus = stateBus();
    const servicesManager: any = { services: { assistantStateService: bus } };
    const service = new OHIFAssistantService({ servicesManager, commandsManager: {} });
    const agent = service.getAgent() as any;
    const published: string[] = [];
    bus.subscribe(bus.EVENTS.AI_RESPONDED, (m: string) => published.push(m));
    agent.emitResult({ result: '', toolCalls: 0, failed: true, errorCode: 'ContentFiltered' });
    agent.emitResult({ result: '', toolCalls: 0, failed: true });
    expect(published).toEqual([ASSISTANT_CONTENT_FILTERED, ASSISTANT_TURN_FAILED]);
  });
});
