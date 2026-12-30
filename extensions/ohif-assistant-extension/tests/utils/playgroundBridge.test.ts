import {
  createPlaygroundHostBridge,
  createPlaygroundMicStarter,
  emitPlaygroundViewerEvent,
  investigationalUseDialogConfiguration,
  isPlaygroundMode,
  isPlaygroundStartMicMessage,
  notifyPlaygroundStudyDisplayed,
  parseTutorialHostEnvelope,
  trustedParentOrigin,
  IMAGE_RENDERED_EVENT,
  PLAYGROUND_BRIDGE_CAPABILITIES,
  registerPlaygroundComposer,
  PLAYGROUND_COMPOSER_MAX_LENGTH,
  PLAYGROUND_SPOTLIGHT_ATTR,
  TUTORIAL_BRIDGE_SOURCE_HOST,
  TUTORIAL_BRIDGE_SOURCE_VIEWER,
  TUTORIAL_BRIDGE_VERSION,
} from '../../src/utils/playgroundBridge';

const HOST = 'https://portal.example.org';

function framed(search: string, origins: unknown = [HOST], extra: Record<string, unknown> = {}) {
  const parent = { postMessage: jest.fn() };
  const win: any = {
    parent,
    config: { hartrenAuthHostOrigins: origins },
    location: { search, ancestorOrigins: [HOST] },
    document,
    ...extra,
  };
  return win;
}

