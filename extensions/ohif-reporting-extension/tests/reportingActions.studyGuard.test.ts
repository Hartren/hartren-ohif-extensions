import { bindReporting } from '../src/reportingActions';

/**
 * A turn started on another study can still be running when this study's report is open. The report
 * commands are registered through ohifAssistantService.guardCommandsForStudyOnScreen, so they write
 * nothing then. Synthetic data only.
 */
function setup(turnIsForThisStudy: { value: boolean }) {
  const registerCommands = jest.fn();
  const reportingDataService = {
    setSession: jest.fn(),
    getSession: () => ({ sessionId: 's1', reportId: 'r1' }),
    isLocked: () => false,
    createItem: jest.fn(async (input: any) => ({ itemID: 'N1', ...input })),
    getLetterState: () => ({}),
    isReportStale: () => false,
    getSelectedTemplate: () => null,
    onStaleChange: () => () => undefined,
    onTemplateChange: () => () => undefined,
    subscribe: () => ({ unsubscribe: () => undefined }),
  };
  const guard = (commands: Record<string, any>) =>
    Object.fromEntries(
      Object.entries(commands).map(([name, def]) => [
        name,
        { ...def, commandFn: (...args: any[]) => (turnIsForThisStudy.value ? def.commandFn(...args) : 'Skipped') },
      ])
    );
  const servicesManager = {
    services: {
      ohifAssistantService: {
        getAgent: () => ({ registerCommands }),
        getSessionId: () => 's1',
        getReportId: () => 'r1',
        forgetSessionOfOtherStudy: () => false,
        guardCommandsForStudyOnScreen: jest.fn(guard),
      },
      reportingStateService: {
        setAvailable: jest.fn(),
        resetReport: jest.fn(),
        setLetter: jest.fn(),
        setStale: jest.fn(),
        setTemplateName: jest.fn(),
      },
      reportingDataService,
      assistantStateService: { EVENTS: { ACTIVE_SESSION_CHANGED: 'changed' }, subscribe: () => ({ unsubscribe: () => undefined }) },
      viewportGridService: { getState: () => ({ activeViewportId: 'vp1' }) },
    },
  };
  bindReporting(servicesManager)();
  return { commands: registerCommands.mock.calls[0][0], reportingDataService, servicesManager };
}

it('the report commands go through the study guard: a finding from another study\'s turn is not written', async () => {
  const forThisStudy = { value: false };
  const { commands, reportingDataService, servicesManager } = setup(forThisStudy);
  expect(servicesManager.services.ohifAssistantService.guardCommandsForStudyOnScreen).toHaveBeenCalledTimes(1);
  expect(await commands.recordFinding.commandFn({ finding: 'synthetic finding' })).toBe('Skipped');
  expect(await commands.recordImpression.commandFn({ impression: 'synthetic impression' })).toBe('Skipped');
  expect(reportingDataService.createItem).not.toHaveBeenCalled();

  forThisStudy.value = true;
  await commands.recordFinding.commandFn({ finding: 'synthetic finding' });
  expect(reportingDataService.createItem).toHaveBeenCalledTimes(1);
});
