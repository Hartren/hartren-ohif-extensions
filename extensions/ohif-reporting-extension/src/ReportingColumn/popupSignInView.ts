import {
  POPUP_SIGN_IN_LABEL,
  popupSignInHint,
  type PopupViewerAuth,
} from '../../../ohif-assistant-extension/src/utils/popupSignIn';
import type { signInPrompt } from './viewerAuth';

type Prompt = ReturnType<typeof signInPrompt>;

/**
 * With "Sign in with Hartren" (`config.hartren`) the session starts only once signed in, and again
 * after a sign-in without a reload. Other viewers start it as before.
 */
export function waitsForPopupSignIn(popup: Pick<PopupViewerAuth, 'getStatus'> | null): boolean {
  if (!popup) return false;
  try {
    return popup.getStatus() !== 'signed-in';
  } catch {
    return true;
  }
}

/** The sign-in prompt with the popup sign-in's button label and hint. Other viewers keep "Sign in". */
export function popupSignInView(
  prompt: Prompt,
  lastError: string | null,
  popup: Pick<PopupViewerAuth, 'isSigningIn'> | null
): { prompt: Prompt; signInLabel: string; signingIn: boolean } {
  if (!popup) return { prompt, signInLabel: 'Sign in', signingIn: false };
  const signingIn = !!popup.isSigningIn();
  return {
    prompt: prompt && prompt.canSignIn ? { ...prompt, hint: popupSignInHint(lastError) } : prompt,
    signInLabel: signingIn ? 'Signing in…' : POPUP_SIGN_IN_LABEL,
    signingIn,
  };
}
