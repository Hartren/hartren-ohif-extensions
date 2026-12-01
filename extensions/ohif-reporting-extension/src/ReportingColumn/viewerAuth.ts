import { useEffect, useState } from 'react';
import { SESSION_EXPIRED_MESSAGE } from '../../../ohif-assistant-extension/src/utils/viewerAuthClient';

/**
 * The viewer's sign-in state for Reporting, published by the viewer as
 * `window.hartrenViewerAuth`. It holds no token.
 * Viewer builds without it return null here, and the panel behaves as before.
 */
export type ViewerAuthStatus =
  | 'embedded'
  | 'signed-in'
  | 'signed-out'
  | 'unavailable'
  /** Signed in with the viewer's own sign-in, in several tenants: pick one. */
  | 'select-tenant'
  /** Signed in, but the account has no tenant on this backend. */
  | 'no-access'
  /** Signed in, but the account has not accepted the current Terms of Use yet. */
  | 'terms-required';

/** Pages on the Hartren website for what the viewer does not do itself. Newer viewer builds. */
export type AccountLinks = { signUp: string; acceptTerms: string; profile: string };

/** A tenant the user can pick (no token). `displayName` may be null; then the id is shown. */
export type ViewerTenant = { id: string; displayName: string | null; tenantRole?: string };

export type ViewerAuthApi = {
  getStatus(): ViewerAuthStatus;
  getLastError(): string | null;
  signIn(): void;
  signOut?(): void;
  /** Newer viewer builds. */
  getTenants?(): ViewerTenant[];
  /** The tenant picked in this tab, or null. Present on viewer builds that expose a selected tenant. */
  getSelectedTenant?(): string | null;
  selectTenant?(tenantId: string): Promise<boolean>;
  /** Newer viewer builds: sign-up, Terms and profile pages on the website, or null. */
  getAccountLinks?(): AccountLinks | null;
  /** Newer viewer builds: reads the Terms status again. Resolves true when Reporting can start. */
  recheckTerms?(): Promise<boolean>;
  /** Newer viewer builds: the signed-in user's name for the viewer's user menu, or null (embedded, signed out). */
  getUserName?(): string | null;
  /** Newer viewer builds: the tenant of the current session, or null (embedded, signed out). */
  getActiveTenant?(): string | null;
  /** Newer viewer builds: fetches the account's tenants again (the user menu's switch list). */
  loadTenants?(): Promise<ViewerTenant[]>;
  subscribe(listener: (status: ViewerAuthStatus) => void): () => void;
};

export function getViewerAuth(win: any = typeof window === 'undefined' ? undefined : window): ViewerAuthApi | null {
  const api = win?.hartrenViewerAuth;
  return api && typeof api.getStatus === 'function' && typeof api.subscribe === 'function' ? api : null;
}

type AuthState = {
  status: ViewerAuthStatus | null;
  lastError: string | null;
  tenants: ViewerTenant[];
  links: AccountLinks | null;
};

/** Only https links from the viewer are shown. */
function readLinks(api: ViewerAuthApi | null): AccountLinks | null {
  let links: AccountLinks | null = null;
  try {
    links = api?.getAccountLinks?.() ?? null;
  } catch {
    return null;
  }
  const https = (value: unknown) => typeof value === 'string' && value.startsWith('https://');
  return links && https(links.signUp) && https(links.acceptTerms) && https(links.profile) ? links : null;
}

