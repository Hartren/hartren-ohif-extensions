import { bindReporting } from '../src/reportingActions';

function services(forgot: boolean) {
  let sessionId: string | null = 'first-study-session';
  const ohifAssistantService = {
    getAgent: () => ({ registerCommands: jest.fn() }),
    getSessionId: () => sessionId,
    getReportId: () => (sessionId ? 'r' : null),
    forgetSessionOfOtherStudy: jest.fn(() => {
      if (forgot) sessionId = null;
      return forgot;
    }),
  };
  const reportingStateService = {
    setAvailable: jest.fn(),
    resetReport: jest.fn(),
    setLetter: jest.fn(),
    setStale: jest.fn(),
    setTemplateName: jest.fn(),
  };
  const reportingDataService = {
    setSession: jest.fn(),
    getLetterState: () => ({}),
    isReportStale: () => false,
    getSelectedTemplate: () => null,
    onStaleChange: () => () => undefined,
    onTemplateChange: () => () => undefined,
    subscribe: () => ({ unsubscribe: () => undefined }),
  };
  const assistantStateService = {
    EVENTS: { ACTIVE_SESSION_CHANGED: 'changed' },
    subscribe: () => ({ unsubscribe: () => undefined }),
  };
  return {
    servicesManager: { services: { ohifAssistantService, reportingStateService, reportingDataService, assistantStateService } },
    ohifAssistantService,
    reportingStateService,
    reportingDataService,
  };
}

describe('entering the viewer on another study', () => {
  it("does not show the previous study's report", () => {
    const s = services(true);
    bindReporting(s.servicesManager)();
    expect(s.ohifAssistantService.forgetSessionOfOtherStudy).toHaveBeenCalled();
    expect(s.reportingStateService.resetReport).toHaveBeenCalledTimes(1);
    expect(s.reportingDataService.setSession).toHaveBeenLastCalledWith(null);
  });

  it('keeps the report of the same study', () => {
    const s = services(false);
    bindReporting(s.servicesManager)();
    expect(s.reportingStateService.resetReport).not.toHaveBeenCalled();
    expect(s.reportingDataService.setSession).toHaveBeenLastCalledWith({ sessionId: 'first-study-session', reportId: 'r' });
  });
});
