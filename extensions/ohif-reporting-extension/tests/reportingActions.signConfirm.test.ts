import fs from 'fs';
import path from 'path';
import { openSignConfirmation, SIGN_CONFIRM_ANSWERS } from '../src/reportingActions';
import { createAssistantCommands } from '../src/reporting/assistant/commands';
import { ALREADY_SIGNED_MESSAGE, initialReportingState } from '../src/services/ReportingStateService/reportingState';

// The Assistant's signReport opens the Sign confirmation popup, and never signs.
function setup(stateOverrides: Record<string, any> = {}) {
  const state = {
    ...initialReportingState,
    available: true,
    mode: 'docked',
    hasRendered: true,
    isStale: false,
    status: 'draft',
    updating: false,
    saving: false,
    ...stateOverrides,
  };
  const reportingDataService: any = {
    requestSignConfirm: jest.fn(),
    sign: jest.fn(async () => true),
  };
  const reportingStateService: any = { getState: () => state, open: jest.fn() };
  const ohifAssistantService: any = { isAssistantEnabled: () => true, ensureSession: jest.fn(async () => true) };
  const uiNotificationService = { show: jest.fn() };
  const servicesManager = { services: { reportingDataService, reportingStateService, ohifAssistantService, uiNotificationService } };
  return { servicesManager, reportingDataService, reportingStateService, ohifAssistantService, uiNotificationService };
}

describe('openSignConfirmation (the Assistant signReport)', () => {
  it('asks the Reporting column for the Sign confirmation and does not sign', async () => {
    const { servicesManager, reportingDataService } = setup();
    await expect(openSignConfirmation(servicesManager)).resolves.toBe(SIGN_CONFIRM_ANSWERS.opened);
    expect(reportingDataService.requestSignConfirm).toHaveBeenCalledTimes(1);
    expect(reportingDataService.sign).not.toHaveBeenCalled();
  });

  it('required fields empty: opens the popup, which lists them, and says which; never signs', async () => {
    const { servicesManager, reportingDataService } = setup();
    reportingDataService.getRequiredFieldCheck = jest.fn(() => ({
      mode: 'block',
      blocked: true,
      missing: [{ label: 'Indication', field: null }, { label: 'Impression', field: null }],
    }));
    await expect(openSignConfirmation(servicesManager)).resolves.toBe(
      'These required fields are empty. Fill them in before signing. Empty: Indication, Impression.'
    );
    expect(reportingDataService.requestSignConfirm).toHaveBeenCalledTimes(1);
    expect(reportingDataService.sign).not.toHaveBeenCalled();
  });

  it('from the collapsed rail, opens the panel first so the popup is on screen', async () => {
    const { servicesManager, reportingDataService, reportingStateService } = setup({ mode: 'rail' });
    await expect(openSignConfirmation(servicesManager)).resolves.toBe(SIGN_CONFIRM_ANSWERS.opened);
    expect(reportingStateService.open).toHaveBeenCalled();
    expect(reportingDataService.requestSignConfirm).toHaveBeenCalledTimes(1);
  });

  it('a signed report: answers that it is already signed, opens nothing', async () => {
    const { servicesManager, reportingDataService } = setup({ status: 'signed' });
    await expect(openSignConfirmation(servicesManager)).resolves.toBe(ALREADY_SIGNED_MESSAGE);
    expect(reportingDataService.requestSignConfirm).not.toHaveBeenCalled();
    expect(reportingDataService.sign).not.toHaveBeenCalled();
  });

  it.each([
    [{ hasRendered: false }, 'Generate the report before signing.'],
    [{ isStale: true }, 'Update the report before signing, so the signature covers what is on screen.'],
    [{ saving: true }, 'The report cannot be signed right now.'],
  ])('cannot sign (%o): shows and answers the Sign button message, opens nothing', async (overrides, message) => {
    const { servicesManager, reportingDataService, uiNotificationService } = setup(overrides);
    await expect(openSignConfirmation(servicesManager)).resolves.toBe(message);
    expect(reportingDataService.requestSignConfirm).not.toHaveBeenCalled();
    expect(JSON.stringify(uiNotificationService.show.mock.calls)).toContain(message);
  });

  it.each([
    ['requestSignConfirm throws', (h: any) => { h.reportingDataService.requestSignConfirm.mockImplementation(() => { throw new Error('TypeError: token=abc at internal.js:12'); }); }],
    ['the state read throws', (h: any) => { h.reportingStateService.getState = () => { throw new Error('internal state detail'); }; }],
  ])('a failure (%s) answers in fixed, user-safe words, never the error text', async (_label, breakIt) => {
    const harness = setup();
    breakIt(harness);
    const answer = await openSignConfirmation(harness.servicesManager);
    expect(answer).toBe(SIGN_CONFIRM_ANSWERS.unavailable);
    expect(answer).not.toMatch(/token|internal|TypeError/);
    expect(harness.reportingDataService.sign).not.toHaveBeenCalled();
  });

  it('is the Assistant signReport command: the command returns what the host says and never signs', async () => {
    const { servicesManager, reportingDataService } = setup();
    const service: any = { ...reportingDataService, sign: reportingDataService.sign };
    const commands: any = createAssistantCommands(service, { openSignConfirmation: () => openSignConfirmation(servicesManager) });
    await expect(commands.signReport.commandFn()).resolves.toBe(SIGN_CONFIRM_ANSWERS.opened);
    expect(reportingDataService.requestSignConfirm).toHaveBeenCalledTimes(1);
    expect(reportingDataService.sign).not.toHaveBeenCalled();
  });
});

describe('the Reporting column wires the Sign confirmation request', () => {
  const column = fs.readFileSync(path.join(__dirname, '../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');
  const actions = fs.readFileSync(path.join(__dirname, '../src/reportingActions.ts'), 'utf8');

  it('opens the same sign dialog, only when Sign is allowed for the report on screen', () => {
    expect(column).toMatch(/REPORTING_EVENTS\.SIGN_CONFIRM_REQUESTED[\s\S]{0,120}if \(canSign\(stateRef\.current\)\)[\s\S]{0,60}setDialog\(current => current \?\? 'sign'\)/);
  });

  it('signs only from the dialog Confirm, never from the request', () => {
    expect(column.match(/await signReport\(servicesManager\)/g)).toHaveLength(1);
    expect(column).toMatch(/const confirm = async \(\) => \{[\s\S]*await signReport\(servicesManager\)/);
    const opener = actions.slice(actions.indexOf('export async function openSignConfirmation'), actions.indexOf('export async function signReport'));
    expect(opener).not.toMatch(/\.sign\(|signReport\(/);
  });
});
