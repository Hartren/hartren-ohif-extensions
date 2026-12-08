import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { DELETE_ITEM_ANSWERS, createAssistantCommands } from '../../../src/reporting/assistant/commands';

function fakeService(overrides: Record<string, any> = {}) {
  return {
    createItem: jest.fn(async (input: any) => ({ itemID: 'N1', ...input })),
    updateItem: jest.fn(async (itemID: string, changes: any) => ({ itemID, ...changes })),
    getItems: jest.fn(() => [{ itemID: 'A', itemType: 'Finding', itemText: 'x' }]),
    getSession: jest.fn(() => ({ sessionId: 's1', reportId: 'r1' })),
    isLocked: jest.fn(() => false),
    startRecording: jest.fn(async () => undefined),
    stopRecording: jest.fn(async () => undefined),
    ...overrides,
  } as any;
}

describe('assistant commands (E1 to E11)', () => {
  it('registers every command the assistant knows by name', () => {
    expect(Object.keys(createAssistantCommands(fakeService())).sort()).toEqual(
      [
        'EndRecodringSession',
        'StartRecodringSession',
        'addArticle',
        'askReportExpert',
        'deleteReportItem',
        'getReportItems',
        'includeImageInReport',
        'recordContentUpdateInstruction',
        'recordFinding',
        'recordStyleInstuction',
        'recordImpression',
        'recordRecommendation',
        'recordReportInstruction',
        'recordReportItem',
        'signReport',
        'updateReportItem',
      ].sort()
    );
  });

  it('E11: signReport only opens the Sign confirmation; it never signs', async () => {
    const service = fakeService({ sign: jest.fn() });
    const openSignConfirmation = jest.fn(async () => 'The Sign confirmation is open.');
    const commands: any = createAssistantCommands(service, { openSignConfirmation });
    expect(await commands.signReport.commandFn()).toBe('The Sign confirmation is open.');
    expect(openSignConfirmation).toHaveBeenCalledTimes(1);
    expect(service.sign).not.toHaveBeenCalled();
    expect(service.createItem).not.toHaveBeenCalled();
    expect(service.updateItem).not.toHaveBeenCalled();
    // Without a host popup, it says so and still signs nothing.
    expect(await (createAssistantCommands(service) as any).signReport.commandFn()).toMatch(/not available/);
    expect(service.sign).not.toHaveBeenCalled();
  });

  it('E1: recordFinding creates a Finding with its organ, flagged as from the assistant', async () => {
    const service = fakeService();
    const answer = await createAssistantCommands(service).recordFinding.commandFn({ finding: 'Fatty liver', organ: 'Liver' });
    expect(service.createItem).toHaveBeenCalledWith({ itemType: 'Finding', itemText: 'Fatty liver', organ: 'Liver' }, { fromAssistant: true });
    expect(JSON.parse(answer)).toMatchObject({ itemType: 'Finding', itemText: 'Fatty liver' });
  });

  it('E1: a finding without an organ is saved with an empty organ', async () => {
    const service = fakeService();
    await createAssistantCommands(service).recordFinding.commandFn({ finding: 'Something' });
    expect(service.createItem.mock.calls[0][0].organ).toBe('');
  });

  it('E2: recordReportItem creates the item with the event flag (it used to put the flag in the item body)', async () => {
    const service = fakeService();
    await createAssistantCommands(service).recordReportItem.commandFn({ itemText: 'Prior MRI 2025', itemType: 'Comparison' });
    expect(service.createItem).toHaveBeenCalledWith({ itemType: 'Comparison', itemText: 'Prior MRI 2025', organ: undefined }, { fromAssistant: true });
    expect(service.createItem.mock.calls[0][0]).not.toHaveProperty('fromAssistant');
  });

  it('E2: a missing type defaults to a plain report item', async () => {
    const service = fakeService();
    await createAssistantCommands(service).recordReportItem.commandFn({ itemText: 'x' });
    expect(service.createItem.mock.calls[0][0].itemType).toBe('ReportItem');
  });

  it('E3: getReportItems returns the items as JSON', async () => {
    const answer = await createAssistantCommands(fakeService()).getReportItems.commandFn();
    expect(JSON.parse(answer)).toEqual([{ itemID: 'A', itemType: 'Finding', itemText: 'x' }]);
  });

  it('E3b: getReportItems lists key images by order with their id and no image data', async () => {
    const service = fakeService();
    service.getItems.mockReturnValue([
      { itemID: 'F1', itemType: 'Finding', itemText: 'Liver lesion.' },
      { itemID: 'K1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' },
      { itemID: 'I1', itemType: 'Impression', itemText: 'Indeterminate lesion.' },
      { itemID: 'K2', itemType: 'Image', itemText: 'data:image/jpeg;base64,BBBB' },
    ]);
    const answer = await createAssistantCommands(service).getReportItems.commandFn();
    expect(JSON.parse(answer)).toEqual([
      { itemID: 'F1', itemType: 'Finding', itemText: 'Liver lesion.' },
      { itemID: 'K1', itemType: 'Image', keyImage: 1 },
      { itemID: 'I1', itemType: 'Impression', itemText: 'Indeterminate lesion.' },
      { itemID: 'K2', itemType: 'Image', keyImage: 2 },
    ]);
    expect(answer).not.toMatch(/base64/);
  });

  it('E3c: getReportItems never gives the Assistant the saved study context (it holds the birth date)', async () => {
    const service = fakeService();
    service.getItems.mockReturnValue([
      { itemID: 'F1', itemType: 'Finding', itemText: 'Liver lesion.' },
      { itemID: 'S1', itemType: 'StudyContext', itemText: 'Birth date: 1970-01-01.' },
    ]);
    const answer = await createAssistantCommands(service).getReportItems.commandFn();
    expect(JSON.parse(answer)).toEqual([{ itemID: 'F1', itemType: 'Finding', itemText: 'Liver lesion.' }]);
    expect(answer).not.toMatch(/1970|StudyContext/);
  });

  it('E4: updateReportItem changes only what it was given', async () => {
    const service = fakeService();
    await createAssistantCommands(service).updateReportItem.commandFn({ itemID: 'A', itemText: 'new text' });
    expect(service.updateItem).toHaveBeenCalledWith('A', { itemText: 'new text' });
    await createAssistantCommands(service).updateReportItem.commandFn({ itemID: 'A', itemType: 'Impression' });
    expect(service.updateItem).toHaveBeenLastCalledWith('A', { itemType: 'Impression' });
  });

  it.each([
    ['recordImpression', { impression: 'Cholelithiasis.' }, 'Impression', 'Cholelithiasis.'],
    ['recordRecommendation', { recommendation: 'Follow up in 6 weeks.' }, 'Recommendation', 'Follow up in 6 weeks.'],
  ])('E5/E6: %s creates an item of that type (so Generate sees it)', async (name, args, itemType, itemText) => {
    const service = fakeService();
    await (createAssistantCommands(service) as any)[name].commandFn(args);
    expect(service.createItem).toHaveBeenCalledWith({ itemType, itemText, organ: undefined }, { fromAssistant: true });
  });

  it('E5: an object like { text } is turned into its text (it used to be sent as an object)', async () => {
    const service = fakeService();
    await createAssistantCommands(service).recordImpression.commandFn({ impression: { text: 'From an object.' } });
    expect(service.createItem.mock.calls[0][0].itemText).toBe('From an object.');
  });

  it('E7: addArticle answers that it is not supported, and writes nothing', async () => {
    const service = fakeService();
    const commands = createAssistantCommands(service);
    expect(await commands.addArticle.commandFn()).toMatch(/not supported/i);
    expect(service.createItem).not.toHaveBeenCalled();
  });

  it('E8: recording starts and stops, and answers in words', async () => {
    const service = fakeService();
    const commands = createAssistantCommands(service);
    expect(await commands.StartRecodringSession.commandFn()).toBe('Recording started.');
    expect(await commands.EndRecodringSession.commandFn()).toBe('Recording stopped.');
    expect(service.startRecording).toHaveBeenCalled();
    expect(service.stopRecording).toHaveBeenCalled();
  });

  it('E8: a failing stop is reported as text, not thrown', async () => {
    const service = fakeService({ stopRecording: jest.fn().mockRejectedValue(new ReportApiError('Server error', 500, 'Boom', ['no'])) });
    const answer = await createAssistantCommands(service).EndRecodringSession.commandFn();
    expect(answer).toBe('Could not stop recording: Server error');
  });

  it('a failing write is reported as text so the assistant can tell the user', async () => {
    const service = fakeService({ createItem: jest.fn().mockRejectedValue(new Error('offline')) });
    const answer = await createAssistantCommands(service).recordFinding.commandFn({ finding: 'x' });
    expect(answer).toBe('Could not record the finding: offline');
  });

  // One ReportInstruction item; the older tool names record the same item.
  describe.each(['recordReportInstruction', 'recordStyleInstuction', 'recordContentUpdateInstruction'])('%s', tool => {
    const run = (service: any, args?: any) => (createAssistantCommands(service) as any)[tool].commandFn(args);

    it('creates a ReportInstruction item with the verbatim text, flagged as from the assistant', async () => {
      const service = fakeService();
      const instructions = 'Make the impression in mm, and **bold** the findings.';
      const answer = await run(service, { instructions });
      expect(service.createItem).toHaveBeenCalledTimes(1);
      expect(service.createItem).toHaveBeenCalledWith({ itemType: 'ReportInstruction', itemText: instructions }, { fromAssistant: true });
      expect(answer).toBe('Recorded the instruction. It is kept, and every Generate follows it.');
    });

    it('accepts { text } from the assistant', async () => {
      const service = fakeService();
      await run(service, { instructions: { text: 'bold the findings' } });
      expect(service.createItem).toHaveBeenCalledWith({ itemType: 'ReportInstruction', itemText: 'bold the findings' }, { fromAssistant: true });
    });

    it.each([[undefined], [''], ['   '], [null], [{ text: '  ' }]])(
      'refuses an empty instruction (%p) without creating an item',
      async instructions => {
        const service = fakeService();
        expect(await run(service, { instructions })).toBe('No instruction was given.');
        expect(service.createItem).not.toHaveBeenCalled();
      }
    );

    it('refuses when called with no args', async () => {
      const service = fakeService();
      expect(await run(service)).toBe('No instruction was given.');
      expect(service.createItem).not.toHaveBeenCalled();
    });

    it('reports a host failure with a fixed line instead of throwing', async () => {
      const service = fakeService({ createItem: jest.fn().mockRejectedValue(new Error('offline')) });
      expect(await run(service, { instructions: 'x' })).toBe('The instruction could not be recorded. Try again.');
    });
  });
});

