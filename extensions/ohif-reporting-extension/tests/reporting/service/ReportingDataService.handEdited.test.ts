/**
 * The viewer keeps with the report whether its letter was edited by hand since the last Generate,
 * so the overwrite warning still shows when the report is reopened. Synthetic data only.
 */
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ApplyOutcome } from '../../../src/reporting/types';
import ReportingDataService, { setLeftRetryBaseMs } from '../../../src/reporting/service/ReportingDataService';

const SESSION = { sessionId: 's1', reportId: 'r1' };
const OTHER = { sessionId: 's2', reportId: 'r2' };
const DELAY = 20;
const GENERATED = '<section><p>Generated report text.</p></section>';
const HAND = '<section><p>Generated report text. Typed by hand.</p></section>';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

const statusOf = (action: string) => ({ SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' })[action as 'Sign'];
const answer = (action: string, letter: any, reportId = 'r1') => ({
  reportID: reportId,
  items: [],
  templateId: letter.templateId,
  letterHtml: letter.letterHtml,
  letterStatus: statusOf(action),
  letterUpdatedAt: '2026-12-18T10:00:00Z',
  ...(typeof letter.handEdited === 'boolean' ? { handEdited: letter.handEdited } : {}),
});

function makeApi() {
  return {
    getReport: jest.fn(async (_s: string, reportId: string) => ({ reportID: reportId, items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async (_s: string, reportId: string, action: string, letter: any) => answer(action, letter, reportId)),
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

async function generated() {
  const api = makeApi();
  const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
  const editor = makeEditor();
  service.setSession(SESSION);
  service.attachEditor(editor);
  await service.initialize();
  await service.updateReport();
  return { service, api, editor };
}

const saves = (api: any) => (api.saveLetter as jest.Mock).mock.calls.map(call => ({ reportId: call[1], action: call[2], handEdited: call[3].handEdited }));

describe('ReportingDataService: handEdited is saved with the letter', () => {
  it('a hand edit followed by autosave sends handEdited: true', async () => {
    const { service, api, editor } = await generated();
    (api.saveLetter as jest.Mock).mockClear();
    editor.type(HAND);
    service.noteEdited();
    await wait(DELAY * 4);
    await settle();
    expect(saves(api)).toEqual([{ reportId: 'r1', action: 'SaveDraft', handEdited: true }]);
  });

  it('the save after Generate sends handEdited: false, also after an earlier hand edit', async () => {
    const { service, api, editor } = await generated();
    expect(saves(api)).toEqual([{ reportId: 'r1', action: 'SaveDraft', handEdited: false }]);
    editor.type(HAND);
    service.noteEdited();
    await wait(DELAY * 4);
    (api.saveLetter as jest.Mock).mockClear();
    await service.updateReport();
    expect(saves(api)).toEqual([{ reportId: 'r1', action: 'SaveDraft', handEdited: false }]);
  });

  it('the panel closing (editor detached) saves the hand edit with handEdited: true', async () => {
    const { service, api, editor } = await generated();
    (api.saveLetter as jest.Mock).mockClear();
    editor.type(HAND);
    service.noteEdited();
    service.attachEditor(null);
    await settle();
    await wait(DELAY * 3);
    expect(saves(api)).toEqual([{ reportId: 'r1', action: 'SaveDraft', handEdited: true }]);
  });

  it('a reopened report takes handEdited from the server', async () => {
    const api = makeApi();
    (api.getReport as jest.Mock).mockResolvedValue({
      reportID: 'r1',
      items: [],
      templateId: 'user/brain',
      letterHtml: HAND,
      letterStatus: 'Draft',
      letterUpdatedAt: '2026-12-18T10:00:00Z',
      handEdited: true,
    });
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' });
    service.setSession(SESSION);
    service.attachEditor(makeEditor());
    await service.initialize();
    expect(service.isHandEdited()).toBe(true);
  });

  it('an unsaved left letter reopened keeps the hand edits it had when it was left', async () => {
    setLeftRetryBaseMs(60_000);
    const { service, api, editor } = await generated();
    // The hand edit cannot be saved, and leaving the report keeps it as a left letter.
    (api.saveLetter as jest.Mock).mockImplementation(async (sessionId: string, reportId: string, action: string, letter: any) => {
      if (sessionId === 's1') {
        throw ReportApiError.unreachable();
      }
      return answer(action, letter, reportId);
    });
    editor.type(HAND);
    service.noteEdited();
    service.setSession(OTHER);
    await settle();
    await wait(5);
    expect(service.getLetterState().leftUnsaved).toBe(true);

    // Back on the report: the server has the generated letter without the hand edit.
    (api.getReport as jest.Mock).mockImplementation(async (_s: string, reportId: string) => ({
      reportID: reportId,
      items: [],
      templateId: 'user/brain',
      letterHtml: GENERATED,
      letterStatus: 'Draft',
      letterUpdatedAt: '2026-12-18T10:00:00Z',
      handEdited: false,
    }));
    service.setSession(SESSION);
    await service.initialize();
    await settle();
    expect(editor.getHtml()).toBe(HAND);
    expect(service.isHandEdited()).toBe(true);
  });
});
