/**
 * The viewer chat's text box on the shared Assistant chat: Enter sends, Shift+Enter and IME Enter do
 * not, and the buttons sit on a row under the text box. Synthetic data only.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { fireEvent } from '@testing-library/react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantChatPanel from '../../src/ui/AssistantChatPanel/AssistantChatPanel';
import { isSendKey } from '../../src/utils/composerAutoGrow';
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

describe('viewer chat text box', () => {
  it('Enter sends the text and clears the box', async () => {
    const { container, root, service } = await mountChat();
    const added = jest.spyOn(service, 'addMessage');
    await type(container, 'liver normal');
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => {
      box(container).dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(added).toHaveBeenCalledWith('liver normal');
    expect(box(container).value).toBe('');
    await act(async () => root.unmount());
  });

  it('Shift+Enter and an IME-confirming Enter do not send', async () => {
    const { container, root, service } = await mountChat();
    const added = jest.spyOn(service, 'addMessage');
    await type(container, '肝臓');
    const shift = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      box(container).dispatchEvent(shift);
    });
    expect(shift.defaultPrevented).toBe(false);
    await act(async () => {
      fireEvent.keyDown(box(container), { key: 'Enter', keyCode: 229, which: 229 });
    });
    expect(added).not.toHaveBeenCalled();
    expect(box(container).value).toBe('肝臓');
    await act(async () => root.unmount());
  });

  it('isSendKey: Enter only, not Shift+Enter or an IME Enter', () => {
    expect(isSendKey({ key: 'Enter' })).toBe(true);
    expect(isSendKey({ key: 'Enter', shiftKey: true })).toBe(false);
    expect(isSendKey({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false);
    expect(isSendKey({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(false);
    expect(isSendKey({ key: 'a' })).toBe(false);
  });

  it('the text box comes first; Upload audio and Send are on a row under it', async () => {
    const { container, root } = await mountChat();
    const form = container.querySelector('form.composer') as HTMLFormElement;
    expect(form.firstElementChild?.tagName).toBe('TEXTAREA');
    const row = form.querySelector('.composer-actions') as HTMLElement;
    expect(row.textContent).toContain('Upload audio');
    expect(row.textContent).toContain('Send');
    await act(async () => root.unmount());
  });

  it('unsent text is kept when the chat closes and shows again when it reopens', async () => {
    const first = await mountChat();
    await type(first.container, 'not sent yet');
    const services = { ohifAssistantService: first.service, assistantStateService: first.bus };
    await act(async () => first.root.unmount());
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<AssistantChatPanel servicesManager={{ services }} typeOutReplies={false} />);
    });
    expect(box(container).value).toBe('not sent yet');
    await act(async () => root.unmount());
  });
});
