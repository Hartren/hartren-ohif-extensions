import { createAssistantCommands } from '../../../src/reporting/assistant/commands';
import { EXPERT_ANSWERS, INSTRUCTION_ANSWERS } from '../../../src/reporting/assistantEdits';

// recordContentUpdateInstruction and askReportExpert run in the viewer, which calls the server.
function fakeService(overrides: Record<string, any> = {}) {
  return {
    createItem: jest.fn(async (input: any) => ({ itemID: 'N1', ...input })),
    updateItem: jest.fn(),
    getItems: jest.fn(() => []),
    getSession: jest.fn(() => ({ sessionId: 's1', reportId: 'r1' })),
    isLocked: jest.fn(() => false),
    askReportExpert: jest.fn(async () => 'The impression mentions a 4 mm nodule.'),
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
    ...overrides,
  } as any;
}

describe('recordContentUpdateInstruction (old name of recordReportInstruction)', () => {
  it('stores the edit as a ReportInstruction item from the Assistant', async () => {
    const service = fakeService();
    const answer = await createAssistantCommands(service).recordContentUpdateInstruction.commandFn({
      instructions: '  Remove the second sentence of the findings. ',
    });
    expect(answer).toBe(INSTRUCTION_ANSWERS.recorded);
    expect(service.createItem).toHaveBeenCalledWith(
      { itemType: 'ReportInstruction', itemText: 'Remove the second sentence of the findings.' },
      { fromAssistant: true }
    );
  });

  it('records nothing for a blank edit, no report, a signed report or a failed save', async () => {
    expect(await createAssistantCommands(fakeService()).recordContentUpdateInstruction.commandFn({ instructions: ' ' })).toBe(INSTRUCTION_ANSWERS.noInstruction);
    expect(
      await createAssistantCommands(fakeService({ getSession: () => null })).recordContentUpdateInstruction.commandFn({ instructions: 'x' })
    ).toBe(INSTRUCTION_ANSWERS.noSession);
    const signed = fakeService({ isLocked: () => true });
    expect(await createAssistantCommands(signed).recordContentUpdateInstruction.commandFn({ instructions: 'x' })).toBe(INSTRUCTION_ANSWERS.signed);
    expect(signed.createItem).not.toHaveBeenCalled();
    const failing = fakeService({ createItem: jest.fn(async () => { throw new Error('500'); }) });
    expect(await createAssistantCommands(failing).recordContentUpdateInstruction.commandFn({ instructions: 'x' })).toBe(INSTRUCTION_ANSWERS.failed);
  });
});

describe('askReportExpert', () => {
  it('passes the question to the server and returns its answer', async () => {
    const service = fakeService();
    const answer = await createAssistantCommands(service, { isAssistantSilent: () => false }).askReportExpert.commandFn({
      question: ' Is the nodule in the impression? ',
    });
    expect(answer).toBe('The impression mentions a 4 mm nodule.');
    expect(service.askReportExpert).toHaveBeenCalledWith('Is the nodule in the impression?');
  });

  it('works on a signed report (a read)', async () => {
    const service = fakeService({ isLocked: () => true });
    expect(await createAssistantCommands(service).askReportExpert.commandFn({ question: 'q' })).toBe('The impression mentions a 4 mm nodule.');
  });

  it('does not run in Silent mode, for a blank question or without a report', async () => {
    const silent = fakeService();
    expect(await createAssistantCommands(silent, { isAssistantSilent: () => true }).askReportExpert.commandFn({ question: 'q' })).toBe(EXPERT_ANSWERS.silent);
    expect(silent.askReportExpert).not.toHaveBeenCalled();
    expect(await createAssistantCommands(fakeService()).askReportExpert.commandFn({ question: '' })).toBe(EXPERT_ANSWERS.noQuestion);
    expect(await createAssistantCommands(fakeService({ getSession: () => null })).askReportExpert.commandFn({ question: 'q' })).toBe(EXPERT_ANSWERS.noSession);
  });

  it('answers with a fixed line when the server fails or answers nothing', async () => {
    const failing = fakeService({ askReportExpert: jest.fn(async () => { throw new Error('boom'); }) });
    expect(await createAssistantCommands(failing).askReportExpert.commandFn({ question: 'q' })).toBe(EXPERT_ANSWERS.failed);
    const blank = fakeService({ askReportExpert: jest.fn(async () => '  ') });
    expect(await createAssistantCommands(blank).askReportExpert.commandFn({ question: 'q' })).toBe(EXPERT_ANSWERS.failed);
  });
});
