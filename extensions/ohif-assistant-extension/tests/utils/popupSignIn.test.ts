import {
  POPUP_AUTH_STORAGE_KEY,
  POPUP_SIGN_IN_LABEL,
  getPopupViewerAuth,
  hasOtherCredential,
  installPopupSignIn,
  popupSignInHint,
  readPopupSignInConfig,
} from '../../src/utils/popupSignIn';
import { resolveHartrenApiUrl, resolveHartrenReportApiUrl } from '../../src/utils/hartrenApiUrl';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** A stand-in for HartrenAuth: tracks the session and notifies like the real one. */
function fakeAuth() {
  const changes = new Set<(c: { signedIn: boolean }) => void>();
  const failures = new Set<(f: { reason: string; retryable: boolean }) => void>();
  let token: string | null = null;
  const auth = {
    options: null as any,
    getAccessToken: jest.fn(async () => token),
    handleUnauthorized: jest.fn(async () => null),
    fetch: jest.fn(async () => ({ ok: true, status: 204 }) as any),
    replaceSession: jest.fn(async (start: () => Promise<any>) => {
      const next = await start();
      if (!next) return null;
      token = next.accessToken;
      changes.forEach(l => l({ signedIn: true }));
      return token;
    }),
    signOut: jest.fn(() => {
      token = null;
      changes.forEach(l => l({ signedIn: false }));
    }),
    onChange: jest.fn((l: (c: { signedIn: boolean }) => void) => {
      changes.add(l);
      return () => changes.delete(l);
    }),
    on: jest.fn((_event: 'failure', l: (f: { reason: string; retryable: boolean }) => void) => {
      failures.add(l);
      return () => failures.delete(l);
    }),
    fail(reason: string, retryable = false) {
      token = null;
      changes.forEach(l => l({ signedIn: false }));
      failures.forEach(l => l({ reason, retryable }));
    },
  };
  return auth;
}

function fakeWindow(config: any = {}, extra: any = {}) {
  return {
    config,
    location: { hash: '', search: '' },
    localStorage: { getItem: jest.fn(() => null) },
    sessionStorage: { getItem: jest.fn(() => null) },
    ...extra,
  } as any;
}

const hartren = { apiUrl: 'https://api.example.test/api', clientId: 'hartren-ohif' };

function setup(config: any = { hartren }, extra: any = {}) {
  const win = fakeWindow(config, extra);
  const auth = fakeAuth();
  let resolvePopup: (tokens: any) => void = () => undefined;
  let rejectPopup: (error: any) => void = () => undefined;
  const openPopup = jest.fn(
    () =>
      new Promise((resolve, reject) => {
        resolvePopup = resolve;
        rejectPopup = reject;
      })
  );
  const createAuth = jest.fn((options: any) => {
    auth.options = options;
    return auth;
  });
  const installAccessToken = jest.fn((a: any, cfg: any) => {
    cfg.accessToken = () => a.getAccessToken();
  });
  const api = installPopupSignIn(win, { createAuth, installAccessToken, openPopup });
  return {
    win,
    auth,
    api,
    openPopup,
    createAuth,
    installAccessToken,
    resolve: (tokens: any) => resolvePopup(tokens),
    reject: (error: any) => rejectPopup(error),
  };
}

