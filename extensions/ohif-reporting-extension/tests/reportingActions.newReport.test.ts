import fs from 'fs';
import path from 'path';
import { NEW_REPORT_FAILED, startNewReport } from '../src/reportingActions';

// New report in the Reporting header, on the chat's New path (createAndStartNewSession).
function setup(overrides: { create?: jest.Mock; flush?: jest.Mock; noCreate?: boolean } = {}) {
  const order: string[] = [];
  const reportingDataService: any = {
    flushAutosave: overrides.flush ?? jest.fn(async () => { order.push('flush'); return true; }),
  };
  const ohifAssistantService: any = overrides.noCreate
    ? {}
    : { createAndStartNewSession: overrides.create ?? jest.fn(async () => { order.push('create'); return { sessionId: 's-2' }; }) };
  const uiNotificationService = { show: jest.fn() };
  const servicesManager = { services: { reportingDataService, ohifAssistantService, uiNotificationService } };
  return { servicesManager, reportingDataService, ohifAssistantService, uiNotificationService, order };
}

describe('startNewReport', () => {
  it('saves what is on screen to the current report, then starts a new session for the study', async () => {
    const { servicesManager, ohifAssistantService, uiNotificationService, order } = setup();
    await expect(startNewReport(servicesManager)).resolves.toBe(true);
    expect(ohifAssistantService.createAndStartNewSession).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['flush', 'create']);
    expect(uiNotificationService.show).not.toHaveBeenCalled();
  });

  it('no session came back: says so and returns false', async () => {
    const { servicesManager, uiNotificationService } = setup({ create: jest.fn(async () => null) });
    await expect(startNewReport(servicesManager)).resolves.toBe(false);
    expect(uiNotificationService.show).toHaveBeenCalledWith(expect.objectContaining({ message: NEW_REPORT_FAILED }));
  });

  it('a failing call never throws', async () => {
    const { servicesManager, uiNotificationService } = setup({ create: jest.fn(async () => { throw new Error('offline'); }) });
    await expect(startNewReport(servicesManager)).resolves.toBe(false);
    expect(uiNotificationService.show).toHaveBeenCalledWith(expect.objectContaining({ message: NEW_REPORT_FAILED }));
  });

  it('no Assistant service: says so and returns false', async () => {
    const { servicesManager } = setup({ noCreate: true });
    await expect(startNewReport(servicesManager)).resolves.toBe(false);
  });
});

describe('the New report button', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');
  const actions = source.slice(source.indexOf('rpt-header-actions'));

  it('is a small icon button with a tooltip beside Expand / Dock', () => {
    const button = actions.indexOf('data-testid="rpt-new-report"');
    const toggle = actions.indexOf('rpt-toggle');
    expect(button).toBeGreaterThan(-1);
    expect(button).toBeLessThan(toggle);
    const tag = actions.slice(actions.lastIndexOf('<button', button), button);
    expect(tag).toMatch(/className="rpt-icon-button rpt-new-report"/);
    expect(tag).toMatch(/title="New report"/);
    expect(tag).toMatch(/aria-label=/);
    expect(tag).toMatch(/onClick=\{onNewReport\}/);
  });

  it('asks first when the report has data or changes not saved yet', () => {
    const handler = source.slice(source.indexOf('const onNewReport'), source.indexOf('const onPrelim'));
    expect(handler).toMatch(/openReportHasData\(reportingDataService\) \|\| reportingDataService\.hasUnsavedLetter\?\.\(\)\)\s*\{\s*setDialog\('newReport'\)/);
    expect(handler).toMatch(/void runNewReport\(\)/);
    expect(source).toMatch(/dialog === 'newReport' && \(\s*<ConfirmDialog/);
  });
});