function message(win: any, data: unknown, origin = HOST, source: unknown = win.parent) {
  return { data, origin, source } as unknown as MessageEvent;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('isPlaygroundMode', () => {
  it('is true only for playground=1', () => {
    expect(isPlaygroundMode(framed('?playground=1'))).toBe(true);
    expect(isPlaygroundMode(framed('?StudyInstanceUIDs=1&playground=1'))).toBe(true);
    expect(isPlaygroundMode(framed(''))).toBe(false);
    expect(isPlaygroundMode(framed('?playground=0'))).toBe(false);
    expect(isPlaygroundMode(framed('?playground=true'))).toBe(false);
  });
});

describe('investigationalUseDialogConfiguration', () => {
  const configured = { option: 'always' };
  it('never shows the dialog in the Playground', () => {
    expect(investigationalUseDialogConfiguration(configured, framed('?playground=1'))).toEqual({ option: 'never' });
  });
  it('keeps the configured dialog otherwise', () => {
    expect(investigationalUseDialogConfiguration(configured, framed(''))).toBe(configured);
    expect(investigationalUseDialogConfiguration(undefined, framed('?playground=0'))).toBeUndefined();
  });
});

describe('isPlaygroundStartMicMessage', () => {
  const start = { type: 'hartren:playground-start-mic' };

  it('accepts the start request from the parent at a listed origin in the Playground', () => {
    const win = framed('?playground=1');
    expect(isPlaygroundStartMicMessage(message(win, start), win)).toBe(true);
  });

  it('ignores it outside the Playground', () => {
    const win = framed('');
    expect(isPlaygroundStartMicMessage(message(win, start), win)).toBe(false);
  });

  it('ignores other origins, other windows, unlisted configs and other messages', () => {
    const win = framed('?playground=1');
    expect(isPlaygroundStartMicMessage(message(win, start, 'https://evil.example.org'), win)).toBe(false);
    expect(isPlaygroundStartMicMessage(message(win, start, HOST, {}), win)).toBe(false);
    expect(isPlaygroundStartMicMessage(message(win, { type: 'hartren:viewer-hidden' }), win)).toBe(false);
    expect(isPlaygroundStartMicMessage(message(win, 'hartren:playground-start-mic'), win)).toBe(false);
    const none = framed('?playground=1', []);
    expect(isPlaygroundStartMicMessage(message(none, start), none)).toBe(false);
  });
});

describe('createPlaygroundMicStarter', () => {
  const start = { type: 'hartren:playground-start-mic' };

  it('starts listening once, and turns the Assistant on first when it is off', () => {
    const win = framed('?playground=1');
    const service = {
      startListening: jest.fn(),
      isAssistantEnabled: jest.fn(() => false),
      setAssistantEnabled: jest.fn(),
    };
    const onMessage = createPlaygroundMicStarter(service, win);
    onMessage(message(win, start, 'https://evil.example.org'));
    onMessage(message(win, start));
    onMessage(message(win, start));
    expect(service.setAssistantEnabled).toHaveBeenCalledWith(true);
    expect(service.startListening).toHaveBeenCalledTimes(1);
  });

  it('does not start listening when the active report is signed/locked', () => {
    const win = framed('?playground=1');
    const service = {
      startListening: jest.fn(),
      isAssistantEnabled: jest.fn(() => false),
      setAssistantEnabled: jest.fn(),
      isReportLocked: jest.fn(() => true),
    };
    const onMessage = createPlaygroundMicStarter(service, win);
    onMessage(message(win, start));
    expect(service.setAssistantEnabled).not.toHaveBeenCalled();
    expect(service.startListening).not.toHaveBeenCalled();
  });

  it('quietly ignores a denied permission or a rejected start', async () => {
    const win = framed('?playground=1');
    const throwing = { startListening: jest.fn(() => { throw new Error('NotAllowedError'); }) };
    expect(() => createPlaygroundMicStarter(throwing, win)(message(win, start))).not.toThrow();
    const rejecting = { startListening: jest.fn(() => Promise.reject(new Error('NotAllowedError'))) };
    expect(() => createPlaygroundMicStarter(rejecting, win)(message(win, start))).not.toThrow();
    await Promise.resolve();
    expect(rejecting.startListening).toHaveBeenCalledTimes(1);
  });
});

describe('trustedParentOrigin', () => {
  it('uses ancestorOrigins or the referrer, only when listed', () => {
    expect(trustedParentOrigin(framed('?playground=1'))).toBe(HOST);
    const byReferrer = framed('?playground=1', [HOST], { location: { search: '?playground=1' }, document: { referrer: HOST + '/playground' } });
    expect(trustedParentOrigin(byReferrer)).toBe(HOST);
    const other = framed('?playground=1', [HOST], { location: { search: '?playground=1', ancestorOrigins: ['https://evil.example.org'] } });
    expect(trustedParentOrigin(other)).toBeNull();
    const unknown = framed('?playground=1', [HOST], { location: { search: '?playground=1' }, document: { referrer: '' } });
    expect(trustedParentOrigin(unknown)).toBeNull();
  });
});

describe('notifyPlaygroundStudyDisplayed', () => {
  function render() {
    const el = document.createElement('div');
    document.body.appendChild(el);
    el.dispatchEvent(new CustomEvent(IMAGE_RENDERED_EVENT, { detail: {} }));
    el.remove();
  }

  it('posts study-displayed to the trusted parent once, on the first rendered image', () => {
    const win = framed('?playground=1');
    notifyPlaygroundStudyDisplayed(win);
    expect(win.parent.postMessage).not.toHaveBeenCalled();
    render();
    render();
    expect(win.parent.postMessage).toHaveBeenCalledTimes(1);
    expect(win.parent.postMessage).toHaveBeenCalledWith({ type: 'hartren:playground-study-displayed' }, HOST);
  });

  it('does nothing outside the Playground or when the parent origin is not trusted', () => {
    const outside = framed('');
    notifyPlaygroundStudyDisplayed(outside);
    const untrusted = framed('?playground=1', ['https://other.example.org']);
    notifyPlaygroundStudyDisplayed(untrusted);
    render();
    expect(outside.parent.postMessage).not.toHaveBeenCalled();
    expect(untrusted.parent.postMessage).not.toHaveBeenCalled();
  });

  it('stops listening after unsubscribe', () => {
    const win = framed('?playground=1');
    notifyPlaygroundStudyDisplayed(win)();
    render();
    expect(win.parent.postMessage).not.toHaveBeenCalled();
  });
});

describe('createPlaygroundHostBridge (v1 tutorial-agnostic bridge)', () => {
  function createHostWindow(search = '?playground=1&StudyInstanceUIDs=1.2.3.4', origins: unknown = [HOST]) {
    const parent = { postMessage: jest.fn() };
    const listeners = new Map<string, Set<EventListener>>();
    const win: any = {
      parent,
      config: { hartrenAuthHostOrigins: origins },
      location: { search, ancestorOrigins: [HOST] },
      document,
      CustomEvent,
      MutationObserver,
      addEventListener: jest.fn((type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: jest.fn((type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      }),
      dispatchEvent: jest.fn((event: Event) => {
        listeners.get(event.type)?.forEach(fn => fn(event));
        return true;
      }),
      sendMessage(data: unknown, origin = HOST, source: unknown = parent) {
        const evt = { type: 'message', data, origin, source } as unknown as MessageEvent;
        listeners.get('message')?.forEach(fn => fn(evt));
      },
    };
    return win;
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('does nothing outside playground=1 and rejects untrusted origins/sources/versions', () => {
    const nonPlayground = createHostWindow('');
    const noopBridge = createPlaygroundHostBridge({}, nonPlayground);
    expect(nonPlayground.parent.postMessage).not.toHaveBeenCalled();
    noopBridge.destroy();

    const win = createHostWindow();
    const validMsg = { source: TUTORIAL_BRIDGE_SOURCE_HOST, version: TUTORIAL_BRIDGE_VERSION, command: { type: 'bridge.ping' } };
    expect(parseTutorialHostEnvelope(message(win, validMsg, 'https://evil.example.org'), win)).toBeNull();
    expect(parseTutorialHostEnvelope(message(win, validMsg, HOST, {}), win)).toBeNull();
    expect(parseTutorialHostEnvelope(message(win, { ...validMsg, version: 2 }), win)).toBeNull();
    expect(parseTutorialHostEnvelope(message(win, { ...validMsg, source: 'wrong' }), win)).toBeNull();
    expect(parseTutorialHostEnvelope(message(win, validMsg), win)?.command).toEqual({ type: 'bridge.ping' });
  });

  it('responds to bridge.ping with bridge.ready and capabilities, and emits study.displayed with studyInstanceUid', () => {
    const win = createHostWindow('?playground=1&StudyInstanceUIDs=1.2.840.999');
    const bridge = createPlaygroundHostBridge({}, win);

    expect(win.parent.postMessage).toHaveBeenCalledWith(
      {
        source: TUTORIAL_BRIDGE_SOURCE_VIEWER,
        version: TUTORIAL_BRIDGE_VERSION,
        event: {
          type: 'bridge.ready',
          version: TUTORIAL_BRIDGE_VERSION,
          capabilities: [...PLAYGROUND_BRIDGE_CAPABILITIES],
        },
      },
      HOST
    );

    win.parent.postMessage.mockClear();
    document.dispatchEvent(new Event(IMAGE_RENDERED_EVENT));
    expect(win.parent.postMessage).toHaveBeenCalledWith(
      {
        source: TUTORIAL_BRIDGE_SOURCE_VIEWER,
        version: TUTORIAL_BRIDGE_VERSION,
        event: { type: 'study.displayed', studyInstanceUid: '1.2.840.999' },
      },
      HOST
    );

    // Late bridge.ping replays both bridge.ready and study.displayed
    win.parent.postMessage.mockClear();
    win.sendMessage({
      source: TUTORIAL_BRIDGE_SOURCE_HOST,
      version: TUTORIAL_BRIDGE_VERSION,
      command: { type: 'bridge.ping' },
    });
    expect(win.parent.postMessage).toHaveBeenCalledTimes(2);
    expect(win.parent.postMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ event: expect.objectContaining({ type: 'bridge.ready' }) }),
      HOST
    );
    expect(win.parent.postMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ event: { type: 'study.displayed', studyInstanceUid: '1.2.840.999' } }),
      HOST
    );

    bridge.destroy();
  });

  it('renders a pointer-events:none spotlight ring, tracks late mounts via MutationObserver, emits anchor.clicked, and cleans up on bridge.teardown', async () => {
    const win = createHostWindow();
    const bridge = createPlaygroundHostBridge({}, win);
    win.parent.postMessage.mockClear();

    // Target not mounted yet
    win.sendMessage({
      source: TUTORIAL_BRIDGE_SOURCE_HOST,
      version: TUTORIAL_BRIDGE_VERSION,
      command: { type: 'spotlight.set', anchorId: 'reporting-generate' },
    });
    expect(win.parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        event: { type: 'anchor.status', anchorId: 'reporting-generate', found: false },
      }),
      HOST
    );
    expect(document.querySelector(`[${PLAYGROUND_SPOTLIGHT_ATTR}="true"]`)).toBeNull();

    // Late mount triggers MutationObserver
    const btn = document.createElement('button');
    btn.setAttribute('data-tour', 'reporting-generate');
    btn.getBoundingClientRect = () => ({
      top: 100,
      left: 200,
      width: 120,
      height: 40,
      right: 320,
      bottom: 140,
      x: 200,
      y: 100,
      toJSON: () => ({}),
    });
    document.body.appendChild(btn);

    await new Promise(resolve => setTimeout(resolve, 0));

    expect(win.parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        event: { type: 'anchor.status', anchorId: 'reporting-generate', found: true },
      }),
      HOST
    );
    const ring = document.querySelector(`[${PLAYGROUND_SPOTLIGHT_ATTR}="true"]`) as HTMLElement | null;
    expect(ring).not.toBeNull();
    expect(ring?.style.pointerEvents).toBe('none');

    // Clicking the spotlighted element emits anchor.clicked
    win.parent.postMessage.mockClear();
    btn.click();
    expect(win.parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        event: { type: 'anchor.clicked', anchorId: 'reporting-generate' },
      }),
      HOST
    );

    // bridge.teardown removes ring and stops click forwarding
    win.parent.postMessage.mockClear();
    win.sendMessage({
      source: TUTORIAL_BRIDGE_SOURCE_HOST,
      version: TUTORIAL_BRIDGE_VERSION,
      command: { type: 'bridge.teardown' },
    });
    expect(document.querySelector(`[${PLAYGROUND_SPOTLIGHT_ATTR}="true"]`)).toBeNull();
    btn.click();
    expect(win.parent.postMessage).not.toHaveBeenCalled();

    bridge.destroy();
  });

  it('handles composer.insert, tool.select, panel.open, and forwards semantic viewer events', () => {
    const win = createHostWindow();
    const selectTool = jest.fn();
    const openPanel = jest.fn();
    const onComposerInsert = jest.fn((_insertion: { text: string; submit: boolean }): 'applied' => 'applied');
    registerPlaygroundComposer(onComposerInsert, win);

    const bridge = createPlaygroundHostBridge({ handlers: { selectTool, openPanel } }, win);
    win.parent.postMessage.mockClear();

    win.sendMessage({
      source: TUTORIAL_BRIDGE_SOURCE_HOST,
      version: TUTORIAL_BRIDGE_VERSION,
      command: { type: 'composer.insert', text: '3.3 cm RLL mass', submit: false },
    });
    expect(onComposerInsert).toHaveBeenCalledTimes(1);
    expect(onComposerInsert.mock.calls[0][0]).toEqual({
      text: '3.3 cm RLL mass',
      submit: false,
    });

    win.sendMessage({
      source: TUTORIAL_BRIDGE_SOURCE_HOST,
      version: TUTORIAL_BRIDGE_VERSION,
      command: { type: 'tool.select', toolName: 'Length' },
    });
    expect(selectTool).toHaveBeenCalledWith('Length');

    win.sendMessage({
      source: TUTORIAL_BRIDGE_SOURCE_HOST,
      version: TUTORIAL_BRIDGE_VERSION,
      command: { type: 'panel.open', panelId: 'reporting-data' },
    });
    expect(openPanel).toHaveBeenCalledWith('reporting-data');

    emitPlaygroundViewerEvent({ type: 'assistant.submitted', textLength: 15 }, win);
    expect(win.parent.postMessage).toHaveBeenCalledWith(
      {
        source: TUTORIAL_BRIDGE_SOURCE_VIEWER,
        version: TUTORIAL_BRIDGE_VERSION,
        event: { type: 'assistant.submitted', textLength: 15 },
      },
      HOST
    );

    bridge.destroy();
  });
});

