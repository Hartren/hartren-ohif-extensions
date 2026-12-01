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

/**
 * Required fields on Prelim and Sign. Sign blocks, Prelim warns.
 * The letter on screen is the editor's root; "empty" is the shared omitEmptyOptional.js rule.
 */
const REQUIRED_LETTER =
  '<section data-section-name="ClinicalInfo"><h4>Indication</h4>' +
  '<p><label for="Ind">Indication</label><input type="text" id="Ind" data-field-type="TEXT" data-field-required="true" value="[Indication]"></p>' +
  '<p><label for="Tech">Technique</label><input type="text" id="Tech" data-field-type="TEXT" data-field-required="false" value=""></p></section>' +
  '<section data-section-name="Impression"><h4>Impression</h4><div id="Imp" data-field-type="GENERATIVE" data-field-required="true"><div data-generative>No acute finding.</div></div></section>';

async function withRequiredLetter() {
  const context = await generated();
  context.editor.getRoot().innerHTML = REQUIRED_LETTER;
  context.editor.getHtml = jest.fn(() => context.editor.getRoot().innerHTML);
  return context;
}

describe('required fields on Prelim and Sign', () => {
  it('lists the empty required fields with their elements; a leftover placeholder is empty, an optional field is not listed', async () => {
    const { service, editor } = await withRequiredLetter();
    const sign = service.getRequiredFieldCheck('sign');
    expect(sign.mode).toBe('block');
    expect(sign.blocked).toBe(true);
    expect(sign.missing.map(entry => entry.label)).toEqual(['Indication']);
    expect(sign.missing[0].field).toBe(editor.getRoot().querySelector('#Ind'));
    const prelim = service.getRequiredFieldCheck('prelim');
    expect(prelim).toMatchObject({ mode: 'warn', blocked: false });
    expect(prelim.missing.map(entry => entry.label)).toEqual(['Indication']);
  });

  it('Sign is refused with the list, nothing is sent and nothing is locked', async () => {
    const { service, api } = await withRequiredLetter();
    const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
    (api.saveLetter as jest.Mock).mockClear();
    await expect(service.sign()).resolves.toBe(false);
    expect(api.saveLetter).not.toHaveBeenCalled();
    expect(service.isLocked()).toBe(false);
    expect(events.of(EVENTS.LETTER_FAILED)[0].failure).toEqual({
      title: 'Fill in the required fields',
      messages: ['This required field is empty. Fill it in before signing.', 'Indication'],
    });
  });

  it('Prelim warns only: it is issued', async () => {
    const { service, api } = await withRequiredLetter();
    await expect(service.issuePrelim()).resolves.toBe(true);
    expect(api.saveLetter).toHaveBeenLastCalledWith('s1', 'r1', 'Prelim', expect.anything());
  });

  it('typed words such as Not provided count as a value: Sign goes ahead', async () => {
    const { service, api, editor } = await withRequiredLetter();
    editor.getRoot().querySelector('#Ind')!.setAttribute('value', 'Not provided');
    await expect(service.sign()).resolves.toBe(true);
    expect(api.saveLetter).toHaveBeenLastCalledWith('s1', 'r1', 'Sign', expect.anything());
  });

  it("the server's required-fields 409 explains and does not lock as signed", async () => {
    const { service, api } = await generated();
    const events = recordEvents(service, [EVENTS.LETTER_FAILED]);
    (api.saveLetter as jest.Mock).mockRejectedValueOnce(
      new ReportApiError('Required fields are empty.', 409, 'The report cannot be changed', ['Required fields are empty.'], 'required-fields-empty', false, ['Impression'])
    );
    await expect(service.sign()).resolves.toBe(false);
    expect(service.isLocked()).toBe(false);
    expect(service.getLetterState().status).toBe('Draft');
    expect(events.of(EVENTS.LETTER_FAILED)[0].failure).toEqual({
      title: 'Fill in the required fields',
      messages: ['Not signed: these required fields are empty.', 'Impression'],
    });
    expect(api.getReport).toHaveBeenCalledTimes(1); // no read-back of a "signed" letter
  });
});

describe('ReportApiError reads a required-fields 409', () => {
  it('keeps only the code and the labels', async () => {
    const fake = (status: number, text: string, contentType: string) => ({
      status,
      text: async () => text,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    });
    const error = await ReportApiError.fromResponse(
      fake(409, JSON.stringify({ error: 'required-fields-empty', message: 'Fill in the required fields before signing.', missingFields: ['Impression', 7] }), 'application/json') as any
    );
    expect(error.isRequiredFieldsEmpty).toBe(true);
    expect(error.isConflict).toBe(false);
    expect(error.missingFields).toEqual(['Impression', '7']);
    const signed = await ReportApiError.fromResponse(fake(409, 'A signed report cannot be changed.', 'text/plain') as any);
    expect(signed.isConflict).toBe(true);
    expect(signed.isRequiredFieldsEmpty).toBe(false);
  });
});
