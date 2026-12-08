import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import type { EditorPort, ImageResolver } from '../../../src/reporting/editor/EditorPort';
import type { ApplyOutcome, GenerateReportResult } from '../../../src/reporting/types';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

jest.mock('../../../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../../../src/reporting/template/exportHtml'),
  downloadHtml: jest.fn(async () => 'downloaded'),
  printHtml: jest.fn(async () => undefined),
}));
// eslint-disable-next-line import/first
import { downloadHtml, printHtml } from '../../../src/reporting/template/exportHtml';

const EVENTS = ReportingDataService.EVENTS;
const SESSION = { sessionId: 's1', reportId: 'r1' };
const STORED = '/api/StructuredReport/Image?session=s1&structuredReportId=r1&itemId=PIC1';

const statusOf = (action: string) => ({ SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' })[action as 'Sign'];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeApi(overrides: Record<string, any> = {}) {
  let sequence = 0;
  const api: any = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate(), rawTemplate({ templateId: 'user/other', name: 'Other' })]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({
      itemID: `N${++sequence}`,
      itemType: input.itemType,
      itemText: input.itemText,
      organ: input.organ,
    })),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => [] as GenerateReportResult[]),
    saveLetter: jest.fn(async (_s: string, _r: string, action: string, letter: any) => ({
      reportID: 'r1',
      items: [],
      templateId: letter.templateId,
      letterHtml: letter.letterHtml + (action === 'Prelim' ? '<p>PRELIMINARY</p>' : action === 'Sign' ? '<p>Electronically signed by Dr A on 2026-10-14 10:00 UTC.</p>' : ''),
      letterStatus: statusOf(action),
      letterUpdatedAt: '2026-10-14T10:00:00Z',
    })),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
    extractText: jest.fn(async () => ({ text: '  Prior CT text  ', truncated: false })),
    startRecording: jest.fn(async () => undefined),
    stopRecording: jest.fn(async () => undefined),
    ...overrides,
  };
  return api;
}

function makeEditor(overrides: Record<string, any> = {}) {
  const root = document.createElement('div');
  let html = '';
  let resolver: ImageResolver | null = null;
  const editor: any = {
    getRoot: jest.fn(() => root),
    getHtml: jest.fn(() => html),
    setHtml: jest.fn((value: string) => {
      html = value;
      root.innerHTML = value;
    }),
    hasContent: jest.fn(() => html.trim() !== ''),
    setLoading: jest.fn(),
    setLocked: jest.fn(),
    setReadOnly: jest.fn(),
    applyResults: jest.fn((): ApplyOutcome => ({ applied: 0, missing: 0, unplacedItemIds: [] })),
    showUnplacedFindings: jest.fn(() => true),
    setKeyImages: jest.fn(),
    setImageResolver: jest.fn((next: ImageResolver | null) => {
      resolver = next;
    }),
    insertImage: jest.fn(() => true),
    removeImage: jest.fn(),
    focusSection: jest.fn(() => true),
    clearSectionFocus: jest.fn(),
    getSectionRect: jest.fn(() => ({ top: 1, left: 2, width: 3, height: 4 })),
    resolver: () => resolver,
    ...overrides,
  };
  return editor as EditorPort & Record<string, any>;
}

function recordEvents(service: ReportingDataService, names: string[] = Object.values(EVENTS)) {
  const log: Array<{ event: string; payload: any }> = [];
  names.forEach(event => service.subscribe(event, (payload: any) => log.push({ event, payload })));
  return {
    log,
    of: (event: string) => log.filter(entry => entry.event === event).map(entry => entry.payload),
  };
}

async function ready(
  options: { api?: any; editor?: EditorPort | null; createObjectUrl?: any; revokeObjectUrl?: any; studyMetadata?: any } = {}
) {
  const api = options.api ?? makeApi();
  const service = new ReportingDataService({
    api,
    getStudyMetadata: options.studyMetadata,
    createObjectUrl: options.createObjectUrl ?? (() => 'blob:picture'),
    revokeObjectUrl: options.revokeObjectUrl ?? (() => undefined),
  });
  const editor = options.editor === undefined ? makeEditor() : options.editor;
  service.setSession(SESSION);
  if (editor) {
    service.attachEditor(editor);
  }
  await service.initialize();
  return { service, api, editor: editor as ReturnType<typeof makeEditor> };
}

/** A report that already has a saved letter. */
const savedReport = (status: string, extra: Record<string, unknown> = {}) => ({
  reportID: 'r1',
  items: fixtureItems.map(item => ({ ...item })),
  templateId: 'user/brain',
  letterHtml: '<div class="panel"><section data-section-name="Findings"><h4>Findings</h4><p>Saved text.</p></section></div>',
  letterStatus: status,
  letterUpdatedAt: '2026-10-13T09:00:00Z',
  ...extra,
});

async function generated(options: Parameters<typeof ready>[0] = {}) {
  const context = await ready(options);
  await context.service.updateReport();
  context.editor.getHtml = jest.fn(() => '<section><p>Generated report text.</p></section>');
  return context;
}