describe('createPlaygroundHostBridge default services', () => {
  const ASSISTANT_ID = '@hartren/ohif-assistant-extension.panelModule.assistantPanel';

  function setup(search = '?playground=1&StudyInstanceUIDs=1.2.3') {
    const listeners = new Map<string, Set<(e: any) => void>>();
    const parent = { postMessage: jest.fn() };
    const win: any = {
      parent,
      config: { hartrenAuthHostOrigins: [HOST] },
      location: { search, hash: '', ancestorOrigins: [HOST] },
      document,
      CustomEvent,
      MutationObserver,
      addEventListener(type: string, fn: (e: any) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (e: any) => void) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type: string, event: any = {}) {
        listeners.get(type)?.forEach(fn => fn(event));
      },
    };
    const bus = new Map<string, Set<(v: any) => void>>();
    const serviceBus = () => ({
      subscribe(event: string, fn: (v: any) => void) {
        if (!bus.has(event)) bus.set(event, new Set());
        bus.get(event)!.add(fn);
        return { unsubscribe: () => bus.get(event)!.delete(fn) };
      },
    });
    const publish = (event: string, value: any) => bus.get(event)?.forEach(fn => fn(value));

    let visible = false;
    let study = '1.2.3';
    const reporting = { mode: 'docked', status: 'draft' };
    const services: any = {
      assistantStateService: {
        ...serviceBus(),
        isChatPanelVisible: () => visible,
        requestChatPanel: jest.fn(),
        setChatPanelVisible: jest.fn(),
      },
      panelService: { activatePanel: jest.fn(), getPanels: jest.fn(() => []) },
      reportingStateService: {
        getState: () => reporting,
        open: jest.fn(),
        dock: jest.fn(() => { reporting.mode = 'docked'; }),
        setView: jest.fn(),
      },
      ohifAssistantService: { getClientId: () => study, isReportLocked: () => reporting.status === 'signed' },
      viewportGridService: { ...serviceBus(), EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'viewportChanged' } },
    };
    const commandsManager = { runCommand: jest.fn() };
    const command = (c: unknown, origin = HOST) =>
      win.dispatch('message', {
        origin,
        source: parent,
        data: { source: TUTORIAL_BRIDGE_SOURCE_HOST, version: TUTORIAL_BRIDGE_VERSION, command: c },
      });
    const events = () => parent.postMessage.mock.calls.map((call: any[]) => call[0].event);
    return {
      win, parent, services, commandsManager, reporting, command, publish, events,
      setVisible: (v: boolean) => { visible = v; },
      setStudy: (v: string) => { study = v; },
    };
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('stays disabled outside Playground mode even when host microphone control is enabled', () => {
    const t = setup('?StudyInstanceUIDs=1.2.3');
    t.win.config.hartren = { hostMicControl: true };
    const bridge = createPlaygroundHostBridge({ servicesManager: { services: t.services }, commandsManager: t.commandsManager }, t.win);
    expect(parseTutorialHostEnvelope(
      message(t.win, { source: TUTORIAL_BRIDGE_SOURCE_HOST, version: 1, command: { type: 'bridge.ping' } }),
      t.win
    )).toBeNull();
    t.command({ type: 'bridge.ping' });
    t.command({ type: 'panel.open', panelId: 'assistant' });
    t.command({ type: 'tool.select', toolName: 'Length' });
    expect(t.parent.postMessage).not.toHaveBeenCalled();
    expect(t.services.panelService.activatePanel).not.toHaveBeenCalled();
    expect(t.commandsManager.runCommand).not.toHaveBeenCalled();
    bridge.destroy();

    const playground = setup();
    playground.command({ type: 'bridge.ping' });
    const active = createPlaygroundHostBridge({}, playground.win);
    playground.win.location.search = '?StudyInstanceUIDs=1.2.3';
    playground.win.config.hartren = { hostMicControl: true };
    playground.parent.postMessage.mockClear();
    playground.command({ type: 'bridge.ping' });
    expect(playground.parent.postMessage).not.toHaveBeenCalled();
    active.destroy();
  });

  it('rejects invalid composer text, anchors, tools and panels before invoking handlers', () => {
    const t = setup();
    const selectTool = jest.fn();
    const insertComposerText = jest.fn();
    const openPanel = jest.fn();
    const bridge = createPlaygroundHostBridge({ handlers: { selectTool, insertComposerText, openPanel } }, t.win);

    for (const text of ['', '   ', 'x'.repeat(PLAYGROUND_COMPOSER_MAX_LENGTH + 1), 42]) {
      t.command({ type: 'composer.insert', text, submit: true });
    }
    expect(insertComposerText).not.toHaveBeenCalled();
    const max = 'x'.repeat(PLAYGROUND_COMPOSER_MAX_LENGTH);
    t.command({ type: 'composer.insert', text: max });
    expect(insertComposerText).toHaveBeenCalledWith(max, false);

    for (const toolName of ['Brush', 'SegmentBidirectional', 'constructor', '__proto__', '']) {
      t.command({ type: 'tool.select', toolName });
    }
    expect(selectTool).not.toHaveBeenCalled();
    for (const toolName of ['Length', 'Angle', 'EllipticalROI', 'Zoom', 'Pan', 'WindowLevel', 'StackScroll']) {
      t.command({ type: 'tool.select', toolName });
    }
    expect(selectTool).toHaveBeenCalledTimes(7);

    t.command({ type: 'panel.open', panelId: 'unknown' });
    expect(openPanel).not.toHaveBeenCalled();

    t.parent.postMessage.mockClear();
    t.command({ type: 'spotlight.set', anchorId: 'a'.repeat(65) });
    t.command({ type: 'spotlight.set', anchorId: 'bad"selector' });
    expect(t.parent.postMessage).not.toHaveBeenCalled();

    t.command({ type: 'tool.select', toolName: 'Length' }, 'https://evil.example.org');
    expect(selectTool).toHaveBeenCalledTimes(7);
    bridge.destroy();
  });

  it('opens the actual Assistant and Reporting panels without closing an open Assistant panel', () => {
    const t = setup();
    const bridge = createPlaygroundHostBridge({ servicesManager: { services: t.services } }, t.win);
    t.command({ type: 'panel.open', panelId: 'assistant' });
    expect(t.services.assistantStateService.requestChatPanel).toHaveBeenCalledWith(true);
    expect(t.services.panelService.activatePanel).toHaveBeenCalledWith(ASSISTANT_ID, true);
    expect(t.services.assistantStateService.setChatPanelVisible).not.toHaveBeenCalled();

    t.setVisible(true);
    t.services.assistantStateService.requestChatPanel.mockClear();
    t.services.panelService.activatePanel.mockClear();
    t.command({ type: 'panel.open', panelId: 'assistant' });
    expect(t.services.assistantStateService.requestChatPanel).not.toHaveBeenCalled();
    expect(t.services.panelService.activatePanel).not.toHaveBeenCalled();

    t.setVisible(false);
    t.reporting.mode = 'expanded';
    t.command({ type: 'panel.open', panelId: 'assistant' });
    expect(t.services.reportingStateService.dock).toHaveBeenCalledTimes(1);

    t.command({ type: 'panel.open', panelId: 'reporting-data' });
    expect(t.services.reportingStateService.open).toHaveBeenCalled();
    expect(t.services.reportingStateService.setView).toHaveBeenLastCalledWith('data');
    t.command({ type: 'panel.open', panelId: 'reporting-preview' });
    expect(t.services.reportingStateService.setView).toHaveBeenLastCalledWith('reporting');

    const reportingId = '@hartren/ohif-reporting-extension.panelModule.reporting';
    t.services.panelService.getPanels.mockImplementation((side: string) => side === 'right' ? [{ id: reportingId }] : []);
    t.command({ type: 'panel.open', panelId: 'reporting' });
    expect(t.services.panelService.activatePanel).toHaveBeenLastCalledWith(reportingId, true);
    bridge.destroy();
  });

  it('keeps only the latest composer insertion until the panel mounts', () => {
    const t = setup();
    const bridge = createPlaygroundHostBridge({ servicesManager: { services: t.services } }, t.win);
    t.command({ type: 'panel.open', panelId: 'assistant' });
    t.command({ type: 'composer.insert', text: 'first' });
    t.command({ type: 'composer.insert', text: 'second' });
    expect(t.services.panelService.activatePanel).toHaveBeenCalledWith(ASSISTANT_ID, true);

    let ready = false;
    const receive = jest.fn((): 'applied' | 'deferred' => ready ? 'applied' : 'deferred');
    const connection = registerPlaygroundComposer(receive, t.win);
    expect(receive).toHaveBeenLastCalledWith({ text: 'second', submit: false });
    ready = true;
    connection.flush();
    expect(receive).toHaveBeenCalledTimes(2);
    connection.flush();
    expect(receive).toHaveBeenCalledTimes(2);
    connection.unregister();
    bridge.destroy();
  });

  it('discards queued composer insertions on teardown, study change and destruction', () => {
    const t = setup();
    let bridge = createPlaygroundHostBridge({ servicesManager: { services: t.services } }, t.win);
    const receive = jest.fn((): 'applied' => 'applied');
    const mountAndUnmount = () => registerPlaygroundComposer(receive, t.win).unregister();

    t.command({ type: 'composer.insert', text: 'teardown', submit: true });
    t.command({ type: 'bridge.teardown' });
    mountAndUnmount();

    t.command({ type: 'composer.insert', text: 'changed', submit: true });
    t.setStudy('4.5.6');
    t.publish('viewportChanged', {});
    t.setStudy('1.2.3');
    mountAndUnmount();

    t.command({ type: 'composer.insert', text: 'destroy', submit: true });
    bridge.destroy();
    bridge = createPlaygroundHostBridge({ servicesManager: { services: t.services } }, t.win);
    mountAndUnmount();
    expect(receive).not.toHaveBeenCalled();

    t.reporting.status = 'signed';
    t.command({ type: 'composer.insert', text: 'signed' });
    mountAndUnmount();
    expect(receive).not.toHaveBeenCalled();
    bridge.destroy();
  });

  it('emits assistant.replied only for a successful completed turn in the current chat', () => {
    const t = setup();
    const bridge = createPlaygroundHostBridge({ servicesManager: { services: t.services } }, t.win);
    const end = 'event::AssistantStateService:turnended';
    const good = { result: 'Recorded.', toolCalls: 0, failed: false, hadExecutionError: false, forOpenChat: true };
    t.parent.postMessage.mockClear();

    t.publish(end, { ...good, failed: true });
    t.publish(end, { ...good, abandoned: true });
    t.publish(end, { ...good, notSent: true });
    t.publish(end, { ...good, forOpenChat: false });
    t.publish(end, { ...good, result: '' });
    expect(t.events()).toEqual([]);

    t.publish(end, good);
    t.publish(end, { ...good, result: '', toolCalls: 1 });
    expect(t.events()).toEqual([{ type: 'assistant.replied' }, { type: 'assistant.replied' }]);

    t.parent.postMessage.mockClear();
    bridge.destroy();
    t.publish(end, good);
    expect(t.events()).toEqual([]);
  });
});
