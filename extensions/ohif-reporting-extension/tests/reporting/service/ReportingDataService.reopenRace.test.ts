/**
 * Reopening a saved report: the same report, opened again and again in the same template,
 * must always show its saved letter, never the empty template. The letter saves itself, so an empty letter on
 * screen is one edit away from being saved over the report. Synthetic data only.
 */
import { rawTemplate } from '../../__fixtures__/templates';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ApplyOutcome } from '../../../src/reporting/types';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

const SESSION = { sessionId: 's1', reportId: 'r1' };
const DELAY = 20;
const SAVED = '<section><p>Synthetic saved letter.</p></section>';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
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
    applyResults: jest.fn((): ApplyOutcome => ({ applied: 0, missing: 0, unplacedItemIds: [] })),
    showUnplacedFindings: jest.fn(() => true),
    setKeyImages: jest.fn(),
    setImageResolver: jest.fn(),
    insertImage: jest.fn(() => true),
    removeImage: jest.fn(),
    focusSection: jest.fn(() => true),
    clearSectionFocus: jest.fn(),
    getSectionRect: jest.fn(() => null),
  };
  return editor as EditorPort & Record<string, any>;
}

function makeApi(report: any, templates: any[], overrides: Record<string, any> = {}) {
  return {
    getReport: jest.fn(async () => report),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => templates),
    getUserData: jest.fn(async () => ({})),
    getTemplate: jest.fn(async () => null),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async (_s: string, _r: string, _a: string, letter: any) => ({ reportID: 'r1', items: [], ...letter, letterStatus: 'Draft' })),
    ...overrides,
  } as any;
}

const report = (templateId: string) => ({ reportID: 'r1', items: [], templateId, letterHtml: SAVED, letterStatus: 'Draft' });

describe('reopening a saved report shows its saved letter', () => {
  // Evidence that the viewer has no load-order race: the report and the template list are read together and
  // the template is picked once, after both, so every order of arrival (and of the editor attaching) is the same.
  it.each([
    ['report first, editor before load', 'report', true],
    ['templates first, editor before load', 'templates', true],
    ['report first, editor after load', 'report', false],
    ['templates first, editor after load', 'templates', false],
  ])('%s: the saved letter is on screen', async (_name, first, editorFirst) => {
    const reportGate = deferred<any>();
    const listGate = deferred<any[]>();
    const tpl = rawTemplate({ templateId: 'u1/t1', owner: 'user' } as any);
    const api = makeApi(null, [], {
      getReport: jest.fn(() => reportGate.promise),
      listTemplates: jest.fn(() => listGate.promise),
    });
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' } as any);
    const editor = makeEditor();
    if (editorFirst) service.attachEditor(editor);
    service.setSession(SESSION);
    const loading = service.initialize();
    if (first === 'report') {
      reportGate.resolve(report('u1/t1'));
      await wait(0);
      listGate.resolve([tpl]);
    } else {
      listGate.resolve([tpl]);
      await wait(0);
      reportGate.resolve(report('u1/t1'));
    }
    await loading;
    if (!editorFirst) service.attachEditor(editor);
    expect(editor.getHtml()).toContain('Synthetic saved letter.');
    expect(api.saveLetter).not.toHaveBeenCalled();
  });

  it('a letter saved as "{userId}/{uid}" reopens in the same template listed as a bare personal uid', async () => {
    const listed = rawTemplate({ templateId: 't1', owner: 'user' } as any);
    const api = makeApi(report('u1/t1'), [listed]);
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' } as any);
    const editor = makeEditor();
    service.attachEditor(editor);
    service.setSession(SESSION);
    await service.initialize();
    expect(service.getSelectedTemplate()?.templateId).toBe('t1');
    expect(editor.getHtml()).toContain('Synthetic saved letter.');
    expect(api.getTemplate).not.toHaveBeenCalled();
  });

  it('autosave after such a reopen saves the saved letter, never the empty template over it', async () => {
    const listed = rawTemplate({ templateId: 't1', owner: 'user' } as any);
    const api = makeApi(report('u1/t1'), [listed]);
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' } as any);
    const editor = makeEditor();
    service.attachEditor(editor);
    service.setSession(SESSION);
    await service.initialize();
    service.noteEdited(); // e.g. a formatting change: the letter saves itself
    await wait(DELAY * 4);
    expect(api.saveLetter).toHaveBeenCalled();
    for (const call of api.saveLetter.mock.calls) {
      expect(call[3].letterHtml).toContain('Synthetic saved letter.');
    }
  });

  it('a user pick of another template still opens that template (the letter stays in the first one)', async () => {
    const t1 = rawTemplate({ templateId: 'u1/t1', owner: 'user' } as any);
    const t2 = rawTemplate({ templateId: 'u1/t2', owner: 'user', name: 'Other' } as any);
    const api = makeApi(report('u1/t1'), [t1, t2]);
    const service = new ReportingDataService({ api, autosaveDelayMs: DELAY, createObjectUrl: () => 'blob:x' } as any);
    const editor = makeEditor();
    service.attachEditor(editor);
    service.setSession(SESSION);
    await service.initialize();
    expect(editor.getHtml()).toContain('Synthetic saved letter.');
    expect(service.selectTemplate('u1/t2')).toBe(true);
    expect(editor.getHtml()).not.toContain('Synthetic saved letter.');
    expect(api.saveLetter).not.toHaveBeenCalled();
  });
});