describe('readPopupSignInConfig', () => {
  it('needs an https apiUrl and a client id', () => {
    expect(readPopupSignInConfig({ hartren })).toEqual(hartren);
    expect(readPopupSignInConfig({ hartren: { ...hartren, apiUrl: 'https://api.example.test/api/' } })?.apiUrl).toBe(
      'https://api.example.test/api'
    );
    expect(readPopupSignInConfig({ hartren: { apiUrl: hartren.apiUrl, clientId: 42 } })).toBeNull();
    expect(readPopupSignInConfig({ hartren: { ...hartren, clientId: '  ' } })).toBeNull();
    expect(readPopupSignInConfig({ hartren: { ...hartren, apiUrl: 'http://api.example.test/api' } })).toBeNull();
    expect(readPopupSignInConfig({ hartren: { ...hartren, apiUrl: 'https://u:p@api.example.test/api' } })).toBeNull();
    expect(readPopupSignInConfig({ hartren: { ...hartren, apiUrl: 'https://api.example.test/api?x=1' } })).toBeNull();
    expect(readPopupSignInConfig({ hartren: { ...hartren, apiUrl: 'not a url' } })).toBeNull();
  });

  it('fills every missing key from its default', () => {
    const defaults = { apiUrl: 'https://api.hartren.com/api', clientId: 'hartren-ohif' };
    expect(readPopupSignInConfig({})).toEqual(defaults);
    expect(readPopupSignInConfig(undefined)).toEqual(defaults);
    expect(readPopupSignInConfig({ hartren: { apiUrl: hartren.apiUrl } })).toEqual({ ...defaults, apiUrl: hartren.apiUrl });
    expect(readPopupSignInConfig({ hartren: { clientId: 'other-client' } })).toEqual({ ...defaults, clientId: 'other-client' });
    // With no hartren.apiUrl, sign-in uses the same API as everything else.
    expect(readPopupSignInConfig({ hartrenApiUrl: 'https://api.example.test/api' })?.apiUrl).toBe('https://api.example.test/api');
  });

  it('allows a local API for development', () => {
    expect(readPopupSignInConfig({ hartren: { ...hartren, apiUrl: 'http://localhost:5000/api' } })?.apiUrl).toBe(
      'http://localhost:5000/api'
    );
  });

  it('takes an optional https authorizeUrl', () => {
    expect(
      readPopupSignInConfig({ hartren: { ...hartren, authorizeUrl: 'https://www.example.test/oauth/authorize' } })
        ?.authorizeUrl
    ).toBe('https://www.example.test/oauth/authorize');
    expect(readPopupSignInConfig({ hartren: { ...hartren, authorizeUrl: 'javascript:alert(1)' } })).toBeNull();
  });
});

describe('hasOtherCredential', () => {
  it('is false with nothing configured', () => {
    expect(hasOtherCredential(fakeWindow({ hartren }))).toBe(false);
  });

  it('sees a configured token, a viewer sign-in, or a hand-off token', () => {
    expect(hasOtherCredential(fakeWindow({ hartren, accessToken: 'abc' }))).toBe(true);
    expect(hasOtherCredential(fakeWindow({ hartren, accessToken: () => 'abc' }))).toBe(true);
    expect(hasOtherCredential(fakeWindow({ hartren, accessToken: '  ' }))).toBe(false);
    expect(hasOtherCredential(fakeWindow({ hartren }, { hartrenViewerAuth: {} }))).toBe(true);
    expect(hasOtherCredential(fakeWindow({ hartren }, { hartrenViewerAuthClient: {} }))).toBe(true);
    expect(hasOtherCredential(fakeWindow({ hartren }, { location: { hash: '#_radt=abc', search: '' } }))).toBe(true);
    expect(hasOtherCredential(fakeWindow({ hartren }, { location: { hash: '', search: '?_radt=abc' } }))).toBe(true);
    expect(
      hasOtherCredential(fakeWindow({ hartren }, { sessionStorage: { getItem: (k: string) => (k === '_radt' ? 'x' : null) } }))
    ).toBe(true);
    expect(
      hasOtherCredential(fakeWindow({ hartren }, { localStorage: { getItem: (k: string) => (k === '_hartrent' ? 'x' : null) } }))
    ).toBe(true);
  });

  it('ignores a host status stub that is unavailable, and the popup itself', () => {
    expect(
      hasOtherCredential(fakeWindow({ hartren }, { hartrenViewerAuth: { getStatus: () => 'unavailable' } }))
    ).toBe(false);
    expect(
      hasOtherCredential(
        fakeWindow({ hartren }, { hartrenViewerAuth: { popupSignIn: true, getStatus: () => 'signed-out' } })
      )
    ).toBe(false);
  });

  it('still sees a real viewer sign-in status as another credential', () => {
    for (const status of ['signed-out', 'signed-in', 'select-tenant', 'embedded', 'no-access']) {
      expect(
        hasOtherCredential(fakeWindow({ hartren }, { hartrenViewerAuth: { getStatus: () => status } }))
      ).toBe(true);
    }
  });
});

