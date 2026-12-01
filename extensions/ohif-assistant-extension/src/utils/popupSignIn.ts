/**
 * "Sign in with Hartren" for a viewer that has no sign-in of its own.
 *
 * When the viewer has no other token (`accessToken`, a viewer sign-in, a hand-off token), the
 * Assistant and Reporting show a
 * "Sign in with Hartren" button. A click opens the Hartren sign-in popup (OAuth authorization code
 * with PKCE); the user signs in, picks a tenant and allows this site. The user token is kept in
 * memory and its single-use refresh token in sessionStorage, so a reload keeps the session and
 * closing the tab ends it. Nothing is written to localStorage, cookies or the address bar.
 *
 * This publishes the same objects a viewer with its own sign-in publishes:
 * - `window.hartrenViewerAuth`: sign-in status for the panels (no token);
 * - `window.hartrenViewerAuthClient`: the refreshing token client;
 * - `window.config.accessToken`: a getter backed by the same client.
 */
import { createHartrenAuth } from '@hartren/auth';
import { installOhifAccessToken } from '@hartren/auth/ohif';
import { signInWithPopup } from '@hartren/auth/popup';
import { DEFAULT_HARTREN_API_URL, DEFAULT_HARTREN_CLIENT_ID } from './hartrenDefaults';

export type PopupSignInConfig = { apiUrl: string; clientId: string; authorizeUrl?: string };

export type PopupAuthStatus = 'signed-in' | 'signed-out';

/** The status API the panels read (`window.hartrenViewerAuth`). Holds no token. */
export type PopupViewerAuth = {
  /** Marks this as the popup sign-in, so the panels label the button "Sign in with Hartren". */
  readonly popupSignIn: true;
  getStatus(): PopupAuthStatus;
  /** `session_expired`, a sign-in error code, or null. Never a token. */
  getLastError(): string | null;
  /** True while the popup is open. */
  isSigningIn(): boolean;
  /** Must be called from a click: it opens the popup at once. */
  signIn(): void;
  signOut(): void;
  subscribe(listener: (status: PopupAuthStatus) => void): () => void;
};

type AuthLike = {
  getAccessToken(): Promise<string | null>;
  handleUnauthorized(rejectedToken?: string | null): Promise<string | null>;
  fetch(input: string, init?: RequestInit): Promise<Response>;
  replaceSession(start: () => Promise<any>): Promise<string | null>;
  signOut(): void;
  onChange(listener: (change: { signedIn: boolean }) => void): () => void;
  on(event: 'failure', listener: (failure: { reason: string; retryable: boolean }) => void): () => void;
};

export type PopupSignInDeps = {
  createAuth?: (options: any) => AuthLike;
  installAccessToken?: (auth: AuthLike, config: any) => unknown;
  openPopup?: (options: any) => Promise<any>;
};

/** sessionStorage key of the refresh token. Separate from a viewer sign-in's own key. */
export const POPUP_AUTH_STORAGE_KEY = 'hartren.auth.popup';

const INSTALLED = Symbol.for('hartren.popupSignIn');

function absoluteUrl(value: unknown, allowPath: boolean): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (url.protocol !== 'https:' && !local) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (!allowPath && url.pathname !== '/' && url.pathname !== '') return null;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * The sign-in settings: `config.hartren`, with each missing key filled from its default (`apiUrl`
 * from `hartrenApiUrl`, then the Hartren API; `clientId` `hartren-ohif`). Null when a key that is
 * set is not usable.
 */
export function readPopupSignInConfig(config: any): PopupSignInConfig | null {
  const raw = config?.hartren && typeof config.hartren === 'object' ? config.hartren : {};
  const apiUrl = absoluteUrl(
    raw.apiUrl !== undefined ? raw.apiUrl : config?.hartrenApiUrl !== undefined ? config.hartrenApiUrl : DEFAULT_HARTREN_API_URL,
    true
  );
  const clientId =
    raw.clientId === undefined ? DEFAULT_HARTREN_CLIENT_ID : typeof raw.clientId === 'string' ? raw.clientId.trim() : '';
  if (!apiUrl || !clientId) return null;
  const out: PopupSignInConfig = { apiUrl, clientId };
  if (raw.authorizeUrl !== undefined) {
    const authorizeUrl = absoluteUrl(raw.authorizeUrl, true);
    if (!authorizeUrl) return null;
    out.authorizeUrl = authorizeUrl;
  }
  return out;
}

