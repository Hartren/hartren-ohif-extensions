import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

jest.mock('../../src/ui/AssistantChatPanel/AssistantChatPanel', () => ({
  __esModule: true,
  default: () => <div data-testid="chatbot" />,
}));

import AssistantPanel from '../../src/ui/AssistantPanel/AssistantPanel';

function fakePopupAuth(initial: 'signed-in' | 'signed-out', lastError: string | null = null) {
  let status = initial;
  let signingIn = false;
  const listeners = new Set<(s: string) => void>();
  return {
    popupSignIn: true as const,
    getStatus: () => status,
    getLastError: () => lastError,
    isSigningIn: () => signingIn,
    signIn: jest.fn(() => {
      signingIn = true;
      listeners.forEach(l => l(status));
    }),
    signOut: jest.fn(),
    subscribe: (l: (s: string) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set(next: 'signed-in' | 'signed-out', error: string | null = null) {
      status = next;
      lastError = error;
      signingIn = false;
      listeners.forEach(l => l(next));
    },
  };
}

const servicesManager = { services: { assistantStateService: { setChatPanelVisible: jest.fn() } } };

afterEach(() => {
  cleanup();
  delete (window as any).hartrenViewerAuth;
});

describe('Assistant "Sign in with Hartren"', () => {
  it('is not shown without the popup sign-in: the chat shows as before', () => {
    render(<AssistantPanel servicesManager={servicesManager} />);
    expect(screen.getByTestId('chatbot')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign in with Hartren' })).toBeNull();
  });

  it('is not shown for a viewer sign-in that is not the popup one', () => {
    (window as any).hartrenViewerAuth = { getStatus: () => 'signed-out', subscribe: () => () => undefined };
    render(<AssistantPanel servicesManager={servicesManager} />);
    expect(screen.getByTestId('chatbot')).toBeTruthy();
  });

  it('shows the button when signed out, signs in on click, then shows the chat', () => {
    const auth = fakePopupAuth('signed-out');
    (window as any).hartrenViewerAuth = auth;
    render(<AssistantPanel servicesManager={servicesManager} />);
    expect(screen.queryByTestId('chatbot')).toBeNull();
    expect(screen.getByText('Sign in to use the Assistant')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Hartren' }));
    expect(auth.signIn).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole('button', { name: 'Signing in…' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);

    act(() => auth.set('signed-in'));
    expect(screen.getByTestId('chatbot')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign in with Hartren' })).toBeNull();
  });

  it('comes back with the reason when the session ends', () => {
    const auth = fakePopupAuth('signed-in');
    (window as any).hartrenViewerAuth = auth;
    render(<AssistantPanel servicesManager={servicesManager} />);
    expect(screen.getByTestId('chatbot')).toBeTruthy();
    act(() => auth.set('signed-out', 'session_expired'));
    expect(screen.getByText('Your session ended. Sign in again to continue.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in with Hartren' })).toBeTruthy();
  });

  it('says when the browser blocked the window', () => {
    (window as any).hartrenViewerAuth = fakePopupAuth('signed-out', 'popup_blocked');
    render(<AssistantPanel servicesManager={servicesManager} />);
    expect(screen.getByText(/Allow pop-ups for this site/)).toBeTruthy();
  });
});