describe('ReportingDataService: the letter', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('before anything was saved', () => {
    it('is a draft that was never saved, and not a letter yet', async () => {
      const { service } = await ready();
      expect(service.getLetterState()).toEqual({
        status: 'Draft',
        saved: false,
        updatedAt: null,
        hasLetter: false,
        leftUnsaved: false,
        newerElsewhere: false,
        locked: false,
        edited: false,
        handEdited: false,
        previewEdited: false,
        previewLocked: false,
        saving: false,
        unsaved: false,
        autosave: 'idle',
      });
      expect(service.isLocked()).toBe(false);
    });

    it('shows a fresh document built from the template, with no patient details above it', async () => {
      const { editor } = await ready({
        studyMetadata: () => ({
          studyInstanceUID: '1.2',
          instance: { PatientName: { Alphabetic: 'DOE^JANE' }, PatientID: 'P-001', StudyDate: '20260302' },
        }),
      });
      const html = (editor.setHtml as jest.Mock).mock.calls.at(-1)[0] as string;
      expect(html).not.toContain('class="mast"');
      expect(html).not.toContain('DOE, JANE');
      expect(html).toContain('data-section-name="Findings"');
    });
  });

  describe('opening a report that has a saved letter', () => {
    it('shows that letter, in the template it was saved with, and not a blank template (A3)', async () => {
      const api = makeApi({
        getReport: jest.fn(async () => savedReport('Draft', { templateId: 'user/other' })),
      });
      const { service, editor } = await ready({ api });
      expect(service.getSelectedTemplate()!.templateId).toBe('user/other');
      expect((editor.setHtml as jest.Mock).mock.calls.at(-1)[0]).toContain('Saved text.');
    });

    it('may hold hand edits that cannot be told apart, so Generate asks first', async () => {
      const { service } = await ready({ api: makeApi({ getReport: jest.fn(async () => savedReport('Draft')) }) });
      expect(service.getLetterState()).toMatchObject({ hasLetter: true, edited: false, handEdited: true });
    });

    it('beats the template the radiologist used last', async () => {
      const first = await ready({ api: makeApi({ getReport: jest.fn(async () => savedReport('Draft', { templateId: 'user/other' })) }) });
      expect(first.service.getSelectedTemplate()!.templateId).toBe('user/other');
    });

    it('counts as a rendered report that is current', async () => {
      const api = makeApi({ getReport: jest.fn(async () => savedReport('Draft')) });
      const { service } = await ready({ api });
      expect(service.hasRendered()).toBe(true);
      expect(service.isReportStale()).toBe(false);
      expect(service.getLetterState()).toMatchObject({
        status: 'Draft',
        saved: true,
        updatedAt: '2026-10-13T09:00:00Z',
        hasLetter: true,
        locked: false,
      });
    });

    it('shows the letter when the editor attaches after the load', async () => {
      const api = makeApi({ getReport: jest.fn(async () => savedReport('Draft')) });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      const editor = makeEditor();
      service.attachEditor(editor);
      expect((editor.setHtml as jest.Mock).mock.calls.at(-1)[0]).toContain('Saved text.');
      expect(service.getLetterState().hasLetter).toBe(true);
    });

    it('a signed letter is locked at once, in the service and in the editor', async () => {
      const api = makeApi({ getReport: jest.fn(async () => savedReport('Signed')) });
      const { service, editor } = await ready({ api });
      expect(service.isLocked()).toBe(true);
      expect(service.getLetterState()).toMatchObject({ status: 'Signed', locked: true });
      expect(editor.setLocked).toHaveBeenLastCalledWith(true);
    });

    it('a preliminary letter stays editable', async () => {
      const api = makeApi({ getReport: jest.fn(async () => savedReport('Preliminary')) });
      const { service, editor } = await ready({ api });
      expect(service.getLetterState()).toMatchObject({ status: 'Preliminary', locked: false });
      expect(editor.setLocked).toHaveBeenLastCalledWith(false);
    });

    it('keeps what was typed in the restored letter when the template is switched and switched back', async () => {
      const api = makeApi({ getReport: jest.fn(async () => savedReport('Draft')) });
      const { service } = await ready({ api });
      expect(service.selectTemplate('user/other')).toBe(true);
      expect(service.selectTemplate('user/brain')).toBe(true);
      expect(service.getSelectedTemplate()!.templateId).toBe('user/brain');
    });

    it('opens with no letter when the report has none, even if it names a template', async () => {
      const api = makeApi({
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'user/other', letterHtml: '', letterStatus: '' })),
      });
      const { service } = await ready({ api });
      expect(service.getSelectedTemplate()!.templateId).toBe('user/other');
      expect(service.getLetterState()).toMatchObject({ saved: false, hasLetter: false });
    });

    it('ignores a status it does not know', async () => {
      const api = makeApi({ getReport: jest.fn(async () => savedReport('Final')) });
      const { service } = await ready({ api });
      expect(service.getLetterState()).toMatchObject({ status: 'Draft', saved: false, locked: false });
    });
  });

  describe('Save draft', () => {
    it('saves the letter as it is, with its template, and leaves the document alone', async () => {
      const { service, api, editor } = await generated();
      (editor.setHtml as jest.Mock).mockClear();
      await expect(service.saveDraft()).resolves.toBe(true);
      expect(api.saveLetter).toHaveBeenLastCalledWith('s1', 'r1', 'SaveDraft', {
        letterHtml: '<section><p>Generated report text.</p></section>',
        templateId: 'user/brain',
      });
      expect(editor.setHtml).not.toHaveBeenCalled();
      expect(service.getLetterState()).toMatchObject({ status: 'Draft', saved: true, updatedAt: '2026-10-14T10:00:00Z' });
    });

    it('does not send the status line of an earlier save back to the server', async () => {
      const { service, api, editor } = await generated();
      editor.getHtml = jest.fn(() => '<section><p>Text.</p></section><p>PRELIMINARY</p><p>PRELIMINARY</p>');
      await service.saveDraft();
      expect((api.saveLetter as jest.Mock).mock.calls.at(-1)[3].letterHtml).toBe('<section><p>Text.</p></section>');
    });

    it('tells the panel it is saving, and when it is done, without holding the panel', async () => {
      const { service } = await generated();
      const events = recordEvents(service, [EVENTS.LETTER_CHANGED]);
      await service.saveDraft();
      const states = events.of(EVENTS.LETTER_CHANGED);
      expect(states.map(state => state.autosave)).toEqual(['saving', 'saved']);
      expect(states.every(state => state.saving === false)).toBe(true);
    });

    it('clears the hand-edited flag', async () => {
      const { service } = await generated();
      service.noteEdited();
      expect(service.getLetterState().edited).toBe(true);
      await service.saveDraft();
      expect(service.getLetterState().edited).toBe(false);
    });

    it('still says the letter holds hand edits, so Generate keeps asking after a save', async () => {
      const { service } = await generated();
      service.noteEdited();
      await service.saveDraft();
      expect(service.getLetterState().handEdited).toBe(true);
      service.noteEdited();
      expect(service.getLetterState().handEdited).toBe(true);
    });

    it('two clicks make one request', async () => {
      const gate = deferred<any>();
      const { service, api } = await generated();
      (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);
      const first = service.saveDraft();
      const second = service.saveDraft();
      expect(second).toBe(first);
      gate.resolve({ reportID: 'r1', items: [], letterStatus: 'Draft' });
      await first;
      expect((api.saveLetter as jest.Mock).mock.calls.filter(call => call[2] === 'SaveDraft')).toHaveLength(2); // one by Generate, one here
    });

    it('refuses an empty letter and says so', async () => {
      const { service, api, editor } = await ready();
      const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
      editor.getHtml = jest.fn(() => '<div><section></section></div>');
      await expect(service.saveDraft()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(events.of(EVENTS.LETTER_FAILED)[0]).toMatchObject({
        action: 'SaveDraft',
        failure: { messages: ['There is nothing on the report to save yet.'] },
      });
    });

    it('does nothing without a session, an editor or a template', async () => {
      const bare = new ReportingDataService({ api: makeApi() });
      await expect(bare.saveDraft()).resolves.toBe(false);
      const { service, api } = await ready({ editor: null });
      await expect(service.saveDraft()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
    });

    it('a failure leaves the status and the document as they were and says why', async () => {
      const { service, editor } = await generated();
      const events = recordEvents(service, [EVENTS.LETTER_FAILED, EVENTS.LETTER_CHANGED]);
      (service as any).api.saveLetter.mockRejectedValueOnce(ReportApiError.unreachable());
      (editor.setHtml as jest.Mock).mockClear();
      await expect(service.saveDraft()).resolves.toBe(false);
      expect(editor.setHtml).not.toHaveBeenCalled();
      expect(events.of(EVENTS.LETTER_FAILED)[0]).toMatchObject({
        action: 'SaveDraft',
        failure: { title: 'Connection problem' },
      });
      expect(service.getLetterState().saving).toBe(false);
    });

    it('a letter over the size limit says what to do about it (413)', async () => {
      const { service } = await generated();
      const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
      (service as any).api.saveLetter.mockRejectedValueOnce(
        new ReportApiError('The letter is too large to save.', 413, 'Too large', ['The letter is too large to save.'])
      );
      await service.saveDraft();
      const { failure } = events.of(EVENTS.LETTER_FAILED)[0];
      expect(failure.title).toBe('The report is too large to save');
      expect(failure.messages[0]).toBe('The letter is too large to save.');
      expect(failure.messages[1]).toMatch(/images placed on the report/);
    });

    it('an answer that arrives after the session changed is dropped', async () => {
      const gate = deferred<any>();
      const { service, api } = await generated();
      (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);
      const pending = service.saveDraft();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      gate.resolve({ reportID: 'r1', items: [], letterStatus: 'Signed' });
      await expect(pending).resolves.toBe(false);
      expect(service.isLocked()).toBe(false);
    });
  });

  describe('Generate keeps the result as a draft', () => {
    it('saves a draft after a successful render', async () => {
      const { api } = await generated();
      expect(api.saveLetter).toHaveBeenCalledWith('s1', 'r1', 'SaveDraft', expect.objectContaining({ templateId: 'user/brain' }));
    });

    it('a draft that cannot be saved does not fail the render, and is reported as a notice', async () => {
      const api = makeApi({ saveLetter: jest.fn().mockRejectedValue(ReportApiError.unreachable()) });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.LETTER_FAILED, EVENTS.RENDER_FAILED, EVENTS.RENDER_FINISHED]);
      await expect(service.updateReport()).resolves.toBe(true);
      expect(events.of(EVENTS.RENDER_FAILED)).toHaveLength(0);
      expect(events.of(EVENTS.RENDER_FINISHED)).toHaveLength(1);
      expect(events.of(EVENTS.LETTER_FAILED)[0].action).toBe('autosave');
    });

    it('an empty result is not saved, and not reported', async () => {
      const { service, api, editor } = await ready();
      editor.getHtml = jest.fn(() => '');
      const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
      await service.updateReport();
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(events.of(EVENTS.LETTER_FAILED)).toHaveLength(0);
    });

    it('is now a letter, and not hand-edited', async () => {
      const { service } = await ready();
      service.noteEdited();
      await service.updateReport();
      expect(service.getLetterState()).toMatchObject({ hasLetter: true, edited: false });
    });
  });

  describe('Prelim', () => {
    it('shows what the server stored, with its status line', async () => {
      const { service, api, editor } = await generated();
      await expect(service.issuePrelim()).resolves.toBe(true);
      expect(api.saveLetter).toHaveBeenLastCalledWith('s1', 'r1', 'Prelim', expect.anything());
      expect((editor.setHtml as jest.Mock).mock.calls.at(-1)[0]).toBe(
        '<section><p>Generated report text.</p></section><p>PRELIMINARY</p>'
      );
      expect(service.getLetterState()).toMatchObject({ status: 'Preliminary', locked: false });
      expect(editor.setLocked).toHaveBeenLastCalledWith(false);
    });

    it('does not stack a second status line when it is issued again', async () => {
      const { service, api, editor } = await generated();
      await service.issuePrelim();
      editor.getHtml = jest.fn(() => '<section><p>Generated report text.</p></section><p>PRELIMINARY</p>');
      await service.issuePrelim();
      expect((api.saveLetter as jest.Mock).mock.calls.at(-1)[3].letterHtml).toBe('<section><p>Generated report text.</p></section>');
    });

    it('can be signed afterwards, and the signed letter does not say PRELIMINARY', async () => {
      const { service, api, editor } = await generated();
      await service.issuePrelim();
      editor.getHtml = jest.fn(() => '<section><p>Generated report text.</p></section><p>PRELIMINARY</p>');
      await service.sign();
      expect((api.saveLetter as jest.Mock).mock.calls.at(-1)[3].letterHtml).not.toContain('PRELIMINARY');
    });
  });

  describe('Sign', () => {
    it('is refused before the report was generated', async () => {
      const { service, api } = await ready();
      const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
      await expect(service.sign()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(events.of(EVENTS.LETTER_FAILED)[0].failure.title).toBe('Update the report before signing');
    });

    it('is refused when captured data is newer than the letter', async () => {
      const { service, api } = await generated();
      (api.saveLetter as jest.Mock).mockClear();
      await service.createItem({ itemType: 'Finding', itemText: 'New finding.' });
      await expect(service.sign()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
    });

    it('asks for the report\'s orders again after signing, so the panel says so in the same view', async () => {
      const first = { status: 'matched', source: 'accession', frozen: false, canConfirm: false, examReason: null, orders: [] };
      const matchOrders = jest
        .fn()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce({ ...first, frozen: true });
      const { service } = await generated({ api: makeApi({ matchOrders }) });
      await service.getOrders().check();
      expect(service.getOrders().getState()).toMatchObject({ kind: 'ready', match: { frozen: false } });

      await expect(service.sign()).resolves.toBe(true);
      expect(matchOrders).toHaveBeenCalledTimes(2);
      expect(service.getOrders().getState()).toMatchObject({ kind: 'ready', match: { frozen: true } });
    });

    it('does not ask for orders after signing when the panel has nothing to show', async () => {
      const matchOrders = jest.fn();
      const { service } = await generated({ api: makeApi({ matchOrders }) });
      await expect(service.sign()).resolves.toBe(true);
      expect(matchOrders).not.toHaveBeenCalled();
    });

    it('signs a current letter, shows the signed text from the server, and locks', async () => {
      const { service, api, editor } = await generated();
      const events = recordEvents(service, [EVENTS.LETTER_CHANGED]);
      await expect(service.sign()).resolves.toBe(true);
      expect(api.saveLetter).toHaveBeenLastCalledWith('s1', 'r1', 'Sign', expect.anything());
      expect((editor.setHtml as jest.Mock).mock.calls.at(-1)[0]).toContain('Electronically signed by Dr A');
      expect(service.isLocked()).toBe(true);
      expect(service.getLetterState()).toMatchObject({ status: 'Signed', locked: true, updatedAt: '2026-10-14T10:00:00Z' });
      expect(editor.setLocked).toHaveBeenLastCalledWith(true);
      expect(events.of(EVENTS.LETTER_CHANGED).at(-1)).toMatchObject({ locked: true, saving: false });
    });

    it('does not lock when the server did not sign', async () => {
      const { service, editor } = await generated();
      (service as any).api.saveLetter.mockRejectedValueOnce(new ReportApiError('x', 500, 'Boom', ['It broke']));
      await expect(service.sign()).resolves.toBe(false);
      expect(service.isLocked()).toBe(false);
      expect(editor.setLocked).not.toHaveBeenCalledWith(true);
      expect(service.getLetterState().status).toBe('Draft');
    });

    it('does not change the letter on screen when signing fails (A1: nothing is stamped before it is saved)', async () => {
      const { service, editor } = await generated();
      (editor.setHtml as jest.Mock).mockClear();
      (service as any).api.saveLetter.mockRejectedValueOnce(ReportApiError.unreachable());
      await service.sign();
      expect(editor.setHtml).not.toHaveBeenCalled();
    });

    it('the server saying "already signed" (409) locks, explains, and reads the letter back', async () => {
      const { service, api, editor } = await generated();
      const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
      (api.saveLetter as jest.Mock).mockRejectedValueOnce(
        new ReportApiError('Report is already signed.', 409, 'The report cannot be changed', ['Report is already signed.'])
      );
      (api.getReport as jest.Mock).mockResolvedValue(savedReport('Signed'));
      await expect(service.sign()).resolves.toBe(false);
      expect(service.isLocked()).toBe(true);
      expect(editor.setLocked).toHaveBeenLastCalledWith(true);
      expect(events.of(EVENTS.LETTER_FAILED)[0].failure).toEqual({
        title: 'This report is signed',
        messages: ['Report is already signed.'],
      });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(api.getReport).toHaveBeenCalledTimes(2); // the load, then the read-back
    });
  });

  describe('a signed report', () => {
    async function signed() {
      const context = await generated();
      await context.service.sign();
      jest.clearAllMocks();
      return context;
    }

    it('cannot be saved again', async () => {
      const { service, api } = await signed();
      const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
      await expect(service.saveDraft()).resolves.toBe(false);
      await expect(service.issuePrelim()).resolves.toBe(false);
      await expect(service.sign()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(events.of(EVENTS.LETTER_FAILED)[0].failure.messages).toEqual(['This report is signed and cannot be changed.']);
    });

    it('cannot be generated again, and the server is not asked', async () => {
      const { service, api } = await signed();
      await expect(service.updateReport()).resolves.toBe(false);
      expect(api.render).not.toHaveBeenCalled();
    });

    it('refuses new, changed and removed items before asking the server', async () => {
      const { service, api } = await signed();
      await expect(service.createItem({ itemType: 'Finding', itemText: 'x' })).rejects.toMatchObject({ name: 'ReportLockedError' });
      await expect(service.updateItem('F1', { itemText: 'y' })).rejects.toMatchObject({ name: 'ReportLockedError' });
      await expect(service.deleteItem('F1')).rejects.toMatchObject({ name: 'ReportLockedError' });
      expect(api.createItem).not.toHaveBeenCalled();
      expect(api.updateItem).not.toHaveBeenCalled();
      expect(api.deleteItem).not.toHaveBeenCalled();
    });

    it('refuses a prior report and an image on the letter', async () => {
      const { service, api, editor } = await signed();
      const file = { name: 'a.txt', type: 'text/plain', size: 3, text: async () => 'abc' };
      await expect(service.addPriorReport(file)).rejects.toMatchObject({ name: 'ReportLockedError' });
      await expect(service.insertImageIntoLetter('IMG1')).resolves.toBe(false);
      expect(api.extractText).not.toHaveBeenCalled();
      expect(editor.insertImage).not.toHaveBeenCalled();
    });

    it('keeps its template', async () => {
      const { service } = await signed();
      expect(service.selectTemplate('user/other')).toBe(false);
      expect(service.getSelectedTemplate()!.templateId).toBe('user/brain');
    });

    it('ignores later hand edits', async () => {
      const { service } = await signed();
      service.noteEdited();
      expect(service.getLetterState().edited).toBe(false);
    });

    it('is locked again for a different session? no: a new session starts unlocked', async () => {
      const { service, editor } = await signed();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      expect(service.isLocked()).toBe(false);
      expect(editor.setLocked).toHaveBeenLastCalledWith(false);
    });
  });

  describe('a write the server refuses because the report is signed', () => {
    it('locks the panel and reads the signed letter back', async () => {
      const { service, api, editor } = await ready();
      (api.createItem as jest.Mock).mockRejectedValueOnce(
        new ReportApiError('A signed report cannot be changed. Add an addendum instead.', 409, 'The report cannot be changed', [
          'A signed report cannot be changed. Add an addendum instead.',
        ])
      );
      (api.getReport as jest.Mock).mockResolvedValue(savedReport('Signed'));
      await expect(service.createItem({ itemType: 'Finding', itemText: 'x' })).rejects.toMatchObject({ status: 409 });
      expect(service.isLocked()).toBe(true);
      expect(editor.setLocked).toHaveBeenLastCalledWith(true);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect((editor.setHtml as jest.Mock).mock.calls.at(-1)[0]).toContain('Saved text.');
    });

    it('does the same for an edit and a delete', async () => {
      const first = await ready();
      (first.api.updateItem as jest.Mock).mockRejectedValueOnce(new ReportApiError('x', 409, 't', ['x']));
      await expect(first.service.updateItem('F1', { itemText: 'y' })).rejects.toBeDefined();
      expect(first.service.isLocked()).toBe(true);

      const second = await ready();
      (second.api.deleteItem as jest.Mock).mockRejectedValueOnce(new ReportApiError('x', 409, 't', ['x']));
      await expect(second.service.deleteItem('F1')).rejects.toBeDefined();
      expect(second.service.isLocked()).toBe(true);
    });

    it('another failure does not lock', async () => {
      const { service, api } = await ready();
      (api.createItem as jest.Mock).mockRejectedValueOnce(new ReportApiError('x', 500, 't', ['x']));
      await expect(service.createItem({ itemType: 'Finding', itemText: 'x' })).rejects.toBeDefined();
      expect(service.isLocked()).toBe(false);
    });
  });

  describe('hand edits', () => {
    it('are noted once, and announced', async () => {
      const { service } = await ready();
      const events = recordEvents(service, [EVENTS.LETTER_CHANGED]);
      service.noteEdited();
      service.noteEdited();
      expect(events.of(EVENTS.LETTER_CHANGED)).toHaveLength(1);
      expect(events.of(EVENTS.LETTER_CHANGED)[0].edited).toBe(true);
    });

    it('are cleared by Generate, and noted again by the next edit', async () => {
      const { service } = await generated();
      service.noteEdited();
      expect(service.getLetterState().handEdited).toBe(true);
      await service.updateReport();
      expect(service.getLetterState()).toMatchObject({ edited: false, handEdited: false });
      service.noteEdited();
      expect(service.getLetterState().handEdited).toBe(true);
    });

    it('are forgotten when another template is chosen', async () => {
      const { service } = await generated();
      service.noteEdited();
      service.selectTemplate('user/other');
      expect(service.getLetterState()).toMatchObject({ edited: false, hasLetter: false });
    });

    it('is editable without an Edit step, and stays editable after Generate and on a new session', async () => {
      const { service, editor } = await generated();
      const readOnly = editor.setReadOnly as jest.Mock;
      expect(service.getLetterState()).toMatchObject({ previewLocked: false, previewEdited: false });
      expect(service.isPreviewUnlocked()).toBe(true);
      expect(readOnly).toHaveBeenLastCalledWith(false);

      service.noteEdited();
      expect(service.getLetterState().previewEdited).toBe(true);
      await service.updateReport();
      expect(service.getLetterState()).toMatchObject({ edited: false, handEdited: false, previewEdited: false, previewLocked: false });
      expect(readOnly).toHaveBeenLastCalledWith(false);

      service.noteEdited();
      readOnly.mockClear();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      expect(service.getLetterState()).toMatchObject({ previewEdited: false, previewLocked: false });
      // The empty editor is read-only until the next report's template loads.
      expect(readOnly).toHaveBeenCalledWith(true);
      await service.initialize();
      expect(readOnly).toHaveBeenLastCalledWith(false);
    });

    it('warns before a template switch after Generate, a loaded letter, or typed content, but not on an empty letter', async () => {
      const empty = await ready();
      expect(empty.service.shouldWarnBeforeTemplateSwitch()).toBe(false);

      const { service } = await generated();
      expect(service.shouldWarnBeforeTemplateSwitch()).toBe(true);

      const loaded = await ready({ api: makeApi({ getReport: jest.fn(async () => savedReport('Draft')) }) });
      expect(loaded.service.shouldWarnBeforeTemplateSwitch()).toBe(true);

      const typed = await ready();
      typed.editor.getRoot().innerHTML = '<section data-generative>typed finding</section>';
      expect(typed.service.shouldWarnBeforeTemplateSwitch()).toBe(true);
    });
  });
});

describe('ReportingDataService: what changed since the last Generate', () => {
  beforeEach(() => jest.clearAllMocks());

  it('starts clean after loading', async () => {
    const { service } = await ready();
    expect(service.getDirtyItemIds()).toEqual([]);
    expect(service.getDirtyTypes()).toEqual([]);
  });

  it('marks a new item, an edited item and a removed item, with their types', async () => {
    const { service } = await ready();
    const created = await service.createItem({ itemType: 'Technique', itemText: 'Axial T1' });
    await service.updateItem('F1', { itemText: 'Changed' });
    await service.deleteItem('I1');
    expect(service.getDirtyItemIds().sort()).toEqual([created.itemID, 'F1', 'I1'].sort());
    expect(service.getDirtyTypes().sort()).toEqual(['Finding', 'Impression', 'Technique']);
  });

  it('marks Report instructions for an older Instruction or ContentInstruction item', async () => {
    const { service } = await ready();
    await service.createItem({ itemType: 'Instruction', itemText: 'Number the impression.' });
    await service.createItem({ itemType: 'ContentInstruction', itemText: 'Make the impression shorter.' });
    expect(service.getDirtyTypes()).toEqual(['ReportInstruction']);
  });

  it('keeps the type of an item that is gone, so its group stays marked', async () => {
    const { service } = await ready();
    await service.deleteItem('I1');
    expect(service.getItems().some(item => item.itemID === 'I1')).toBe(false);
    expect(service.getDirtyTypes()).toContain('Impression');
  });

  it('includes images, which do not make the report stale', async () => {
    const { service } = await ready();
    await service.updateReport();
    expect(service.isReportStale()).toBe(false);
    const image = await service.createItem({ itemType: 'Image', itemText: 'data:image/png;base64,BBBB' });
    expect(service.getDirtyItemIds()).toContain(image.itemID);
    expect(service.isReportStale()).toBe(false);
  });

  it('is cleared by a render, whatever the model returns', async () => {
    const { service } = await ready();
    await service.createItem({ itemType: 'Finding', itemText: 'x' });
    expect(service.getDirtyItemIds()).toHaveLength(1);
    await service.updateReport();
    expect(service.getDirtyItemIds()).toEqual([]);
  });

  it('is not cleared by a render that failed', async () => {
    const api = makeApi({ render: jest.fn().mockRejectedValue(ReportApiError.unreachable()) });
    const { service } = await ready({ api });
    await service.createItem({ itemType: 'Finding', itemText: 'x' });
    await service.updateReport();
    expect(service.getDirtyItemIds()).toHaveLength(1);
  });

  it('is dropped with the session', async () => {
    const { service } = await ready();
    await service.createItem({ itemType: 'Finding', itemText: 'x' });
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    expect(service.getDirtyItemIds()).toEqual([]);
  });

  it('notices what the recorder changed', async () => {
    const grown = [
      ...fixtureItems.filter(item => item.itemID !== 'I1'),
      { itemID: 'F1', itemType: 'Finding', itemText: 'Rewritten', organ: 'Brain' },
      { itemID: 'REC', itemType: 'Finding', itemText: 'spoken', organ: '' },
    ].filter(item => item.itemID !== 'F1' || item.itemText === 'Rewritten');
    const getReport = jest
      .fn()
      .mockResolvedValueOnce({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })
      .mockResolvedValue({ reportID: 'r1', items: grown });
    const { service } = await ready({ api: makeApi({ getReport }) });
    await service.reloadItems();
    expect(service.getDirtyItemIds().sort()).toEqual(['F1', 'I1', 'REC']);
    expect(service.isReportStale()).toBe(true);
  });
});

describe('ReportingDataService: prior reports', () => {
  beforeEach(() => jest.clearAllMocks());

  const txt = (content: string) => ({ name: 'prior.txt', type: 'text/plain', size: content.length, text: async () => content });
  const pdf = () => ({ name: 'prior.pdf', type: 'application/pdf', size: 8, text: async () => '' });

  it('stores the text of a .txt file as a PriorReport item, without asking the server to read it', async () => {
    const { service, api } = await ready();
    const { item, truncated } = await service.addPriorReport(txt('  CT chest 2024.\r\nStable.  '));
    expect(api.extractText).not.toHaveBeenCalled();
    expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'PriorReport', itemText: 'CT chest 2024.\nStable.' });
    expect(item.itemType).toBe('PriorReport');
    expect(truncated).toBe(false);
    expect(service.isReportStale()).toBe(true);
  });

  it('has the server read a PDF, and stores that text', async () => {
    const { service, api } = await ready();
    await service.addPriorReport(pdf());
    expect(api.extractText).toHaveBeenCalledTimes(1);
    expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'PriorReport', itemText: 'Prior CT text' });
  });

  it('says when only the first part of a long PDF was read', async () => {
    const api = makeApi({ extractText: jest.fn(async () => ({ text: 'first pages', truncated: true })) });
    const { service } = await ready({ api });
    await expect(service.addPriorReport(pdf())).resolves.toMatchObject({ truncated: true });
  });

  it('creates no item when the file cannot be read, and the error is one that is safe to show', async () => {
    const { service, api } = await ready();
    await expect(service.addPriorReport({ name: 'a.docx', type: '', size: 1, text: async () => 'x' })).rejects.toMatchObject({
      name: 'PriorReportError',
      code: 'unsupported',
    });
    await expect(service.addPriorReport(txt('   '))).rejects.toMatchObject({ code: 'empty' });
    (api.extractText as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('scanned'), { name: 'PriorReportError', code: 'no_text_layer' }));
    await expect(service.addPriorReport(pdf())).rejects.toMatchObject({ code: 'no_text_layer' });
    expect(api.createItem).not.toHaveBeenCalled();
  });
});