describe('deleteReportItem: asks the radiologist, then deletes', () => {
  const deleting = (overrides: Record<string, any> = {}) =>
    fakeService({
      getItems: jest.fn(() => [
        { itemID: 'A', itemType: 'Finding', itemText: 'x' },
        { itemID: '7', itemType: 'Impression', itemText: 'y' },
      ]),
      askToRemove: jest.fn(async () => true),
      deleteItem: jest.fn(async () => undefined),
      ...overrides,
    });

  it('deletes after Delete, and says what was deleted', async () => {
    const service = deleting();
    const show = jest.fn(async () => true);
    const answer = await createAssistantCommands(service, { showReportData: show }).deleteReportItem.commandFn({ itemID: 'A' });
    expect(answer).toBe('Deleted the finding.');
    expect(show).toHaveBeenCalled();
    expect(service.askToRemove).toHaveBeenCalledWith(expect.objectContaining({ itemID: 'A' }));
    expect(service.deleteItem).toHaveBeenCalledWith('A');
    // Asked before deleting.
    expect(service.askToRemove.mock.invocationCallOrder[0]).toBeLessThan(service.deleteItem.mock.invocationCallOrder[0]);
  });

  it('key image 2 from getReportItems is deleted through the same question', async () => {
    const service = deleting({
      getItems: jest.fn(() => [
        { itemID: 'K1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' },
        { itemID: 'K2', itemType: 'Image', itemText: 'data:image/png;base64,BBBB' },
      ]),
    });
    const commands = createAssistantCommands(service);
    const listed = JSON.parse(await commands.getReportItems.commandFn());
    const second = listed.find((item: any) => item.keyImage === 2);
    await commands.deleteReportItem.commandFn({ itemID: second.itemID });
    expect(service.askToRemove).toHaveBeenCalledWith(expect.objectContaining({ itemID: 'K2', itemType: 'Image' }));
    expect(service.deleteItem).toHaveBeenCalledWith('K2');
    expect(service.askToRemove.mock.invocationCallOrder[0]).toBeLessThan(service.deleteItem.mock.invocationCallOrder[0]);
  });

  it('a numeric id finds the item', async () => {
    const service = deleting();
    expect(await createAssistantCommands(service).deleteReportItem.commandFn({ itemID: 7 })).toBe('Deleted the impression.');
    expect(service.deleteItem).toHaveBeenCalledWith('7');
  });

  it('Keep (or no answer) deletes nothing', async () => {
    const service = deleting({ askToRemove: jest.fn(async () => false) });
    expect(await createAssistantCommands(service).deleteReportItem.commandFn({ itemID: 'A' })).toBe(DELETE_ITEM_ANSWERS.kept);
    expect(service.deleteItem).not.toHaveBeenCalled();
  });

  it('no id, an unknown id, no report, or a signed report: asks nothing and deletes nothing', async () => {
    for (const [service, args, expected] of [
      [deleting(), {}, DELETE_ITEM_ANSWERS.noId],
      [deleting(), { itemID: '  ' }, DELETE_ITEM_ANSWERS.noId],
      [deleting(), { itemID: 'Z' }, DELETE_ITEM_ANSWERS.notFound],
      [deleting({ getSession: jest.fn(() => null) }), { itemID: 'A' }, DELETE_ITEM_ANSWERS.noSession],
      [deleting({ isLocked: jest.fn(() => true) }), { itemID: 'A' }, DELETE_ITEM_ANSWERS.signed],
    ] as const) {
      expect(await createAssistantCommands(service).deleteReportItem.commandFn(args)).toBe(expected);
      expect(service.askToRemove).not.toHaveBeenCalled();
      expect(service.deleteItem).not.toHaveBeenCalled();
    }
  });

  it('Reporting cannot be opened: asks nothing and deletes nothing', async () => {
    const service = deleting();
    const answer = await createAssistantCommands(service, { showReportData: async () => false }).deleteReportItem.commandFn({ itemID: 'A' });
    expect(answer).toBe(DELETE_ITEM_ANSWERS.noPanel);
    expect(service.askToRemove).not.toHaveBeenCalled();
  });

  it('signed while the question was open: deletes nothing', async () => {
    const locked = jest.fn(() => false);
    const service = deleting({ isLocked: locked, askToRemove: jest.fn(async () => { locked.mockReturnValue(true); return true; }) });
    expect(await createAssistantCommands(service).deleteReportItem.commandFn({ itemID: 'A' })).toBe(DELETE_ITEM_ANSWERS.signed);
    expect(service.deleteItem).not.toHaveBeenCalled();
  });

  it('a failed delete says so; a 409 (signed elsewhere) says signed; the error text is not passed on', async () => {
    const failing = deleting({ deleteItem: jest.fn(async () => { throw new Error('secret server text'); }) });
    expect(await createAssistantCommands(failing).deleteReportItem.commandFn({ itemID: 'A' })).toBe(DELETE_ITEM_ANSWERS.failed);

    const locked = jest.fn(() => false);
    const conflict = deleting({
      isLocked: locked,
      deleteItem: jest.fn(async () => { locked.mockReturnValue(true); throw new ReportApiError('x', 409, 'Signed', []); }),
    });
    expect(await createAssistantCommands(conflict).deleteReportItem.commandFn({ itemID: 'A' })).toBe(DELETE_ITEM_ANSWERS.signed);
  });
});
