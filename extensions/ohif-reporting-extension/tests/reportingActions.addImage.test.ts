import { bindReporting } from '../src/reportingActions';

/** bindReporting gives the assistant an includeImageInReport that reads the active viewport's canvas. */
it("the registered includeImageInReport captures the active viewport's canvas into one Image item", async () => {
  const registerCommands = jest.fn();
  const agent = { registerCommands };
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  (canvas as any).toDataURL = jest.fn(() => 'data:image/jpeg;base64,/9j/AAAA');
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
  const servicesManager = {
    services: {
      ohifAssistantService: {
        getAgent: () => agent,
        getSessionId: () => 's1',
        getReportId: () => 'r1',
        forgetSessionOfOtherStudy: () => false,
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
      cornerstoneViewportService: { getCornerstoneViewport: () => ({ canvas }) },
    },
  };

  bindReporting(servicesManager)();

  const commands = registerCommands.mock.calls[0][0];
  expect(await commands.includeImageInReport.commandFn()).toBe('Added the current image to Key images.');
  expect(reportingDataService.createItem).toHaveBeenCalledTimes(1);
  expect(reportingDataService.createItem).toHaveBeenCalledWith(
    { itemType: 'Image', itemText: 'data:image/jpeg;base64,/9j/AAAA' },
    { fromAssistant: true }
  );
});
