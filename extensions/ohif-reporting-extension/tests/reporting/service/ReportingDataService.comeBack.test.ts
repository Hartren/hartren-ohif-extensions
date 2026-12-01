/**
 * Inside a hosting page the viewer stays loaded while it is hidden (the standalone report editor is open), and
 * its letter was read from the server before that. Coming back, the server's letter is read before
 * anything saves over it: a newer one is shown when nothing here is unsaved, and the user is asked
 * when there are changes here too. Only server times (`letterUpdatedAt`) are compared.
 * All data is synthetic.
 */
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ApplyOutcome } from '../../../src/reporting/types';
import ReportingDataService, { LEFT_RETRY_BASE_MS, setLeftRetryBaseMs } from '../../../src/reporting/service/ReportingDataService';

const EVENTS = ReportingDataService.EVENTS;
const SESSION = { sessionId: 's1', reportId: 'r1' };
const DELAY = 20;
const SAVED_AT = '2026-11-11T10:00:00Z';
const EDITED_AT = '2026-11-11T10:05:00Z';
const GENERATED = '<section><p>Generated report text.</p></section>';
const FROM_CREATOR = '<section><p>Edited in the standalone report editor.</p></section>';

const statusOf = (action: string) => ({ SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' })[action as 'Sign'];
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

const answer = (action: string, letter: any, at = SAVED_AT) => ({
  reportID: 'r1',
  items: [],
  templateId: letter.templateId,
  letterHtml: letter.letterHtml,
  letterStatus: statusOf(action),
  letterUpdatedAt: at,
});

function makeApi() {
  return {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async (_s: string, _r: string, action: string, letter: any) => answer(action, letter)),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
  } as any;
}

function makeEditor() {
  const root = document.createElement('div');
  let html = '';
  const editor: any = {
    getRoot: jest.fn(() => root),
    getHtml: jest.fn(() => html),
    setHtml: jest.fn((value: string) => {
      html = value;
    }),
    hasContent: jest.fn(() => html.trim() !== ''),
    setLoading: jest.fn(),
    setLocked: jest.fn(),
    applyResults: jest.fn((): ApplyOutcome => {
      html = GENERATED;
      return { applied: 1, missing: 0, unplacedItemIds: [] };
    }),
    showUnplacedFindings: jest.fn(() => true),
    setKeyImages: jest.fn(),
    setImageResolver: jest.fn(),
    insertImage: jest.fn(() => true),
    removeImage: jest.fn(),
    focusSection: jest.fn(() => true),
    clearSectionFocus: jest.fn(),
    getSectionRect: jest.fn(() => null),
    type: (value: string) => {
      html = value;
    },
  };
  return editor as EditorPort & { type: (value: string) => void } & Record<string, any>;
}

/** The report as the server has it after the standalone report editor saved it. */
const editedOnServer = (extra: Record<string, unknown> = {}) => ({
  reportID: 'r1',
  items: [],
  templateId: 'user/brain',
  letterHtml: FROM_CREATOR,
  letterStatus: 'Draft',
  letterUpdatedAt: EDITED_AT,
  ...extra,
});

/** Generate in the viewer (saved at SAVED_AT), then the viewer is hidden. */
async function generatedThenHidden() {
  const api = makeApi();
  const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
  const editor = makeEditor();
  service.setSession(SESSION);
  service.attachEditor(editor);
  await service.initialize();
  await service.updateReport();
  expect(editor.getHtml()).toBe(GENERATED);
  const failed: any[] = [];
  const replaced: any[] = [];
  service.subscribe(EVENTS.LETTER_FAILED, (payload: any) => failed.push(payload));
  service.subscribe(EVENTS.LETTER_REPLACED, (payload: any) => replaced.push(payload));
  // The viewer is hidden: what waits is saved (nothing here), then the check is armed.
  await service.flushAutosave();
  service.noteViewerHidden();
  (api.saveLetter as jest.Mock).mockClear();
  (api.getReport as jest.Mock).mockClear();
  return { service, api, editor, failed, replaced };
}

const sent = (api: any) => (api.saveLetter as jest.Mock).mock.calls.map(call => [call[1], call[2], call[3].letterHtml]);

describe('ReportingDataService: coming back after the viewer was hidden', () => {
  describe('the server has a newer letter (the standalone report editor saved it meanwhile)', () => {
    it('shown again with nothing unsaved here: the newer letter is put on screen, and nothing is saved over it', async () => {
      const { service, api, editor, replaced } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());

      await service.refreshIfChangedElsewhere();
      expect(api.getReport).toHaveBeenCalledTimes(1);
      expect(editor.getHtml()).toBe(FROM_CREATOR);
      expect(replaced).toEqual([{ signed: false, lost: false }]);
      expect(service.getLetterState()).toMatchObject({ unsaved: false, newerElsewhere: false, updatedAt: EDITED_AT });

      // The first keystroke after that is on the newer letter, and saves it.
      editor.type('<section><p>Edited in the standalone report editor. And here.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(sent(api)).toEqual([['r1', 'SaveDraft', '<section><p>Edited in the standalone report editor. And here.</p></section>']]);
      expect(api.getReport).toHaveBeenCalledTimes(1); // checked once, not before every save
    });

    it('a keystroke before any check (no shown signal): the stale letter is not saved over the newer one, and the user is asked', async () => {
      const { service, api, editor, failed } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());

      editor.type('<section><p>Generated report text. Typed after coming back.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);

      expect(api.getReport).toHaveBeenCalledTimes(1); // read before the autosave
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(editor.getHtml()).toBe('<section><p>Generated report text. Typed after coming back.</p></section>');
      expect(service.getLetterState()).toMatchObject({ newerElsewhere: true, unsaved: true });
      expect(failed).toHaveLength(0); // asked with the panel's notice, not reported as a failure

      // More typing, an image or the page being hidden do not save either, until the user picks.
      service.noteEdited();
      await service.flushAutosave();
      await service.retrySave();
      await wait(DELAY * 3);
      expect(api.saveLetter).not.toHaveBeenCalled();
    });

    it('a placed image (or any change) right after coming back is held the same way', async () => {
      const { service, api } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      (service as any).scheduleAutosave(); // what a placed or removed image does
      await wait(DELAY * 3);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(service.getLetterState().newerElsewhere).toBe(true);
    });

    it('Generate right after coming back does not silently replace the newer letter either', async () => {
      const { service, api } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      await service.updateReport();
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(service.getLetterState().newerElsewhere).toBe(true);
    });

    it('"Keep mine" saves the letter on screen over the newer one', async () => {
      const { service, api, editor } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      editor.type('<section><p>Mine.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(service.getLetterState().newerElsewhere).toBe(true);

      (api.saveLetter as jest.Mock).mockImplementation(async (_s: string, _r: string, action: string, letter: any) =>
        answer(action, letter, '2026-11-11T10:06:00Z')
      );
      await expect(service.keepMyLetter()).resolves.toBe(true);
      expect(sent(api)).toEqual([['r1', 'SaveDraft', '<section><p>Mine.</p></section>']]);
      expect(service.getLetterState()).toMatchObject({ newerElsewhere: false, unsaved: false, autosave: 'saved' });

      // From here it saves itself again as usual.
      editor.type('<section><p>Mine, again.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(sent(api)).toHaveLength(2);
    });

    it('"Show newer" reads it again and shows it; the changes here are dropped and nothing is saved', async () => {
      const { service, api, editor } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      editor.type('<section><p>Mine.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);

      await expect(service.showNewerLetter()).resolves.toBe(true);
      expect(editor.getHtml()).toBe(FROM_CREATOR);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(service.getLetterState()).toMatchObject({ newerElsewhere: false, unsaved: false });
    });

    it('a save that failed before the viewer was hidden counts as changes here: asked, not saved', async () => {
      const { service, api, editor } = await generatedThenHidden();
      (api.saveLetter as jest.Mock).mockRejectedValueOnce(ReportApiError.unreachable());
      editor.type('<section><p>Typed before hiding.</p></section>');
      service.noteEdited();
      await service.flushAutosave(); // fails
      service.noteViewerHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      (api.saveLetter as jest.Mock).mockClear();

      await service.refreshIfChangedElsewhere();
      expect(editor.getHtml()).toBe('<section><p>Typed before hiding.</p></section>');
      expect(service.getLetterState().newerElsewhere).toBe(true);
      await service.retrySave();
      expect(api.saveLetter).not.toHaveBeenCalled();
    });

    it('Prelim or Sign while asking is refused with a plain reason', async () => {
      const { service, api, editor, failed } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      editor.type('<section><p>Mine.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      await expect(service.issuePrelim()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(failed[failed.length - 1]).toMatchObject({ action: 'Prelim', failure: { title: 'Choose which version to keep first' } });
    });

    it('Prelim asked for right after coming back, before any check: the newer letter is shown instead, and nothing is issued', async () => {
      const { service, api, editor, failed } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      await expect(service.issuePrelim()).resolves.toBe(false);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(editor.getHtml()).toBe(FROM_CREATOR);
      expect(failed[failed.length - 1]).toMatchObject({ action: 'Prelim', failure: { title: 'This report was changed somewhere else' } });
    });

    it('signed somewhere else: the signed letter is shown and locked, and changes here are said to be lost', async () => {
      const { service, api, editor } = await generatedThenHidden();
      const replaced: any[] = [];
      service.subscribe(EVENTS.LETTER_REPLACED, (payload: any) => replaced.push(payload));
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterStatus: 'Signed', letterHtml: '<section><p>Signed.</p></section>' }));
      editor.type('<section><p>Mine.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(editor.getHtml()).toContain('Signed.');
      expect(service.getLetterState()).toMatchObject({ locked: true, newerElsewhere: false });
      expect(replaced).toEqual([{ signed: true, lost: true }]);
    });

    it('leaving the report while asking does not send the changes over the newer letter', async () => {
      const { service, api, editor, failed } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      editor.type('<section><p>Mine.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      await settle();
      await wait(DELAY);
      expect(sent(api).filter(call => call[0] === 'r1')).toEqual([]);
      expect(failed.find(event => event.left)?.failure.messages[0]).toMatch(/changed somewhere else/);
    });
  });

  describe('the server letter is the one this viewer saved', () => {
    it('the keystroke after coming back saves as usual, after one read', async () => {
      const { service, api, editor } = await generatedThenHidden();
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterHtml: GENERATED, letterUpdatedAt: SAVED_AT }));
      editor.type('<section><p>Typed after coming back.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(api.getReport).toHaveBeenCalledTimes(1);
      expect(sent(api)).toEqual([['r1', 'SaveDraft', '<section><p>Typed after coming back.</p></section>']]);
      expect(service.getLetterState().newerElsewhere).toBe(false);
    });

    it('the save made when the viewer is hidden is not taken for the check', async () => {
      const api = makeApi();
      const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
      const editor = makeEditor();
      service.setSession(SESSION);
      service.attachEditor(editor);
      await service.initialize();
      await service.updateReport();
      editor.type('<section><p>Typed, then hidden at once.</p></section>');
      service.noteEdited();
      const flushed = service.flushAutosave(); // asked before the check was armed
      service.noteViewerHidden();
      await flushed;
      expect(api.getReport).toHaveBeenCalledTimes(1); // only the first load: the flush saved without a read
      (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
      await service.refreshIfChangedElsewhere();
      expect(editor.getHtml()).toBe(FROM_CREATOR); // the check was still armed after the flush
    });

    it('not hidden: no read at all before saving', async () => {
      const api = makeApi();
      const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
      const editor = makeEditor();
      service.setSession(SESSION);
      service.attachEditor(editor);
      await service.initialize();
      await service.updateReport();
      (api.getReport as jest.Mock).mockClear();
      await service.refreshIfChangedElsewhere();
      editor.type('<section><p>Typed.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(api.getReport).not.toHaveBeenCalled();
      expect(api.saveLetter).toHaveBeenCalledTimes(2);
    });
  });

  it('shown again and unchanged: later focus does not read again, but the first save still does (it may have been read while still hidden)', async () => {
    const { service, api, editor } = await generatedThenHidden();
    (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterHtml: GENERATED, letterUpdatedAt: SAVED_AT }));
    await service.refreshIfChangedElsewhere();
    await service.refreshIfChangedElsewhere();
    expect(api.getReport).toHaveBeenCalledTimes(1);

    // The standalone report editor saves after that read (e.g. the read came from a focus while still hidden).
    (api.getReport as jest.Mock).mockResolvedValue(editedOnServer());
    editor.type('<section><p>Typed.</p></section>');
    service.noteEdited();
    await wait(DELAY * 3);
    expect(api.getReport).toHaveBeenCalledTimes(2);
    expect(api.saveLetter).not.toHaveBeenCalled();
    expect(service.getLetterState().newerElsewhere).toBe(true);
  });

  it('the server cannot be read: nothing is saved blind, and Try again reads it again', async () => {
    const { service, api, editor, failed } = await generatedThenHidden();
    (api.getReport as jest.Mock).mockRejectedValueOnce(ReportApiError.unreachable());
    editor.type('<section><p>Typed.</p></section>');
    service.noteEdited();
    await wait(DELAY * 3);
    expect(api.saveLetter).not.toHaveBeenCalled();
    expect(service.getLetterState().autosave).toBe('failed');
    expect(failed[failed.length - 1]).toMatchObject({ action: 'autosave', failure: { title: 'Connection problem' } });

    (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterHtml: GENERATED, letterUpdatedAt: SAVED_AT }));
    await expect(service.retrySave()).resolves.toBe(true);
    expect(api.getReport).toHaveBeenCalledTimes(2);
    expect(sent(api)).toEqual([['r1', 'SaveDraft', '<section><p>Typed.</p></section>']]);
  });
});

