/**
 * The mic can start dictation before any panel opened a session. While the session is opening,
 * the mic already looks like it is listening, so a second tap or hiding the widget must cancel
 * that start and recognition must never begin afterwards.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

jest.mock('@ohif/ui', () => ({
  Icon: (props: any) => <svg data-icon={props.name} />,
  Button: ({ children, ...rest }: any) => <button type="button" {...rest}>{children}</button>,
}), { virtual: true });

import Assistant from '../../src/ui/Assistant/Assistant';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import { created, control } from '../__mocks__/assistant';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENTS = {
  AI_RESPONDED: 'ai',
  ASSISTANT_STATE_CHANGED: 'state',
  ASSISTANT_VOICE_STATE_CHANGED: 'voice',
  ASSISTANT_WIDGET_VISIBILITY_CHANGED: 'widgetVisibility',
};

describe('Assistant mic while the session is still opening', () => {
  let handlers: Record<string, Array<(v: any) => void>>;
  let widgetVisible: boolean;
  let assistantStateService: any;
  let gate: Promise<void> | null;
  let release: () => void;
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let svc: any;

  beforeEach(() => {
    created.length = 0;
    control.throwOnCreate = false;
    sessionStorage.clear();
    localStorage.clear();
    sessionStorage.setItem('_radt', 't');
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.1');
    (window as any).config = { hartrenApiUrl: 'https://api.example/api' };
    gate = null;
    release = () => {};
    (global as any).fetch = jest.fn(async (url: string, init: any = {}) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/sessions') && init.method === 'GET') {
        if (gate) await gate;
        return { ok: true, json: async () => [] };
      }
      if (u.pathname.endsWith('/sessions') && init.method === 'POST') {
        return { ok: true, json: async () => ({ sessionId: 'new-1', reportId: 'r-new-1' }) };
      }
      return { ok: true, json: async () => ({ messages: [] }) };
    });
    handlers = {};
    widgetVisible = true;
    assistantStateService = {
      EVENTS,
      subscribe: (event: string, fn: (v: any) => void) => {
        (handlers[event] ||= []).push(fn);
        return { unsubscribe: () => {} };
      },
      isAssistantWidgetVisible: () => widgetVisible,
      publishActiveSessionChanged: jest.fn(),
      publishUserMessage: jest.fn(),
      publishAssistantChanged: jest.fn(),
      setAssistantState: jest.fn((state: any) => {
        (handlers[EVENTS.ASSISTANT_STATE_CHANGED] || []).forEach(fn => fn(state));
      }),
    };
    const servicesManager = { services: { assistantStateService } } as any;
    svc = new OHIFAssistantService({ servicesManager, commandsManager: {} });
    servicesManager.services.ohifAssistantService = svc;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    act(() => {
      root.render(<Assistant servicesManager={servicesManager} commandsManager={{ runCommand: jest.fn() }} />);
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const mic = () => container.querySelector('.htrn-mic-pill') as HTMLElement;
  const clickMic = () => act(() => mic().click());
  const holdSessionOpen = () => {
    gate = new Promise<void>(resolve => { release = resolve; });
  };
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0));
  };
  const releaseSession = async () => {
    release();
    gate = null;
    await act(async () => { await settle(); });
  };
  const hideWidget = () => {
    widgetVisible = false;
    act(() => (handlers[EVENTS.ASSISTANT_WIDGET_VISIBILITY_CHANGED] || []).forEach(fn => fn({ visible: false })));
  };
  const agent = () => created[created.length - 1];

  it('starts listening once the session opens when the mic is tapped once', async () => {
    holdSessionOpen();
    clickMic();
    expect(svc.isListeningPending()).toBe(true);
    expect(mic().className).toContain('listening');
    await releaseSession();
    expect(svc.isListeningPending()).toBe(false);
    expect(agent().getState().isListening).toBe(true);
    expect(mic().className).toContain('listening');
  });

  it('a second mic tap while the session is opening cancels the start', async () => {
    holdSessionOpen();
    clickMic();
    expect(svc.isListeningPending()).toBe(true);
    const stop = jest.spyOn(svc, 'stopListening');

    clickMic();
    expect(stop).toHaveBeenCalledWith(true);
    expect(svc.isListeningPending()).toBe(false);
    expect(mic().className).not.toContain('listening');

    await releaseSession();
    expect(svc.getSessionId()).toBe('new-1');
    expect(agent().getState().isListening).toBe(false);
    expect(agent().transportGeneration).toBe(0);
    expect(mic().className).not.toContain('listening');

    // The next tap starts normally, on the session that is now open.
    clickMic();
    await act(async () => { await settle(); });
    expect(agent().getState().isListening).toBe(true);
  });

  it('hiding the widget while the session is opening cancels the start', async () => {
    holdSessionOpen();
    clickMic();
    expect(svc.isListeningPending()).toBe(true);
    const stop = jest.spyOn(svc, 'stopListening');

    hideWidget();
    expect(container.querySelector('#floating-assistant')).toBeNull();
    expect(stop).toHaveBeenCalledWith(true);
    expect(svc.isListeningPending()).toBe(false);

    await releaseSession();
    expect(agent().getState().isListening).toBe(false);
    expect(agent().transportGeneration).toBe(0);
  });

  it('unmounting the widget while the session is opening does not start recognition afterwards', async () => {
    holdSessionOpen();
    clickMic();
    expect(svc.isListeningPending()).toBe(true);
    const started = agent();

    act(() => root.unmount());
    root = createRoot(container); // afterEach unmounts this fresh, empty root
    expect(svc.isListeningPending()).toBe(false);

    await releaseSession();
    expect(started.getState().isListening).toBe(false);
    expect(started.transportGeneration).toBe(0);
  });
});
