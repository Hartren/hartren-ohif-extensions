/**
 * The always-visible Assistant control: the 52px mark opens chat; the mic and speaker
 * pills share one size; the speaker is a separate toggle and never changes the mic's look.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

jest.mock('@ohif/ui', () => ({
  Icon: (props: any) => <svg data-icon={props.name} />,
  Button: ({ children, ...rest }: any) => <button type="button" {...rest}>{children}</button>,
}), { virtual: true });

import Assistant from '../../src/ui/Assistant/Assistant';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function setup(agentState: any = { isMuted: true, micState: 'off', isListening: false }, opts: { agent?: any; status?: string } = {}) {
  const handlers: Record<string, (v: any) => void> = {};
  // Every subscriber per event (handlers keeps only the last one).
  const subscribers: Record<string, Array<(v: any) => void>> = {};
  const agent = opts.agent === undefined ? {
    getState: () => agentState,
    isMuted: undefined,
    onMicLevel: (fn: (v: { level: number }) => void) => {
      handlers.micLevel = fn;
      return () => { if (handlers.micLevel === fn) delete handlers.micLevel; };
    },
  } : opts.agent;
  let existing: any = agent;
  const ohifAssistantService = {
    isAssistantEnabled: () => true,
    getAgent: jest.fn(() => agent),
    getExistingAgent: jest.fn(() => existing),
    speakGreeting: () => false,
    startListening: jest.fn(),
    stopListening: jest.fn(),
    mute: jest.fn(() => { if (agentState) agentState.isMuted = true; }),
    unMute: jest.fn(() => { if (agentState) agentState.isMuted = false; }),
    cancelMute: jest.fn(),
    speak: jest.fn(),
    turnOffGreeting: jest.fn(),
    setAssistantEnabled: jest.fn(),
    destroy: jest.fn(() => { existing = null; }),
  };
  const assistantStateService = {
    EVENTS: { AI_RESPONDED: 'ai', ASSISTANT_STATE_CHANGED: 'state', ASSISTANT_VOICE_STATE_CHANGED: 'voice' },
    subscribe: (event: string, fn: (v: any) => void) => {
      handlers[event] = fn;
      (subscribers[event] ||= []).push(fn);
      return { unsubscribe: () => {} };
    },
  };
  const reportingStateService = opts.status === undefined ? undefined : {
    EVENTS: { STATE_CHANGED: 'reportingState' },
    subscribe: () => ({ unsubscribe: () => {} }),
    getState: () => ({ status: opts.status }),
  };
  const commandsManager = { runCommand: jest.fn() };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <Assistant
        servicesManager={{ services: { assistantStateService, ohifAssistantService, ...(reportingStateService ? { reportingStateService } : {}) } }}
        commandsManager={commandsManager}
      />
    );
  });
  const head = container.querySelector('#floating-assistant .assistant-toggle-button') as HTMLElement;
  const mic = container.querySelector('#floating-assistant .htrn-mic-pill') as HTMLElement;
  const speaker = container.querySelector('#floating-assistant .htrn-speaker-pill') as HTMLElement;
  return { container, root, head, mic, speaker, handlers, subscribers, ohifAssistantService, commandsManager, agent };
}

/** The chips mount collapsed. Expand them when a test needs the full labels visible. */
function expandChips(container: HTMLElement) {
  const cluster = container.querySelector('.htrn-mic-cluster');
  if (cluster?.classList.contains('collapsed')) {
    const toggle = container.querySelector('.htrn-chips-toggle') as HTMLElement;
    act(() => toggle.click());
  }
}

