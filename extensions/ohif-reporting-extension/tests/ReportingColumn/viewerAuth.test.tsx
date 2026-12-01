import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { getViewerAuth, signInPrompt, tenantLabel, useViewerAuthStatus } from '../../src/ReportingColumn/viewerAuth';
import TenantPicker from '../../src/ReportingColumn/TenantPicker';

function fakeApi(initial: string, lastError: string | null = null) {
  let status = initial;
  const listeners = new Set<(s: string) => void>();
  return {
    getStatus: jest.fn(() => status),
    getLastError: jest.fn(() => lastError),
    signIn: jest.fn(),
    signOut: jest.fn(),
    getTenants: jest.fn(() => [
      { id: 't-1', displayName: 'Clinic A', tenantRole: 'admin' },
      { id: 't-2', displayName: null, tenantRole: 'user' },
    ]),
    selectTenant: jest.fn(async (id: string) => id === 't-1'),
    subscribe: jest.fn((l: (s: string) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    }),
    set(next: string, error: string | null = lastError) {
      status = next;
      lastError = error;
      listeners.forEach(l => l(next));
    },
  };
}

function Probe() {
  const { status, lastError, signIn, signOut, tenants, selectTenant } = useViewerAuthStatus();
  const prompt = signInPrompt(status, lastError);
  return prompt ? (
    <div>
      <p>{prompt.title}</p>
      <p>{prompt.hint}</p>
      {prompt.canSignIn && <button onClick={signIn}>Sign in</button>}
      {prompt.pickTenant && <TenantPicker tenants={tenants} onSelect={selectTenant} />}
      {prompt.canSignOut && <button onClick={signOut}>Sign out</button>}
    </div>
  ) : (
    <p>Starting the reporting session</p>
  );
}

afterEach(() => {
  cleanup();
  delete (window as any).hartrenViewerAuth;
});

describe('signInPrompt', () => {
  it('asks to sign in when signed out, and says when the session ended', () => {
    expect(signInPrompt('signed-out', null)).toMatchObject({ title: 'Sign in to use Reporting', canSignIn: true });
    expect(signInPrompt('signed-out', 'session_expired')?.hint).toBe('Your session ended. Sign in again to keep reporting.');
    expect(signInPrompt('signed-out', 'access_denied')?.hint).toBe('Sign-in did not finish. Please try again.');
  });

  it('points to the Hartren site when this build has no viewer sign-in', () => {
    expect(signInPrompt('unavailable', null)).toMatchObject({ canSignIn: false, hint: 'Open this study from www.hartren.com to use Reporting.' });
  });

  it('asks for a tenant, or says there is no access', () => {
    expect(signInPrompt('select-tenant', null)).toMatchObject({ title: 'Choose a tenant', pickTenant: true, canSignIn: false });
    expect(signInPrompt('no-access', 'access_denied')).toMatchObject({ title: 'No access to Reporting', canSignOut: true, canSignIn: false });
  });

  it('keeps "Starting" when embedded, signed in, or on an older viewer build', () => {
    expect(signInPrompt('embedded', null)).toBeNull();
    expect(signInPrompt('signed-in', null)).toBeNull();
    expect(signInPrompt(null, null)).toBeNull();
  });

  it('shows the expired-session message after a 401 that persists, instead of hanging on Starting', () => {
    const expired = 'Your session expired. Sign in again.';
    expect(signInPrompt('signed-in', null, true)).toMatchObject({
      title: expired,
      hint: 'Reopen the study from hartren.com',
      canSignIn: false,
      canSignOut: true,
    });
    expect(signInPrompt('embedded', null, true)).toMatchObject({
      title: expired,
      hint: 'Reopen the study from hartren.com',
      canSignIn: false,
    });
    expect(signInPrompt(null, null, true)?.title).toBe(expired);
  });

  it('does not hide the tenant picker, sign-in, or no-access prompts when no token was sent', () => {
    expect(signInPrompt('select-tenant', null, true)).toMatchObject({
      title: 'Choose a tenant',
      pickTenant: true,
      canSignIn: false,
    });
    expect(signInPrompt('signed-out', null, true)).toMatchObject({
      title: 'Sign in to use Reporting',
      canSignIn: true,
    });
    expect(signInPrompt('no-access', 'access_denied', true)).toMatchObject({
      title: 'No access to Reporting',
      canSignOut: true,
      canSignIn: false,
    });
  });
});

