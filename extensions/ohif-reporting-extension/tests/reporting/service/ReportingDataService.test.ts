import { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate, templateWithoutFindings } from '../../__fixtures__/templates';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ApplyOutcome, GenerateReportResult, ReportItem } from '../../../src/reporting/types';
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
    listTemplates: jest.fn(async () => [rawTemplate()]),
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
      letterHtml: letter.letterHtml,
      letterStatus: { SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' }[action],
      letterUpdatedAt: '2026-10-14T10:00:00Z',
    })),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
    extractText: jest.fn(async () => ({ text: 'Prior text', truncated: false })),
    ...overrides,
  };
  return api as ReportApiClient & Record<string, jest.Mock>;
}

function makeEditor(overrides: Partial<EditorPort> = {}) {
  const root = document.createElement('div');
  let html = '';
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
    applyResults: jest.fn((): ApplyOutcome => ({ applied: 0, missing: 0, unplacedItemIds: [] })),
    showUnplacedFindings: jest.fn(() => true),
    setKeyImages: jest.fn(),
    setImageResolver: jest.fn(),
    insertImage: jest.fn(() => true),
    removeImage: jest.fn(),
    focusSection: jest.fn(() => true),
    clearSectionFocus: jest.fn(),
    getSectionRect: jest.fn(() => ({ top: 1, left: 2, width: 3, height: 4 })),
    ...overrides,
  };
  return editor as EditorPort & Record<string, jest.Mock>;
}

function recordEvents(service: ReportingDataService, names: string[] = Object.values(EVENTS)) {
  const log: Array<{ event: string; payload: any }> = [];
  names.forEach(event => service.subscribe(event, (payload: any) => log.push({ event, payload })));
  return {
    log,
    of: (event: string) => log.filter(entry => entry.event === event).map(entry => entry.payload),
    names: () => log.map(entry => entry.event.replace('event::ReportingDataService:', '')),
  };
}

async function ready(options: { api?: any; editor?: EditorPort | null; studyMetadata?: any; now?: () => Date } = {}) {
  const api = options.api ?? makeApi();
  const service = new ReportingDataService({ api, getStudyMetadata: options.studyMetadata, now: options.now });
  const editor = options.editor === undefined ? makeEditor() : options.editor;
  service.setSession(SESSION);
  if (editor) {
    service.attachEditor(editor);
  }
  await service.initialize();
  return { service, api, editor: editor as ReturnType<typeof makeEditor> };
}