describe('ReportingDataService: sign-out and kept letters', () => {
  afterEach(() => setLeftRetryBaseMs(LEFT_RETRY_BASE_MS));

  it('sign-out keeps the open report\'s known time: a later failed leaving-save is retried, not dropped as "changed elsewhere"', async () => {
    setLeftRetryBaseMs(60_000);
    const api = makeApi();
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
    const editor = makeEditor();
    service.setSession(SESSION);
    service.attachEditor(editor);
    await service.initialize();
    await service.updateReport(); // saved at SAVED_AT
    service.forgetKeptLetters(); // signed out and back in to the same account

    let failing = true;
    (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
      if (sessionId === 's1' && failing) {
        throw ReportApiError.unreachable();
      }
      return { ...answer(action, letter), reportID: reportId };
    });
    editor.type('<section><p>After signing in again.</p></section>');
    service.noteEdited();
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    await settle();
    await wait(5);
    expect(service.getLetterState().leftUnsaved).toBe(true);

    failing = false;
    (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterHtml: GENERATED, letterUpdatedAt: SAVED_AT }));
    (api.saveLetter as jest.Mock).mockClear();
    await expect(service.retryLeftLetters()).resolves.toBe(true);
    expect(sent(api)).toEqual([['r1', 'SaveDraft', '<section><p>After signing in again.</p></section>']]);
  });

  it('sign-out keeps the open letter\'s known time for the coming-back check too (no false "changed elsewhere")', async () => {
    const { service, api, editor } = await generatedThenHidden();
    service.forgetKeptLetters();
    (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterHtml: GENERATED, letterUpdatedAt: SAVED_AT }));
    await service.refreshIfChangedElsewhere();
    expect(service.getLetterState().newerElsewhere).toBe(false);
    expect(editor.getHtml()).toBe(GENERATED);
  });

  it('a save still running at sign-out that then fails is not kept, and the notice says why', async () => {
    const api = makeApi();
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
    const editor = makeEditor();
    service.setSession(SESSION);
    service.attachEditor(editor);
    await service.initialize();
    await service.updateReport();
    const failed: any[] = [];
    service.subscribe(EVENTS.LETTER_FAILED, (payload: any) => failed.push(payload));
    let reject!: (error: unknown) => void;
    (api.saveLetter as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, rej) => (reject = rej)));
    editor.type('<section><p>Signing out.</p></section>');
    service.noteEdited();
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    await settle();
    service.forgetKeptLetters();
    reject(ReportApiError.unreachable());
    await settle();
    expect(service.getLetterState().leftUnsaved).toBe(false);
    expect(failed.find(event => event.left)?.failure.messages[0]).toMatch(/signed out or switched accounts/);
  });

  it('kept letters dropped at sign-out are said, not silently lost', async () => {
    setLeftRetryBaseMs(60_000);
    const api = makeApi();
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
    const editor = makeEditor();
    service.setSession(SESSION);
    service.attachEditor(editor);
    await service.initialize();
    await service.updateReport();
    (api.saveLetter as jest.Mock).mockRejectedValue(ReportApiError.unreachable());
    editor.type('<section><p>Kept.</p></section>');
    service.noteEdited();
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    await settle();
    await wait(5);
    expect(service.getLetterState().leftUnsaved).toBe(true);
    const failed: any[] = [];
    service.subscribe(EVENTS.LETTER_FAILED, (payload: any) => failed.push(payload));
    service.forgetKeptLetters();
    expect(failed).toEqual([expect.objectContaining({ left: true, failure: expect.objectContaining({ messages: [expect.stringMatching(/signed out/)] }) })]);
  });

  it('a report that is gone under the account (the server\'s 500 "not found") is final: not retried', async () => {
    setLeftRetryBaseMs(5);
    const api = makeApi();
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
    const editor = makeEditor();
    service.setSession(SESSION);
    service.attachEditor(editor);
    await service.initialize();
    await service.updateReport();
    (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
      if (sessionId === 's1') {
        throw new ReportApiError("Report 'r1' not found.", 500, 'Something went wrong', ["Report 'r1' not found."]);
      }
      return { ...answer(action, letter), reportID: reportId };
    });
    (api.saveLetter as jest.Mock).mockClear();
    editor.type('<section><p>Gone.</p></section>');
    service.noteEdited();
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    await settle();
    await wait(60);
    expect(api.saveLetter).toHaveBeenCalledTimes(1);
    expect(service.hasUnsavedLeftLetters()).toBe(false);
  });

  it('an ordinary 500 is still retried', async () => {
    setLeftRetryBaseMs(5);
    const api = makeApi();
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
    const editor = makeEditor();
    service.setSession(SESSION);
    service.attachEditor(editor);
    await service.initialize();
    await service.updateReport();
    let first = true;
    (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
      if (sessionId === 's1' && first) {
        first = false;
        throw new ReportApiError('Something went wrong.', 500, 'Something went wrong', ['Something went wrong. Your report is still here, try again.']);
      }
      return { ...answer(action, letter), reportID: reportId };
    });
    (api.getReport as jest.Mock).mockResolvedValue(editedOnServer({ letterHtml: GENERATED, letterUpdatedAt: SAVED_AT }));
    (api.saveLetter as jest.Mock).mockClear();
    editor.type('<section><p>Retried.</p></section>');
    service.noteEdited();
    service.setSession({ sessionId: 's2', reportId: 'r2' });
    await settle();
    await wait(60);
    expect((api.saveLetter as jest.Mock).mock.calls.filter(call => call[0] === 's1')).toHaveLength(2);
    expect(service.hasUnsavedLeftLetters()).toBe(false);
  });
});
