import { useEffect, useState } from 'react';
import { getPopupViewerAuth, type PopupAuthStatus } from '../../utils/popupSignIn';

export type PopupSignInState = {
  /** False when the viewer does not use the popup sign-in (it has its own token or sign-in). */
  enabled: boolean;
  status: PopupAuthStatus | null;
  lastError: string | null;
  signingIn: boolean;
  signIn: () => void;
  signOut: () => void;
};

/** The popup sign-in state (`config.hartren`), kept current. Holds no token. */
export function usePopupSignIn(win: any = typeof window === 'undefined' ? undefined : window): PopupSignInState {
  const api = getPopupViewerAuth(win);
  const read = () => ({
    status: api?.getStatus() ?? null,
    lastError: api?.getLastError() ?? null,
    signingIn: api?.isSigningIn() ?? false,
  });
  const [state, setState] = useState(read);
  useEffect(() => {
    if (!api) return undefined;
    setState(read());
    return api.subscribe(() => setState(read()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  return {
    enabled: !!api,
    ...state,
    signIn: () => api?.signIn(),
    signOut: () => api?.signOut(),
  };
}
