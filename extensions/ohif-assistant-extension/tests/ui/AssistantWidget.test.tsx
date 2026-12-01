/**
 * The one Assistant widget in the viewer: the logo shows and toggles the chat's state, the
 * state is remembered per browser, Esc closes, the logo, mic and speaker drag as one, the waiting
 * dot, empty-chat suggestion chips, and the nudge after typing in Report data.
 */
import React from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

jest.mock('@ohif/ui', () => ({
  Icon: (props: any) => <svg data-icon={props.name} />,
  Button: ({ children, ...rest }: any) => <button type="button" {...rest}>{children}</button>,
}), { virtual: true });

import Assistant, { CHAT_OPEN_KEY } from '../../src/ui/Assistant/Assistant';
import * as widget from '../../src/ui/AssistantWidget/assistantWidget';
import { AssistantWelcome } from '../../src/ui/AssistantWidget/AssistantWidgetParts';

if (typeof PointerEvent === 'undefined') {
  (global as any).PointerEvent = class PointerEvent extends MouseEvent {
    pointerId: number;
    constructor(type: string, props: PointerEventInit = {}) {
      super(type, props);
      this.pointerId = props.pointerId ?? 0;
    }
  };
}

const EVENTS = {
  AI_RESPONDED: 'ai',
  ASSISTANT_STATE_CHANGED: 'state',
  ASSISTANT_VOICE_STATE_CHANGED: 'voice',
  CHAT_PANEL_VISIBILITY_CHANGED: 'visibility',
  ASSISTANT_WIDGET_VISIBILITY_CHANGED: 'widgetVisibility',
};

const DATA_EVENTS = { SESSION_CHANGED: 'session', ITEMS_CHANGED: 'items', LETTER_CHANGED: 'letter' };
const STATE_EVENTS = { STATE_CHANGED: 'reportingState' };