describe('ReportingDataService', () => {
  describe('loading', () => {
    it('loads the report, templates and user data, selects a template and shows it', async () => {
      const { service, api, editor } = await ready();
      expect(api.getReport).toHaveBeenCalledWith('s1', 'r1');
      expect(api.listTemplates).toHaveBeenCalled();
      expect(api.getUserData).toHaveBeenCalled();
      expect(service.getInitState()).toBe('ready');
      expect(service.getItems()).toHaveLength(fixtureItems.length);
      expect(service.getSelectedTemplate()!.templateId).toBe('user/brain');
      expect(editor.setHtml).toHaveBeenCalled();
      expect(service.isReady()).toBe(true);
    });

    it('goes idle -> loading -> ready and tells subscribers', async () => {
      const service = new ReportingDataService({ api: makeApi() });
      const events = recordEvents(service, [EVENTS.INIT_STATE_CHANGED]);
      service.setSession(SESSION);
      await service.initialize();
      expect(events.of(EVENTS.INIT_STATE_CHANGED).map(p => p.state)).toEqual(['idle', 'loading', 'ready']);
    });

    it('is a no-op without a session', async () => {
      const api = makeApi();
      const service = new ReportingDataService({ api });
      await service.initialize();
      expect(api.listTemplates).not.toHaveBeenCalled();
      expect(service.getInitState()).toBe('idle');
    });

    it('runs one load at a time', async () => {
      const api = makeApi();
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await Promise.all([service.initialize(), service.initialize(), service.initialize()]);
      expect(api.listTemplates).toHaveBeenCalledTimes(1);
    });

    it('creates a report when the session has none and remembers its id', async () => {
      const api = makeApi();
      const service = new ReportingDataService({ api });
      service.setSession({ sessionId: 's9', reportId: null });
      await service.initialize();
      expect(api.createReport).toHaveBeenCalledWith('s9');
      expect(api.getReport).not.toHaveBeenCalled();
      expect(service.getReportId()).toBe('created');
    });

    it('a failing template list is an error state with the reason, and can be retried', async () => {
      const api = makeApi({
        listTemplates: jest.fn().mockRejectedValueOnce(new ReportApiError('x', 500, 'Boom', ['It broke'])).mockResolvedValue([rawTemplate()]),
      });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      expect(service.getInitState()).toBe('error');
      expect(service.getInitFailure()).toEqual({ title: 'Boom', messages: ['It broke'] });

      await service.retryInitialize();
      expect(service.getInitState()).toBe('ready');
      expect(service.getInitFailure()).toBeNull();
    });

    it('a deleted report (404) is an error state', async () => {
      const api = makeApi({ getReport: jest.fn().mockRejectedValue(new ReportApiError('x', 404, 'Report not found', ['gone'])) });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      expect(service.getInitState()).toBe('error');
      expect(service.getInitFailure()!.title).toBe('Report not found');
    });

    it('a failing /userData/ does not stop the editor from opening (P16)', async () => {
      const { service } = await ready({ api: makeApi({ getUserData: jest.fn().mockRejectedValue(new Error('no')) }) });
      expect(service.getInitState()).toBe('ready');
    });

    it('with no templates it is ready but has nothing selected', async () => {
      const { service, editor } = await ready({ api: makeApi({ listTemplates: jest.fn(async () => []) }) });
      expect(service.getInitState()).toBe('ready');
      expect(service.getSelectedTemplate()).toBeUndefined();
      expect(service.isReady()).toBe(false);
      expect(editor.setHtml).not.toHaveBeenCalledWith(expect.stringContaining('form-section'), expect.anything());
    });

    it('C4: a report loaded with data is stale until rendered, and the event says "loaded"', async () => {
      const service = new ReportingDataService({ api: makeApi() });
      const events = recordEvents(service, [EVENTS.REPORT_STALE_CHANGED]);
      service.setSession(SESSION);
      await service.initialize();
      expect(service.isReportStale()).toBe(true);
      expect(events.of(EVENTS.REPORT_STALE_CHANGED)).toEqual([{ isStale: true, reason: 'loaded' }]);
    });

    it('a report with no captured data is not stale', async () => {
      const { service } = await ready({ api: makeApi({ getReport: jest.fn(async () => ({ reportID: 'r1', items: [] })) }) });
      expect(service.isReportStale()).toBe(false);
    });
  });

  describe('templates (P17)', () => {
    it('picks the last used template, else the flagged one, else the first', async () => {
      const second = { ...rawTemplate(), templateId: 'user/second', name: 'Second', selected: true };
      const api = makeApi({ listTemplates: jest.fn(async () => [rawTemplate(), second]) });
      const first = await ready({ api });
      expect(first.service.getSelectedTemplate()!.templateId).toBe('user/second'); // flagged

      first.service.selectTemplate('user/brain');
      first.service.setSession({ sessionId: 's2', reportId: 'r2' });
      await first.service.initialize();
      expect(first.service.getSelectedTemplate()!.templateId).toBe('user/brain'); // last used wins
    });

    it('opens a session without a saved letter in the template the site asked for (template=<uid>)', async () => {
      const tenant = { ...rawTemplate(), templateId: 'ct-chest', name: 'CT Chest', owner: 'tenant' };
      const flagged = { ...rawTemplate(), templateId: 'user/second', name: 'Second', selected: true };
      const api = makeApi({ listTemplates: jest.fn(async () => [rawTemplate(), flagged, tenant]) });
      const service = new ReportingDataService({ api, getPreferredTemplateId: () => 'ct-chest' });
      service.setSession(SESSION);
      await service.initialize();
      expect(service.getSelectedTemplate()!.templateId).toBe('ct-chest');

      // The hint also beats the last used template on the next session.
      service.selectTemplate('user/brain');
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      await service.initialize();
      expect(service.getSelectedTemplate()!.templateId).toBe('ct-chest');
    });

    it('a saved letter keeps its own template over the asked-for one', async () => {
      const tenant = { ...rawTemplate(), templateId: 'ct-chest', name: 'CT Chest', owner: 'tenant' };
      const api = makeApi({
        listTemplates: jest.fn(async () => [rawTemplate(), tenant]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'user/brain', letterHtml: '<p>x</p>' })),
      });
      const service = new ReportingDataService({ api, getPreferredTemplateId: () => 'ct-chest' });
      service.setSession(SESSION);
      await service.initialize();
      expect(service.getSelectedTemplate()!.templateId).toBe('user/brain');
    });

    it('reopens a saved template that is not in the list via GET by id', async () => {
      const hidden = rawTemplate({ templateId: 'user/mine-retired', name: 'Retired', status: 'RETIRED' } as any);
      const api = makeApi({
        listTemplates: jest.fn(async () => [rawTemplate()]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'user/mine-retired', letterHtml: '<p>x</p>' })),
        getTemplate: jest.fn(async () => hidden),
      });
      const service = new ReportingDataService({ api, getPreferredTemplateId: () => 'user/brain' });
      service.setSession(SESSION);
      await service.initialize();
      expect(api.getTemplate).toHaveBeenCalledWith('user/mine-retired');
      expect(service.getSelectedTemplate()!.templateId).toBe('user/mine-retired');
      expect(service.getTemplates().some(t => t.templateId === 'user/mine-retired')).toBe(true);
    });

    it('a 404 on GET by id opens the report with a warning naming the template, and does not switch', async () => {
      const api = makeApi({
        listTemplates: jest.fn(async () => [rawTemplate()]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'u1/gone', letterHtml: '<p>Saved synthetic letter.</p>' })),
        getTemplate: jest.fn(async () => null),
      });
      const editor = makeEditor();
      const service = new ReportingDataService({ api, getPreferredTemplateId: () => 'user/brain' });
      service.attachEditor(editor);
      service.setSession(SESSION);
      await service.initialize();
      expect(api.getTemplate).toHaveBeenCalledWith('u1/gone');
      expect(service.getInitState()).toBe('ready');
      expect(service.getSelectedTemplate()).toBeUndefined();
      expect(service.getTemplateWarning()).toMatchObject({ templateId: 'u1/gone' });
      expect(service.getTemplateWarning()!.message).toMatch(/“gone”.*could not be found/);
      // The saved letter is on screen as it was saved, read-only, and nothing can generate or save it.
      expect(service.getRawContent()).toContain('Saved synthetic letter.');
      expect(editor.setLocked).toHaveBeenLastCalledWith(true);
      expect(service.isReady()).toBe(false);
      await service.saveDraft();
      expect(api.saveLetter).not.toHaveBeenCalled();

      // The user picks a template: the letter stays on screen and is saved with that one from now on.
      expect(service.selectTemplate('user/brain')).toBe(true);
      expect(service.getTemplateWarning()).toBeNull();
      expect(service.getRawContent()).toContain('Saved synthetic letter.');
      expect(editor.setLocked).toHaveBeenLastCalledWith(false);
    });

    it('a failed GET by id (500) fails the load into the retry, without switching', async () => {
      const getTemplate = jest
        .fn()
        .mockRejectedValueOnce(new ReportApiError('Server error', 500, 'Server error', ['Server error']))
        .mockResolvedValueOnce(rawTemplate({ templateId: 'u1/old', name: 'Old', status: 'RETIRED' } as any));
      const api = makeApi({
        listTemplates: jest.fn(async () => [rawTemplate()]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'u1/old', letterHtml: '<p>x</p>' })),
        getTemplate,
      });
      const service = new ReportingDataService({ api, getPreferredTemplateId: () => 'user/brain' });
      service.setSession(SESSION);
      await service.initialize();
      expect(service.getInitState()).toBe('error');
      expect(service.getInitFailure()).not.toBeNull();
      expect(service.getSelectedTemplate()).toBeUndefined();
      await service.retryInitialize();
      expect(service.getInitState()).toBe('ready');
      expect(service.getSelectedTemplate()!.templateId).toBe('u1/old');
    });

    it('org ct-chest vs the personal copy u1/ct-chest: a hidden copy is fetched, not swapped for the listed org template', async () => {
      const org = rawTemplate({ templateId: 'ct-chest', name: 'CT Chest', owner: 'tenant' } as any);
      const copy = rawTemplate({ templateId: 'u1/ct-chest', name: 'CT Chest', owner: 'user', status: 'DRAFT' } as any);
      const api = makeApi({
        listTemplates: jest.fn(async () => [org]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'u1/ct-chest', letterHtml: '<p>x</p>' })),
        getTemplate: jest.fn(async () => copy),
      });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      expect(api.getTemplate).toHaveBeenCalledWith('u1/ct-chest');
      expect(service.getSelectedTemplate()!.templateId).toBe('u1/ct-chest');
    });

    it('org ct-chest vs the personal copy u1/ct-chest: a retired org template is not swapped for the listed copy', async () => {
      const copy = rawTemplate({ templateId: 'u1/ct-chest', name: 'CT Chest', owner: 'user' } as any);
      const api = makeApi({
        listTemplates: jest.fn(async () => [copy]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'ct-chest', letterHtml: '<p>x</p>' })),
        getTemplate: jest.fn(async () => null),
      });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      expect(api.getTemplate).toHaveBeenCalledWith('ct-chest');
      expect(service.getSelectedTemplate()).toBeUndefined();
      expect(service.getTemplateWarning()).toMatchObject({ templateId: 'ct-chest' });
    });

    it('the fetched template serves that report only: the next session lists published templates again', async () => {
      const hidden = rawTemplate({ templateId: 'u1/old', name: 'Old', status: 'RETIRED' } as any);
      const api = makeApi({
        listTemplates: jest.fn(async () => [rawTemplate()]),
        getReport: jest
          .fn()
          .mockResolvedValueOnce({ reportID: 'r1', items: [], templateId: 'u1/old', letterHtml: '<p>x</p>' })
          .mockResolvedValueOnce({ reportID: 'r2', items: [] }),
        getTemplate: jest.fn(async () => hidden),
      });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      expect(service.getTemplates().map(t => t.templateId)).toEqual(['user/brain', 'u1/old']);
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      await service.initialize();
      expect(service.getTemplates().map(t => t.templateId)).toEqual(['user/brain']);
    });

    it('does not fetch a saved template that is already in the list', async () => {
      const api = makeApi({
        listTemplates: jest.fn(async () => [rawTemplate()]),
        getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'user/brain', letterHtml: '<p>x</p>' })),
        getTemplate: jest.fn(async () => rawTemplate()),
      });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      await service.initialize();
      expect(api.getTemplate).not.toHaveBeenCalled();
      expect(service.getSelectedTemplate()!.templateId).toBe('user/brain');
    });

    it('selecting an unknown template does nothing', async () => {
      const { service } = await ready();
      expect(service.selectTemplate('nope')).toBe(false);
      expect(service.getSelectedTemplate()!.templateId).toBe('user/brain');
    });

    it('C3: switching template clears "rendered" and makes a report with data stale again', async () => {
      const api = makeApi({ listTemplates: jest.fn(async () => [rawTemplate(), { ...rawTemplate(), templateId: 'user/b', name: 'B' }]) });
      const { service } = await ready({ api });
      await service.updateReport();
      expect(service.isReportStale()).toBe(false);

      const changes: any[] = [];
      service.onStaleChange(change => changes.push(change));
      service.selectTemplate('user/b');
      expect(service.isReportStale()).toBe(true);
      expect(service.hasRendered()).toBe(false);
      expect(changes).toEqual([{ isStale: true, reason: 'template' }]);
    });

    it('announces the change to onTemplateChange subscribers', async () => {
      const api = makeApi({ listTemplates: jest.fn(async () => [rawTemplate(), { ...rawTemplate(), templateId: 'user/b', name: 'B' }]) });
      const { service } = await ready({ api });
      const seen: any[] = [];
      service.onTemplateChange(template => seen.push(template?.name));
      service.selectTemplate('user/b');
      expect(seen).toEqual(['B']);
    });

    it('P16: placeholders are resolved from the study, the user data and the clock', async () => {
      const template = rawTemplate();
      template.sections[0].fields[0].template = '<p>{{D:PatientID}} {{U:Radiologist.Name}} {{DateTime.Now}} {{D:Nope}}</p>';
      const { editor } = await ready({
        api: makeApi({
          listTemplates: jest.fn(async () => [template]),
          getUserData: jest.fn(async () => ({ Radiologist: { Name: 'Dr Rad' } })),
        }),
        studyMetadata: () => ({ studyInstanceUID: '1.2', instance: { PatientID: 'P-001' } }),
        now: () => new Date(2026, 9, 12, 8, 5, 9),
      });
      const html = (editor.setHtml as jest.Mock).mock.calls.map(call => call[0]).join('');
      expect(html).toContain('P-001 Dr Rad 2026-10-12 08:05:09 ');
      expect(html).toContain('hr-unresolved-merge-token');
      expect(html).toContain('{{D:Nope}}');
    });

    it('attaching the editor late still shows the template', async () => {
      const { service } = await ready({ editor: null });
      expect(service.isReady()).toBe(false);
      const editor = makeEditor();
      service.attachEditor(editor);
      expect(editor.setHtml).toHaveBeenCalled();
      expect(service.isReady()).toBe(true);
    });
  });

  describe('generate (A1 to A20)', () => {
    const brain: GenerateReportResult = { xpath: "//*[@id='brain']", value: '<p>Brain text</p>', itemIds: ['F1'], contentType: null };

    it('A1: sends the template, applies the suggestions, clears stale and tells subscribers', async () => {
      const api = makeApi({ render: jest.fn(async () => [brain]) });
      const editor = makeEditor({ applyResults: jest.fn((): ApplyOutcome => ({ applied: 1, missing: 0, unplacedItemIds: [] })) });
      const { service } = await ready({ api, editor });
      const events = recordEvents(service);

      await expect(service.updateReport()).resolves.toBe(true);

      expect(api.render).toHaveBeenCalledTimes(1);
      const [session, report, body, signal] = (api.render as jest.Mock).mock.calls[0];
      expect([session, report]).toEqual(['s1', 'r1']);
      expect(body.templateId).toBe('user/brain');
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(editor.applyResults).toHaveBeenCalledWith([brain]);
      expect(editor.setLoading).toHaveBeenNthCalledWith(1, true);
      expect(editor.setLoading).toHaveBeenLastCalledWith(false);
      expect(service.isReportStale()).toBe(false);
      expect(service.hasRendered()).toBe(true);
      expect(service.getCitedItemIds()).toEqual(['F1']);
      expect(events.names()).toEqual(expect.arrayContaining(['renderStarted', 'reportStaleChanged', 'citedItemsChanged', 'renderFinished']));
      expect(events.of(EVENTS.RENDER_FINISHED)[0].outcome.applied).toBe(1);
    });

    it('sends the whole template with every AI field wrapped for the API', async () => {
      const { service, api } = await ready();
      await service.updateReport();
      const body = (api.render as jest.Mock).mock.calls[0][2];
      const html = body.sections.flatMap((s: any) => s.fields.map((f: any) => f.template)).join('');
      expect(html).toContain('data-personalize');
      expect(body.sections.map((s: any) => s.sectionName)).toEqual(['History', 'Findings', 'Technique', 'Impression', 'Recommendation']);
      expect(body.sections[1].fields.some((f: any) => f.name === 'Other')).toBe(true);
    });

    it('sends what was typed into the letter, so Generate can keep it', async () => {
      const { service, api, editor } = await ready();
      const root = editor.getRoot() as HTMLElement;
      root.querySelector('#brain > [data-generative]')!.innerHTML = '<p>Typed by hand.</p>';
      (root.querySelector('#reader') as HTMLInputElement).value = 'Dr Typed';
      await service.updateReport();
      const body = (api.render as jest.Mock).mock.calls[0][2];
      const html = body.sections.flatMap((s: any) => s.fields.map((f: any) => f.template)).join('');
      expect(html).toContain('Typed by hand.');
      expect(html).toContain('Dr Typed');
    });

    it('A2: a second click while one is running shares the first (one request)', async () => {
      const gate = deferred<GenerateReportResult[]>();
      const api = makeApi({ render: jest.fn(() => gate.promise) });
      const { service } = await ready({ api });
      const first = service.updateReport();
      const second = service.updateReport();
      expect(second).toBe(first);
      gate.resolve([]);
      await first;
      expect(api.render).toHaveBeenCalledTimes(1);
      await service.updateReport(); // and a later one starts a new render
      expect(api.render).toHaveBeenCalledTimes(2);
    });

    it('A6: returns false and does nothing without a template, an editor or a session', async () => {
      const noTemplate = await ready({ api: makeApi({ listTemplates: jest.fn(async () => []) }) });
      await expect(noTemplate.service.updateReport()).resolves.toBe(false);
      expect(noTemplate.api.render).not.toHaveBeenCalled();

      const noEditor = await ready({ editor: null });
      await expect(noEditor.service.updateReport()).resolves.toBe(false);

      const noSession = new ReportingDataService({ api: makeApi() });
      await expect(noSession.updateReport()).resolves.toBe(false);
    });

    it('A7/A8: no AI fields or no items is still a normal render', async () => {
      const { service } = await ready({ api: makeApi({ getReport: jest.fn(async () => ({ reportID: 'r1', items: [] })), render: jest.fn(async () => []) }) });
      // No items: Generate asks first; once confirmed it renders from the template defaults.
      await expect(service.updateReport()).resolves.toBe(false);
      expect(service.isZeroFindingsConfirmPending()).toBe(true);
      await expect(service.updateReport({ allowZeroFindings: true })).resolves.toBe(true);
      expect(service.hasRendered()).toBe(true);
    });

    it.each([
      ['401 not signed in', 'Not signed in', new ReportApiError('x', 401, 'Not signed in', ['Your sign-in has expired. Please sign in again.'])],
      ['403 not allowed', 'Not allowed', new ReportApiError('x', 403, 'Not allowed', ['The server answered 403.'])],
      ['404 report gone', 'Report not found', new ReportApiError('x', 404, 'Report not found', ['The server answered 404.'])],
      ['network down', 'Connection problem', ReportApiError.unreachable()],
      ['an unexpected error', 'Generate failed', new Error('weird')],
    ])('A10 to A15: %s fails cleanly with "%s", clears the skeleton and keeps the report stale', async (_label, title, error) => {
      const api = makeApi({ render: jest.fn().mockRejectedValue(error) });
      const { service, editor } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED, EVENTS.RENDER_FINISHED]);

      await expect(service.updateReport()).resolves.toBe(false);

      expect(events.of(EVENTS.RENDER_FAILED)).toHaveLength(1);
      expect(events.of(EVENTS.RENDER_FAILED)[0].title).toBe(title);
      expect(events.of(EVENTS.RENDER_FINISHED)).toHaveLength(0);
      expect(editor.setLoading).toHaveBeenLastCalledWith(false);
      expect(editor.applyResults).not.toHaveBeenCalled();
      expect(service.hasRendered()).toBe(false);
      expect(service.isReportStale()).toBe(true);
    });

    it('a 500 Generate failure uses a plain message and leaves items intact', async () => {
      const api = makeApi({
        render: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Generate failed', ['The server answered 500.'])),
      });
      const { service } = await ready({ api });
      const before = service.getItems().map(item => ({ id: item.itemID, text: item.itemText }));
      const events = recordEvents(service, [EVENTS.RENDER_FAILED]);

      await expect(service.updateReport()).resolves.toBe(false);

      expect(events.of(EVENTS.RENDER_FAILED)[0]).toMatchObject({
        title: 'Generate failed',
        messages: ['Generate failed. Your report is still here, try again.'],
      });
      expect(service.getItems().map(item => ({ id: item.itemID, text: item.itemText }))).toEqual(before);
      expect(service.isReportStale()).toBe(true);
    });

    it('shows the 503 problem+json detail instead of the generic generate message', async () => {
      const detail = "Assistant couldn't process this request, so no draft was created. Please try again.";
      const api = makeApi({
        render: jest.fn().mockRejectedValue(
          new ReportApiError(detail, 503, 'PromptSanitizationFailed', [detail], undefined, true)
        ),
      });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED]);

      await expect(service.updateReport()).resolves.toBe(false);

      expect(events.of(EVENTS.RENDER_FAILED)[0]).toMatchObject({
        title: 'Generate failed',
        messages: [detail],
      });
      expect(service.isReportStale()).toBe(true);
    });

    it('hides a 500 problem+json detail that contains an exception message', async () => {
      const detail =
        'System.NullReferenceException: Object reference not set to an instance of an object. at Foo.Bar()';
      const api = makeApi({
        render: jest.fn().mockRejectedValue(
          new ReportApiError(detail, 500, 'Internal Server Error', [detail], undefined, true)
        ),
      });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED]);

      await expect(service.updateReport()).resolves.toBe(false);

      expect(events.of(EVENTS.RENDER_FAILED)[0]).toMatchObject({
        title: 'Generate failed',
        messages: ['Generate failed. Your report is still here, try again.'],
      });
    });

    it('hides a non-problem 503 detail', async () => {
      const api = makeApi({
        render: jest.fn().mockRejectedValue(
          new ReportApiError('Try later.', 503, 'The AI service is unavailable', ['Try later.'])
        ),
      });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED]);

      await expect(service.updateReport()).resolves.toBe(false);

      expect(events.of(EVENTS.RENDER_FAILED)[0]).toMatchObject({
        title: 'Generate failed',
        messages: ['Generate failed. Your report is still here, try again.'],
      });
    });

    it('hides an over-long PromptSanitizationFailed detail', async () => {
      const detail = `${"A".repeat(301)}`;
      const api = makeApi({
        render: jest.fn().mockRejectedValue(
          new ReportApiError(detail, 503, 'PromptSanitizationFailed', [detail], undefined, true)
        ),
      });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED]);

      await expect(service.updateReport()).resolves.toBe(false);

      expect(events.of(EVENTS.RENDER_FAILED)[0]).toMatchObject({
        title: 'Generate failed',
        messages: ['Generate failed. Your report is still here, try again.'],
      });
    });

    it('after a failure the next click works', async () => {
      const api = makeApi({ render: jest.fn().mockRejectedValueOnce(ReportApiError.unreachable()).mockResolvedValue([]) });
      const { service } = await ready({ api });
      await service.updateReport();
      await expect(service.updateReport()).resolves.toBe(true);
    });

    it('A17: an item added while Generate runs keeps the report stale afterwards', async () => {
      const gate = deferred<GenerateReportResult[]>();
      const api = makeApi({ render: jest.fn(() => gate.promise) });
      const { service } = await ready({ api });
      const pending = service.updateReport();
      await Promise.resolve();
      await service.createItem({ itemType: 'Finding', itemText: 'late finding' });
      gate.resolve([brain]);
      await pending;
      expect(service.hasRendered()).toBe(true);
      expect(service.isReportStale()).toBe(true);
    });

    it('A18: switching session mid-render drops the answer without an error and without touching the new session', async () => {
      const gate = deferred<GenerateReportResult[]>();
      const api = makeApi({ render: jest.fn(() => gate.promise) });
      const { service, editor } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED, EVENTS.RENDER_FINISHED, EVENTS.RENDER_DISCARDED]);

      const pending = service.updateReport();
      await Promise.resolve();
      const signal = (api.render as jest.Mock).mock.calls[0][3] as AbortSignal;
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      expect(signal.aborted).toBe(true);
      gate.resolve([brain]);

      await expect(pending).resolves.toBe(false);
      expect(events.of(EVENTS.RENDER_FAILED)).toHaveLength(0);
      expect(events.of(EVENTS.RENDER_FINISHED)).toHaveLength(0);
      expect(editor.applyResults).not.toHaveBeenCalled();
      expect(service.hasRendered()).toBe(false);
    });

    it('A18: an abort error after a session change is not shown as a failure', async () => {
      const api = makeApi({
        render: jest.fn((_s: string, _r: string, _t: any, signal: AbortSignal) =>
          new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError'))))
        ),
      });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.RENDER_FAILED, EVENTS.RENDER_DISCARDED]);
      const pending = service.updateReport();
      await Promise.resolve();
      service.setSession(null);
      await expect(pending).resolves.toBe(false);
      expect(events.of(EVENTS.RENDER_FAILED)).toHaveLength(0);
      expect(events.of(EVENTS.RENDER_DISCARDED)).toHaveLength(1);
    });

    it('A19: switching template mid-render drops the answer and releases the editor', async () => {
      const gate = deferred<GenerateReportResult[]>();
      const api = makeApi({
        render: jest.fn(() => gate.promise),
        listTemplates: jest.fn(async () => [rawTemplate(), { ...rawTemplate(), templateId: 'user/b', name: 'B' }]),
      });
      const { service, editor } = await ready({ api });
      const pending = service.updateReport();
      await Promise.resolve();
      service.selectTemplate('user/b');
      gate.resolve([brain]);
      await expect(pending).resolves.toBe(false);
      expect(editor.applyResults).not.toHaveBeenCalled();
      expect(editor.setLoading).toHaveBeenLastCalledWith(false);
    });

    it('drops the answer when the editor was detached meanwhile', async () => {
      const gate = deferred<GenerateReportResult[]>();
      const api = makeApi({ render: jest.fn(() => gate.promise) });
      const { service, editor } = await ready({ api });
      const pending = service.updateReport();
      await Promise.resolve();
      service.attachEditor(null);
      gate.resolve([brain]);
      await expect(pending).resolves.toBe(false);
      expect(editor.applyResults).not.toHaveBeenCalled();
    });

    it('A22/A23: findings that fit no field are listed in Other, and reported when there is no Other field', async () => {
      const nullEntry: GenerateReportResult = { xpath: null, value: null, itemIds: ['F1', 'F2'], contentType: null };
      const api = makeApi({ render: jest.fn(async () => [brain, nullEntry]) });
      const editor = makeEditor({
        applyResults: jest.fn((): ApplyOutcome => ({ applied: 1, missing: 0, unplacedItemIds: ['F2', 'I1', 'GHOST'] })),
        showUnplacedFindings: jest.fn(() => false),
      });
      const { service } = await ready({ api, editor });
      const events = recordEvents(service, [EVENTS.RENDER_FINISHED]);
      await service.updateReport();

      const shown = (editor.showUnplacedFindings as jest.Mock).mock.calls[0][0] as ReportItem[];
      expect(shown.map(item => item.itemID)).toEqual(['F2']); // only findings that exist; not the impression, not unknown ids
      const finished = events.of(EVENTS.RENDER_FINISHED)[0];
      expect(finished.unplacedFindings.map((item: ReportItem) => item.itemID)).toEqual(['F2']);
      expect(finished.unplacedShown).toBe(false);
    });

    it('works with a template that has no Findings section', async () => {
      const api = makeApi({ listTemplates: jest.fn(async () => [templateWithoutFindings()]), render: jest.fn(async () => []) });
      const { service } = await ready({ api });
      await expect(service.updateReport()).resolves.toBe(true);
    });

    it('a failing subscriber cannot break the render', async () => {
      const { service } = await ready();
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      service.subscribe(EVENTS.RENDER_FINISHED, () => {
        throw new Error('listener bug');
      });
      await expect(service.updateReport()).resolves.toBe(true);
      expect(service.hasRendered()).toBe(true);
    });
  });

  describe('items (B1 to B15)', () => {
    it('B1: creates an item, adds it to the list and makes the report stale', async () => {
      const { service, api } = await ready({ api: makeApi({ getReport: jest.fn(async () => ({ reportID: 'r1', items: [] })) }) });
      const events = recordEvents(service, [EVENTS.ITEMS_CHANGED, EVENTS.REPORT_STALE_CHANGED]);
      const item = await service.createItem({ itemType: 'Finding', itemText: 'Spleen ok', organ: 'Spleen' });
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Finding', itemText: 'Spleen ok', organ: 'Spleen' });
      expect(service.getItems()).toEqual([item]);
      expect(service.isReportStale()).toBe(true);
      expect(events.of(EVENTS.ITEMS_CHANGED)).toHaveLength(1);
      expect(events.of(EVENTS.REPORT_STALE_CHANGED)).toEqual([{ isStale: true, reason: 'data' }]);
    });

    it('B12: an Image item refreshes the key images and does not make the report stale', async () => {
      const { service, editor } = await ready({ api: makeApi({ getReport: jest.fn(async () => ({ reportID: 'r1', items: [] })) }) });
      const events = recordEvents(service, [EVENTS.KEY_IMAGES_CHANGED, EVENTS.REPORT_STALE_CHANGED]);
      await service.createItem({ itemType: 'Image', itemText: 'data:image/png;base64,AAAA' });
      expect(editor.setKeyImages).toHaveBeenCalledWith(expect.stringContaining('image-section-body'));
      expect(events.of(EVENTS.KEY_IMAGES_CHANGED)).toHaveLength(1);
      expect(events.of(EVENTS.REPORT_STALE_CHANGED)).toHaveLength(0);
      expect(service.getDataItems()).toHaveLength(0);
      expect(service.getKeyImages()).toHaveLength(1);
    });

    it('P19/B15: items created by the assistant raise their own event', async () => {
      const { service } = await ready();
      const events = recordEvents(service, [EVENTS.NEW_ITEM_FROM_ASSISTANT]);
      await service.createItem({ itemType: 'Finding', itemText: 'a' });
      expect(events.of(EVENTS.NEW_ITEM_FROM_ASSISTANT)).toHaveLength(0);
      const item = await service.createItem({ itemType: 'Finding', itemText: 'b' }, { fromAssistant: true });
      expect(events.of(EVENTS.NEW_ITEM_FROM_ASSISTANT)).toEqual([{ item }]);
    });

    it('B2/B14: the busy state counts creates and writes, and ends when they finish', async () => {
      const gateA = deferred<any>();
      const gateB = deferred<any>();
      const api = makeApi({
        createItem: jest.fn().mockReturnValueOnce(gateA.promise).mockReturnValueOnce(gateB.promise),
      });
      const { service } = await ready({ api });
      const events = recordEvents(service, [EVENTS.BUSY_CHANGED]);

      const a = service.createItem({ itemType: 'Finding', itemText: 'a' });
      const b = service.createItem({ itemType: 'Finding', itemText: 'b' });
      expect(service.getBusy()).toEqual({ creating: true, writing: true });

      gateA.resolve({ itemID: 'A', itemType: 'Finding', itemText: 'a' });
      await a;
      expect(service.getBusy().creating).toBe(true);
      gateB.resolve({ itemID: 'B', itemType: 'Finding', itemText: 'b' });
      await b;
      expect(service.getBusy()).toEqual({ creating: false, writing: false });
      expect(service.getItems().map(item => item.itemID).slice(-2)).toEqual(['A', 'B']); // neither write is lost
      expect(events.of(EVENTS.BUSY_CHANGED).length).toBeGreaterThanOrEqual(4);
    });

    it('B7: a failed create is thrown, changes nothing and clears the busy state', async () => {
      const api = makeApi({ createItem: jest.fn().mockRejectedValue(new ReportApiError('x', 400, 'Bad', ['required'])) });
      const { service } = await ready({ api });
      const before = service.getItems();
      await expect(service.createItem({ itemType: 'Finding', itemText: '' })).rejects.toMatchObject({ title: 'Bad' });
      expect(service.getItems()).toEqual(before);
      expect(service.getBusy()).toEqual({ creating: false, writing: false });
    });

    it('creates the report first when the session has none', async () => {
      const api = makeApi();
      const service = new ReportingDataService({ api });
      service.setSession({ sessionId: 's9' });
      await service.createItem({ itemType: 'Finding', itemText: 'x' });
      expect(api.createReport).toHaveBeenCalledWith('s9');
      expect((api.createItem as jest.Mock).mock.calls[0][1]).toBe('created');
    });

    it('B4: updates an item (sending what it already has), keeps the list in order and makes the report stale', async () => {
      const { service, api } = await ready();
      await service.updateReport(); // clear stale
      const updated = await service.updateItem('F1', { itemText: 'changed', organ: 'Brain' });
      const body = (api.updateItem as jest.Mock).mock.calls[0][2];
      expect(body).toMatchObject({ itemID: 'F1', itemType: 'Finding', itemText: 'changed', Organ: 'Brain' });
      expect(updated.itemText).toBe('changed');
      expect(service.getItems()[0].itemText).toBe('changed');
      expect(service.getItems()).toHaveLength(fixtureItems.length);
      expect(service.isReportStale()).toBe(true);
    });

    it('B5: deletes after the server confirms, and the report becomes stale', async () => {
      const { service, api } = await ready();
      await service.updateReport();
      await service.deleteItem('F2');
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'F2');
      expect(service.getItems().map(item => item.itemID)).not.toContain('F2');
      expect(service.isReportStale()).toBe(true);
    });

    it('B6: a failed delete keeps the item and throws', async () => {
      const api = makeApi({ deleteItem: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Boom', ['no'])) });
      const { service } = await ready({ api });
      await expect(service.deleteItem('F2')).rejects.toBeInstanceOf(ReportApiError);
      expect(service.getItems().map(item => item.itemID)).toContain('F2');
      expect(service.getBusy().writing).toBe(false);
    });

    it('deleting an image refreshes the key images and does not make the report stale', async () => {
      const { service, editor } = await ready();
      await service.updateReport();
      editor.setKeyImages.mockClear();
      await service.deleteItem('IMG1');
      expect(editor.setKeyImages).toHaveBeenCalled();
      expect(service.isReportStale()).toBe(false);
    });

    it('Generate and Update show the key images on the letter, after the results are applied', async () => {
      const { service, editor } = await ready();
      editor.setKeyImages.mockClear();
      await service.updateReport();
      expect(editor.setKeyImages).toHaveBeenCalledWith(expect.stringContaining('data-report-item="IMG1"'));
      const applied = editor.applyResults.mock.invocationCallOrder[0];
      expect(editor.setKeyImages.mock.invocationCallOrder.some((order: number) => order > applied)).toBe(true);
    });

    it('B12: images do not count as captured data', async () => {
      const { service } = await ready();
      expect(service.getDataItems().every(item => item.itemType !== 'Image')).toBe(true);
      expect(service.getKeyImages().map(item => item.itemID)).toEqual(['IMG1']);
    });

    it('a write that lands after a session change is ignored', async () => {
      const gate = deferred<any>();
      const api = makeApi({ createItem: jest.fn(() => gate.promise) });
      const { service } = await ready({ api });
      const pending = service.createItem({ itemType: 'Finding', itemText: 'old session' });
      await Promise.resolve();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      gate.resolve({ itemID: 'X', itemType: 'Finding', itemText: 'old session' });
      await pending;
      expect(service.getItems()).toHaveLength(0);
    });

    it('requires a session', async () => {
      const service = new ReportingDataService({ api: makeApi() });
      await expect(service.createItem({ itemType: 'Finding', itemText: 'x' })).rejects.toThrow('no reporting session');
    });

    it('reloadItems picks up items written elsewhere and marks the report stale only when they changed', async () => {
      const grown = [...fixtureItems.map(item => ({ ...item })), { itemID: 'REC', itemType: 'Finding', itemText: 'dictated', organ: 'Liver' }];
      const getReport = jest.fn().mockResolvedValueOnce({ reportID: 'r1', items: fixtureItems }).mockResolvedValue({ reportID: 'r1', items: grown });
      const { service } = await ready({ api: makeApi({ getReport }) });
      await service.updateReport();
      expect(service.isReportStale()).toBe(false);

      await service.reloadItems();
      expect(service.getItems().map(item => item.itemID)).toContain('REC');
      expect(service.isReportStale()).toBe(true);

      await service.updateReport();
      await service.reloadItems(); // nothing new this time
      expect(service.isReportStale()).toBe(false);
    });

    it('reloadItems does not mark the report stale when only an automatic study item arrives', async () => {
      const withAuto = [
        ...fixtureItems.map(item => ({ ...item })),
        { itemID: 'AUTO1', itemType: 'PatientInfo', itemText: 'Sex: other sex.', source: 'Dicom' },
      ];
      const getReport = jest
        .fn()
        .mockResolvedValueOnce({ reportID: 'r1', items: fixtureItems })
        .mockResolvedValue({ reportID: 'r1', items: withAuto });
      const { service } = await ready({ api: makeApi({ getReport }) });
      await service.updateReport();
      expect(service.isReportStale()).toBe(false);

      await service.reloadItems();
      expect(service.getItems().map(item => item.itemID)).toContain('AUTO1');
      expect(service.isReportStale()).toBe(false);
    });

    it('post-Generate link reload does not mark the report stale for items already cited by render, but still marks stale for uncited new items', async () => {
      const initial = [
        ...fixtureItems.map(item => ({ ...item })),
        { itemID: 'M1', itemType: 'Measurement', itemText: '{"name":"Long Axis","value":17.7,"unit":"mm"}' },
      ];
      const afterRender = [
        ...initial.map(item => ({ ...item })),
        { itemID: 'DICTATED_BEFORE_GEN', itemType: 'Finding', itemText: '17.7 mm solid RLL nodule.' },
      ];
      const afterRenderPlusNew = [
        ...afterRender.map(item => ({ ...item })),
        { itemID: 'DICTATED_DURING_GEN', itemType: 'Finding', itemText: 'New finding during render.' },
      ];
      const getReport = jest
        .fn()
        .mockResolvedValueOnce({ reportID: 'r1', items: initial })
        .mockResolvedValueOnce({ reportID: 'r1', items: afterRender })
        .mockResolvedValueOnce({ reportID: 'r1', items: afterRenderPlusNew });
      const render = jest.fn().mockResolvedValue([
        { xpath: '//div[@id="findings"]', value: '<p>17.7 mm solid RLL nodule.</p>', itemIds: ['DICTATED_BEFORE_GEN', 'M1'] },
      ]);
      const { service } = await ready({ api: makeApi({ getReport, render }) });

      await service.updateReport();
      expect(service.getItems().map(item => item.itemID)).toContain('DICTATED_BEFORE_GEN');
      expect(service.isReportStale()).toBe(false);

      await service.updateReport();
      expect(service.getItems().map(item => item.itemID)).toContain('DICTATED_DURING_GEN');
      expect(service.isReportStale()).toBe(true);
    });
  });

  describe('session (D3, A18)', () => {
    it('setSession drops the previous session’s state and tells subscribers', async () => {
      const { service, editor } = await ready();
      await service.createItem({ itemType: 'Finding', itemText: 'x' });
      const events = recordEvents(service, [EVENTS.SESSION_CHANGED, EVENTS.REPORT_STALE_CHANGED]);

      service.setSession({ sessionId: 's2', reportId: 'r2' });

      expect(service.getItems()).toEqual([]);
      expect(service.getTemplates()).toEqual([]);
      expect(service.getSelectedTemplate()).toBeUndefined();
      expect(service.getInitState()).toBe('idle');
      expect(service.isReportStale()).toBe(false);
      expect(service.hasRendered()).toBe(false);
      expect(editor.setHtml).toHaveBeenLastCalledWith('');
      expect(events.of(EVENTS.SESSION_CHANGED)).toEqual([{ session: { sessionId: 's2', reportId: 'r2' } }]);
      expect(events.of(EVENTS.REPORT_STALE_CHANGED)).toEqual([{ isStale: false, reason: 'reset' }]);
    });

    it('the same session again is a no-op', async () => {
      const { service, api } = await ready();
      const events = recordEvents(service, [EVENTS.SESSION_CHANGED]);
      service.setSession({ ...SESSION });
      expect(events.of(EVENTS.SESSION_CHANGED)).toHaveLength(0);
      expect(service.getItems()).toHaveLength(fixtureItems.length);
      expect(api.getReport).toHaveBeenCalledTimes(1);
    });

    it('an answer for the old session never fills the new one', async () => {
      const gate = deferred<any>();
      const api = makeApi({ getReport: jest.fn(() => gate.promise) });
      const service = new ReportingDataService({ api });
      service.setSession(SESSION);
      const loading = service.initialize();
      service.setSession({ sessionId: 's2', reportId: 'r2' });
      gate.resolve({ reportID: 'r1', items: fixtureItems });
      await loading;
      expect(service.getItems()).toEqual([]);
      expect(service.getInitState()).toBe('idle');
    });

    it('a session can be cleared', async () => {
      const { service } = await ready();
      service.setSession(null);
      expect(service.getSession()).toBeNull();
      expect(service.getReportId()).toBeNull();
    });
  });

  describe('facade used by the panel (C1)', () => {
    it('isReady needs init, a template and an editor with content', async () => {
      const service = new ReportingDataService({ api: makeApi() });
      expect(service.isReady()).toBe(false);
      service.setSession(SESSION);
      service.attachEditor(makeEditor());
      expect(service.isReady()).toBe(false);
      await service.initialize();
      expect(service.isReady()).toBe(true);
    });

    it('getRawContent and setRawContent go through the editor; a restored draft is synced into the template', async () => {
      const { service, editor } = await ready();
      expect(service.getRawContent()).toBe(editor.getHtml());
      service.setRawContent('<p>restored</p>');
      expect(editor.setHtml).toHaveBeenLastCalledWith('<p>restored</p>', { resetHistory: true });
      expect(service.getRawContent()).toBe('<p>restored</p>');
    });

    it('with no editor the content is empty and restoring does nothing', async () => {
      const { service } = await ready({ editor: null });
      expect(service.getRawContent()).toBe('');
      expect(() => service.setRawContent('<p>x</p>')).not.toThrow();
    });

    it('section focus goes through the editor', async () => {
      const { service, editor } = await ready();
      expect(service.focusSection('Findings')).toBe(true);
      expect(editor.focusSection).toHaveBeenCalledWith('Findings');
      service.clearSectionFocus();
      expect(editor.clearSectionFocus).toHaveBeenCalled();
      expect(service.getSectionRect('Findings')).toEqual({ top: 1, left: 2, width: 3, height: 4 });
      service.attachEditor(null);
      expect(service.focusSection('Findings')).toBe(false);
      expect(service.getSectionRect('Findings')).toBeNull();
    });

    it('onStaleChange returns a working unsubscribe', async () => {
      const { service } = await ready({ api: makeApi({ getReport: jest.fn(async () => ({ reportID: 'r1', items: [] })) }) });
      const seen: any[] = [];
      const stop = service.onStaleChange(change => seen.push(change));
      await service.createItem({ itemType: 'Finding', itemText: 'a' });
      stop();
      await service.deleteItem((service.getItems()[0] as ReportItem).itemID);
      expect(seen).toHaveLength(1);
    });
  });

  describe('export (G1 to G3) and recorder (E8)', () => {
    beforeEach(() => jest.clearAllMocks());

    it('G1: exportHtml downloads the cleaned report', async () => {
      const { service } = await ready();
      await expect(service.exportHtml()).resolves.toBe(true);
      expect(downloadHtml).toHaveBeenCalledWith(expect.stringContaining('<!DOCTYPE html>'));
    });

    it('strips hidden instruction nodes from print, PDF and saved letter HTML, and keeps the findings text', async () => {
      const instruction = 'SYNTHETIC_INSTRUCTION_DO_NOT_PRINT';
      const letter =
        `<div data-field-name="Findings"><div data-generative><p>Liver is normal.</p></div>` +
        `<div data-personalize>${instruction}</div></div>`;
      const { service, api, editor } = await ready();
      editor.setHtml(letter);

      await expect(service.exportHtml()).resolves.toBe(true);
      const exported = downloadHtml.mock.calls[0][0] as string;
      expect(exported).toContain('Liver is normal.');
      expect(exported).not.toContain(instruction);
      expect(exported).not.toContain('data-personalize');

      await expect(service.printReport()).resolves.toBe(true);
      const printed = printHtml.mock.calls[0][0] as string;
      expect(printed).toContain('Liver is normal.');
      expect(printed).not.toContain(instruction);
      expect(printed).not.toContain('data-personalize');

      await expect(service.saveDraft()).resolves.toBe(true);
      const saved = api.saveLetter.mock.calls[0][3].letterHtml as string;
      expect(saved).toContain('Liver is normal.');
      expect(saved).not.toContain(instruction);
      expect(saved).not.toContain('data-personalize');

      // getRawContent only feeds the live editor (and tests that restore it).
      // The guide must stay there after print/save; it is not used for export.
      expect(editor.getHtml()).toContain(instruction);
      expect(editor.getHtml()).toContain('data-personalize');
      expect(service.getRawContent()).toContain(instruction);
      expect(service.getRawContent()).toContain('data-personalize');
      expect(service.getRawContent()).toBe(editor.getHtml());
    });

    it('G3: exportHtml refuses when there is nothing in the editor', async () => {
      const none = await ready({ editor: null });
      await expect(none.service.exportHtml()).resolves.toBe(false);
      const empty = await ready({ api: makeApi({ listTemplates: jest.fn(async () => []) }) });
      await expect(empty.service.exportHtml()).resolves.toBe(false);
      expect(downloadHtml).not.toHaveBeenCalled();
    });

    it('G2: printReport opens the print dialog for the same document, and refuses when there is nothing', async () => {
      const { service } = await ready();
      await expect(service.printReport()).resolves.toBe(true);
      // The file name is for a Home Screen app on iPhone or iPad, which shares a PDF instead of printing.
      expect(printHtml).toHaveBeenCalledWith(expect.stringContaining('<!DOCTYPE html>'), document, {
        pdfFileName: expect.stringMatching(/\.pdf$/),
      });

      const none = await ready({ editor: null });
      await expect(none.service.printReport()).resolves.toBe(false);
      expect(printHtml).toHaveBeenCalledTimes(1);
    });

  });
});
