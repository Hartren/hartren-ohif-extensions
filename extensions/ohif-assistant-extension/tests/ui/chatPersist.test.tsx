/**
 * Reported Nov 11 2026: paste text in the Assistant chat, close the chat, Generate, open the
 * chat again: the text was gone and the chat said "No messages yet". Closing the chat unmounts the
 * panel, so the conversation and the unsent text must outlive the panel for the same study and
 * session, and must not follow the user to another study.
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

const input = (container: HTMLElement) =>
  container.querySelector('.composer textarea') as HTMLTextAreaElement;

async function typeInto(container: HTMLElement, text: string) {
  const area = input(container);
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const userBubbles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.log .me')).map(node => node.textContent ?? '');
const botText = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.log .ai, .log .err')).map(node => node.textContent ?? '').join(' ');

async function send(container: HTMLElement, text: string) {
  await typeInto(container, text);
  await act(async () => {
    (container.querySelector('button[type="submit"]') as HTMLElement)
      .click();
  });
  // botDelay (1000 ms in the panel) before the message goes to the agent.
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 1100));
  });
}

/** What Generate does to the Assistant: openReporting -> ensureSession (no chat calls). */
async function generate(service: OHIFAssistantService) {
  await act(async () => {
    await service.ensureSession();
  });
}

async function reply(text: string) {
  await act(async () => {
    created[created.length - 1].emitResult({ result: text });
    // the panel streams bot text at 30 ms a character
    await new Promise(resolve => setTimeout(resolve, 30 * text.length + 200));
  });
}

describe('Assistant chat keeps its text across close, Generate and reopen', () => {
  jest.setTimeout(20000);

  it('keeps a sent message and its reply after close + Generate + reopen', async () => {
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    expect(first.container.textContent).toContain("Hi, I'm your Assistant");

    await send(first.container, 'MRI brain: 1.2 cm enhancing lesion, left frontal lobe');
    await reply('Added it.');
    expect(userBubbles(first.container)).toEqual(['MRI brain: 1.2 cm enhancing lesion, left frontal lobe']);
    await first.close();

    await generate(service);

    const again = await openChat(servicesManager);
    expect(again.container.textContent).not.toContain("Hi, I'm your Assistant");
    expect(userBubbles(again.container)).toEqual(['MRI brain: 1.2 cm enhancing lesion, left frontal lobe']);
    expect(botText(again.container)).toContain('Added it.');
    await again.close();
  });

  it('keeps pasted text that was not sent after close + Generate + reopen, and clears it once sent', async () => {
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    await typeInto(first.container, 'Findings pasted from the dictation, not sent yet');
    await first.close();

    await generate(service);

    const again = await openChat(servicesManager);
    expect(input(again.container).value).toBe('Findings pasted from the dictation, not sent yet');

    await send(again.container, input(again.container).value);
    await again.close();
    const third = await openChat(servicesManager);
    expect(input(third.container).value).toBe('');
    expect(userBubbles(third.container)).toEqual(['Findings pasted from the dictation, not sent yet']);
    await third.close();
  });

  it('keeps the conversation on close and reopen without Generate', async () => {
    const { servicesManager } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'compare with the prior');
    await first.close();
    const again = await openChat(servicesManager);
    expect(userBubbles(again.container)).toEqual(['compare with the prior']);
    await again.close();
  });

  it('shows a reply that arrived while the chat was closed', async () => {
    const { servicesManager } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'measure the lesion');
    await first.close();
    await act(async () => {
      created[created.length - 1].emitResult({ result: 'It measures 12 mm.' });
    });
    const again = await openChat(servicesManager);
    expect(userBubbles(again.container)).toEqual(['measure the lesion']);
    expect(botText(again.container)).toContain('It measures 12 mm.');
    await again.close();
  });

  it('keeps messages added after a loaded history (not only the history from page load)', async () => {
    serverHistory['s-old'] = [
      { role: 'user', content: 'earlier question' },
      { role: 'assistant', content: 'earlier answer' },
    ];
    (global as any).fetch.mockImplementation(async (url: string, init: any = {}) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/sessions/load')) {
        const { sessionId } = JSON.parse(init.body);
        return { ok: true, json: async () => ({ messages: serverHistory[sessionId] ?? [] }) };
      }
      if (path.endsWith('/sessions')) {
        return {
          ok: true,
          json: async () => [{ clientId: '1.2.840.mri', sessionId: 's-old', createdAt: '2026-11-11T00:00:00Z' }],
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    const { servicesManager } = makeServices();
    const first = await openChat(servicesManager);
    expect(userBubbles(first.container)).toEqual(['earlier question']);
    await send(first.container, 'new question');
    await first.close();
    const again = await openChat(servicesManager);
    expect(userBubbles(again.container)).toEqual(['earlier question', 'new question']);
    await again.close();
  });

  it('does not show the previous study\'s messages or draft in another study', async () => {
    const { servicesManager } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'study one finding');
    await typeInto(first.container, 'study one draft');
    await first.close();

    setUrl('?StudyInstanceUIDs=9.9.9.ct');
    const other = await openChat(servicesManager);
    expect(userBubbles(other.container)).toEqual([]);
    expect(other.container.textContent).toContain("Hi, I'm your Assistant");
    expect(input(other.container).value).toBe('');
    await other.close();
  });

  it('Generate with the chat left open does not clear it', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'left open');
    await typeInto(chat.container, 'still typing');
    await generate(service);
    await settle(3);
    expect(userBubbles(chat.container)).toEqual(['left open']);
    expect(input(chat.container).value).toBe('still typing');
    await chat.close();
  });
});

