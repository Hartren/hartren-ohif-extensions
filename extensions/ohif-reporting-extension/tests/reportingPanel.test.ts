import { createOhifReportingPanel } from '../src/reportingPanel';

function makeServices(overrides: { available?: boolean; mode?: 'rail' | 'docked' | 'expanded'; ensureSession?: () => Promise<boolean> } = {}) {
  let state = {
    available: overrides.available ?? true,
    mode: overrides.mode ?? ('rail' as 'rail' | 'docked' | 'expanded'),
  };
  const listeners = new Set<(s: typeof state) => void>();
  const emit = () => {
    for (const l of listeners) l({ ...state });
  };
  const reportingStateService = {
    EVENTS: { STATE_CHANGED: 'STATE_CHANGED' },
    getState: () => ({ ...state }),
    open: () => {
      if (state.mode === 'rail') {
        state = { ...state, mode: 'docked' };
        emit();
      }
    },
    dock: () => {
      state = { ...state, mode: 'docked' };
      emit();
    },
    expand: () => {
      state = { ...state, mode: 'expanded' };
      emit();
    },
    collapse: () => {
      state = { ...state, mode: 'rail' };
      emit();
    },
    subscribe: (_event: string, cb: (s: typeof state) => void) => {
      listeners.add(cb);
      return { unsubscribe: () => listeners.delete(cb) };
    },
  };
  let assistantEnabled = false;
  let ensureCalls = 0;
  const ohifAssistantService = {
    isAssistantEnabled: () => assistantEnabled,
    setAssistantEnabled: (v: boolean) => {
      assistantEnabled = v;
    },
    ensureSession: async () => {
      ensureCalls += 1;
      return overrides.ensureSession ? overrides.ensureSession() : true;
    },
  };
  const notifications: unknown[] = [];
  const uiNotificationService = {
    show: (n: unknown) => notifications.push(n),
  };
  return {
    servicesManager: {
      services: { reportingStateService, ohifAssistantService, uiNotificationService },
    },
    getEnsureCalls: () => ensureCalls,
    getNotifications: () => notifications,
  };
}

describe('createOhifReportingPanel', () => {
  it('runs the open path when leaving collapsed and skips it between docked and expanded', async () => {
    const { servicesManager, getEnsureCalls } = makeServices({ mode: 'rail' });
    const panel = createOhifReportingPanel(servicesManager);
    const changes: Array<{ layout: string; previous: string }> = [];
    const off = panel.onLayoutChanged(e => changes.push(e));

    expect(panel.layout).toBe('collapsed');
    expect(await panel.setLayout('docked')).toBe(true);
    expect(panel.layout).toBe('docked');
    expect(getEnsureCalls()).toBe(1);

    expect(await panel.setLayout('expanded')).toBe(true);
    expect(panel.layout).toBe('expanded');
    expect(getEnsureCalls()).toBe(1);

    expect(await panel.toggle()).toBe(true);
    expect(panel.layout).toBe('collapsed');
    off();

    expect(changes).toEqual([
      { layout: 'docked', previous: 'collapsed' },
      { layout: 'expanded', previous: 'docked' },
      { layout: 'collapsed', previous: 'expanded' },
    ]);
  });

  it('returns false and stays collapsed when Reporting is unavailable', async () => {
    const { servicesManager, getEnsureCalls, getNotifications } = makeServices({ available: false, mode: 'rail' });
    const panel = createOhifReportingPanel(servicesManager);

    expect(await panel.toggle()).toBe(false);
    expect(panel.layout).toBe('collapsed');
    expect(getEnsureCalls()).toBe(0);
    expect(getNotifications()).toHaveLength(1);
  });

});

describe('openReporting command', () => {
  const getCommand = (servicesManager: unknown) =>
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('../src/commandsModule').default({ servicesManager }).openReporting.commandFn;

  const cases: Array<'rail' | 'docked' | 'expanded'> = ['rail', 'docked', 'expanded'];
  it.each(cases)('from %s: checks availability, turns the Assistant on, ensures the session, and never shrinks', async mode => {
    const { servicesManager, getEnsureCalls } = makeServices({ mode });
    const { reportingStateService, ohifAssistantService } = servicesManager.services;
    expect(ohifAssistantService.isAssistantEnabled()).toBe(false);

    expect(await getCommand(servicesManager)()).toBe(true);

    expect(getEnsureCalls()).toBe(1);
    expect(ohifAssistantService.isAssistantEnabled()).toBe(true);
    expect(reportingStateService.getState().mode).toBe(mode === 'rail' ? 'docked' : mode);
  });

  it.each(cases)('from %s: warns and returns false when Reporting is unavailable', async mode => {
    const { servicesManager, getEnsureCalls, getNotifications } = makeServices({ available: false, mode });
    const { reportingStateService } = servicesManager.services;

    expect(await getCommand(servicesManager)()).toBe(false);

    expect(getEnsureCalls()).toBe(0);
    expect(getNotifications()).toHaveLength(1);
    expect(reportingStateService.getState().mode).toBe(mode);
  });
});
