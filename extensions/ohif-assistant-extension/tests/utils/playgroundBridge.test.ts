import {
  createPlaygroundMicStarter,
  investigationalUseDialogConfiguration,
  isPlaygroundMode,
  isPlaygroundStartMicMessage,
  notifyPlaygroundStudyDisplayed,
  trustedParentOrigin,
  IMAGE_RENDERED_EVENT,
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
