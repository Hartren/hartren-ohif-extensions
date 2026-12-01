import React from 'react';
import { POPUP_SIGN_IN_LABEL, popupSignInHint } from '../../utils/popupSignIn';
import type { PopupSignInState } from './usePopupSignIn';
import './PopupSignInCard.css';

/** "Sign in with Hartren" for the Assistant chat, shown while signed out with the popup sign-in. */
const PopupSignInCard = ({ auth }: { auth: PopupSignInState }) => (
  <div className="htrn-popup-signin" role="status" aria-live="polite" data-cy="assistant-signin">
    <p className="htrn-popup-signin-title">Sign in to use the Assistant</p>
    <p className="htrn-popup-signin-hint">{popupSignInHint(auth.lastError)}</p>
    <button
      type="button"
      className="htrn-popup-signin-button"
      onClick={auth.signIn}
      disabled={auth.signingIn}
      aria-busy={auth.signingIn || undefined}
    >
      {auth.signingIn ? 'Signing in…' : POPUP_SIGN_IN_LABEL}
    </button>
  </div>
);

export default PopupSignInCard;