describe('ReportingDataService: images', () => {
  beforeEach(() => jest.clearAllMocks());

  const imageItem = (itemText: string, itemID = 'PIC1') => ({ itemID, itemType: 'Image', itemText });
  const withImages = (...images: any[]) =>
    makeApi({ getReport: jest.fn(async () => ({ reportID: 'r1', items: [...fixtureItems.filter(i => i.itemType !== 'Image'), ...images] })) });

  describe('the picture of an image item', () => {
    it('is the item itself when it holds the picture or points at the web', async () => {
      const { service, api } = await ready();
      await expect(service.getImageUrl(imageItem('data:image/png;base64,AAAA'))).resolves.toBe('data:image/png;base64,AAAA');
      await expect(service.getImageUrl(imageItem('https://x.test/a.png'))).resolves.toBe('https://x.test/a.png');
      expect(api.fetchImage).not.toHaveBeenCalled();
    });

    it('is fetched with the token when the server stores it, once', async () => {
      const createObjectUrl = jest.fn(() => 'blob:fetched');
      const { service, api } = await ready({ createObjectUrl });
      await expect(service.getImageUrl(imageItem(STORED))).resolves.toBe('blob:fetched');
      await expect(service.getImageUrl(imageItem(STORED))).resolves.toBe('blob:fetched');
      expect(api.fetchImage).toHaveBeenCalledTimes(1);
      expect(api.fetchImage).toHaveBeenCalledWith('s1', 'r1', 'PIC1');
      expect(createObjectUrl).toHaveBeenCalledTimes(1);
    });

    it('is nothing for text that is not an image', async () => {
      const { service } = await ready();
      await expect(service.getImageUrl(imageItem('javascript:alert(1)'))).resolves.toBeNull();
      await expect(service.getImageUrl(imageItem(''))).resolves.toBeNull();
    });

    it('a failed fetch is nothing, and is tried again the next time', async () => {
      const { service, api } = await ready();
      (api.fetchImage as jest.Mock).mockRejectedValueOnce(new ReportApiError('x', 404, 't', ['x']));
      await expect(service.getImageUrl(imageItem(STORED))).resolves.toBeNull();
      await expect(service.getImageUrl(imageItem(STORED))).resolves.toBe('blob:picture');
      expect(api.fetchImage).toHaveBeenCalledTimes(2);
    });

    it('is released when the session changes, and a late answer is not kept', async () => {
      const revokeObjectUrl = jest.fn();
      const gate = deferred<Blob>();
      const { service, api } = await ready({ revokeObjectUrl });
      await service.getImageUrl(imageItem(STORED, 'A'));
      (api.fetchImage as jest.Mock).mockImplementationOnce(() => gate.promise);
      const late = service.getImageUrl(imageItem(STORED, 'B'));
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      gate.resolve(new Blob(['x']));
      await expect(late).resolves.toBeNull();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(revokeObjectUrl).toHaveBeenCalledTimes(2); // the kept one and the late one
    });
  });

  describe('the pictures inside the letter', () => {
    it('are fetched for the editor, which asks by address or by item', async () => {
      const { editor, api } = await ready();
      const resolve = editor.resolver()!;
      expect(typeof resolve).toBe('function');
      await expect(resolve(STORED, null)).resolves.toBe('blob:picture');
      expect(api.fetchImage).toHaveBeenCalledWith('s1', 'r1', 'PIC1');
      await expect(resolve('/api/StructuredReport/Image?x=1', 'OTHER')).resolves.toBe('blob:picture');
      expect(api.fetchImage).toHaveBeenLastCalledWith('s1', 'r1', 'OTHER');
      await expect(resolve('/no/item/id', null)).resolves.toBeNull();
    });

    it('lose their resolver when the editor is detached', async () => {
      const { service, editor } = await ready();
      service.attachEditor(null);
      expect(editor.setImageResolver).toHaveBeenLastCalledWith(null);
    });
  });

  describe('placing an image on the letter', () => {
    it('hands the editor the stored address and the picture to show', async () => {
      const api = withImages(imageItem(STORED));
      const { service, editor } = await ready({ api });
      const target = document.createElement('div');
      await expect(service.insertImageIntoLetter('PIC1', target)).resolves.toBe(true);
      expect(editor.insertImage).toHaveBeenCalledWith({ itemId: 'PIC1', storedSrc: STORED, displaySrc: 'blob:picture' }, target);
    });

    it('an inline picture is placed as it is', async () => {
      const { service, editor } = await ready();
      await service.insertImageIntoLetter('IMG1');
      expect(editor.insertImage).toHaveBeenCalledWith(
        { itemId: 'IMG1', storedSrc: 'data:image/png;base64,AAAA', displaySrc: 'data:image/png;base64,AAAA' },
        undefined
      );
    });

    it('is refused for an item that is not an image, an unknown item, or an image with no picture', async () => {
      const api = withImages(imageItem('not a picture'));
      const { service, editor } = await ready({ api });
      await expect(service.insertImageIntoLetter('F1')).resolves.toBe(false);
      await expect(service.insertImageIntoLetter('NOPE')).resolves.toBe(false);
      await expect(service.insertImageIntoLetter('PIC1')).resolves.toBe(false);
      expect(editor.insertImage).not.toHaveBeenCalled();
    });

    it('is refused without an editor', async () => {
      const { service } = await ready({ editor: null });
      await expect(service.insertImageIntoLetter('IMG1')).resolves.toBe(false);
    });

    it('uploads a dropped or pasted file, then places the stored image', async () => {
      const { service, api, editor } = await ready();
      const file = new File([new Uint8Array([1, 2, 3])], 'scan.png', { type: 'image/png' });
      await expect(service.addImageFromFile(file)).resolves.toBe(true);
      expect(api.createItem).toHaveBeenCalledWith(
        's1',
        'r1',
        expect.objectContaining({ itemType: 'Image', itemText: expect.stringMatching(/^data:image\/png;base64,/) })
      );
      expect(editor.insertImage).toHaveBeenCalled();
    });

    it('refuses an empty type, SVG, and a file over 10 MB', async () => {
      const { service, api } = await ready();
      await expect(service.addImageFromFile(new File([new Uint8Array([1])], 'a.bin', { type: '' }))).resolves.toBe(false);
      await expect(service.addImageFromFile(new File([new Uint8Array([1])], 'a.svg', { type: 'image/svg+xml' }))).resolves.toBe(false);
      const huge = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
      Object.defineProperty(huge, 'size', { value: 11 * 1024 * 1024 });
      await expect(service.addImageFromFile(huge)).resolves.toBe(false);
      expect(api.createItem).not.toHaveBeenCalled();
    });
  });

  it('deleting an image item takes it off the letter too, and frees its picture', async () => {
    const revokeObjectUrl = jest.fn();
    const api = withImages(imageItem(STORED));
    const { service, editor } = await ready({ api, revokeObjectUrl });
    await service.getImageUrl(imageItem(STORED));
    await service.deleteItem('PIC1');
    expect(editor.removeImage).toHaveBeenCalledWith('PIC1');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:picture');
  });

  it('a template with an images block of its own gets the thumbnails', async () => {
    const api = withImages(imageItem('https://x.test/a.png', 'T1'));
    const { editor } = await ready({ api });
    expect(editor.setKeyImages).toHaveBeenCalledWith(expect.stringContaining('id="imageT1"'));
  });
});

