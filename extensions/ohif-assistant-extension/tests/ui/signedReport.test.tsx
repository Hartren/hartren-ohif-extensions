import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import Assistant from '../../src/ui/Assistant/Assistant';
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

afterEach(() => {
  jest.restoreAllMocks();
  delete (window as any).config;
  window.history.replaceState({}, '', '/');
});

const MESSAGE = 'This report is signed and cannot be edited.';
const lock = () => screen.getByRole('button', { name: new RegExp(MESSAGE.replace('.', '\\.')) }) as HTMLButtonElement;
const popover = () => screen.queryByTestId('assistant-signed-popover');
const inside = (name: string) => within(popover()!).getByRole('button', { name });

function signedState(initial: string) {
  let status = initial;
  const listeners = new Set<() => void>();
  return {
    service: {
      EVENTS: { STATE_CHANGED: 'changed' },
      getState: () => ({ status }),
      subscribe: (_e: string, fn: () => void) => (listeners.add(fn), { unsubscribe: () => listeners.delete(fn) }),
    },
    set: (next: string) => act(() => {
      status = next;
      listeners.forEach(fn => fn());
    }),
  };
}

describe('signed report in the Assistant bar', () => {
  function makeAssistantHarness(initialStatus: string, initialListening: boolean) {
    let status = initialStatus;
    const listeners = new Set<() => void>();
    const reportingStateService = {
      EVENTS: { STATE_CHANGED: 'STATE_CHANGED' },
      getState: jest.fn(() => ({ status })),
      subscribe: jest.fn((_ev: string, fn: () => void) => {
        listeners.add(fn);
        return { unsubscribe: () => listeners.delete(fn) };
      }),
    };
    const reportingDataService = {
      flushAutosave: jest.fn(async () => {}),
    };
    const assistantStateService = {
      EVENTS: {
        ASSISTANT_STATE_CHANGED: 'ASSISTANT_STATE_CHANGED',
        ASSISTANT_VOICE_STATE_CHANGED: 'ASSISTANT_VOICE_STATE_CHANGED',
        AI_RESPONDED: 'AI_RESPONDED',
        AI_EXECUTING: 'AI_EXECUTING',
        SESSIONS_UPDATED: 'SESSIONS_UPDATED',
      },
      subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })),
      getAssistantState: jest.fn(() => ({ isListening: initialListening, micState: initialListening ? 'listening' : 'paused' })),
      getAssistantVoiceState: jest.fn(() => true),
      getChatOpen: jest.fn(() => false),
      setChatOpen: jest.fn(),
    };
    const ohifAssistantService = {
      getExistingAgent: jest.fn(() => ({
        getState: () => ({ isListening: initialListening, micState: initialListening ? 'listening' : 'paused' }),
      })),
      isAssistantEnabled: jest.fn(() => true),
      setAssistantEnabled: jest.fn(),
      isReportLocked: jest.fn(() => status === 'signed'),
      isListeningPending: jest.fn(() => false),
      startListening: jest.fn(),
      stopListening: jest.fn(),
      speakGreeting: jest.fn(() => false),
      createAndStartNewSession: jest.fn(async () => ({ sessionId: 'new-sess' })),
      getSpeakerOn: jest.fn(() => true),
      mute: jest.fn(),
      unMute: jest.fn(),
      destroy: jest.fn(),
    };
    const servicesManager = {
      services: {
        assistantStateService,
        ohifAssistantService,
        reportingStateService,
        reportingDataService,
      },
    };
    const setStatus = (next: string) => {
      status = next;
      listeners.forEach(fn => fn());
    };
    return { servicesManager, ohifAssistantService, reportingDataService, setStatus };
  }

  const mount = (status = 'signed', listening = false) => {
    const h = makeAssistantHarness(status, listening);
    render(<Assistant servicesManager={h.servicesManager} commandsManager={{}} />);
    return h;
  };

  it('replaces the mic with a lock on signing, stops the mic, and keeps the other controls', () => {
    const h = mount('draft', true);
    expect(screen.getByRole('button', { name: 'Assistant mic' })).toBeTruthy();
    act(() => h.setStatus('signed'));
    expect(h.ohifAssistantService.stopListening).toHaveBeenCalled();
    expect(screen.queryByTestId('assistant-signed-banner')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assistant mic' })).toBeNull();
    expect(lock().className).toContain('htrn-mic-pill');
    expect(lock().title).toContain(MESSAGE);
    fireEvent.click(lock());
    expect(h.ohifAssistantService.startListening).not.toHaveBeenCalled();
    expect(popover()!.textContent).toContain(MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Assistant speaker' }));
    expect(h.ohifAssistantService.unMute.mock.calls.length + h.ohifAssistantService.mute.mock.calls.length).toBe(1);
    expect((screen.getByRole('button', { name: 'Assistant' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('closes with the close control, Escape, and an outside press', () => {
    mount();
    fireEvent.click(lock());
    expect(document.activeElement).toBe(inside('Start new report'));
    fireEvent.click(inside('Close'));
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(lock());
    fireEvent.keyDown(lock(), { key: 'Enter' });
    expect(popover()).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(lock());
    fireEvent.click(lock());
    fireEvent.pointerDown(document.body);
    expect(popover()).toBeNull();
  });

  it('does not drag the bar from the popover', () => {
    mount();
    fireEvent.click(lock());
    const widget = document.getElementById('floating-assistant')!;
    const before = widget.getAttribute('style');
    const target = popover()!.querySelector('p')!;
    const fire = (type: string, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: x, button: 0 });
      act(() => {
        target.dispatchEvent(event);
      });
    };
    fire('pointerdown', 10);
    fire('pointermove', 200);
    fire('pointerup', 200);
    expect(widget.getAttribute('style')).toBe(before);
  });

  it('stays inside a narrow viewport, flips below near the top, and follows moves and resizes', async () => {
    let box = { left: 250, top: 500, width: 100, height: 48 };
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => ({}) }) as DOMRect);
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
    const size = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    size(360);
    mount();
    fireEvent.click(lock());
    expect(popover()!.getAttribute('data-side')).toBe('above');
    expect(popover()!.style.left).toBe('52px');
    expect(popover()!.style.top).toBe('390px');
    box = { ...box, left: 0, top: 20 };
    await act(async () => {
      document.getElementById('floating-assistant')!.style.top = '20px';
    });
    expect(popover()!.getAttribute('data-side')).toBe('below');
    expect(popover()!.style.left).toBe('8px');
    expect(popover()!.style.top).toBe('78px');
    box = { ...box, left: 600 };
    size(1000);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(popover()!.style.left).toBe('500px');
    size(1024);
    const css = fs.readFileSync(path.join(__dirname, '../../src/ui/Assistant/SignedReport.css'), 'utf8');
    expect(css).toMatch(/@media \(max-width: 600px\)[\s\S]*\.htrn-signed-action \{[^}]*width: 100%/);
  });

  it('starts one new report, and restores the mic for an unsigned report', async () => {
    const h = mount();
    let finish: (v: any) => void = () => undefined;
    h.ohifAssistantService.createAndStartNewSession.mockImplementation(() => new Promise(resolve => (finish = resolve)));
    fireEvent.click(lock());
    const start = inside('Start new report');
    await act(async () => {
      start.click();
      start.click();
    });
    expect(h.ohifAssistantService.createAndStartNewSession).toHaveBeenCalledTimes(1);
    expect((inside('Starting…') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish({ sessionId: 'new' }));
    act(() => h.setStatus('draft'));
    expect(popover()).toBeNull();
    expect(screen.getByRole('button', { name: 'Assistant mic' })).toBeTruthy();
    act(() => h.setStatus('signed'));
    expect(popover()).toBeNull();
  });

  it('uses custom labels', () => {
    (window as any).config = { hartren: { labels: { signedBannerText: 'Locked text', startNewReportLabel: 'Begin again' } } };
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Locked text' }));
    expect(popover()!.textContent).toContain('Locked text');
    expect(inside('Begin again')).toBeTruthy();
  });
});

describe('signed report in the Assistant chat', () => {
  jest.setTimeout(20000);
  async function open(items: any[] = []) {
    const s = makeServices();
    const state = signedState('draft');
    s.servicesManager.services.reportingStateService = state.service;
    s.servicesManager.services.reportingDataService = { getItems: () => items };
    render(<AssistantPanel servicesManager={s.servicesManager} />);
    await settle(30);
    return { ...s, state };
  }
  const composer = () => document.querySelector('.composer textarea');

  it('replaces the composer, keeps history, blocks sending, and restores the composer', async () => {
    (window as any).config.hartren = { labels: { signedBannerText: 'Locked text', startNewReportLabel: 'Begin again' } };
    const { assistantStateService, service, state } = await open();
    act(() => assistantStateService.publishUserMessage('Earlier synthetic message'));
    await settle(3);
    state.set('signed');
    expect(composer()).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(document.querySelector('.log')!.textContent).toContain('Earlier synthetic message');
    expect(screen.getByTestId('assistant-signed-notice').textContent).toContain('Locked text');
    const create = jest.spyOn(service, 'createAndStartNewSession');
    await act(async () => {
      const start = screen.getByRole('button', { name: 'Begin again' });
      start.click();
      start.click();
    });
    await settle(10);
    expect(create).toHaveBeenCalledTimes(1);
    state.set('draft');
    await settle(3);
    expect(composer()).toBeTruthy();
    expect(screen.queryByTestId('assistant-signed-notice')).toBeNull();
  });

  it('keeps the confirmation before leaving a report with data', async () => {
    const { service, state } = await open([{ itemType: 'Finding', itemText: 'Small nodule.' }]);
    const create = jest.spyOn(service, 'createAndStartNewSession');
    state.set('signed');
    fireEvent.click(screen.getByRole('button', { name: 'Start new report' }));
    expect(screen.getByRole('dialog').textContent).toContain('Start a new report?');
    expect(create).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start new report' }));
    });
    await settle(10);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