describe('installPopupSignIn', () => {
  it('installs with no Hartren keys at all, against the Hartren API', () => {
    const { api, createAuth } = setup({});
    expect(api).not.toBeNull();
    expect(createAuth).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'https://api.hartren.com/api' }));
  });

  it('does nothing when a set key is not usable', () => {
    const { api, win, createAuth } = setup({ hartren: { apiUrl: 'http://api.example.test/api' } });
    expect(api).toBeNull();
    expect(createAuth).not.toHaveBeenCalled();
    expect(win.hartrenViewerAuth).toBeUndefined();
    expect(win.config.accessToken).toBeUndefined();
  });

  it('installs despite a stored developer token only when asked to (after that token was refused)', () => {
    const extra = { localStorage: { getItem: jest.fn((key: string) => (key === '_hartrent' ? 'stale' : null)) } };
    expect(setup({ hartren }, extra).api).toBeNull();
    const win = fakeWindow({ hartren }, extra);
    expect(installPopupSignIn(win, { createAuth: () => fakeAuth(), installAccessToken: jest.fn(), openPopup: jest.fn() }, { ignoreStoredToken: true })).not.toBeNull();
  });

  it('replaces a non-writable host status stub so the popup can install', () => {
    const win = fakeWindow({ hartren });
    Object.defineProperty(win, 'hartrenViewerAuth', {
      value: Object.freeze({ getStatus: () => 'unavailable' }),
      configurable: true,
    });
    const auth = fakeAuth();
    const api = installPopupSignIn(win, {
      createAuth: () => auth,
      installAccessToken: jest.fn(),
      openPopup: jest.fn(),
    });
    expect(api).not.toBeNull();
    expect(api?.popupSignIn).toBe(true);
    expect(win.hartrenViewerAuth).toBe(api);
    expect(getPopupViewerAuth(win)).toBe(api);
  });

  it('does nothing when the viewer already has a token', () => {
    const getter = () => 'from-host';
    const { api, win, createAuth } = setup({ hartren, accessToken: getter });
    expect(api).toBeNull();
    expect(createAuth).not.toHaveBeenCalled();
    expect(win.config.accessToken).toBe(getter);
  });

  it('publishes the status API, the token client and the config.accessToken getter', async () => {
    const { api, win, auth, createAuth, installAccessToken } = setup();
    expect(api).not.toBeNull();
    expect(createAuth).toHaveBeenCalledWith({ baseUrl: hartren.apiUrl, storageKey: POPUP_AUTH_STORAGE_KEY });
    expect(installAccessToken).toHaveBeenCalledWith(auth, win.config);
    expect(typeof win.config.accessToken).toBe('function');
    expect(win.hartrenViewerAuth).toBe(api);
    expect(getPopupViewerAuth(win)).toBe(api);
    expect(api!.getStatus()).toBe('signed-out');
    expect(api!.getLastError()).toBeNull();
    // A reload with a stored refresh token signs in without a click.
    expect(auth.getAccessToken).toHaveBeenCalled();
    await win.hartrenViewerAuthClient.getAccessToken();
    await win.hartrenViewerAuthClient.handleUnauthorized('old');
    await win.hartrenViewerAuthClient.fetch('https://api.example.test/api/x');
    expect(auth.handleUnauthorized).toHaveBeenCalledWith('old');
    expect(auth.fetch).toHaveBeenCalledWith('https://api.example.test/api/x', undefined);
  });

  it('is installed once even when both extensions call it', () => {
    const { win, api } = setup();
    const createAuth = jest.fn();
    expect(installPopupSignIn(win, { createAuth })).toBe(api);
    expect(createAuth).not.toHaveBeenCalled();
  });

  it('opens the popup at once on click, then adopts the session', async () => {
    const { api, auth, openPopup, resolve, win } = setup();
    const statuses: string[] = [];
    api!.subscribe(status => statuses.push(status));

    api!.signIn();
    // Synchronously, so the browser treats it as a user-initiated popup.
    expect(openPopup).toHaveBeenCalledTimes(1);
    expect(openPopup.mock.calls[0][0]).toMatchObject({ baseUrl: hartren.apiUrl, clientId: 'hartren-ohif' });
    expect(api!.isSigningIn()).toBe(true);
    // A second click while the popup is open does nothing.
    api!.signIn();
    expect(openPopup).toHaveBeenCalledTimes(1);

    resolve({ accessToken: 'user-token', expiresIn: 900, refreshToken: 'refresh-token' });
    await flush();
    expect(auth.replaceSession).toHaveBeenCalledTimes(1);
    expect(api!.getStatus()).toBe('signed-in');
    expect(api!.isSigningIn()).toBe(false);
    expect(api!.getLastError()).toBeNull();
    expect(statuses).toContain('signed-in');
    await expect(win.config.accessToken()).resolves.toBe('user-token');
  });

  it('passes a custom sign-in page', () => {
    const win = fakeWindow({ hartren: { ...hartren, authorizeUrl: 'https://www.example.test/oauth/authorize' } });
    const openPopup = jest.fn(() => new Promise(() => undefined));
    const api = installPopupSignIn(win, { createAuth: () => fakeAuth(), installAccessToken: jest.fn(), openPopup });
    api!.signIn();
    expect(openPopup.mock.calls[0][0]).toMatchObject({ authorizeUrl: 'https://www.example.test/oauth/authorize' });
  });

  it.each(['popup_blocked', 'popup_closed', 'access_denied', 'timeout', 'invalid_grant'])(
    'stays signed out and says why when sign-in fails (%s)',
    async code => {
      const { api, reject } = setup();
      api!.signIn();
      reject(Object.assign(new Error(code), { code }));
      await flush();
      expect(api!.getStatus()).toBe('signed-out');
      expect(api!.getLastError()).toBe(code);
      expect(api!.isSigningIn()).toBe(false);
      expect(popupSignInHint(api!.getLastError())).toBeTruthy();
    }
  );

  it('a popup that cannot open is reported, not thrown', async () => {
    const win = fakeWindow({ hartren });
    const api = installPopupSignIn(win, {
      createAuth: () => fakeAuth(),
      installAccessToken: jest.fn(),
      openPopup: () => {
        throw Object.assign(new Error('blocked'), { code: 'popup_blocked' });
      },
    });
    expect(() => api!.signIn()).not.toThrow();
    await flush();
    expect(api!.getLastError()).toBe('popup_blocked');
  });

  it('a refused refresh signs out and asks to sign in again', async () => {
    const { api, auth, resolve } = setup();
    api!.signIn();
    resolve({ accessToken: 'user-token', expiresIn: 900, refreshToken: 'refresh-token' });
    await flush();
    expect(api!.getStatus()).toBe('signed-in');
    auth.fail('invalid_grant');
    expect(api!.getStatus()).toBe('signed-out');
    expect(api!.getLastError()).toBe('session_expired');
    expect(popupSignInHint('session_expired')).toBe('Your session ended. Sign in again to continue.');
  });

  it('a network failure keeps the session', async () => {
    const { api, auth, resolve } = setup();
    api!.signIn();
    resolve({ accessToken: 'user-token', expiresIn: 900, refreshToken: 'refresh-token' });
    await flush();
    const changes = auth.onChange.mock.calls.length;
    auth.on.mock.calls[0][1]({ reason: 'network', retryable: true });
    expect(auth.onChange.mock.calls.length).toBe(changes);
    expect(api!.getStatus()).toBe('signed-in');
  });

  it('signs out', async () => {
    const { api, auth, resolve } = setup();
    api!.signIn();
    resolve({ accessToken: 'user-token', expiresIn: 900, refreshToken: 'refresh-token' });
    await flush();
    api!.signOut();
    expect(auth.signOut).toHaveBeenCalled();
    expect(api!.getStatus()).toBe('signed-out');
    expect(api!.getLastError()).toBeNull();
  });

  it('never exposes a token through the status API or its events', async () => {
    const { api, resolve } = setup();
    const seen: unknown[] = [];
    api!.subscribe(status => seen.push(status));
    api!.signIn();
    resolve({ accessToken: 'user-token', expiresIn: 900, refreshToken: 'refresh-token' });
    await flush();
    const dump = JSON.stringify({ seen, status: api!.getStatus(), error: api!.getLastError(), keys: Object.keys(api!) });
    expect(dump).not.toContain('user-token');
    expect(dump).not.toContain('refresh-token');
  });
});

describe('labels and API base', () => {
  it('labels the button "Sign in with Hartren"', () => {
    expect(POPUP_SIGN_IN_LABEL).toBe('Sign in with Hartren');
    expect(popupSignInHint(null)).toMatch(/Assistant and Reporting/);
    expect(popupSignInHint('popup_blocked')).toMatch(/pop-ups/);
  });

  it('uses hartren.apiUrl as the API base when nothing else is set', () => {
    expect(resolveHartrenApiUrl({ hartren: { apiUrl: 'https://api.example.test/api/' } })).toBe('https://api.example.test/api');
    expect(resolveHartrenApiUrl({ hartrenApiUrl: 'https://a.example.test/api', hartren: { apiUrl: 'https://b.example.test/api' } })).toBe(
      'https://a.example.test/api'
    );
    expect(resolveHartrenReportApiUrl({ hartren: { apiUrl: 'https://api.example.test/api' } })).toBe('https://api.example.test/api');
    expect(resolveHartrenApiUrl({ hartren: { apiUrl: 42 } })).toBe('https://api.hartren.com/api');
  });
});
