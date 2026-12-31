import {
  createHostBridge,
  registerHostComposer,
  createHostMicStarter,
  emitHostViewerEvent,
  HOST_ALLOWED_PANELS,
  HOST_ALLOWED_TOOLS,
  HOST_BRIDGE_BASE_CAPABILITIES,
  HOST_BRIDGE_SOURCE_HOST,
  HOST_BRIDGE_SOURCE_VIEWER,
  HOST_BRIDGE_VERSION,
  HOST_COMPOSER_MAX_LENGTH,
  HOST_HIGHLIGHT_ATTR,
  HOST_SLOT_ATTR,
  HOST_VIEWER_EVENT_NAME,
  IMAGE_RENDERED_EVENT,
  investigationalUseDialogConfiguration,
  isHostBridgeEnabled,
  isTrustedHostBridgeMessage,
  notifyHostStudyDisplayed,
  parseHostCommandEnvelope,
  trustedParentOrigin,
} from '../../src/utils/hostBridge';

const HOST = 'https://host.example.com';

function makeFramedWindow(opts: {
  enabled?: boolean;
  allowedOrigins?: string[];
  allowMicControl?: boolean;
  showInvestigationalUseDialog?: boolean;
  search?: string;
  referrer?: string;
  ancestorOrigins?: string[];
  framed?: boolean;
} = {}) {
  const parent = { postMessage: jest.fn() };
  const listeners = new Map<string, Set<EventListener>>();
  const docListeners = new Map<string, Set<EventListener>>();
  const doc = document.implementation.createHTMLDocument('viewer');
  Object.defineProperty(doc, 'referrer', {
    configurable: true,
    value: opts.referrer ?? `${HOST}/embed`,
  });
  const origDocAdd = doc.addEventListener.bind(doc);
  const origDocRem = doc.removeEventListener.bind(doc);
  doc.addEventListener = ((type: string, fn: any, capture?: any) => {
    if (!docListeners.has(type)) docListeners.set(type, new Set());
    docListeners.get(type)!.add(fn);
    origDocAdd(type, fn, capture);
  }) as any;
  doc.removeEventListener = ((type: string, fn: any, capture?: any) => {
    docListeners.get(type)?.delete(fn);
    origDocRem(type, fn, capture);
  }) as any;

  const win: any = {
    config: {
      hartren: {
        ...(opts.showInvestigationalUseDialog !== undefined
          ? { showInvestigationalUseDialog: opts.showInvestigationalUseDialog }
          : {}),
        hostBridge: {
          enabled: opts.enabled ?? true,
          allowedOrigins: opts.allowedOrigins ?? [HOST],
          allowMicControl: opts.allowMicControl ?? false,
        },
      },
    },
    location: {
      search: opts.search ?? '?StudyInstanceUIDs=1.2.3.4',
      ancestorOrigins: opts.ancestorOrigins ?? [HOST],
    },
    document: doc,
    CustomEvent,
    addEventListener: (type: string, fn: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (event: Event) => {
      for (const fn of listeners.get(event.type) ?? []) fn(event);
      return true;
    },
  };
  win.parent = opts.framed === false ? win : parent;

  const sendFromParent = (data: unknown, origin = HOST, source: unknown = parent) => {
    const evt = { data, origin, source } as unknown as MessageEvent;
    for (const fn of listeners.get('message') ?? []) fn(evt as unknown as Event);
  };

  return { win, parent, doc, sendFromParent };
}

describe('isHostBridgeEnabled & trustedParentOrigin', () => {
  it('is disabled by default and never sniffs ?playground=1', () => {
    expect(isHostBridgeEnabled({ location: { search: '?playground=1' }, config: {} })).toBe(false);
    expect(isHostBridgeEnabled({ location: { search: '' }, config: { hartren: { hostBridge: { enabled: true, allowedOrigins: [] } } } })).toBe(false);
    expect(isHostBridgeEnabled({ location: { search: '' }, config: { hartren: { hostBridge: { enabled: false, allowedOrigins: [HOST] } } } })).toBe(false);
  });

  it('activates only when enabled is true and allowedOrigins is non-empty', () => {
    const { win } = makeFramedWindow();
    expect(isHostBridgeEnabled(win)).toBe(true);
    expect(trustedParentOrigin(win)).toBe(HOST);
  });

  it('returns null when unframed or parent origin is not in allowedOrigins', () => {
    expect(trustedParentOrigin(makeFramedWindow({ framed: false }).win)).toBeNull();
    expect(
      trustedParentOrigin(
        makeFramedWindow({
          ancestorOrigins: ['https://evil.example'],
          referrer: 'https://evil.example/',
        }).win
      )
    ).toBeNull();
  });
});

describe('investigationalUseDialogConfiguration', () => {
  it('suppresses only when showInvestigationalUseDialog is false', () => {
    const configured = { option: 'always' };
    expect(investigationalUseDialogConfiguration(configured, makeFramedWindow({ showInvestigationalUseDialog: false }).win)).toEqual({ option: 'never' });
    expect(investigationalUseDialogConfiguration(configured, makeFramedWindow({ showInvestigationalUseDialog: true }).win)).toEqual(configured);
    expect(investigationalUseDialogConfiguration(configured, makeFramedWindow({ search: '?playground=1' }).win)).toEqual(configured);
  });
});

describe('parseHostCommandEnvelope', () => {
  it('accepts valid commands from trusted parent and rejects untrusted origins/sources', () => {
    const { win, parent } = makeFramedWindow({ allowMicControl: true });
    const good = {
      source: parent,
      origin: HOST,
      data: {
        source: HOST_BRIDGE_SOURCE_HOST,
        version: HOST_BRIDGE_VERSION,
        command: { type: 'highlight.show', slotId: 'reporting.generate' },
      },
    } as unknown as MessageEvent;
    expect(parseHostCommandEnvelope(good, win)?.command).toEqual({
      type: 'highlight.show',
      slotId: 'reporting.generate',
    });

    const badOrigin = { ...good, origin: 'https://evil.example' } as unknown as MessageEvent;
    expect(parseHostCommandEnvelope(badOrigin, win)).toBeNull();
    expect(isTrustedHostBridgeMessage(badOrigin, win)).toBe(false);

    const badSource = { ...good, source: {} } as unknown as MessageEvent;
    expect(parseHostCommandEnvelope(badSource, win)).toBeNull();
  });

  it('gates mic.start on allowMicControl', () => {
    const cmd = { source: HOST_BRIDGE_SOURCE_HOST, version: HOST_BRIDGE_VERSION, command: { type: 'mic.start' } };
    const off = makeFramedWindow({ allowMicControl: false });
    expect(parseHostCommandEnvelope({ source: off.parent, origin: HOST, data: cmd } as any, off.win)).toBeNull();

    const on = makeFramedWindow({ allowMicControl: true });
    expect(parseHostCommandEnvelope({ source: on.parent, origin: HOST, data: cmd } as any, on.win)?.command).toEqual({
      type: 'mic.start',
    });
  });

  it('validates composer.insert bounds, tool.select allowlist, panel.open allowlist, and slotId pattern', () => {
    const { win, parent } = makeFramedWindow();
    const wrap = (command: unknown) =>
      parseHostCommandEnvelope(
        { source: parent, origin: HOST, data: { source: HOST_BRIDGE_SOURCE_HOST, version: HOST_BRIDGE_VERSION, command } } as any,
        win
      );

    expect(wrap({ type: 'composer.insert', text: '   ' })).toBeNull();
    expect(wrap({ type: 'composer.insert', text: 'x'.repeat(HOST_COMPOSER_MAX_LENGTH + 1) })).toBeNull();
    expect(wrap({ type: 'composer.insert', text: 'Hello', submit: true })?.command).toEqual({
      type: 'composer.insert',
      text: 'Hello',
      submit: true,
    });

    expect(wrap({ type: 'tool.select', toolName: HOST_ALLOWED_TOOLS[0] })?.command).toEqual({
      type: 'tool.select',
      toolName: HOST_ALLOWED_TOOLS[0],
    });
    expect(wrap({ type: 'tool.select', toolName: 'ArbitraryTool' })).toBeNull();

    expect(wrap({ type: 'panel.open', panelId: HOST_ALLOWED_PANELS[0] })?.command).toEqual({
      type: 'panel.open',
      panelId: HOST_ALLOWED_PANELS[0],
    });
    expect(wrap({ type: 'panel.open', panelId: 'unknown-panel' })).toBeNull();

    expect(wrap({ type: 'highlight.show', slotId: 'bad selector!' })).toBeNull();
  });
});

describe('createHostBridge', () => {
  it('announces bridge.ready, replays study.displayed on late bridge.ping, and highlights data-hartren-slot elements', () => {
    const { win, parent, doc, sendFromParent } = makeFramedWindow({ allowMicControl: true });
    const btn = doc.createElement('button');
    btn.setAttribute(HOST_SLOT_ATTR, 'reporting.generate');
    btn.getBoundingClientRect = () => ({ top: 20, left: 30, width: 100, height: 40, right: 130, bottom: 60, x: 30, y: 20, toJSON: () => ({}) } as DOMRect);
    doc.body.appendChild(btn);

    const bridge = createHostBridge({}, win);
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: HOST_BRIDGE_SOURCE_VIEWER,
        version: HOST_BRIDGE_VERSION,
        event: {
          type: 'bridge.ready',
          version: HOST_BRIDGE_VERSION,
          capabilities: [...HOST_BRIDGE_BASE_CAPABILITIES, 'mic.start'],
        },
      },
      HOST
    );

    // Study displayed + replay on bridge.ping
    doc.dispatchEvent(new Event(IMAGE_RENDERED_EVENT));
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: HOST_BRIDGE_SOURCE_VIEWER,
        version: HOST_BRIDGE_VERSION,
        event: { type: 'study.displayed', studyInstanceUid: '1.2.3.4' },
      },
      HOST
    );

    parent.postMessage.mockClear();
    sendFromParent({ source: HOST_BRIDGE_SOURCE_HOST, version: HOST_BRIDGE_VERSION, command: { type: 'bridge.ping' } });
    expect(parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ type: 'bridge.ready' }) }),
      HOST
    );
    expect(parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ event: { type: 'study.displayed', studyInstanceUid: '1.2.3.4' } }),
      HOST
    );

    // Highlight slot + click + clear
    parent.postMessage.mockClear();
    sendFromParent({
      source: HOST_BRIDGE_SOURCE_HOST,
      version: HOST_BRIDGE_VERSION,
      command: { type: 'highlight.show', slotId: 'reporting.generate' },
    });
    const ring = doc.querySelector(`[${HOST_HIGHLIGHT_ATTR}="true"]`) as HTMLElement;
    expect(ring).toBeTruthy();
    expect(ring.style.pointerEvents).toBe('none');
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: HOST_BRIDGE_SOURCE_VIEWER,
        version: HOST_BRIDGE_VERSION,
        event: { type: 'slot.status', slotId: 'reporting.generate', found: true },
      },
      HOST
    );

    btn.click();
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: HOST_BRIDGE_SOURCE_VIEWER,
        version: HOST_BRIDGE_VERSION,
        event: { type: 'slot.clicked', slotId: 'reporting.generate' },
      },
      HOST
    );

    sendFromParent({
      source: HOST_BRIDGE_SOURCE_HOST,
      version: HOST_BRIDGE_VERSION,
      command: { type: 'highlight.clear' },
    });
    expect(doc.querySelector(`[${HOST_HIGHLIGHT_ATTR}="true"]`)).toBeNull();
    bridge.destroy();
  });

  it('forwards report.drafted, report.checked, report.signed, assistant.replied, and custom viewer events', () => {
    const { win, parent } = makeFramedWindow();
    const subs = new Map<string, (p?: any) => void>();
    const makeSub = (ev: string, fn: (p?: any) => void) => {
      subs.set(ev, fn);
      return { unsubscribe: jest.fn() };
    };
    const servicesManager = {
      services: {
        assistantStateService: {
          EVENTS: { TURN_ENDED: 'turn_ended', ACTIVE_SESSION_CHANGED: 'session_changed' },
          subscribe: makeSub,
        },
        reportingDataService: {
          subscribe: makeSub,
          getReportCheckState: () => ({ loading: false, result: { items: [{ id: '1' }, { id: '2' }] } }),
          isSigned: () => true,
        },
        reportingStateService: {
          EVENTS: { STATE_CHANGED: 'state_changed' },
          getState: () => ({ status: 'draft' }),
          subscribe: makeSub,
        },
      },
    };

    const bridge = createHostBridge({ servicesManager }, win);
    parent.postMessage.mockClear();

    // Failed turn must not emit assistant.replied
    subs.get('turn_ended')?.({ forOpenChat: true, failed: true, result: 'err' });
    expect(parent.postMessage).not.toHaveBeenCalled();

    // Successful turn emits assistant.replied
    subs.get('turn_ended')?.({ forOpenChat: true, result: 'Drafted findings.' });
    subs.get('event::ReportingDataService:reportGenerated')?.();
    subs.get('event::ReportingDataService:reportCheckChanged')?.();
    subs.get('event::ReportingDataService:letterChanged')?.();
    emitHostViewerEvent({ type: 'measurement.linked', findingId: 'link-9' }, win);

    const emittedTypes = parent.postMessage.mock.calls.map((c: any[]) => c[0].event.type);
    expect(emittedTypes).toEqual([
      'assistant.replied',
      'report.drafted',
      'report.checked',
      'report.signed',
      'measurement.linked',
    ]);
    bridge.destroy();
  });

  it('notifyHostStudyDisplayed posts once and unsubscribes cleanly', () => {
    const { win, parent, doc } = makeFramedWindow();
    const stop = notifyHostStudyDisplayed(undefined, win);
    doc.dispatchEvent(new Event(IMAGE_RENDERED_EVENT));
    doc.dispatchEvent(new Event(IMAGE_RENDERED_EVENT));
    expect(parent.postMessage).toHaveBeenCalledTimes(1);
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: HOST_BRIDGE_SOURCE_VIEWER,
        version: HOST_BRIDGE_VERSION,
        event: { type: 'study.displayed', studyInstanceUid: '1.2.3.4' },
      },
      HOST
    );
    stop();
  });

  it('createHostMicStarter skips when report is locked', () => {
    const service = {
      isReportLocked: () => true,
      startListeningAutomatically: jest.fn(),
    };
    const start = createHostMicStarter(service);
    start();
    expect(service.startListeningAutomatically).not.toHaveBeenCalled();
  });
});