describe('useViewerAuthStatus', () => {
  it('older viewer builds (no window.hartrenViewerAuth): nothing changes', () => {
    expect(getViewerAuth(window)).toBeNull();
    render(<Probe />);
    expect(screen.getByText('Starting the reporting session')).toBeTruthy();
  });

  it('shows the prompt, signs in on click, and follows status changes', () => {
    const api = fakeApi('signed-out');
    (window as any).hartrenViewerAuth = api;
    render(<Probe />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(api.signIn).toHaveBeenCalledTimes(1);

    act(() => api.set('signed-in'));
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(screen.getByText('Starting the reporting session')).toBeTruthy();
  });

  it('a session that ends later brings the prompt back, with its reason', () => {
    const api = fakeApi('signed-in');
    (window as any).hartrenViewerAuth = api;
    render(<Probe />);
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    act(() => api.set('signed-out', 'session_expired'));
    expect(screen.getByText('Your session ended. Sign in again to keep reporting.')).toBeTruthy();
  });
});

describe('tenant choice', () => {
  it('labels a tenant by name, else by id', () => {
    expect(tenantLabel({ id: 't-1', displayName: 'Clinic A' })).toBe('Clinic A');
    expect(tenantLabel({ id: 't-2', displayName: null })).toBe('t-2');
    expect(tenantLabel({ id: 't-3', displayName: '  ' })).toBe('t-3');
  });

  it('lists the tenants, starts the picked one, and follows the status once the session exists', async () => {
    const api = fakeApi('select-tenant');
    (window as any).hartrenViewerAuth = api;
    render(<Probe />);
    expect(screen.getByText('Choose a tenant')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clinic A' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 't-2' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clinic A' }));
    });
    expect(api.selectTenant).toHaveBeenCalledWith('t-1');
    act(() => api.set('signed-in'));
    expect(screen.getByText('Starting the reporting session')).toBeTruthy();
  });

  it('says when a pick did not work, and lets the user try another', async () => {
    const api = fakeApi('select-tenant');
    (window as any).hartrenViewerAuth = api;
    render(<Probe />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 't-2' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('That tenant could not be opened. Try again, or pick another.');
    expect((screen.getByRole('button', { name: 'Clinic A' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('no access: offers sign-out', () => {
    const api = fakeApi('no-access', 'access_denied');
    (window as any).hartrenViewerAuth = api;
    render(<Probe />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(api.signOut).toHaveBeenCalledTimes(1);
  });

  it('a viewer build without tenant support: no picker crash, nothing selected', async () => {
    const api: any = fakeApi('signed-out');
    delete api.getTenants;
    delete api.selectTenant;
    (window as any).hartrenViewerAuth = api;
    let hook: any;
    function Grab() {
      hook = useViewerAuthStatus();
      return null;
    }
    render(<Grab />);
    expect(hook.tenants).toEqual([]);
    await expect(hook.selectTenant('t-1')).resolves.toBe(false);
  });
});

describe('account pages on the website', () => {
  const LINKS = {
    signUp: 'https://site.example/plans',
    acceptTerms: 'https://site.example/accept-terms',
    profile: 'https://site.example/user/profile',
  };

  it('Terms not accepted: asks to accept them on the website, with Continue and the profile', () => {
    expect(signInPrompt('terms-required', null)).toMatchObject({
      title: 'Accept the Terms of Use',
      canSignIn: false,
      canSignOut: true,
      acceptTerms: true,
      showProfile: true,
    });
    expect(signInPrompt('terms-required', null, true)?.title).toBe('Accept the Terms of Use');
    expect(signInPrompt('signed-out', null)?.canSignUp).toBe(true);
    expect(signInPrompt('no-access', null)?.showProfile).toBe(true);
  });

  function LinksProbe() {
    const { links, recheckTerms } = useViewerAuthStatus();
    const [ready, setReady] = React.useState<string>('');
    return (
      <div>
        <p data-testid="links">{links ? `${links.signUp} ${links.acceptTerms} ${links.profile}` : 'none'}</p>
        <button onClick={() => void recheckTerms().then(r => setReady(String(r)))}>Continue</button>
        <p data-testid="ready">{ready}</p>
      </div>
    );
  }

  it('reads the links and rechecks the Terms on viewer builds that have them', async () => {
    const api = { ...fakeApi('terms-required'), getAccountLinks: jest.fn(() => LINKS), recheckTerms: jest.fn(async () => true) };
    (window as any).hartrenViewerAuth = api;
    render(<LinksProbe />);
    expect(screen.getByTestId('links').textContent).toBe(`${LINKS.signUp} ${LINKS.acceptTerms} ${LINKS.profile}`);
    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });
    expect(api.recheckTerms).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ready').textContent).toBe('true');
  });

  it('older viewer builds and non-https links: no links, and Continue resolves false', async () => {
    (window as any).hartrenViewerAuth = fakeApi('terms-required');
    render(<LinksProbe />);
    expect(screen.getByTestId('links').textContent).toBe('none');
    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });
    expect(screen.getByTestId('ready').textContent).toBe('false');
    cleanup();
    (window as any).hartrenViewerAuth = { ...fakeApi('signed-out'), getAccountLinks: () => ({ ...LINKS, signUp: 'javascript:alert(1)' }) };
    render(<LinksProbe />);
    expect(screen.getByTestId('links').textContent).toBe('none');
  });
});

describe('TenantPicker', () => {
  afterEach(cleanup);

  it('renders a "Tenants" list, holds every button while a pick is pending, and says when it failed', async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const onSelect = jest.fn(() => new Promise<boolean>(resolve => (finish = resolve)));
    render(
      <TenantPicker
        tenants={[
          { id: 't-1', displayName: 'Clinic A' },
          { id: 't-2', displayName: null },
        ]}
        onSelect={onSelect}
      />
    );
    const list = screen.getByRole('list', { name: 'Tenants' });
    expect(Array.from(list.querySelectorAll('button')).map(b => b.textContent)).toEqual(['Clinic A', 't-2']);
    fireEvent.click(screen.getByRole('button', { name: 'Clinic A' }));
    expect(onSelect).toHaveBeenCalledWith('t-1');
    expect(screen.getByRole('button', { name: 'Clinic A' }).getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: 't-2' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 't-2' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    await act(async () => finish(false));
    expect(screen.getByRole('alert').textContent).toBe('That tenant could not be opened. Try again, or pick another.');
    expect((screen.getByRole('button', { name: 't-2' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
