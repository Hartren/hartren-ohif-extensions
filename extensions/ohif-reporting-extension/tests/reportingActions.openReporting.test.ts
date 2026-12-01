import { openReporting, viewerCanStartSession } from '../src/reportingActions';

/**
 * Opened directly in a fresh tab, not signed in: Reporting opens with its sign-in prompt and starts no
 * session, so there is no 401 and no "Could not start a reporting session" error on top of the prompt.
 */
function setup() {
  const show = jest.fn();
  const ensureSession = jest.fn(async () => false);
  const reportingStateService = { getState: () => ({ available: true }), open: jest.fn() };
  const ohifAssistantService = {
    isAssistantEnabled: () => false,
    setAssistantEnabled: jest.fn(),
    ensureSession,
    getSessionError: () => null,
  };
  const servicesManager = {
    services: { reportingStateService, ohifAssistantService, uiNotificationService: { show } },
  };
  return { servicesManager, show, ensureSession, reportingStateService, ohifAssistantService };
}

const viewerWith = (status: string) => {
  (window as any).hartrenViewerAuth = {
    getStatus: () => status,
    getLastError: () => null,
    signIn: () => undefined,
    subscribe: () => () => undefined,
  };
};

afterEach(() => {
  delete (window as any).hartrenViewerAuth;
});

it.each(['signed-out', 'select-tenant', 'terms-required', 'no-access'])(
  'viewer %s: opens the panel (its prompt shows) but starts no session and shows no error',
  async status => {
    viewerWith(status);
    const { servicesManager, show, ensureSession, reportingStateService, ohifAssistantService } = setup();
    await expect(openReporting(servicesManager)).resolves.toBe(false);
    expect(reportingStateService.open).toHaveBeenCalled();
    expect(ensureSession).not.toHaveBeenCalled();
    expect(ohifAssistantService.setAssistantEnabled).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    expect(viewerCanStartSession()).toBe(false);
  }
);

it.each(['signed-in', 'embedded'])('viewer %s: starts the session as before', async status => {
  viewerWith(status);
  const { servicesManager, ensureSession, show } = setup();
  ensureSession.mockResolvedValueOnce(true);
  await expect(openReporting(servicesManager)).resolves.toBe(true);
  expect(ensureSession).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalled();
});

it('signed in but the session cannot start: the error is still shown', async () => {
  viewerWith('signed-in');
  const { servicesManager, show } = setup();
  await expect(openReporting(servicesManager)).resolves.toBe(false);
  expect(show).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'error', message: 'Could not start a reporting session. Please try again.' })
  );
});

it('without the viewer sign-in (a configured token or the popup sign-in): starts the session as before', async () => {
  const { servicesManager, ensureSession } = setup();
  await openReporting(servicesManager);
  expect(ensureSession).toHaveBeenCalledTimes(1);
  viewerWith('unavailable');
  await openReporting(servicesManager);
  expect(ensureSession).toHaveBeenCalledTimes(2);
});
