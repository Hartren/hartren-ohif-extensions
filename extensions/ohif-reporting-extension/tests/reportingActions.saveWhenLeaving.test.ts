import { forgetKeptLettersOnSignOut, saveWhenLeaving } from '../src/reportingActions';

function makeService(unsaved: boolean, unsavedLeft = false) {
  return {
    hasUnsavedLetter: jest.fn(() => unsaved),
    flushAutosave: jest.fn(async () => true),
    hasUnsavedLeftLetters: jest.fn(() => unsavedLeft),
    retryLeftLetters: jest.fn(async () => true),
    noteViewerHidden: jest.fn(),
    refreshIfChangedElsewhere: jest.fn(async () => undefined),
  };
}

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('saveWhenLeaving: a change still waiting is saved when the page is hidden or left', () => {
  afterEach(() => setVisibility('visible'));

  it('saves at once when the tab is hidden, and on pagehide', () => {
    const service = makeService(true);
    const unbind = saveWhenLeaving(service);
    setVisibility('hidden');
    expect(service.flushAutosave).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(service.flushAutosave).toHaveBeenCalledTimes(2);
    unbind();
  });

  it('asks the browser to confirm leaving while a change is unsaved, and saves it', () => {
    const service = makeService(true);
    const unbind = saveWhenLeaving(service);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(service.flushAutosave).toHaveBeenCalledTimes(1);
    unbind();
  });

  it('does nothing when everything is saved', () => {
    const service = makeService(false);
    const unbind = saveWhenLeaving(service);
    setVisibility('hidden');
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(service.flushAutosave).not.toHaveBeenCalled();
    unbind();
  });

  it('stops listening once unbound', () => {
    const service = makeService(true);
    saveWhenLeaving(service)();
    setVisibility('hidden');
    window.dispatchEvent(new Event('pagehide'));
    expect(service.flushAutosave).not.toHaveBeenCalled();
  });

  it('also sends letters of reports left earlier that are still unsaved, and asks to confirm leaving for them', () => {
    const service = makeService(false, true);
    const unbind = saveWhenLeaving(service);
    setVisibility('hidden');
    expect(service.retryLeftLetters).toHaveBeenCalledTimes(1);
    expect(service.flushAutosave).not.toHaveBeenCalled();
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    unbind();
  });

  it('arms the coming-back check after the save when hidden, and reads the server\'s letter when visible again', () => {
    const service = makeService(true);
    const unbind = saveWhenLeaving(service);
    setVisibility('hidden');
    expect(service.noteViewerHidden).toHaveBeenCalledTimes(1);
    expect(service.flushAutosave.mock.invocationCallOrder[0]).toBeLessThan(service.noteViewerHidden.mock.invocationCallOrder[0]);
    setVisibility('visible');
    expect(service.refreshIfChangedElsewhere).toHaveBeenCalledTimes(1);
    unbind();
  });

  it('the first focus, click or key in the viewer reads the server\'s letter (the service skips it when not hidden)', () => {
    const service = makeService(false);
    const unbind = saveWhenLeaving(service);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pointerdown'));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }));
    expect(service.refreshIfChangedElsewhere).toHaveBeenCalledTimes(3);
    unbind();
    window.dispatchEvent(new Event('pointerdown'));
    expect(service.refreshIfChangedElsewhere).toHaveBeenCalledTimes(3);
  });

  describe('inside a hosting page, which hides the viewer without unloading it', () => {
    const HOST = 'https://portal.example.org';
    let parentFrame: HTMLIFrameElement;
    let parent: Window;

    beforeEach(() => {
      parentFrame = document.createElement('iframe');
      document.body.appendChild(parentFrame);
      parent = parentFrame.contentWindow as Window;
      Object.defineProperty(window, 'parent', { configurable: true, get: () => parent });
      (window as any).config = { hartrenAuthHostOrigins: [HOST] };
    });

    afterEach(() => {
      Object.defineProperty(window, 'parent', { configurable: true, get: () => window });
      delete (window as any).config;
      parentFrame.remove();
    });

    const post = (init: MessageEventInit) => window.dispatchEvent(new MessageEvent('message', init));

    it('saves at once when the host says the viewer was hidden', () => {
      const service = makeService(true);
      const unbind = saveWhenLeaving(service);
      post({ data: { type: 'hartren:viewer-hidden' }, origin: HOST, source: parent });
      expect(service.flushAutosave).toHaveBeenCalledTimes(1);
      unbind();
    });

    it('arms the coming-back check when hidden, and reads the letter on hartren:viewer-shown', () => {
      const service = makeService(false);
      const unbind = saveWhenLeaving(service);
      post({ data: { type: 'hartren:viewer-hidden' }, origin: HOST, source: parent });
      expect(service.noteViewerHidden).toHaveBeenCalledTimes(1);
      post({ data: { type: 'hartren:viewer-shown' }, origin: 'https://evil.test', source: parent });
      expect(service.refreshIfChangedElsewhere).not.toHaveBeenCalled();
      post({ data: { type: 'hartren:viewer-shown' }, origin: HOST, source: parent });
      expect(service.refreshIfChangedElsewhere).toHaveBeenCalledTimes(1);
      unbind();
    });

    it('drops kept letters on a trusted hartren:viewer-account-changed, and only then', () => {
      const service = { forgetKeptLetters: jest.fn() };
      const unbind = forgetKeptLettersOnSignOut(service, window);
      post({ data: { type: 'hartren:viewer-account-changed' }, origin: 'https://evil.test', source: parent });
      post({ data: { type: 'hartren:viewer-account-changed' }, origin: HOST, source: window });
      post({ data: { type: 'hartren:viewer-hidden' }, origin: HOST, source: parent });
      expect(service.forgetKeptLetters).not.toHaveBeenCalled();
      post({ data: { type: 'hartren:viewer-account-changed' }, origin: HOST, source: parent });
      expect(service.forgetKeptLetters).toHaveBeenCalledTimes(1);
      unbind();
      post({ data: { type: 'hartren:viewer-account-changed' }, origin: HOST, source: parent });
      expect(service.forgetKeptLetters).toHaveBeenCalledTimes(1);
    });

    it('accepts the origins as a single string too', () => {
      (window as any).config = { hartrenAuthHostOrigins: ` ${HOST} ` };
      const service = makeService(true);
      const unbind = saveWhenLeaving(service);
      post({ data: { type: 'hartren:viewer-hidden' }, origin: HOST, source: parent });
      expect(service.flushAutosave).toHaveBeenCalledTimes(1);
      unbind();
    });

    it('ignores the message from another origin, from a window that is not the parent, or of another type', () => {
      const service = makeService(true);
      const unbind = saveWhenLeaving(service);
      post({ data: { type: 'hartren:viewer-hidden' }, origin: 'https://evil.test', source: parent });
      post({ data: { type: 'hartren:viewer-hidden' }, origin: HOST, source: window });
      post({ data: { type: 'something-else' }, origin: HOST, source: parent });
      expect(service.flushAutosave).not.toHaveBeenCalled();
      unbind();
    });

    it('ignores it when the viewer is not inside a frame', () => {
      Object.defineProperty(window, 'parent', { configurable: true, get: () => window });
      const service = makeService(true);
      const unbind = saveWhenLeaving(service);
      post({ data: { type: 'hartren:viewer-hidden' }, origin: HOST, source: window });
      expect(service.flushAutosave).not.toHaveBeenCalled();
      unbind();
    });
  });
});