describe('ReportingDataService: export and print with pictures', () => {
  beforeEach(() => jest.clearAllMocks());

  it('puts a stored picture inside the exported file', async () => {
    const { service, api, editor } = await ready();
    editor.getHtml = jest.fn(
      () => `<section><img data-report-item="PIC1" src="${STORED.replace(/&/g, '&amp;')}"><p>Text</p></section>`
    );
    await expect(service.exportHtml()).resolves.toBe(true);
    expect(api.fetchImage).toHaveBeenCalledWith('s1', 'r1', 'PIC1');
    const [html] = (downloadHtml as jest.Mock).mock.calls[0];
    expect(html).toMatch(/<img src="data:image\/png;base64,/);
    expect(html).not.toContain('/api/StructuredReport/Image');
  });

  it('prints the same document with its pictures', async () => {
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(() => `<section><img src="${STORED.replace(/&/g, '&amp;')}"></section>`);
    await expect(service.printReport()).resolves.toBe(true);
    expect((printHtml as jest.Mock).mock.calls[0][0]).toMatch(/data:image\/png;base64,/);
  });

  it('says so in the file when a picture cannot be loaded', async () => {
    const { service, api, editor } = await ready();
    (api.fetchImage as jest.Mock).mockRejectedValue(new ReportApiError('x', 404, 't', ['x']));
    editor.getHtml = jest.fn(() => `<section><img src="${STORED.replace(/&/g, '&amp;')}"></section>`);
    await service.exportHtml();
    expect((downloadHtml as jest.Mock).mock.calls[0][0]).toContain('[Image unavailable]');
  });
});

// Copy report uses the standalone report editor's copy (copyReport.ts) on the printable report.
describe('ReportingDataService: Copy report', () => {
  const LETTER =
    '<div class="form-section"><h4>Findings</h4><p>Liver:\u00A0normal\u200B size.</p><p>**Spleen** normal.</p></div>' +
    `<div class="form-section"><h4>Impression</h4><ol><li>No acute finding.</li></ol><img src="${STORED.replace(/&/g, '&amp;')}"></div>`;
  class FakeItem {
    data: Record<string, Blob>;
    types: string[];
    constructor(data: Record<string, Blob>) {
      this.data = data;
      this.types = Object.keys(data);
    }
  }
  const readBlob = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob);
    });
  let written: any[][];
  let texts: string[];
  beforeEach(() => {
    jest.clearAllMocks();
    written = [];
    texts = [];
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { write: jest.fn(async (items: any[]) => { written.push(items); }), writeText: jest.fn(async (text: string) => { texts.push(text); }) },
    });
    (window as any).ClipboardItem = FakeItem;
  });
  afterEach(() => {
    delete (window as any).ClipboardItem;
  });

  it('writes one ClipboardItem: plain text with headings and no markdown or hidden characters, and the rich copy', async () => {
    const { service, api, editor } = await ready();
    editor.getHtml = jest.fn(() => LETTER);
    await expect(service.copyReport()).resolves.toBe('rich');
    expect(written).toHaveLength(1);
    expect(written[0][0].types).toEqual(['text/plain', 'text/html']);
    const text = await readBlob(written[0][0].data['text/plain']);
    expect(text).toBe('Findings\nLiver: normal size.\nSpleen normal.\n\nImpression\n1. No acute finding.');
    expect(text).not.toMatch(/[\u200B-\u200D\u2060\uFEFF\u00AD\u00A0\r*#]/);
    const html = await readBlob(written[0][0].data['text/html']);
    expect(html).toMatch(/Impression[\s\S]*<ol><li>No acute finding\.<\/li><\/ol>/);
    expect(html).not.toMatch(/<img|\*\*/);
    expect(api.fetchImage).not.toHaveBeenCalled();
  });

  it('the rich copy has no event handlers and no javascript: links; safe links stay', async () => {
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(
      () =>
        '<div class="form-section" onclick="alert(1)"><h4 onmouseover="alert(2)">Findings</h4>' +
        '<p>See <a href="javascript:alert(3)">this</a> and <a href="https://example.org/ref">the reference</a>.</p>' +
        '<p onfocus="alert(4)">Liver normal.</p></div>'
    );
    await expect(service.copyReport()).resolves.toBe('rich');
    const html = await readBlob(written[0][0].data['text/html']);
    expect(html).not.toMatch(/\son[a-z]+=|javascript:|alert\(/i);
    expect(html).toMatch(/<a href="https:\/\/example\.org\/ref">the reference<\/a>/);
    expect(html).toMatch(/Liver normal\./);
  });

  it('falls back to writeText without ClipboardItem; nothing to copy before a report exists', async () => {
    delete (window as any).ClipboardItem;
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(() => LETTER);
    await expect(service.copyReport()).resolves.toBe('text');
    expect(texts).toEqual(['Findings\nLiver: normal size.\nSpleen normal.\n\nImpression\n1. No acute finding.']);
    editor.hasContent = jest.fn(() => false);
    await expect(service.copyReport()).resolves.toBe(false);
  });

  it('copies one section: its title and text only, by data-section-name', async () => {
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(
      () =>
        '<section data-section-name="Findings" class="form-section"><h4>Findings</h4><p>Liver normal.</p></section>' +
        '<section data-section-name="Impression" class="form-section"><h4>Impression</h4><ol><li>No acute finding.</li></ol></section>' +
        '<section data-section-name="Empty" class="form-section"><h4>Empty</h4></section>'
    );
    await expect(service.copyReport('Impression')).resolves.toBe('rich');
    const text = await readBlob(written[0][0].data['text/plain']);
    expect(text).toBe('Impression\n1. No acute finding.');
    const html = await readBlob(written[0][0].data['text/html']);
    expect(html).toMatch(/Impression[\s\S]*No acute finding/);
    expect(html).not.toMatch(/Liver/);
    // A section with only its title, or one that is not there, has nothing to copy.
    await expect(service.copyReport('Empty')).resolves.toBe(false);
    await expect(service.copyReport('Nowhere')).resolves.toBe(false);
    expect(written).toHaveLength(1);
  });

  it('copies a section that holds only fields: their values, not "empty"', async () => {
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(
      () =>
        '<section data-section-name="Technique" class="form-section"><h4>Technique</h4>' +
        '<select id="Side" data-required="true"><option value="Left">Left</option><option value="Right" selected="">Right</option></select>' +
        '<input id="Dose" type="text" value="12 mGy" data-required="true"></section>'
    );
    await expect(service.copyReport('Technique')).resolves.toBe('rich');
    const text = await readBlob(written[0][0].data['text/plain']);
    expect(text).toMatch(/^Technique\n/);
    expect(text).toMatch(/Right/);
    expect(text).toMatch(/12 mGy/);
  });

  it('the section Copy button shows exactly when Copy has something to put on the clipboard', async () => {
    const { sectionHasCopyableText } = await import('../../../src/reporting/ui/RichEditor');
    const cases: Record<string, string> = {
      words: '<h4>Findings</h4><p>Liver normal.</p>',
      titleOnly: '<h4>Empty</h4>',
      filledFields:
        '<h4>Technique</h4><select id="Side" data-required="true"><option value="">-</option><option value="Right" selected="">Right</option></select>',
      emptyFields: '<h4>Dose</h4><input id="Dose" type="text" value="" data-required="true">',
      emptySelect: '<h4>Side</h4><select id="Side2" data-required="true"><option value=""></option><option value="Left">Left</option></select>',
    };
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(() =>
      Object.entries(cases)
        .map(([name, html]) => `<section data-section-name="${name}" class="form-section">${html}</section>`)
        .join('')
    );
    const screenDoc = new DOMParser().parseFromString(editor.getHtml(), 'text/html');
    for (const name of Object.keys(cases)) {
      const section = screenDoc.querySelector(`section[data-section-name="${name}"]`) as Element;
      const copied = (await service.copyReport(name)) !== false;
      expect({ name, button: sectionHasCopyableText(section) }).toEqual({ name, button: copied });
    }
    expect(sectionHasCopyableText(screenDoc.querySelector('[data-section-name="emptyFields"]') as Element)).toBe(false);
    expect(sectionHasCopyableText(screenDoc.querySelector('[data-section-name="filledFields"]') as Element)).toBe(true);
  });

  it('leaves Download and Print as they were', async () => {
    const { service, editor } = await ready();
    editor.getHtml = jest.fn(() => LETTER);
    await service.exportHtml();
    await service.printReport();
    const before = [(downloadHtml as jest.Mock).mock.calls[0][0], (printHtml as jest.Mock).mock.calls[0][0]];
    await service.copyReport();
    await service.exportHtml();
    await service.printReport();
    expect((downloadHtml as jest.Mock).mock.calls[1][0]).toBe(before[0]);
    expect((printHtml as jest.Mock).mock.calls[1][0]).toBe(before[1]);
    expect(editor.getHtml()).toBe(LETTER);
  });
});

describe('Generate and finding links', () => {
  const measurement = { itemID: 'M1', itemType: 'Measurement', itemText: '{"name":"Length","value":"22.5","unit":"mm"}' };
  const suggested = [{ linkId: 'L1', measurementItemId: 'M1', state: 'suggested', method: 'generate' }];

  it('reads the items back after Generate, so a link the server suggested shows without a reload', async () => {
    let call = 0;
    const api = makeApi({
      getReport: jest.fn(async () => {
        call += 1;
        const items: any[] = [...fixtureItems.map(item => ({ ...item })), { ...measurement }];
        if (call > 1) {
          items[0] = { ...items[0], links: suggested };
        }
        return { reportID: 'r1', items };
      }),
    });
    const { service } = await ready({ api });
    expect(api.getReport).toHaveBeenCalledTimes(1);

    await expect(service.updateReport()).resolves.toBe(true);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(api.getReport).toHaveBeenCalledTimes(2);
    expect(service.getItems().find(item => item.itemID === 'F1')?.links).toEqual(suggested);
  });

  it('does not read the items back when there is no measurement to link', async () => {
    const { service, api } = await ready();
    await service.updateReport();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(api.getReport).toHaveBeenCalledTimes(1);
  });
});