/** Live setInterval timers (the panel types a reply out with one). */
function trackIntervals() {
  const live = new Set<any>();
  const realSet = global.setInterval;
  const realClear = global.clearInterval;
  const setSpy = jest.spyOn(global, 'setInterval').mockImplementation(((fn: any, ms?: number, ...args: any[]) => {
    const id = realSet(fn, ms, ...args);
    live.add(id);
    return id;
  }) as any);
  const clearSpy = jest.spyOn(global, 'clearInterval').mockImplementation(((id: any) => {
    live.delete(id);
    return realClear(id);
  }) as any);
  return {
    live,
    restore: () => {
      setSpy.mockRestore();
      clearSpy.mockRestore();
    },
  };
}

const transcriptKeys = (service: OHIFAssistantService) =>
  Array.from(((service as any)._chatTranscripts as Map<string, unknown>).keys());

describe('Assistant chat: review fixes', () => {
  jest.setTimeout(20000);

  it('closing while a reply is still typing out keeps the full reply, not the part typed so far', async () => {
    const full = 'There is no evidence of acute infarct or hemorrhage in the left frontal lobe.';
    const intervals = trackIntervals();
    try {
      const { servicesManager } = makeServices();
      const first = await openChat(servicesManager);
      await send(first.container, 'any acute findings?');
      await act(async () => {
        created[created.length - 1].emitResult({ result: full });
        // 30 ms a character: a few characters are on screen, most are not yet.
        await new Promise(resolve => setTimeout(resolve, 200));
      });
      const shown = botText(first.container);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown).not.toContain(full);
      await first.close();
      // The typing stops with the chat: nothing is typed into the closed chat afterwards.
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 300));
      });

      const again = await openChat(servicesManager);
      expect(userBubbles(again.container)).toEqual(['any acute findings?']);
      const restored = Array.from(again.container.querySelectorAll('.log .ai, .log .err')).map(n => n.textContent);
      expect(restored).toEqual([full]);
      await again.close();
    } finally {
      intervals.restore();
    }
  });

  it('a late reply to the previous study never shows in the next study, which keeps its own history (PHI)', async () => {
    serverSessions['9.9.9.ct'] = [{ clientId: '9.9.9.ct', sessionId: 's-ct', createdAt: '2026-11-11T00:00:00Z' }];
    serverHistory['s-ct'] = [
      { role: 'user', content: 'ct question' },
      { role: 'assistant', content: 'ct answer' },
    ];
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'mri question');
    await first.close();
    const mriAgent = created[created.length - 1];

    // Study B opened, Generate runs before study A's answer arrives.
    setUrl('?StudyInstanceUIDs=9.9.9.ct');
    await generate(service);
    expect(service.getSessionId()).toBe('s-ct');
    await act(async () => {
      mriAgent.emitResult({ result: 'MRI ANSWER for the previous patient' });
    });
    expect(transcriptKeys(service).every(key => key.startsWith('9.9.9.ct|'))).toBe(true);

    const other = await openChat(servicesManager);
    expect(other.container.textContent).not.toContain('MRI ANSWER');
    expect(userBubbles(other.container)).toEqual(['ct question']);
    expect(botText(other.container)).toContain('ct answer');
    await other.close();
  });

  it('a late reply to the previous study is not shown in the next study while the chat is open', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'mri question');
    const mriAgent = created[created.length - 1];
    setUrl('?StudyInstanceUIDs=9.9.9.ct');
    await generate(service);
    await settle(3);
    await act(async () => {
      mriAgent.emitResult({ result: 'MRI ANSWER for the previous patient' });
      await new Promise(resolve => setTimeout(resolve, 1500));
    });
    expect(chat.container.textContent).not.toContain('MRI ANSWER');
    await chat.close();
    const again = await openChat(servicesManager);
    expect(again.container.textContent).not.toContain('MRI ANSWER');
    await again.close();
  });

  it('text kept before a session existed moves to that session once; another session of the study does not get it', async () => {
    const { service } = makeServices();
    expect(service.getSessionId()).toBeNull();
    service.saveChatDraft('typed before the session existed');
    await act(async () => {
      await service.createAndStartNewSession();
    });
    const first = service.getSessionId();
    expect(service.getChatTranscript()?.draft).toBe('typed before the session existed');
    expect(transcriptKeys(service)).toEqual([`1.2.840.mri|${first}`]);

    await act(async () => {
      await service.createAndStartNewSession();
    });
    expect(service.getSessionId()).not.toBe(first);
    expect(service.getChatTranscript()).toBeNull();

    await act(async () => {
      await service.selectSession(first as string, null);
    });
    expect(service.getChatTranscript()?.draft).toBe('typed before the session existed');
  });

  it('a reply to another session of the same study does not show in the session on screen', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'question in the first session');
    const firstSession = service.getSessionId();
    await act(async () => {
      await service.createAndStartNewSession();
    });
    await settle(3);
    expect(service.getSessionId()).not.toBe(firstSession);
    await act(async () => {
      created[created.length - 1].emitResult({ result: 'answer for the first session' });
      await new Promise(resolve => setTimeout(resolve, 1200));
    });
    expect(chat.container.textContent).not.toContain('answer for the first session');
    await chat.close();
  });

  it('keeps only the study on screen, and clears every saved chat on sign-out', async () => {
    let listener: ((status: string) => void) | null = null;
    (window as any).hartrenViewerAuth = {
      getStatus: () => 'signed-in',
      subscribe: (fn: (status: string) => void) => {
        listener = fn;
        return () => undefined;
      },
    };
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'mri finding');
    await typeInto(first.container, 'mri draft');
    await first.close();
    expect(transcriptKeys(service).length).toBe(1);

    setUrl('?StudyInstanceUIDs=9.9.9.ct');
    const other = await openChat(servicesManager);
    await typeInto(other.container, 'ct draft');
    await other.close();
    expect(transcriptKeys(service).length).toBeGreaterThan(0);
    expect(transcriptKeys(service).every(key => key.startsWith('9.9.9.ct|'))).toBe(true);

    // A token refresh (same status) keeps it; signing out drops it.
    act(() => listener!('signed-in'));
    expect(service.getChatTranscript()?.draft).toBe('ct draft');
    act(() => listener!('signed-out'));
    expect(transcriptKeys(service)).toEqual([]);
    const after = await openChat(servicesManager);
    expect(input(after.container).value).toBe('');
    expect(after.container.textContent).not.toContain('ct draft');
    await after.close();
  });

  it('reopening picks up messages the session gained elsewhere while the chat was closed', async () => {
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'question in the chat');
    await reply('answer in the chat');
    await first.close();

    const session = service.getSessionId() as string;
    serverHistory[session] = [
      { role: 'user', content: 'question in the chat' },
      { role: 'assistant', content: 'answer in the chat' },
      { role: 'user', content: 'asked from the standalone report editor' },
      { role: 'assistant', content: 'answered there' },
    ];
    const again = await openChat(servicesManager);
    await settle(5);
    expect(userBubbles(again.container)).toEqual(['question in the chat', 'asked from the standalone report editor']);
    expect(botText(again.container)).toContain('answered there');
    await again.close();
  });

  it('a reply arriving as the chat opens shows once, and once again after the next reopen', async () => {
    const { servicesManager } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'measure it');
    await first.close();
    const agent = created[created.length - 1];

    // Delivered after the panel rendered its restored bubbles but before it started listening.
    let delivered = false;
    const DeliverDuringOpen = () => {
      if (!delivered) {
        delivered = true;
        agent.emitResult({ result: 'It measures 9 mm.' });
      }
      return null;
    };
    const opening = await openChat(servicesManager, <DeliverDuringOpen />);
    const count = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('.log .ai, .log .err')).filter(n => n.textContent === 'It measures 9 mm.').length;
    expect(count(opening.container)).toBe(1);
    await opening.close();

    const again = await openChat(servicesManager);
    expect(count(again.container)).toBe(1);
    expect(userBubbles(again.container)).toEqual(['measure it']);
    await again.close();
  });
});
