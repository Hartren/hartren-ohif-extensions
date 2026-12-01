import fs from 'fs';
import path from 'path';
import { popupSignInView, waitsForPopupSignIn } from '../../src/ReportingColumn/popupSignInView';
import { signInPrompt } from '../../src/ReportingColumn/viewerAuth';

const popup = (status: string, signingIn = false) => ({ getStatus: () => status as any, isSigningIn: () => signingIn });
const source = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');

describe('Reporting "Sign in with Hartren"', () => {
  it('other viewers keep their "Sign in" button and hint, and start the session as before', () => {
    const prompt = signInPrompt('signed-out', null);
    expect(popupSignInView(prompt, null, null)).toEqual({ prompt, signInLabel: 'Sign in', signingIn: false });
    expect(waitsForPopupSignIn(null)).toBe(false);
  });

  it('labels the button and uses the popup hint', () => {
    const view = popupSignInView(signInPrompt('signed-out', null), null, popup('signed-out'));
    expect(view.signInLabel).toBe('Sign in with Hartren');
    expect(view.prompt).toMatchObject({ title: 'Sign in to use Reporting', canSignIn: true });
    expect(view.prompt?.hint).toMatch(/Assistant and Reporting/);
    expect(popupSignInView(signInPrompt('signed-out', 'session_expired'), 'session_expired', popup('signed-out')).prompt?.hint).toBe(
      'Your session ended. Sign in again to continue.'
    );
  });

  it('shows the button busy while the popup is open', () => {
    const view = popupSignInView(signInPrompt('signed-out', null), null, popup('signed-out', true));
    expect(view).toMatchObject({ signInLabel: 'Signing in…', signingIn: true });
  });

  it('leaves no prompt once signed in', () => {
    expect(popupSignInView(signInPrompt('signed-in', null), null, popup('signed-in')).prompt).toBeNull();
  });

  it('waits for the sign-in before starting the session, then starts it', () => {
    expect(waitsForPopupSignIn(popup('signed-out'))).toBe(true);
    expect(waitsForPopupSignIn(popup('signed-in'))).toBe(false);
    expect(waitsForPopupSignIn({ getStatus: () => { throw new Error('x'); } })).toBe(true);
    // The panel's start effect re-runs when the sign-in finishes (no reload).
    expect(source).toMatch(/!sessionId && !awaitingPopupSignIn\)/);
    // ...and when the viewer's own sign-in status changes (signed in, tenant picked, Terms accepted).
    expect(source).toMatch(/\[state\.hasOpened, sessionId, servicesManager, awaitingPopupSignIn, viewerAuth\.status\]/);
  });
});