function setup({ visible = false, compact = false, reportId = 'r1' as string | null, sessionId = 's1' as string | null, status = 'draft', recordingDisabled = false, widgetShown = true, withToolbarButton = false } = {}) {
  window.matchMedia = ((query: string) => ({ matches: compact, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as any;
  const handlers: Record<string, (v: any) => void> = {};
  const agentState = { isMuted: true, micState: 'off', isListening: false };
  const agent = { getState: () => agentState, onMicLevel: () => () => {} };
  let chatVisible = visible;
  let assistantWidgetVisible = widgetShown;
  const assistantStateService = {
    EVENTS,
    subscribe: (event: string, fn: (v: any) => void) => {
      handlers[event] = fn;
      return { unsubscribe: () => {} };
    },
    isChatPanelVisible: () => chatVisible,
    requestChatPanel: jest.fn((open: boolean) => setVisible(open)),
    isAssistantWidgetVisible: () => assistantWidgetVisible,
    setAssistantWidgetVisible: jest.fn((next: boolean) => setWidgetVisible(next)),
  };
  const setVisible = (next: boolean) => {
    chatVisible = next;
    act(() => handlers.visibility?.({ visible: next }));
  };
  const setWidgetVisible = (next: boolean) => {
    assistantWidgetVisible = next;
    act(() => handlers.widgetVisibility?.({ visible: next }));
  };
  const ohifAssistantService = {
    isAssistantEnabled: () => true,
    getAgent: () => agent,
    getExistingAgent: () => agent,
    speakGreeting: () => false,
    startListening: jest.fn(() => { agentState.isListening = true; agentState.micState = 'listening'; }),
    stopListening: jest.fn(),
    mute: jest.fn(),
    unMute: jest.fn(),
    setAssistantEnabled: jest.fn(),
    destroy: jest.fn(),
  };
  let currentReport = reportId;
  let currentStatus = status;
  const dataHandlers: Record<string, () => void> = {};
  const reportingDataService = {
    EVENTS: DATA_EVENTS,
    subscribe: (event: string, fn: () => void) => {
      dataHandlers[event] = fn;
      return { unsubscribe: () => delete dataHandlers[event] };
    },
    getReportId: () => currentReport,
    getSession: () => (sessionId ? { sessionId } : null),
  };
  const reportingStateService = {
    EVENTS: STATE_EVENTS,
    subscribe: (event: string, fn: () => void) => {
      dataHandlers[event] = fn;
      return { unsubscribe: () => delete dataHandlers[event] };
    },
    getState: () => ({ status: currentStatus }),
  };
  /** What the data service does for a new report: the id arrives on the first write, with no event. */
  const setReportIdSilently = (next: string) => {
    currentReport = next;
  };
  const fireItemsChanged = () => act(() => dataHandlers[DATA_EVENTS.ITEMS_CHANGED]?.());
  const switchReport = (next: string | null) => {
    currentReport = next;
    act(() => dataHandlers[DATA_EVENTS.SESSION_CHANGED]?.());
  };
  const setStatus = (next: string) => {
    currentStatus = next;
    act(() => dataHandlers[STATE_EVENTS.STATE_CHANGED]?.());
  };
  const commandsManager = {
    runCommand: jest.fn((name: string) => {
      if (name === 'activateAssistant') {
        if (chatVisible) assistantStateService.requestChatPanel(false);
        else setVisible(true);
      }
    }),
  };
  document.body.innerHTML = '<div class="rr-data"><textarea aria-label="Finding"></textarea></div><div class="assistant-chatbot"><textarea aria-label="Chat"></textarea></div>';
  if (withToolbarButton) {
    document.body.insertAdjacentHTML('beforeend', '<span data-cy="Assistant" data-tool="Assistant"><button type="button" aria-label="Assistant">Assistant</button></span>');
  }
  const view = render(
    <Assistant
      servicesManager={{ services: { assistantStateService, ohifAssistantService, reportingDataService, reportingStateService } }}
      commandsManager={commandsManager}
      nudgeIdleMs={20}
      nudgeTimeoutMs={200}
      recordingDisabled={recordingDisabled}
    />,
    { container: document.body.appendChild(document.createElement('div')) },
  );
  const logo = () => screen.getByRole('button', { name: 'Assistant' });
  const widgetEl = () => document.querySelector('#floating-assistant') as HTMLElement;
  return { ...view, handlers, dataHandlers, setReportIdSilently, fireItemsChanged, switchReport, setStatus, setVisible, setWidgetVisible, assistantStateService, ohifAssistantService, commandsManager, logo, widgetEl, agentState };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const flush = () => act(() => wait(5));
const typeIn = (el: Element, inputType = 'insertText') => fireEvent.input(el, { inputType, data: 'x' });

beforeEach(() => {
  localStorage.clear();
  widget.resetWidgetMemoryForTests();
  localStorage.setItem(widget.STORAGE_KEYS.welcomed, '1');
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('one Assistant widget in the viewer', () => {
  it('the logo shows the chat panel state and its tooltip says what a click does', () => {
    const { logo, setVisible } = setup({ visible: true });
    expect(logo().getAttribute('aria-expanded')).toBe('true');
    expect(logo().getAttribute('title')).toBe('Hide Assistant');
    setVisible(false);
    expect(logo().getAttribute('aria-expanded')).toBe('false');
    expect(logo().getAttribute('title')).toBe('Open Assistant');
  });

  it('a click on the logo toggles the chat and remembers the choice', async () => {
    const { logo, commandsManager } = setup({ visible: true });
    await flush();
    fireEvent.click(logo());
    expect(commandsManager.runCommand).toHaveBeenCalledWith('activateAssistant');
    expect(logo().getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem(CHAT_OPEN_KEY)).toBe('0');
    fireEvent.click(logo());
    expect(localStorage.getItem(CHAT_OPEN_KEY)).toBe('1');
  });

  it('a stored closed state closes the chat the layout opened on load', async () => {
    localStorage.setItem(CHAT_OPEN_KEY, '0');
    const { assistantStateService, logo } = setup({ visible: true });
    await flush();
    expect(assistantStateService.requestChatPanel).toHaveBeenCalledWith(false);
    expect(logo().getAttribute('aria-expanded')).toBe('false');
  });

  it('a stored open state opens the chat, even on a phone', async () => {
    localStorage.setItem(CHAT_OPEN_KEY, '1');
    const { commandsManager, logo } = setup({ visible: false, compact: true });
    await flush();
    expect(commandsManager.runCommand).toHaveBeenCalledWith('activateAssistant');
    expect(logo().getAttribute('aria-expanded')).toBe('true');
  });

  it('a new user on a desktop gets the chat open once; on a phone it stays closed', async () => {
    localStorage.clear();
    const first = setup({ visible: false });
    await flush();
    expect(first.logo().getAttribute('aria-expanded')).toBe('true');
    cleanup();
    localStorage.clear();
    widget.resetWidgetMemoryForTests();
    const phone = setup({ visible: false, compact: true });
    await flush();
    expect(phone.commandsManager.runCommand).not.toHaveBeenCalled();
  });

  it('with nothing stored for a returning user, the layout default stands', async () => {
    const { assistantStateService, commandsManager } = setup({ visible: true });
    await flush();
    expect(assistantStateService.requestChatPanel).not.toHaveBeenCalled();
    expect(commandsManager.runCommand).not.toHaveBeenCalled();
  });

  it('Esc closes the chat when focus is in the chat or the widget, not elsewhere', async () => {
    const { logo, assistantStateService } = setup({ visible: true });
    await flush();
    (document.querySelector('[aria-label="Finding"]') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(assistantStateService.requestChatPanel).not.toHaveBeenCalled();
    (document.querySelector('[aria-label="Chat"]') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(assistantStateService.requestChatPanel).toHaveBeenCalledWith(false);
    expect(localStorage.getItem(CHAT_OPEN_KEY)).toBe('0');
    expect(document.activeElement).toBe(logo());
  });

  it('logo, mic and speaker sit in one bordered group that drags as one, from the mic too', () => {
    const { widgetEl, logo, ohifAssistantService, commandsManager } = setup({ visible: true });
    const dock = document.querySelector('.htrn-aw-dock') as HTMLElement;
    const mic = dock.querySelector('.htrn-mic-pill') as HTMLElement;
    expect(dock.contains(logo())).toBe(true);
    expect(dock.querySelector('.htrn-speaker-pill')).not.toBeNull();
    widgetEl().getBoundingClientRect = () => ({ left: 500, top: 400, width: 240, height: 60, right: 740, bottom: 460, x: 500, y: 400, toJSON() {} });
    act(() => {
      mic.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100, pointerId: 1, button: 0 }));
      mic.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 60, clientY: 70, pointerId: 1 }));
      mic.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 70, pointerId: 1 }));
      mic.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(widgetEl().style.left).toBe('460px');
    expect(widgetEl().style.top).toBe('370px');
    expect(JSON.parse(localStorage.getItem('hartren.assistant.widgetPosition') || 'null')).toEqual({ left: 460, top: 370 });
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
    expect(document.querySelector('.htrn-mic-cluster.collapsed')).not.toBeNull();
    expect(commandsManager.runCommand).not.toHaveBeenCalled();
  });

  it('the closed control has no Assistant text label; the logo keeps its accessible name, and a reply while closed puts a dot on it', () => {
    const { handlers, logo, setVisible } = setup({ visible: false });
    expect(document.querySelector('.htrn-aw-label')).toBeNull();
    expect(logo().getAttribute('aria-label')).toBe('Assistant');
    expect(document.querySelector('.htrn-aw-dot')).toBeNull();
    act(() => handlers.ai('Added the finding.'));
    expect(document.querySelector('.htrn-aw-dot')).not.toBeNull();
    setVisible(true);
    expect(document.querySelector('.htrn-aw-dot')).toBeNull();
    expect(document.querySelector('.htrn-aw-label')).toBeNull();
    expect(logo().getAttribute('aria-label')).toBe('Assistant');
  });

  it('the mic has the Dictate tooltip', () => {
    setup();
    expect(document.querySelector('.htrn-mic-pill')!.getAttribute('title')).toMatch(/^Dictate to the Assistant/);
  });

  it('typing by hand in Report data nudges once per report; Generate report runs updateReport', async () => {
    const { commandsManager } = setup({ visible: true });
    const field = document.querySelector('[aria-label="Finding"]')!;
    typeIn(field);
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    await act(() => wait(40));
    expect(screen.getByText('Want me to generate a report or record a finding?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Generate report' }));
    expect(commandsManager.runCommand).toHaveBeenCalledWith('updateReport');
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    typeIn(field);
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
  });

  it('Record a finding starts the mic; paste and the chat box never nudge; no session, no nudge', async () => {
    const first = setup({ visible: true, reportId: 'r2' });
    typeIn(document.querySelector('[aria-label="Finding"]')!, 'insertFromPaste');
    typeIn(document.querySelector('[aria-label="Chat"]')!);
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    fireEvent.click(screen.getByRole('button', { name: 'Record a finding' }));
    expect(first.ohifAssistantService.startListening).toHaveBeenCalled();
    cleanup();
    setup({ visible: true, reportId: null, sessionId: null });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
  });

  it('an ignored nudge times out, and typing on dismisses it', async () => {
    setup({ visible: true, reportId: 'r5' });
    const field = document.querySelector('[aria-label="Finding"]')!;
    typeIn(field);
    await act(() => wait(40));
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
    await act(() => wait(220));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    cleanup();
    setup({ visible: true, reportId: 'r6' });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
  });

  it('a signed report never nudges; signing while the nudge is pending or showing drops it', async () => {
    const signed = setup({ visible: true, reportId: 'r10', status: 'signed' });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    expect(widget.wasNudged('s1|r10')).toBe(false);
    signed.setStatus('draft');
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    signed.setStatus('signed'); // signed before the pause ends
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    cleanup();
    const showing = setup({ visible: true, reportId: 'r11' });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
    showing.setStatus('signed');
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
  });

  it('with recording disabled, Record a finding is disabled and does not start the mic', async () => {
    const { ohifAssistantService } = setup({ visible: true, reportId: 'r12', recordingDisabled: true });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    const record = screen.getByRole('button', { name: 'Record a finding' }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.click(record);
    expect(ohifAssistantService.startListening).not.toHaveBeenCalled();
  });

  it('a report switch while the timer is pending or the nudge shows drops it at once', async () => {
    const view = setup({ visible: true, reportId: 'r13' });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    view.switchReport('r14');
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    expect(widget.wasNudged('s1|r13')).toBe(false);
    expect(widget.wasNudged('s1|r14')).toBe(false);
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
    view.switchReport('r15');
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
  });

  it('unmount while the timer is pending: nothing fires afterwards and the listeners go', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const view = setup({ visible: true, reportId: 'r16' });
      typeIn(document.querySelector('[aria-label="Finding"]')!);
      view.unmount();
      await act(() => wait(40));
      expect(widget.wasNudged('s1|r16')).toBe(false);
      expect(Object.keys(view.dataHandlers)).toEqual([]);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it('Esc from inside a dialog (role=dialog or aria-modal) leaves the chat open', async () => {
    const { assistantStateService } = setup({ visible: true });
    await flush();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = '<button type="button">OK</button>';
    document.querySelector('.assistant-chatbot')!.appendChild(dialog);
    (dialog.querySelector('button') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    dialog.removeAttribute('role');
    dialog.setAttribute('aria-modal', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(assistantStateService.requestChatPanel).not.toHaveBeenCalled();
  });

  it('arrow keys on the move handle move the widget (Shift for bigger steps) and store it', () => {
    const { widgetEl } = setup({ visible: true });
    widgetEl().getBoundingClientRect = () => ({ left: 500, top: 400, width: 240, height: 60, right: 740, bottom: 460, x: 500, y: 400, toJSON() {} });
    const grip = screen.getByRole('button', { name: 'Move Assistant' });
    expect(document.querySelector('.htrn-aw-dock')!.contains(grip)).toBe(true);
    grip.focus();
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    expect(widgetEl().style.left).toBe('510px');
    fireEvent.keyDown(grip, { key: 'ArrowUp', shiftKey: true });
    expect(widgetEl().style.top).toBe('350px');
    expect(JSON.parse(localStorage.getItem('hartren.assistant.widgetPosition') || 'null')).toEqual({ left: 500, top: 350 });
    expect(Object.keys(localStorage).every((key) => key.startsWith(widget.STORAGE_PREFIX))).toBe(true);
  });

  it('a brand-new report: the first typing nudges though its id comes with no event', async () => {
    const view = setup({ visible: true, reportId: null });
    typeIn(document.querySelector('[aria-label="Finding"]')!); // the first write creates the report
    view.setReportIdSilently('rNew1');
    await act(() => wait(40));
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
    expect(widget.wasNudged('s1|rNew1')).toBe(true);
    view.fireItemsChanged(); // a later event that picks up the id is the same report: it stays
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
  });

  it('a brand-new report whose id comes after the pause still nudges; nothing is stored for the blank id', async () => {
    const view = setup({ visible: true, reportId: null });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    await act(() => wait(40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    view.setReportIdSilently('rNew2');
    await act(() => wait(widget.NUDGE_KEY_RETRY_MS + 40));
    expect(screen.getByText(widget.NUDGE_TEXT)).toBeTruthy();
    expect(widget.wasNudged('s1|')).toBe(false);
    expect(widget.wasNudged('s1|rNew2')).toBe(true);
  });

  it('typing in a new report, then opening another report before the id comes: no nudge', async () => {
    const view = setup({ visible: true, reportId: null });
    typeIn(document.querySelector('[aria-label="Finding"]')!);
    view.switchReport('rOther');
    await act(() => wait(widget.NUDGE_KEY_RETRY_MS + 40));
    expect(screen.queryByText(widget.NUDGE_TEXT)).toBeNull();
    expect(widget.wasNudged('s1|rOther')).toBe(false);
  });

  it('the move handle has a hint, says each move politely, and Enter or Space do nothing', () => {
    const { widgetEl, logo, commandsManager, assistantStateService } = setup({ visible: true });
    widgetEl().getBoundingClientRect = () => ({ left: 500, top: 400, width: 240, height: 60, right: 740, bottom: 460, x: 500, y: 400, toJSON() {} });
    const grip = screen.getByRole('button', { name: 'Move Assistant' });
    expect(grip.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(grip.getAttribute('aria-describedby')!)?.textContent).toBe('Use arrow keys to move');
    const live = document.querySelector('.htrn-aw [aria-live="polite"]') as HTMLElement;
    expect(live).not.toBeNull();
    expect(live.textContent).toBe('');
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(live.textContent).toBe('Assistant moved left');
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(live.textContent?.trim()).toBe('Assistant moved left');
    expect(live.textContent).not.toBe('Assistant moved left'); // changed, so it is read again
    const before = { left: widgetEl().style.left, top: widgetEl().style.top };
    for (const key of ['Enter', ' ']) {
      const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      act(() => { grip.dispatchEvent(down); });
      expect(down.defaultPrevented).toBe(true);
    }
    fireEvent.click(grip);
    expect({ left: widgetEl().style.left, top: widgetEl().style.top }).toEqual(before);
    expect(commandsManager.runCommand).not.toHaveBeenCalled();
    expect(assistantStateService.requestChatPanel).not.toHaveBeenCalled();
    expect(logo().getAttribute('aria-expanded')).toBe('true');
  });

  it('the empty-chat chips are action-first and hands the picked phrase over', () => {
    const picked: string[] = [];
    render(<AssistantWelcome onPick={(text) => picked.push(text)} />);
    expect(screen.getByText(widget.WELCOME_GREETING)).toBeTruthy();
    expect(widget.WELCOME_SUGGESTIONS).toEqual([
      '3.3 cm nodule in the right upper lobe',
      'Add image to report',
      'Generate report',
    ]);
    for (const text of widget.WELCOME_SUGGESTIONS) {
      fireEvent.click(screen.getByRole('button', { name: text }));
    }
    expect(picked).toEqual([...widget.WELCOME_SUGGESTIONS]);
  });

  it('first visit is decided once per browser and held for the whole page load', () => {
    localStorage.clear();
    expect(widget.isFirstVisit()).toBe(true);
    expect(widget.isFirstVisit()).toBe(true);
    widget.resetWidgetMemoryForTests();
    expect(widget.isFirstVisit()).toBe(false);
  });

  it('the toolbar Assistant button hides and shows the floating widget, and keeps aria-pressed in step', () => {
    const { widgetEl, setWidgetVisible, unmount } = setup({ withToolbarButton: true });
    expect(widgetEl()).toBeTruthy();
    const toolbarButton = () => document.querySelector('[data-cy="Assistant"] button') as HTMLButtonElement;
    expect(toolbarButton().getAttribute('aria-pressed')).toBe('true');
    expect(toolbarButton().getAttribute('aria-label')).toBe('Assistant');
    setWidgetVisible(false);
    expect(widgetEl()).toBeNull();
    expect(toolbarButton().getAttribute('aria-pressed')).toBe('false');
    setWidgetVisible(true);
    expect(widgetEl()).toBeTruthy();
    expect(toolbarButton().getAttribute('aria-pressed')).toBe('true');
    unmount();
  });

  it('starts hidden when the service says the widget is off', () => {
    const { widgetEl, ohifAssistantService } = setup({ widgetShown: false, withToolbarButton: true });
    expect(widgetEl()).toBeNull();
    expect((document.querySelector('[data-cy="Assistant"] button') as HTMLButtonElement).getAttribute('aria-pressed')).toBe('false');
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
  });

  it('stops listening when the widget is hidden while the mic is on', () => {
    const { widgetEl, setWidgetVisible, ohifAssistantService } = setup();
    const mic = document.querySelector('.htrn-mic-pill') as HTMLElement;
    // Chips mount collapsed, but a mic tap still starts listening.
    act(() => mic.click());
    expect(ohifAssistantService.startListening).toHaveBeenCalled();
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();
    setWidgetVisible(false);
    expect(widgetEl()).toBeNull();
    expect(ohifAssistantService.stopListening).toHaveBeenCalledWith(true);
    setWidgetVisible(true);
    expect(widgetEl()).toBeTruthy();
    expect((document.querySelector('.htrn-mic-pill') as HTMLElement).className).not.toContain('listening');
  });
});