describe('assistant controls', () => {
  it('shows a labelled Assistant button that opens chat, not the mic', () => {
    const { head, root, commandsManager, ohifAssistantService } = setup();
    expect(head.tagName).toBe('BUTTON');
    expect(head.getAttribute('aria-label')).toBe('Assistant');
    const svg = head.querySelector('svg.hartren-mark')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 135 135');
    act(() => head.click());
    expect(commandsManager.runCommand).toHaveBeenCalledWith('activateAssistant');
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('shows an always-visible mic pill that starts listening without opening chat', () => {
    const { container, mic, root, commandsManager, ohifAssistantService } = setup();
    expect(mic).toBeTruthy();
    expect(mic.className).toContain('off');
    expect(mic.textContent).toContain('Assistant off');
    expandChips(container);
    act(() => mic.click());
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(1);
    expect(commandsManager.runCommand).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('speaker is off by default, and toggling it does not start or stop the mic', () => {
    const { container, speaker, root, ohifAssistantService } = setup();
    expect(speaker.textContent).toContain('Speaker off');
    expect(speaker.className).not.toContain('on');
    expandChips(container);
    expect(speaker.getAttribute('aria-label')).toBe('Assistant speaker');
    act(() => speaker.click());
    expect(ohifAssistantService.unMute).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
    expect(speaker.textContent).toContain('Speaker on');
    expect(speaker.getAttribute('aria-label')).toBe('Assistant speaker');
    expect(speaker.getAttribute('aria-pressed')).toBe('true');
    act(() => root.unmount());
  });

  it('does not show the speaker as on when there is no agent yet', () => {
    const { container, speaker, root, ohifAssistantService } = setup(undefined, { agent: null });
    ohifAssistantService.unMute.mockImplementation(() => {});
    expect(speaker.textContent).toContain('Speaker off');
    expandChips(container);
    act(() => speaker.click());
    expect(ohifAssistantService.unMute).toHaveBeenCalled();
    expect(speaker.textContent).toContain('Speaker off');
    expect(speaker.className).not.toContain('on');
    act(() => root.unmount());
  });

  it('reads mute and mic state from getState(), not a nonexistent .isMuted or .isListening', () => {
    const { mic, speaker, root } = setup({ isMuted: true, micState: 'listening', isListening: true });
    expect(mic.textContent).toContain('Assistant on');
    expect(mic.className).toContain('listening');
    expect(speaker.textContent).toContain('Speaker off');
    act(() => root.unmount());
  });

  it('toggles the mic once on Enter and once on Space', () => {
    const { container, mic, root, ohifAssistantService } = setup();
    expandChips(container);
    expect(mic.getAttribute('aria-label')).toBe('Assistant mic');
    const key = (el: HTMLElement, k: string) => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      act(() => { el.dispatchEvent(ev); });
    };
    key(mic, 'Enter');
    key(mic, ' ');
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });

  it('toggles the speaker once on Enter and once on Space, with a stable aria-label', () => {
    const { container, speaker, root, ohifAssistantService } = setup();
    expandChips(container);
    const key = (k: string) => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      act(() => { speaker.dispatchEvent(ev); });
    };
    key('Enter');
    key(' ');
    expect(ohifAssistantService.unMute).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.mute).toHaveBeenCalledTimes(1);
    expect(speaker.getAttribute('aria-label')).toBe('Assistant speaker');
    act(() => root.unmount());
  });

  it('shows a level meter on the mic while listening, driven by onMicLevel: compact bars while collapsed', () => {
    const { mic, root, handlers } = setup({ isMuted: true, micState: 'listening', isListening: true });
    const bars = () => mic.querySelectorAll('.htrn-mic-meter span');
    // The controls start collapsed: the 40px mic shows the compact meter (the expanded pill has 5 bars).
    expect(mic.querySelector('.htrn-mic-meter')!.classList.contains('compact')).toBe(true);
    expect(bars()).toHaveLength(3);
    const silent = Array.from(bars()).map((el) => (el as HTMLElement).style.height);
    expect(new Set(silent).size).toBe(1); // flat in silence
    act(() => { handlers.micLevel?.({ level: 0.9 }); });
    const loud = Array.from(bars()).map((el) => (el as HTMLElement).style.height);
    expect(loud.some((h, i) => h !== silent[i])).toBe(true);
    expect(Math.max(...loud.map((h) => parseFloat(h)))).toBeGreaterThan(Math.max(...silent.map((h) => parseFloat(h))));
    act(() => root.unmount());
  });

  it('calls destroy on unmount and on pagehide', () => {
    const { root, ohifAssistantService } = setup();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(ohifAssistantService.destroy).toHaveBeenCalled();
    ohifAssistantService.destroy.mockClear();
    act(() => root.unmount());
    expect(ohifAssistantService.destroy).toHaveBeenCalled();
    ohifAssistantService.destroy.mockClear();
    act(() => { window.dispatchEvent(new Event('beforeunload')); });
    expect(ohifAssistantService.destroy).not.toHaveBeenCalled();
  });

  it('after dictation failed for good, one click starts listening and does not mute', () => {
    const { container, mic, root, ohifAssistantService } = setup({ isMuted: false, micState: 'error', isListening: false });
    expandChips(container);
    act(() => mic.click());
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
    expect(ohifAssistantService.mute).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('a click during a reply with the mic off starts listening', () => {
    const { container, mic, root, ohifAssistantService } = setup({ isMuted: false, micState: 'speaking', isListening: false });
    expandChips(container);
    act(() => mic.click());
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('does not call getAgent (which would recreate) when reading state after pagehide', () => {
    const agentState: any = { isMuted: true, micState: 'off', isListening: false };
    const { root, handlers, ohifAssistantService } = setup(agentState);
    ohifAssistantService.getAgent.mockClear();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(ohifAssistantService.destroy).toHaveBeenCalled();
    ohifAssistantService.getExistingAgent = () => null;
    act(() => {
      handlers.state?.();
      handlers.voice?.({ state: { isMuted: true, micState: 'off', isListening: false } });
    });
    expect(ohifAssistantService.getAgent).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('a mid-session mic re-acquire (RECORDING fired again) is a no-op: the mic stays on, nothing restarts or resets', () => {
    const agentState = { isMuted: true, micState: 'listening', isListening: true };
    const { container, mic, root, handlers, subscribers, ohifAssistantService, agent } = setup(agentState);
    act(() => { handlers.micLevel?.({ level: 0.9 }); });
    const before = container.innerHTML;
    const micLevelListener = handlers.micLevel;
    act(() => {
      (subscribers.voice || []).forEach((fn) => fn({ state: { ...agentState } }));
      (subscribers.voice || []).forEach((fn) => fn({ state: { ...agentState } }));
    });
    expect(mic.textContent).toContain('Assistant on');
    expect(container.innerHTML).toBe(before);
    expect(handlers.micLevel).toBe(micLevelListener);
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
    expect(agent).toBeTruthy();
    act(() => root.unmount());
  });

  it('removes the mic level listener on unmount so remounts do not pile up', () => {
    const { root, handlers } = setup({ isMuted: true, micState: 'listening', isListening: true });
    expect(typeof handlers.micLevel).toBe('function');
    act(() => root.unmount());
    expect(handlers.micLevel).toBeUndefined();
  });

  it('sets aria-pressed from isListening only, not from speaking', () => {
    const off = setup({ isMuted: false, micState: 'speaking', isListening: false });
    expandChips(off.container);
    expect(off.mic.getAttribute('aria-pressed')).toBe('false');
    act(() => off.root.unmount());

    const on = setup({ isMuted: false, micState: 'listening', isListening: true });
    expandChips(on.container);
    expect(on.mic.getAttribute('aria-pressed')).toBe('true');
    act(() => on.root.unmount());

    const speakingButOn = setup({ isMuted: false, micState: 'speaking', isListening: true });
    expandChips(speakingButOn.container);
    expect(speakingButOn.mic.getAttribute('aria-pressed')).toBe('true');
    act(() => speakingButOn.root.unmount());
  });

  function postViewerHidden(opts: { origin?: string; configOrigins?: any; source?: any; parent?: any; omitConfig?: boolean } = {}) {
    const origin = opts.origin ?? 'https://www.hartren.com';
    const parentWin = opts.parent ?? { name: 'host-parent' };
    const eventSource = opts.source ?? parentWin;
    const prevParent = Object.getOwnPropertyDescriptor(window, 'parent');
    const prevConfig = (window as any).config;
    Object.defineProperty(window, 'parent', { configurable: true, value: parentWin });
    if (opts.omitConfig) {
      delete (window as any).config;
    } else {
      (window as any).config = { hartrenAuthHostOrigins: opts.configOrigins ?? [origin] };
    }
    const event = new MessageEvent('message', { data: { type: 'hartren:viewer-hidden' }, origin });
    Object.defineProperty(event, 'source', { value: eventSource });
    Object.defineProperty(event, 'origin', { value: origin });
    act(() => { window.dispatchEvent(event); });
    return () => {
      if (prevParent) Object.defineProperty(window, 'parent', prevParent);
      else delete (window as any).parent;
      (window as any).config = prevConfig;
    };
  }

  it('destroys the agent when the host posts hartren:viewer-hidden from an allowed origin', () => {
    const { ohifAssistantService, root } = setup();
    const restore = postViewerHidden();
    expect(ohifAssistantService.destroy).toHaveBeenCalled();
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
    expect(ohifAssistantService.getAgent).not.toHaveBeenCalled();
    expect(ohifAssistantService.getExistingAgent()).toBeNull();
    restore();
    act(() => root.unmount());
  });

  it('ignores a viewer-hidden message from a disallowed origin', () => {
    const { ohifAssistantService, root } = setup();
    const restore = postViewerHidden({
      origin: 'https://evil.example',
      configOrigins: ['https://www.hartren.com'],
    });
    expect(ohifAssistantService.destroy).not.toHaveBeenCalled();
    expect(ohifAssistantService.getExistingAgent()).not.toBeNull();
    restore();
    act(() => root.unmount());
  });

  it('ignores a viewer-hidden message when the origin config is missing', () => {
    const { ohifAssistantService, root } = setup();
    const restore = postViewerHidden({ omitConfig: true });
    expect(ohifAssistantService.destroy).not.toHaveBeenCalled();
    expect(ohifAssistantService.getExistingAgent()).not.toBeNull();
    restore();
    act(() => root.unmount());
  });

  it('ignores a viewer-hidden message whose source is not the parent window', () => {
    const { ohifAssistantService, root } = setup();
    const restore = postViewerHidden({ source: { name: 'not-the-parent' } });
    expect(ohifAssistantService.destroy).not.toHaveBeenCalled();
    expect(ohifAssistantService.getExistingAgent()).not.toBeNull();
    restore();
    act(() => root.unmount());
  });

  it('drags the widget with pointer capture and does not open chat on a move', () => {
    // jsdom 29 has no PointerEvent; the production path uses the browser one.
    if (typeof PointerEvent === 'undefined') {
      global.PointerEvent = class PointerEvent extends MouseEvent {
        pointerId: number;
        constructor(type: string, props: PointerEventInit = {}) {
          super(type, props);
          this.pointerId = props.pointerId ?? 0;
        }
      } as typeof PointerEvent;
    }

    const { head, container, commandsManager, root } = setup();
    act(() => {
      head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 200, pointerId: 1, button: 0 }));
      head.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 180, clientY: 260, pointerId: 1 }));
      head.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 180, clientY: 260, pointerId: 1 }));
      head.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const widget = container.querySelector('#floating-assistant') as HTMLElement;
    expect(widget.style.left).not.toBe('');
    expect(widget.style.top).not.toBe('');
    expect(commandsManager.runCommand).not.toHaveBeenCalled();
    const stored = JSON.parse(localStorage.getItem('hartren.assistant.widgetPosition') || 'null');
    expect(stored).toEqual({ left: Number.parseFloat(widget.style.left), top: Number.parseFloat(widget.style.top) });
    act(() => root.unmount());
  });

  it('mounts the chips collapsed on every load, and a leftover storage key is ignored', () => {
    localStorage.setItem('hartren.assistant.chipsCollapsed', '0');
    const first = setup();
    const cluster = first.container.querySelector('.htrn-mic-cluster')!;
    expect(cluster.className).toContain('collapsed');
    expect(first.mic.getAttribute('aria-label')).toBe('Assistant mic');
    expect(first.mic.getAttribute('aria-pressed')).toBe('false');
    expect(first.speaker.getAttribute('aria-label')).toBe('Assistant speaker');
    expect(first.speaker.getAttribute('aria-pressed')).toBe('false');
    const show = first.container.querySelector('.htrn-chips-toggle') as HTMLElement;
    expect(show.getAttribute('aria-label')).toBe('Show Assistant controls');
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('hartren.assistant.chipsCollapsed')).toBe('0');
    act(() => show.click());
    expect(cluster.className).not.toContain('collapsed');
    act(() => first.root.unmount());

    const second = setup();
    expect(second.container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');
    act(() => second.root.unmount());
    localStorage.removeItem('hartren.assistant.chipsCollapsed');
  });

  it('toggles the mic and speaker while collapsed, and neither tap expands the controls', () => {
    const agentState = { isMuted: true, micState: 'off', isListening: false };
    const { container, mic, speaker, ohifAssistantService, root } = setup(agentState);
    expect(container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');
    expect(mic.getAttribute('aria-label')).toBe('Assistant mic');
    expect(mic.getAttribute('aria-pressed')).toBe('false');
    expect(speaker.getAttribute('aria-label')).toBe('Assistant speaker');
    expect(speaker.getAttribute('aria-pressed')).toBe('false');

    act(() => mic.click());
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(1);
    expect(mic.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');

    agentState.isListening = true;
    agentState.micState = 'listening';
    act(() => mic.click());
    expect(ohifAssistantService.stopListening).toHaveBeenCalled();
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');

    act(() => speaker.click());
    expect(ohifAssistantService.unMute).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.startListening).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.stopListening).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');
    act(() => root.unmount());
  });

  it('a signed report cannot start the mic, including while the chips are collapsed', () => {
    const agentState = { isMuted: true, micState: 'off', isListening: false };
    const { container, mic, ohifAssistantService, root } = setup(agentState, { status: 'signed' });
    expect(container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');
    expect((mic as HTMLButtonElement).disabled).toBe(true);
    act(() => mic.click());
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
    expect(agentState.isListening).toBe(false);
    expect(container.querySelector('.htrn-mic-cluster')!.className).toContain('collapsed');

    expandChips(container);
    expect((mic as HTMLButtonElement).disabled).toBe(true);
    act(() => mic.click());
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
    act(() => root.unmount());

    const listening = setup(
      { isMuted: true, micState: 'listening', isListening: true },
      { status: 'signed' },
    );
    expect((listening.mic as HTMLButtonElement).disabled).toBe(false);
    act(() => listening.mic.click());
    expect(listening.ohifAssistantService.stopListening).toHaveBeenCalled();
    expect(listening.ohifAssistantService.startListening).not.toHaveBeenCalled();
    act(() => listening.root.unmount());
  });

  it('clamps a saved off-screen position to the viewport', () => {
    localStorage.setItem('hartren.assistant.widgetPosition', JSON.stringify({ left: 20000, top: -400 }));
    const { container, root } = setup();
    const widget = container.querySelector('#floating-assistant') as HTMLElement;
    const left = Number.parseFloat(widget.style.left);
    const top = Number.parseFloat(widget.style.top);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left).toBeLessThanOrEqual(Math.max(8, window.innerWidth - 8));
    expect(top).toBeGreaterThanOrEqual(8);
    act(() => root.unmount());
    localStorage.removeItem('hartren.assistant.widgetPosition');
  });

  it('re-clamps a saved position using the measured widget size', () => {
    const innerW = 1366;
    const prevW = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    const prevH = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerW });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
    localStorage.setItem('hartren.assistant.widgetPosition', JSON.stringify({ left: 1800, top: 10 }));
    const proto = HTMLElement.prototype.getBoundingClientRect;
    const spy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.id === 'floating-assistant') {
        return { width: 280, height: 52, top: 10, left: 0, right: 280, bottom: 62, x: 0, y: 10, toJSON() { } } as DOMRect;
      }
      return proto.call(this);
    });
    const { container, root } = setup();
    const widget = container.querySelector('#floating-assistant') as HTMLElement;
    const left = Number.parseFloat(widget.style.left);
    expect(left).toBe(innerW - 280 - 8);
    expect(left).toBeLessThan(innerW - 8);

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    act(() => { window.dispatchEvent(new Event('resize')); });
    const resized = Number.parseFloat(widget.style.left);
    expect(resized).toBe(800 - 280 - 8);

    act(() => root.unmount());
    spy.mockRestore();
    if (prevW) Object.defineProperty(window, 'innerWidth', prevW);
    else delete (window as any).innerWidth;
    if (prevH) Object.defineProperty(window, 'innerHeight', prevH);
    else delete (window as any).innerHeight;
    localStorage.removeItem('hartren.assistant.widgetPosition');
  });
});