describe('forgetKeptLettersOnSignOut: kept letters do not outlive the sign-in', () => {
  function makeAuth(initialTenant: string | null = 't1') {
    let status = 'signed-in';
    let tenant = initialTenant;
    const listeners = new Set<(status: string) => void>();
    const auth = {
      getStatus: () => status,
      getLastError: () => null,
      signIn: () => {},
      getSelectedTenant: () => tenant,
      subscribe: (listener: (status: string) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const emit = (next: { status?: string; tenant?: string | null }) => {
      status = next.status ?? status;
      tenant = next.tenant === undefined ? tenant : next.tenant;
      listeners.forEach(listener => listener(status));
    };
    return { win: { hartrenViewerAuth: auth }, emit, listeners };
  }
  const makeKeeper = () => ({ forgetKeptLetters: jest.fn(), watchAccount: jest.fn() });

  it('forgets them on sign-out', () => {
    const { win, emit } = makeAuth();
    const service = makeKeeper();
    const unbind = forgetKeptLettersOnSignOut(service, win);
    emit({ status: 'signed-in' });
    expect(service.forgetKeptLetters).not.toHaveBeenCalled();
    emit({ status: 'signed-out', tenant: null });
    expect(service.forgetKeptLetters).toHaveBeenCalledTimes(1);
    unbind();
  });

  it('forgets them when another tenant is picked, and gives the service the tenant to check', () => {
    const { win, emit } = makeAuth('t1');
    const service = makeKeeper();
    const unbind = forgetKeptLettersOnSignOut(service, win);
    expect(service.watchAccount).toHaveBeenCalledWith(expect.any(Function));
    expect(service.watchAccount.mock.calls[0][0]()).toBe('t1');
    emit({ tenant: 't2' });
    expect(service.forgetKeptLetters).toHaveBeenCalledTimes(1);
    unbind();
    expect(service.watchAccount).toHaveBeenLastCalledWith(null);
  });

  it('unbinds, and does nothing on a viewer without its own sign-in', () => {
    const { win, emit, listeners } = makeAuth();
    const service = makeKeeper();
    forgetKeptLettersOnSignOut(service, win)();
    expect(listeners.size).toBe(0);
    emit({ status: 'signed-out' });
    expect(service.forgetKeptLetters).not.toHaveBeenCalled();
    expect(() => forgetKeptLettersOnSignOut(service, {})()).not.toThrow();
  });
});
