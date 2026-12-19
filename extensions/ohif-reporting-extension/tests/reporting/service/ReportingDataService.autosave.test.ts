/**
 * The letter saves itself: after Generate, and a moment after every change, so what the standalone
 * report editor opens later is what was on screen. There is no Save button in the viewer.
 */
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ApplyOutcome } from '../../../src/reporting/types';
import ReportingDataService, { LEFT_RETRY_BASE_MS, setLeftRetryBaseMs } from '../../../src/reporting/service/ReportingDataService';

const EVENTS = ReportingDataService.EVENTS;
const SESSION = { sessionId: 's1', reportId: 'r1' };
const DELAY = 20;

const statusOf = (action: string) => ({ SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' })[action as 'Sign'];
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Lets queued promise callbacks run. */
const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const answer = (action: string, letter: any) => ({
  reportID: 'r1',
  items: [],
  templateId: letter.templateId,
  letterHtml: letter.letterHtml + (action === 'Prelim' ? '<p>PRELIMINARY</p>' : ''),
  letterStatus: statusOf(action),
  letterUpdatedAt: '2026-11-11T10:00:00Z',
});

function makeApi(overrides: Record<string, any> = {}) {
  return {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async (_s: string, _r: string, action: string, letter: any) => answer(action, letter)),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
    ...overrides,
  } as any;
}

/** An editor whose text the test sets with `editor.type(...)`; Generate writes `generatedHtml`. */
function makeEditor(generatedHtml = '<section><p>Generated report text.</p></section>') {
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
      html = generatedHtml;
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

async function ready(options: { api?: any; editor?: ReturnType<typeof makeEditor>; report?: any } = {}) {
  const api = options.api ?? makeApi(options.report ? { getReport: jest.fn(async () => options.report) } : {});
  const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
  const editor = options.editor ?? makeEditor();
  service.setSession(SESSION);
  service.attachEditor(editor);
  await service.initialize();
  return { service, api, editor };
}

const sentLetters = (api: any) => (api.saveLetter as jest.Mock).mock.calls.map(call => call[3].letterHtml);
const sentActions = (api: any) => (api.saveLetter as jest.Mock).mock.calls.map(call => call[2]);

function failures(service: ReportingDataService) {
  const log: any[] = [];
  service.subscribe(EVENTS.LETTER_FAILED, (payload: any) => log.push(payload));
  return log;
}

describe('ReportingDataService: the letter saves itself', () => {
  describe('after Generate', () => {
    it('saves the generated letter to the session\'s report, with its template', async () => {
      const { service, api } = await ready();
      await expect(service.updateReport()).resolves.toBe(true);
      expect(api.saveLetter).toHaveBeenCalledTimes(1);
      expect(api.saveLetter).toHaveBeenCalledWith('s1', 'r1', 'SaveDraft', {
        letterHtml: '<section><p>Generated report text.</p></section>',
        templateId: 'user/brain',
        handEdited: false,
      });
      expect(service.getLetterState()).toMatchObject({ saved: true, unsaved: false, autosave: 'saved' });
    });

    it('is not skipped when a save of the letter before Generate is still running: the generated letter is sent after it', async () => {
      const gate = deferred<any>();
      const { service, api, editor } = await ready();
      editor.type('<section><p>Typed before Generate.</p></section>');
      (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);
      const before = service.saveDraft(); // running, with the old letter
      await settle();
      expect(sentLetters(api)).toEqual(['<section><p>Typed before Generate.</p></section>']);

      const generating = service.updateReport();
      await settle();
      // The old save is still running: Generate must not take its answer as its own.
      gate.resolve(answer('SaveDraft', { letterHtml: '<section><p>Typed before Generate.</p></section>', templateId: 'user/brain' }));
      await before;
      await expect(generating).resolves.toBe(true);

      expect(sentLetters(api)).toEqual([
        '<section><p>Typed before Generate.</p></section>',
        '<section><p>Generated report text.</p></section>',
      ]);
      expect(service.getLetterState().unsaved).toBe(false);
    });

    it('Generate while a typed change waits for its delay is one save, of the generated letter', async () => {
      const { service, api, editor } = await ready();
      editor.type('<section><p>Typed, then Generate.</p></section>');
      service.noteEdited();
      expect(service.getLetterState().autosave).toBe('pending');
      await expect(service.updateReport()).resolves.toBe(true);
      await wait(DELAY * 3);
      expect(sentLetters(api)).toEqual(['<section><p>Generated report text.</p></section>']);
      expect(service.getLetterState()).toMatchObject({ unsaved: false, autosave: 'saved' });
    });

    it('a failed save after Generate is on screen: a LETTER_FAILED notice, and the letter stays marked unsaved', async () => {
      const api = makeApi({ saveLetter: jest.fn().mockRejectedValue(ReportApiError.unreachable()) });
      const { service } = await ready({ api });
      const failed = failures(service);
      await expect(service.updateReport()).resolves.toBe(true);
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ action: 'autosave', failure: { title: 'Connection problem' } });
      expect(service.getLetterState()).toMatchObject({ autosave: 'failed', unsaved: true, saving: false });
    });
  });

  describe('after a change by hand', () => {
    it('saves a moment after the last change, with what is on screen then', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();

      editor.type('<section><p>Edit one.</p></section>');
      service.noteEdited();
      editor.type('<section><p>Edit two.</p></section>');
      service.noteEdited();
      expect(service.getLetterState()).toMatchObject({ unsaved: true, autosave: 'pending' });
      expect(api.saveLetter).not.toHaveBeenCalled();

      await wait(DELAY * 3);
      expect(sentLetters(api)).toEqual(['<section><p>Edit two.</p></section>']); // one save for both
      expect(sentActions(api)).toEqual(['SaveDraft']);
      expect(service.getLetterState()).toMatchObject({ unsaved: false, autosave: 'saved', edited: false });
    });

    it('an edit made while a save runs is saved after it, so the newest text is what the server keeps', async () => {
      const gate = deferred<any>();
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);

      editor.type('<section><p>First.</p></section>');
      service.noteEdited();
      await wait(DELAY * 2); // the first save is running
      editor.type('<section><p>Second.</p></section>');
      service.noteEdited();
      await wait(DELAY * 2);
      gate.resolve(answer('SaveDraft', { letterHtml: '<section><p>First.</p></section>', templateId: 'user/brain' }));
      // Not done until the second edit is saved too.
      await settle();
      await wait(DELAY);
      expect(sentLetters(api)).toEqual(['<section><p>First.</p></section>', '<section><p>Second.</p></section>']);
      expect(service.getLetterState().unsaved).toBe(false);
    });

    it('a failed save is shown until a save succeeds; the next change tries again', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      const failed = failures(service);
      (api.saveLetter as jest.Mock).mockRejectedValueOnce(new ReportApiError('x', 500, 'Boom', ['It broke']));

      editor.type('<section><p>Lost?</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(failed).toHaveLength(1);
      expect(failed[0].action).toBe('autosave');
      expect(service.getLetterState()).toMatchObject({ autosave: 'failed', unsaved: true });

      editor.type('<section><p>Not lost.</p></section>');
      service.noteEdited();
      expect(service.getLetterState().autosave).toBe('failed'); // still shown while the retry waits
      await wait(DELAY * 3);
      expect(sentLetters(api).at(-1)).toBe('<section><p>Not lost.</p></section>');
      expect(service.getLetterState()).toMatchObject({ autosave: 'saved', unsaved: false });
    });

    it('a letter too large to save (413) is a failure that says why, and the text stays unsaved', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      const failed = failures(service);
      (api.saveLetter as jest.Mock).mockRejectedValueOnce(new ReportApiError('Request body too large', 413, 'Too large', ['Request body too large']));
      editor.type('<section><p>With a big picture.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(failed).toHaveLength(1);
      expect(failed[0].action).toBe('autosave');
      expect(failed[0].left).toBeUndefined();
      expect(failed[0].failure.title).toBe('The report is too large to save');
      expect(failed[0].failure.messages.at(-1)).toMatch(/shrink the images/);
      expect(service.getLetterState()).toMatchObject({ autosave: 'failed', unsaved: true });
    });

    it('Try again (retrySave) after a failure saves the open letter at once, as an automatic save', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockRejectedValueOnce(ReportApiError.unreachable());
      editor.type('<section><p>Try me again.</p></section>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(service.getLetterState().autosave).toBe('failed');
      (api.saveLetter as jest.Mock).mockClear();
      await expect(service.retrySave()).resolves.toBe(true);
      expect(sentLetters(api)).toEqual(['<section><p>Try me again.</p></section>']);
      expect(service.getLetterState()).toMatchObject({ autosave: 'saved', unsaved: false, saving: false });
    });

    it('Try again (saveDraft) saves at once, folding in the change still waiting', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      editor.type('<section><p>Now.</p></section>');
      service.noteEdited();
      await expect(service.saveDraft()).resolves.toBe(true);
      await wait(DELAY * 3);
      expect(sentLetters(api)).toEqual(['<section><p>Now.</p></section>']);
    });

    it('a picture placed on the letter is saved too', async () => {
      const report = {
        reportID: 'r1',
        items: [...fixtureItems.map(item => ({ ...item })), { itemID: 'PIC', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' }],
      };
      const { service, api, editor } = await ready({ report });
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      editor.type('<section><p>With picture.</p><img src="data:image/png;base64,AAAA"></section>');
      await expect(service.insertImageIntoLetter('PIC')).resolves.toBe(true);
      expect(service.getLetterState().unsaved).toBe(true);
      await wait(DELAY * 3);
      expect(sentLetters(api)).toEqual(['<section><p>With picture.</p><img src="data:image/png;base64,AAAA"></section>']);
    });

    it('an empty letter is not sent, and is not reported as a failure', async () => {
      const { service, api, editor } = await ready();
      const failed = failures(service);
      editor.type('<div><section></section></div>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(api.saveLetter).not.toHaveBeenCalled();
      expect(failed).toHaveLength(0);
      expect(service.getLetterState().unsaved).toBe(false);
    });
  });

  describe('keeps the status', () => {
    it('a preliminary letter that is edited saves as preliminary, not back to draft', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      await service.issuePrelim();
      expect(service.getLetterState().status).toBe('Preliminary');
      (api.saveLetter as jest.Mock).mockClear();
      (editor.setHtml as jest.Mock).mockClear();

      editor.type('<section><p>Prelim, edited.</p></section><p>PRELIMINARY</p>');
      service.noteEdited();
      await wait(DELAY * 3);
      expect(sentActions(api)).toEqual(['Prelim']);
      expect(sentLetters(api)).toEqual(['<section><p>Prelim, edited.</p></section>']); // the server writes the line
      expect(editor.setHtml).not.toHaveBeenCalled(); // the text being typed is not replaced under the cursor
      expect(service.getLetterState().status).toBe('Preliminary');
    });

    it('Sign with a typed change still waiting signs the newest text, and nothing saves after it', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      editor.type('<section><p>Typed just before Sign.</p></section>');
      service.noteEdited();
      expect(service.getLetterState().autosave).toBe('pending');
      await expect(service.sign()).resolves.toBe(true);
      expect(sentActions(api)).toEqual(['Sign']);
      expect(sentLetters(api)).toEqual(['<section><p>Typed just before Sign.</p></section>']);

      // The timer of the change was cancelled, and a signed letter never saves itself again.
      service.noteEdited();
      await expect(service.flushAutosave()).resolves.toBe(true);
      await wait(DELAY * 3);
      expect(sentActions(api)).toEqual(['Sign']);
      expect(service.getLetterState()).toMatchObject({ status: 'Signed', unsaved: false });
    });
  });

  describe('when the letter is left', () => {
    it('flushAutosave saves a waiting change at once (the page is hidden or closed)', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      editor.type('<section><p>Leaving.</p></section>');
      service.noteEdited();
      expect(service.hasUnsavedLetter()).toBe(true);
      await expect(service.flushAutosave()).resolves.toBe(true);
      expect(sentLetters(api)).toEqual(['<section><p>Leaving.</p></section>']);
      expect(service.hasUnsavedLetter()).toBe(false);
      await wait(DELAY * 3);
      expect(api.saveLetter).toHaveBeenCalledTimes(1); // the timer was cancelled
    });

    it('the panel closing (editor detached) saves the waiting change from the editor it had', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      editor.type('<section><p>Before the panel closed.</p></section>');
      service.noteEdited();
      service.attachEditor(null);
      await settle();
      expect(sentLetters(api)).toEqual(['<section><p>Before the panel closed.</p></section>']);
      await wait(DELAY * 3);
      expect(api.saveLetter).toHaveBeenCalledTimes(1);
    });

    it('switching to another session saves the waiting change to the session it belongs to', async () => {
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      editor.type('<section><p>Belongs to r1.</p></section>');
      service.noteEdited();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      await settle();
      expect(api.saveLetter).toHaveBeenCalledWith('s1', 'r1', 'SaveDraft', {
        letterHtml: '<section><p>Belongs to r1.</p></section>',
        templateId: 'user/brain',
        handEdited: true,
      });
      await wait(DELAY * 3);
      expect(api.saveLetter).toHaveBeenCalledTimes(1);
      expect(service.getLetterState()).toMatchObject({ unsaved: false, autosave: 'idle' });
    });

    it('a save of the report being left that is still running is sent first: the edits made after it land last', async () => {
      const gate = deferred<any>();
      const { service, api, editor } = await ready();
      await service.updateReport();
      (api.saveLetter as jest.Mock).mockClear();
      (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);

      editor.type('<section><p>Older.</p></section>');
      service.noteEdited();
      await wait(DELAY * 2); // the save of "Older." is running
      expect(sentLetters(api)).toEqual(['<section><p>Older.</p></section>']);
      editor.type('<section><p>Newer.</p></section>');
      service.noteEdited();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      await settle();
      await wait(DELAY);
      // Not sent while the older save runs: it would race it.
      expect(sentLetters(api)).toEqual(['<section><p>Older.</p></section>']);

      gate.resolve(answer('SaveDraft', { letterHtml: '<section><p>Older.</p></section>', templateId: 'user/brain' }));
      await settle();
      await wait(DELAY);
      expect((api.saveLetter as jest.Mock).mock.calls.map(call => [call[0], call[1], call[3].letterHtml])).toEqual([
        ['s1', 'r1', '<section><p>Older.</p></section>'],
        ['s1', 'r1', '<section><p>Newer.</p></section>'],
      ]);
      expect(service.getLetterState().leftUnsaved).toBe(false);
    });

    describe('a failed save of the report that was left', () => {
      const base = LEFT_RETRY_BASE_MS;
      afterEach(() => setLeftRetryBaseMs(base));

      async function leaveWithFailure(options: { failures?: number; retryMs?: number } = {}) {
        setLeftRetryBaseMs(options.retryMs ?? 60_000);
        const { service, api, editor } = await ready();
        await service.updateReport();
        const failed = failures(service);
        let left = options.failures ?? Infinity;
        (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
          if (sessionId === 's1' && left > 0) {
            left -= 1;
            throw ReportApiError.unreachable();
          }
          return { ...answer(action, letter), reportID: reportId };
        });
        (api.saveLetter as jest.Mock).mockClear();
        editor.type('<section><p>Belongs to r1.</p></section>');
        service.noteEdited();
        service.setSession({ sessionId: 's2', reportId: 'r2' });
        await settle();
        await wait(5);
        return { service, api, editor, failed };
      }

      it('is kept and shown, and the next report\'s saves do not clear it', async () => {
        const { service, api, editor, failed } = await leaveWithFailure();
        expect(service.getLetterState().leftUnsaved).toBe(true);
        expect(service.hasUnsavedLeftLetters()).toBe(true);

        await service.initialize();
        editor.type('<section><p>Belongs to r2.</p></section>');
        service.noteEdited();
        await wait(DELAY * 3);
        expect(api.saveLetter).toHaveBeenLastCalledWith('s2', 'r2', 'SaveDraft', expect.anything());
        expect(service.getLetterState()).toMatchObject({ autosave: 'saved', unsaved: false, leftUnsaved: true });
        // Nothing about the left letter was reported as a failure of the open one.
        expect(failed.filter(event => !event.left)).toHaveLength(0);
      });

      it('Try again sends the kept letter to its own report, not the open one', async () => {
        const { service, api } = await leaveWithFailure({ failures: 1 });
        await service.initialize();
        (api.saveLetter as jest.Mock).mockClear();
        await expect(service.retrySave()).resolves.toBe(true);
        expect((api.saveLetter as jest.Mock).mock.calls.map(call => [call[0], call[1], call[3].letterHtml])).toEqual([
          ['s1', 'r1', '<section><p>Belongs to r1.</p></section>'],
        ]);
        expect(service.getLetterState().leftUnsaved).toBe(false);
      });

      it('is tried again on its own', async () => {
        const { service, api } = await leaveWithFailure({ failures: 1, retryMs: 10 });
        await wait(40);
        expect(sentLetters(api)).toEqual(['<section><p>Belongs to r1.</p></section>', '<section><p>Belongs to r1.</p></section>']);
        expect(service.getLetterState().leftUnsaved).toBe(false);
      });

      it('opening that report again tries it first, and if it still fails opens the letter as it was left', async () => {
        const { service, api, editor } = await leaveWithFailure();
        (api.saveLetter as jest.Mock).mockClear();
        (api.getReport as jest.Mock).mockClear();
        service.setSession(SESSION);
        await service.initialize();
        expect(sentLetters(api)[0]).toBe('<section><p>Belongs to r1.</p></section>'); // tried before the report was read
        expect(api.getReport).toHaveBeenCalled();
        expect(editor.getHtml()).toBe('<section><p>Belongs to r1.</p></section>');
        expect(service.getLetterState()).toMatchObject({ leftUnsaved: false, unsaved: true });
      });

      it('a report that was signed meanwhile says so, as a notice about the left report', async () => {
        setLeftRetryBaseMs(60_000);
        const { service, api, editor } = await ready();
        await service.updateReport();
        const failed = failures(service);
        (api.saveLetter as jest.Mock).mockRejectedValueOnce(new ReportApiError('Signed', 409, 'Conflict', ['Signed']));
        editor.type('<section><p>Too late.</p></section>');
        service.noteEdited();
        service.setSession({ sessionId: 's2', reportId: 'r2' });
        await settle();
        expect(failed).toHaveLength(1);
        expect(failed[0]).toMatchObject({ action: 'autosave', left: true });
        expect(failed[0].failure.title).toMatch(/previous report were not saved/);
        expect(service.getLetterState().leftUnsaved).toBe(false);
      });

      it('a save that was running when the panel closed and the session changed is kept too', async () => {
        setLeftRetryBaseMs(60_000);
        const gate = deferred<any>();
        const { service, api, editor } = await ready();
        await service.updateReport();
        (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);
        editor.type('<section><p>Panel closed.</p></section>');
        service.noteEdited();
        service.attachEditor(null);
        await settle();
        service.setSession({ sessionId: 's2', reportId: 'r2' });
        gate.reject(ReportApiError.unreachable());
        await settle();
        expect(service.getLetterState().leftUnsaved).toBe(true);
      });

      describe('is never sent or opened over a newer letter saved elsewhere (the standalone report editor)', () => {
        const ELSEWHERE = {
          reportID: 'r1',
          items: [],
          templateId: 'user/brain',
          letterHtml: '<section><p>Edited in the standalone report editor.</p></section>',
          letterStatus: 'Draft',
          letterUpdatedAt: '2026-11-11T11:30:00Z', // later than this tab's last save (10:00)
        };

        it('Try again reads the server first and drops the kept letter instead of sending it', async () => {
          const { service, api, failed } = await leaveWithFailure();
          (api.getReport as jest.Mock).mockImplementation(async (sessionId: string) =>
            sessionId === 's1' ? ELSEWHERE : { reportID: 'r2', items: [] }
          );
          (api.saveLetter as jest.Mock).mockClear();
          await service.retrySave();
          expect(api.getReport).toHaveBeenCalledWith('s1', 'r1');
          expect(api.saveLetter).not.toHaveBeenCalledWith('s1', 'r1', expect.anything(), expect.anything());
          expect(service.getLetterState().leftUnsaved).toBe(false);
          const notice = failed.find(event => event.left);
          expect(notice.failure.title).toMatch(/previous report were not saved/);
          expect(notice.failure.messages[0]).toMatch(/changed somewhere else/);
        });

        it('the automatic retry drops it too, and stops', async () => {
          const { service, api } = await leaveWithFailure({ retryMs: 5 });
          (api.getReport as jest.Mock).mockImplementation(async () => ELSEWHERE);
          (api.saveLetter as jest.Mock).mockClear();
          await wait(60);
          expect(api.saveLetter).not.toHaveBeenCalled();
          expect(service.getLetterState().leftUnsaved).toBe(false);
        });

        it('opening that report again shows the newer letter, not the kept one, and does not save over it', async () => {
          const { service, api, editor, failed } = await leaveWithFailure();
          (api.getReport as jest.Mock).mockImplementation(async () => ELSEWHERE);
          (api.saveLetter as jest.Mock).mockClear();
          service.setSession(SESSION);
          await service.initialize();
          expect(editor.getHtml()).toContain('Edited in the standalone report editor.');
          expect(service.getLetterState()).toMatchObject({ leftUnsaved: false, unsaved: false });
          await wait(DELAY * 3);
          expect(api.saveLetter).not.toHaveBeenCalled();
          expect(failed.filter(event => event.left).map(event => event.failure.messages[0]).join(' ')).toMatch(
            /changed somewhere else/
          );
        });

        it('a server letter with the time of this tab\'s own last save is not "newer": the kept letter opens', async () => {
          const { service, api, editor } = await leaveWithFailure();
          (api.getReport as jest.Mock).mockImplementation(async () => ({
            ...ELSEWHERE,
            letterHtml: '<section><p>Generated report text.</p></section>',
            letterUpdatedAt: '2026-11-11T10:00:00Z',
          }));
          service.setSession(SESSION);
          await service.initialize();
          expect(editor.getHtml()).toBe('<section><p>Belongs to r1.</p></section>');
          expect(service.getLetterState()).toMatchObject({ leftUnsaved: false, unsaved: true });
        });

        it('a report signed meanwhile is not opened with the kept letter', async () => {
          const { service, api, editor } = await leaveWithFailure();
          (api.getReport as jest.Mock).mockImplementation(async () => ({
            ...ELSEWHERE,
            letterHtml: '<section><p>Signed text.</p></section>',
            letterStatus: 'Signed',
          }));
          (api.saveLetter as jest.Mock).mockClear();
          service.setSession(SESSION);
          await service.initialize();
          expect(editor.getHtml()).toContain('Signed text.');
          expect(api.saveLetter).not.toHaveBeenCalled();
          expect(service.getLetterState()).toMatchObject({ leftUnsaved: false, locked: true });
        });
      });

      describe.each([
        [400, 'Bad request'],
        [403, 'Not allowed'],
        [404, 'Report not found'],
        [413, 'The letter is too large to save.'],
      ])('a %i answer is final', (status, message) => {
        async function leaveWith() {
          setLeftRetryBaseMs(5);
          const { service, api, editor } = await ready();
          await service.updateReport();
          const failed = failures(service);
          (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
            if (sessionId === 's1') {
              throw new ReportApiError(message, status, 'Refused', [message]);
            }
            return { ...answer(action, letter), reportID: reportId };
          });
          (api.saveLetter as jest.Mock).mockClear();
          editor.type('<section><p>Belongs to r1.</p></section>');
          service.noteEdited();
          service.setSession({ sessionId: 's2', reportId: 'r2' });
          await settle();
          return { service, api, editor, failed };
        }

        it('is not tried again, not kept, and the notice gives the reason', async () => {
          const { service, api, failed } = await leaveWith();
          await wait(60); // longer than the first retries would take
          expect(api.saveLetter).toHaveBeenCalledTimes(1);
          expect(service.getLetterState().leftUnsaved).toBe(false);
          expect(service.hasUnsavedLeftLetters()).toBe(false);
          const notice = failed.find(event => event.left);
          expect(notice).toMatchObject({ action: 'autosave', left: true });
          expect(notice.failure.messages[0]).toBe(message);
        });

        it('is not used when that report is opened again', async () => {
          const { service, api, editor } = await leaveWith();
          (api.saveLetter as jest.Mock).mockClear();
          (api.getReport as jest.Mock).mockImplementation(async () => ({
            reportID: 'r1',
            items: [],
            templateId: 'user/brain',
            letterHtml: '<section><p>On the server.</p></section>',
            letterStatus: 'Draft',
            letterUpdatedAt: '2026-11-11T10:00:00Z',
          }));
          service.setSession(SESSION);
          await service.initialize();
          expect(editor.getHtml()).toContain('On the server.');
          expect(api.saveLetter).not.toHaveBeenCalled();
        });
      });

      describe('on sign-out or a tenant change', () => {
        it('kept letters are dropped and never sent again, by Try again, a retry, or reopening', async () => {
          const { service, api, editor } = await leaveWithFailure({ retryMs: 5 });
          expect(service.getLetterState().leftUnsaved).toBe(true);
          service.forgetKeptLetters();
          expect(service.getLetterState().leftUnsaved).toBe(false);
          expect(service.hasUnsavedLeftLetters()).toBe(false);
          (api.saveLetter as jest.Mock).mockClear();
          await wait(60);
          await service.retryLeftLetters();
          (api.getReport as jest.Mock).mockImplementation(async () => ({
            reportID: 'r1',
            items: [],
            templateId: 'user/brain',
            letterHtml: '<section><p>On the server.</p></section>',
            letterUpdatedAt: '2026-11-11T10:00:00Z',
          }));
          service.setSession(SESSION);
          await service.initialize();
          expect(api.saveLetter).not.toHaveBeenCalledWith('s1', 'r1', expect.anything(), expect.anything());
          expect(editor.getHtml()).toContain('On the server.');
        });

        it('a save still running at sign-out that then fails is not kept', async () => {
          setLeftRetryBaseMs(60_000);
          const gate = deferred<any>();
          const { service, api, editor } = await ready();
          await service.updateReport();
          (api.saveLetter as jest.Mock).mockImplementationOnce(() => gate.promise);
          editor.type('<section><p>Signing out.</p></section>');
          service.noteEdited();
          service.setSession({ sessionId: 's2', reportId: 'r2' });
          await settle();
          service.forgetKeptLetters();
          gate.reject(ReportApiError.unreachable());
          await settle();
          expect(service.getLetterState().leftUnsaved).toBe(false);
        });

        it('edits on screen at sign-out are not queued for the next sign-in when the session then closes', async () => {
          const { service, api, editor } = await ready();
          await service.updateReport();
          (api.saveLetter as jest.Mock).mockClear();
          editor.type('<section><p>On screen at sign-out.</p></section>');
          service.noteEdited();
          service.forgetKeptLetters();
          service.setSession(null);
          await settle();
          await wait(DELAY * 3);
          expect(api.saveLetter).not.toHaveBeenCalled();
          expect(service.getLetterState().leftUnsaved).toBe(false);
        });

        it('picking another tenant (watchAccount) drops them before anything is sent', async () => {
          let tenant = 't1';
          const { service, api } = await leaveWithFailure();
          service.watchAccount(() => tenant);
          expect(service.getLetterState().leftUnsaved).toBe(true);
          tenant = 't2';
          (api.saveLetter as jest.Mock).mockClear();
          await service.retrySave();
          expect(api.saveLetter).not.toHaveBeenCalledWith('s1', 'r1', expect.anything(), expect.anything());
          expect(service.getLetterState().leftUnsaved).toBe(false);
        });
      });
    });

    describe('two quick switches, A to B to C', () => {
      const A = { sessionId: 'sA', reportId: 'rA' };
      const B = { sessionId: 'sB', reportId: 'rB' };
      const C = { sessionId: 'sC', reportId: 'rC' };

      async function openAt(service: ReportingDataService, session: typeof A, editor: any, text: string) {
        service.setSession(session);
        await service.initialize();
        editor.type(text);
        service.noteEdited();
      }

      it('each left letter goes to its own session and report, and B is not held up by A', async () => {
        const gateA = deferred<any>();
        const api = makeApi();
        (api.getReport as jest.Mock).mockImplementation(async (_s: string, reportId: string) => ({ reportID: reportId, items: [] }));
        (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) =>
          sessionId === 'sA' ? gateA.promise : { ...answer(action, letter), reportID: reportId }
        );
        const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
        const editor = makeEditor();
        service.attachEditor(editor);

        await openAt(service, A, editor, '<section><p>Letter of A.</p></section>');
        await openAt(service, B, editor, '<section><p>Letter of B.</p></section>');
        service.setSession(C);
        await settle();

        const calls = () => (api.saveLetter as jest.Mock).mock.calls.map(call => [call[0], call[1], call[3].letterHtml]);
        // A's save is still running; B's is sent anyway (it is another report).
        expect(calls()).toEqual([
          ['sA', 'rA', '<section><p>Letter of A.</p></section>'],
          ['sB', 'rB', '<section><p>Letter of B.</p></section>'],
        ]);

        // Opening B again while A's save still runs does not wait for A.
        service.setSession(B);
        await service.initialize();
        expect(service.getInitState()).toBe('ready');

        gateA.resolve({ ...answer('SaveDraft', { letterHtml: '<section><p>Letter of A.</p></section>', templateId: 'user/brain' }), reportID: 'rA' });
        await settle();
        expect(calls()).toHaveLength(2);
        expect(service.getLetterState().leftUnsaved).toBe(false);
      });

      it('when both fail, both are kept and each retry goes to its own report', async () => {
        setLeftRetryBaseMs(60_000);
        const api = makeApi();
        let failing = true;
        (api.getReport as jest.Mock).mockImplementation(async (_s: string, reportId: string) => ({ reportID: reportId, items: [] }));
        (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
          if (failing && sessionId !== 'sC') {
            throw ReportApiError.unreachable();
          }
          return { ...answer(action, letter), reportID: reportId };
        });
        const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
        const editor = makeEditor();
        service.attachEditor(editor);

        await openAt(service, A, editor, '<section><p>Letter of A.</p></section>');
        await openAt(service, B, editor, '<section><p>Letter of B.</p></section>');
        service.setSession(C);
        await settle();
        await wait(5);
        expect(service.getLetterState().leftUnsaved).toBe(true);

        failing = false;
        (api.saveLetter as jest.Mock).mockClear();
        await expect(service.retryLeftLetters()).resolves.toBe(true);
        const sent = (api.saveLetter as jest.Mock).mock.calls.map(call => [call[0], call[1], call[3].letterHtml]);
        expect(sent).toEqual(
          expect.arrayContaining([
            ['sA', 'rA', '<section><p>Letter of A.</p></section>'],
            ['sB', 'rB', '<section><p>Letter of B.</p></section>'],
          ])
        );
        expect(sent).toHaveLength(2);
        expect(service.getLetterState().leftUnsaved).toBe(false);
        setLeftRetryBaseMs(LEFT_RETRY_BASE_MS);
      });

      it('an older letter of the same report still never lands last (A to B to A to C)', async () => {
        const gate = deferred<any>();
        const api = makeApi();
        (api.getReport as jest.Mock).mockImplementation(async (_s: string, reportId: string) => ({ reportID: reportId, items: [] }));
        let first = true;
        (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
          if (sessionId === 'sA' && first) {
            first = false;
            return gate.promise;
          }
          return { ...answer(action, letter), reportID: reportId };
        });
        const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
        const editor = makeEditor();
        service.attachEditor(editor);

        await openAt(service, A, editor, '<section><p>A, first.</p></section>');
        service.setSession(B);
        await settle();
        // Back to A while its first save still runs: opening waits for it, then the newer edit is left too.
        const reopening = (async () => {
          service.setSession(A);
          await service.initialize();
        })();
        await settle();
        gate.resolve({ ...answer('SaveDraft', { letterHtml: '<section><p>A, first.</p></section>', templateId: 'user/brain' }), reportID: 'rA' });
        await reopening;
        editor.type('<section><p>A, second.</p></section>');
        service.noteEdited();
        service.setSession(C);
        await settle();
        const toA = (api.saveLetter as jest.Mock).mock.calls.filter(call => call[1] === 'rA').map(call => call[3].letterHtml);
        expect(toA[toA.length - 1]).toBe('<section><p>A, second.</p></section>');
      });
    });
  });
});