export function useViewerAuthStatus(): AuthState & {
  signIn: () => void;
  signOut: () => void;
  /** Starts the session for this tenant. Resolves false if the viewer could not (the prompt says so). */
  selectTenant: (tenantId: string) => Promise<boolean>;
  /** After accepting the Terms on the website. Resolves true when Reporting can start. */
  recheckTerms: () => Promise<boolean>;
} {
  const api = getViewerAuth();
  const read = (status: ViewerAuthStatus | null = api?.getStatus() ?? null): AuthState => ({
    status,
    lastError: api?.getLastError?.() ?? null,
    tenants: status === 'select-tenant' ? (api?.getTenants?.() ?? []) : [],
    links: readLinks(api),
  });
  // Status, last error and the tenants to pick from change together, so they share one state.
  const [auth, setAuth] = useState<AuthState>(() => read());
  useEffect(() => {
    if (!api) {
      return undefined;
    }
    setAuth(read());
    return api.subscribe(status => setAuth(read(status)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  return {
    ...auth,
    signIn: () => api?.signIn(),
    signOut: () => api?.signOut?.(),
    selectTenant: async tenantId => (api?.selectTenant ? api.selectTenant(tenantId).catch(() => false) : false),
    recheckTerms: async () => (api?.recheckTerms ? api.recheckTerms().catch(() => false) : false),
  };
}

/** Accessible name of the tenant list. The viewer's user menu uses the same wording. */
export const TENANT_LIST_LABEL = 'Tenants';
/** Shown when the viewer could not start a session for the picked tenant. The viewer's user menu uses the same text. */
export const TENANT_OPEN_FAILED = 'That tenant could not be opened. Try again, or pick another.';

/** Label for a tenant in the picker (and the viewer's user menu): its name, else its id. */
export function tenantLabel(tenant: ViewerTenant): string {
  return tenant.displayName?.trim() || tenant.id;
}

export { SESSION_EXPIRED_MESSAGE };

/** What the panel shows while there is no reporting session, or null to keep "Starting". */
export function signInPrompt(
  status: ViewerAuthStatus | null,
  lastError: string | null,
  sessionExpired = false
): {
  title: string;
  hint: string;
  canSignIn: boolean;
  pickTenant?: boolean;
  canSignOut?: boolean;
  /** Offer "Create an account" (the website's sign-up), when the viewer has the link. */
  canSignUp?: boolean;
  /** Offer "Accept the Terms of Use" on the website and "Continue" once accepted. */
  acceptTerms?: boolean;
  /** Offer "Your profile" on the website. */
  showProfile?: boolean;
} | null {
  if (status === 'select-tenant') {
    return {
      title: 'Choose a tenant',
      hint: 'Your Hartren account is in more than one tenant. Pick the one to report for.',
      canSignIn: false,
      pickTenant: true,
    };
  }
  if (status === 'terms-required') {
    return {
      title: 'Accept the Terms of Use',
      hint: 'Your Hartren account has not accepted the current Terms of Use. Accept them on the Hartren website, then continue here.',
      canSignIn: false,
      canSignOut: true,
      acceptTerms: true,
      showProfile: true,
    };
  }
  if (status === 'no-access') {
    return {
      title: 'No access to Reporting',
      hint: 'Your Hartren account is not in a tenant that uses this viewer. Ask your tenant admin to add you.',
      canSignIn: false,
      canSignOut: true,
      showProfile: true,
    };
  }
  if (status === 'signed-out') {
    return {
      title: 'Sign in to use Reporting',
      hint:
        lastError === 'session_expired'
          ? 'Your session ended. Sign in again to keep reporting.'
          : lastError
            ? 'Sign-in did not finish. Please try again.'
            : 'Viewing works without signing in. Reporting needs your Hartren account.',
      canSignIn: true,
      canSignUp: true,
    };
  }
  if (status === 'unavailable') {
    return {
      title: 'Reporting needs you to be signed in',
      hint: 'Open this study from www.hartren.com to use Reporting.',
      canSignIn: false,
    };
  }
  // Only after a token was sent and the refresh failed: never hide the tenant picker,
  // sign-in, or no-access prompts for users who do not have a session yet.
  if (sessionExpired && (status === 'embedded' || status === 'signed-in' || status == null)) {
    return {
      title: SESSION_EXPIRED_MESSAGE,
      hint: 'Reopen the study from hartren.com',
      canSignIn: false,
      canSignOut: status === 'signed-in',
    };
  }
  return null;
}
