import { generateBlockedMessage, openReporting, updateReport } from '../src/reportingActions';

/*
 * Generate while the viewer has no usable session: say why nothing happened, instead of returning silently.
 * Passive opens of the panel stay silent, because the panel shows its own sign-in prompt.
 */

function setup() {
  const show = jest.fn();
  const ensureSession = jest.fn(async () => true);
  const state = { updating: false, available: true, view: 'data' };
  const reportingStateService = {
    getState: () => state,
    open: jest.fn(),
    setView: jest.fn(),
    setUpdating: jest.fn((updating: boolean) => (state.updating = updating)),
    markRendered: jest.fn(),
  };
  const reportingDataService = {
    isLocked: () => false,
    flushPendingEdits: jest.fn(async () => true),
    initialize: jest.fn(),
    isReady: () => true,
    getInitState: () => 'ready',
    updateReport: jest.fn(async () => true),
  };
  const servicesManager = {
    services: {
      reportingStateService,
      reportingDataService,
      uiNotificationService: { show },
      ohifAssistantService: { isAssistantEnabled: () => true, setAssistantEnabled: jest.fn(), ensureSession },
      assistantStateService: {},
    },
  };
  return { servicesManager, show, ensureSession, reportingStateService, reportingDataService };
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
  'Generate while the viewer is %s shows a warning and renders nothing',
  async status => {
    viewerWith(status);
    const { servicesManager, show, ensureSession, reportingDataService } = setup();
    await updateReport(servicesManager);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning', message: generateBlockedMessage(status) })
    );
    expect(ensureSession).not.toHaveBeenCalled();
    expect(reportingDataService.updateReport).not.toHaveBeenCalled();
  }
);

it('the signed-out message says the session ended and what to do next', () => {
  expect(generateBlockedMessage('signed-out')).toMatch(/session ended/);
  expect(generateBlockedMessage('signed-out')).toMatch(/Sign in again/);
  expect(generateBlockedMessage('select-tenant')).toMatch(/Choose a tenant/);
  expect(generateBlockedMessage('terms-required')).toMatch(/Terms of Use/);
  expect(generateBlockedMessage('no-access')).toMatch(/no access/);
});

it.each(['signed-out', 'select-tenant', 'terms-required', 'no-access'])(
  'opening the panel passively while the viewer is %s stays silent',
  async status => {
    viewerWith(status);
    const { servicesManager, show } = setup();
    await expect(openReporting(servicesManager)).resolves.toBe(false);
    expect(show).not.toHaveBeenCalled();
  }
);

it.each(['signed-in', 'embedded'])('Generate while the viewer is %s runs as before, with no warning', async status => {
  viewerWith(status);
  const { servicesManager, show, ensureSession, reportingDataService } = setup();
  await updateReport(servicesManager);
  expect(ensureSession).toHaveBeenCalledTimes(1);
  expect(reportingDataService.updateReport).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }));
});