function readQueryToken(win: any): boolean {
  try {
    const hash = new URLSearchParams(String(win?.location?.hash ?? '').replace(/^#/, ''));
    const query = new URLSearchParams(String(win?.location?.search ?? ''));
    return !!(hash.get('_radt') || query.get('_radt') || win?.sessionStorage?.getItem?.('_radt'));
  } catch {
    return false;
  }
}

/** Status string from a host or popup auth object, or undefined if it cannot be read. */
function viewerAuthStatus(auth: any): string | undefined {
  if (!auth || typeof auth !== 'object') return undefined;
  try {
    const status = auth.getStatus?.();
    return typeof status === 'string' ? status : undefined;
  } catch {
    return undefined;
  }
}

/**
 * True when the viewer already has a token or its own sign-in, so the popup sign-in stays off:
 * `config.accessToken`, a viewer sign-in (`hartrenViewerAuth`, `hartrenViewerAuthClient`,
 * `hartrenAuth`), a hand-off token (`_radt`) or a stored `_hartrent`.
 *
 * A host may publish `hartrenViewerAuth` even when it has no sign-in of its own (status
 * `unavailable`). That is not a credential. The popup's own API (`popupSignIn`) is not "another"
 * credential either.
 */
export function hasOtherCredential(win: any, options: { ignoreStoredToken?: boolean } = {}): boolean {
  const config = win?.config;
  const token = config?.accessToken;
  if (typeof token === 'function' || (typeof token === 'string' && token.trim())) return true;
  const viewerAuth = win?.hartrenViewerAuth;
  if (viewerAuth && viewerAuth.popupSignIn !== true && viewerAuthStatus(viewerAuth) !== 'unavailable') {
    return true;
  }
  if (win?.hartrenViewerAuthClient || win?.hartrenAuth) return true;
  if (!options.ignoreStoredToken) {
    try {
      if (win?.localStorage?.getItem?.('_hartrent')?.trim()) return true;
    } catch {
      // storage unavailable
    }
  }
  return readQueryToken(win);
}

/** The installed popup sign-in, or null. */
export function getPopupViewerAuth(win: any = typeof window === 'undefined' ? undefined : window): PopupViewerAuth | null {
  const api = win?.hartrenViewerAuth;
  return api && api.popupSignIn === true ? api : null;
}

/**
 * Installs the popup sign-in when there is no other credential (`config.hartren` is optional: each
 * key has a default). Safe to call more than once (both extensions call it). Returns the status API,
 * or null when not installed. `ignoreStoredToken` installs it although a stored developer token is
 * present (used once that token was refused).
 */
export function installPopupSignIn(
  win: any = typeof window === 'undefined' ? undefined : window,
  deps: PopupSignInDeps = {},
  options: { ignoreStoredToken?: boolean } = {}
): PopupViewerAuth | null {
  if (!win) return null;
  if (win[INSTALLED]) return win[INSTALLED];
  const settings = readPopupSignInConfig(win.config);
  if (!settings || hasOtherCredential(win, options)) return null;

  const createAuth = deps.createAuth ?? (createHartrenAuth as unknown as (options: any) => AuthLike);
  const installAccessToken = deps.installAccessToken ?? installOhifAccessToken;
  const openPopup = deps.openPopup ?? signInWithPopup;

  let status: PopupAuthStatus = 'signed-out';
  let lastError: string | null = null;
  let signingIn = false;
  let controller: AbortController | null = null;
  const listeners = new Set<(status: PopupAuthStatus) => void>();

  const emit = () => {
    listeners.forEach(listener => {
      try {
        listener(status);
      } catch {
        // a panel listener must not break the others
      }
    });
  };
  const setStatus = (next: PopupAuthStatus, error: string | null = lastError) => {
    const changed = next !== status || error !== lastError;
    status = next;
    lastError = error;
    if (changed) emit();
  };

  let auth: AuthLike;
  try {
    auth = createAuth({ baseUrl: settings.apiUrl, storageKey: POPUP_AUTH_STORAGE_KEY });
  } catch {
    return null;
  }
  auth.onChange(change => setStatus(change.signedIn ? 'signed-in' : 'signed-out', change.signedIn ? null : lastError));
  auth.on('failure', failure => {
    // The refresh token was refused (expired, used, session ended): ask for a new sign-in.
    if (!failure.retryable && failure.reason !== 'no_session') setStatus('signed-out', 'session_expired');
  });

  const api: PopupViewerAuth = {
    popupSignIn: true,
    getStatus: () => status,
    getLastError: () => lastError,
    isSigningIn: () => signingIn,
    signIn() {
      if (signingIn) return;
      signingIn = true;
      controller = typeof AbortController === 'undefined' ? null : new AbortController();
      let pending: Promise<any>;
      try {
        // Called straight from the click, so the browser allows the popup.
        pending = openPopup({
          baseUrl: settings.apiUrl,
          clientId: settings.clientId,
          ...(settings.authorizeUrl ? { authorizeUrl: settings.authorizeUrl } : {}),
          ...(controller ? { signal: controller.signal } : {}),
        });
      } catch (error) {
        pending = Promise.reject(error);
      }
      emit();
      pending
        .then(tokens => auth.replaceSession(async () => tokens))
        .then(token => {
          if (!token) setStatus('signed-out', 'server_error');
        })
        .catch(error => {
          const code = typeof error?.code === 'string' ? error.code : 'server_error';
          setStatus(status, code === 'aborted' ? lastError : code);
        })
        .finally(() => {
          signingIn = false;
          controller = null;
          emit();
        });
    },
    signOut() {
      controller?.abort();
      auth.signOut();
      setStatus('signed-out', null);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  installAccessToken(auth, win.config);
  win.hartrenViewerAuthClient = {
    getAccessToken: () => auth.getAccessToken(),
    handleUnauthorized: (rejected?: string | null) => auth.handleUnauthorized(rejected),
    fetch: (input: string, init?: RequestInit) => auth.fetch(input, init),
  };
  // configurable: the host may already have published a non-writable status stub on this key.
  Object.defineProperty(win, 'hartrenViewerAuth', { value: api, configurable: true, writable: true });
  win[INSTALLED] = api;
  // After a reload the refresh token is in sessionStorage: get a token now so the panels show the
  // signed-in state without a click. Resolves null (and stays signed out) when there is none.
  auth.getAccessToken().catch(() => null);
  return api;
}

/** Text for the sign-in button and hint, from the last error. */
export function popupSignInHint(lastError: string | null): string {
  switch (lastError) {
    case null:
      return 'Sign in with your Hartren account to use the Assistant and Reporting.';
    case 'session_expired':
      return 'Your session ended. Sign in again to continue.';
    case 'popup_blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site, then try again.';
    case 'popup_closed':
    case 'access_denied':
      return 'Sign-in did not finish. Please try again.';
    case 'timeout':
      return 'Sign-in took too long. Please try again.';
    default:
      return 'Sign-in did not finish. Please try again.';
  }
}

export const POPUP_SIGN_IN_LABEL = 'Sign in with Hartren';