describe('createHostBridge queued composer insertions', () => {
  function setup() {
    const frame = makeFramedWindow();
    const bus = new Map<string, Set<() => void>>();
    const serviceBus = {
      subscribe(event: string, fn: () => void) {
        if (!bus.has(event)) bus.set(event, new Set());
        bus.get(event)!.add(fn);
        return { unsubscribe: () => bus.get(event)!.delete(fn) };
      },
    };
    const publish = (event: string) => bus.get(event)?.forEach(fn => fn());
    const state = { study: '1.2.3', session: 'session-a', signed: false };
    const cleared = new Set<() => void>();
    const servicesManager = {
      services: {
        assistantStateService: { ...serviceBus, requestChatPanel: jest.fn() },
        panelService: { activatePanel: jest.fn(), getPanels: () => [] },
        reportingDataService: serviceBus,
        ohifAssistantService: {
          getClientId: () => state.study,
          getSessionId: () => state.session,
          isReportLocked: () => state.signed,
          onChatCleared: (fn: () => void) => {
            cleared.add(fn);
            return () => { cleared.delete(fn); };
          },
        },
        viewportGridService: { ...serviceBus, EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'viewportChanged' } },
      },
    };
    const start = () => createHostBridge({ servicesManager }, frame.win);
    const command = (c: unknown) =>
      frame.sendFromParent({ source: HOST_BRIDGE_SOURCE_HOST, version: HOST_BRIDGE_VERSION, command: c });
    const receive = jest.fn((): 'applied' => 'applied');
    const mountAndUnmount = () => registerHostComposer(receive, frame.win).unregister();
    const clearChat = () => Array.from(cleared).forEach(fn => fn());
    return { ...frame, state, publish, start, command, receive, mountAndUnmount, cleared, clearChat };
  }

  it('keeps only the latest composer insertion until the panel mounts', () => {
    const t = setup();
    const bridge = t.start();
    t.command({ type: 'composer.insert', text: 'first' });
    t.command({ type: 'composer.insert', text: 'second' });

    let ready = false;
    const receive = jest.fn((): 'applied' | 'deferred' => ready ? 'applied' : 'deferred');
    const connection = registerHostComposer(receive, t.win);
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
    let bridge = t.start();

    t.command({ type: 'composer.insert', text: 'teardown', submit: true });
    t.command({ type: 'bridge.teardown' });
    t.mountAndUnmount();
    expect(t.receive).not.toHaveBeenCalled();

    t.command({ type: 'composer.insert', text: 'changed', submit: true });
    t.state.study = '4.5.6';
    t.publish('viewportChanged');
    t.state.study = '1.2.3';
    t.mountAndUnmount();
    expect(t.receive).not.toHaveBeenCalled();

    t.command({ type: 'composer.insert', text: 'changed before flush', submit: true });
    t.state.study = '4.5.6';
    t.mountAndUnmount();
    expect(t.receive).not.toHaveBeenCalled();
    t.state.study = '1.2.3';

    t.command({ type: 'composer.insert', text: 'destroy', submit: true });
    bridge.destroy();
    bridge = t.start();
    t.mountAndUnmount();
    expect(t.receive).not.toHaveBeenCalled();

    t.state.signed = true;
    t.command({ type: 'composer.insert', text: 'signed' });
    t.mountAndUnmount();
    expect(t.receive).not.toHaveBeenCalled();
    bridge.destroy();
  });

  it.each(['event::AssistantStateService:activeSessionChanged', 'event::ReportingDataService:sessionChanged'])(
    'discards a queued composer insertion on a chat session switch (%s)',
    event => {
      const t = setup();
      const bridge = t.start();
      t.command({ type: 'composer.insert', text: 'for the first chat', submit: true });
      t.state.session = 'session-b';
      t.publish(event);
      t.state.session = 'session-a';
      t.publish(event);
      t.mountAndUnmount();
      expect(t.receive).not.toHaveBeenCalled();

      t.command({ type: 'composer.insert', text: 'new text' });
      t.mountAndUnmount();
      expect(t.receive).toHaveBeenCalledWith({ text: 'new text', submit: false });
      bridge.destroy();
    }
  );

  it('discards a deferred composer insertion when chats are cleared and unsubscribes on destruction', () => {
    const t = setup();
    const bridge = t.start();
    let ready = false;
    const receive = jest.fn((): 'applied' | 'deferred' => ready ? 'applied' : 'deferred');
    const connection = registerHostComposer(receive, t.win);

    t.command({ type: 'composer.insert', text: 'previous account', submit: true });
    expect(receive).toHaveBeenCalledTimes(1);
    receive.mockClear();
    t.clearChat();
    ready = true;
    connection.flush();
    expect(receive).not.toHaveBeenCalled();

    t.command({ type: 'composer.insert', text: 'current account' });
    expect(receive).toHaveBeenCalledWith({ text: 'current account', submit: false });
    connection.unregister();

    expect(t.cleared.size).toBe(1);
    bridge.destroy();
    expect(t.cleared.size).toBe(0);
  });

  it.each(['https://untrusted.example.com', 'null', ''])(
    'keeps a queued composer insertion when account-changed comes from untrusted origin "%s"',
    origin => {
      const t = setup();
      const bridge = t.start();
      t.command({ type: 'composer.insert', text: 'keep me' });
      t.sendFromParent({ type: 'hartren:viewer-account-changed' }, origin);
      t.mountAndUnmount();
      expect(t.receive).toHaveBeenCalledWith({ text: 'keep me', submit: false });
      bridge.destroy();
    }
  );

  it('discards a queued composer insertion only for an account-changed message from the trusted parent', () => {
    const t = setup();
    const bridge = t.start();
    const message = { type: 'hartren:viewer-account-changed' };
    t.command({ type: 'composer.insert', text: 'first', submit: true });
    t.sendFromParent(message, HOST, {});
    t.mountAndUnmount();
    expect(t.receive).toHaveBeenCalledWith({ text: 'first', submit: true });

    t.receive.mockClear();
    t.command({ type: 'composer.insert', text: 'second', submit: true });
    t.sendFromParent(message, HOST);
    t.mountAndUnmount();
    expect(t.receive).not.toHaveBeenCalled();
    bridge.destroy();
  });
});
