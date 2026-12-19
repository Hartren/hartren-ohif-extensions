// Export from any report state: PDF, HTML, Print, Copy, JSON and CSV all work on the template
// before Generate, on a saved draft, on a preliminary report and on a signed report.
jest.mock('../../../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../../../src/reporting/template/exportHtml'),
  saveBlob: jest.fn(async () => 'downloaded'),
  downloadHtml: jest.fn(async () => 'downloaded'),
  downloadPdf: jest.fn(async () => 'downloaded'),
  printHtml: jest.fn(async () => undefined),
}));
jest.mock('../../../src/reporting/template/exportPdf', () => ({
  ...jest.requireActual('../../../src/reporting/template/exportPdf'),
  renderPdf: jest.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46])),
}));
jest.mock('../../../src/reporting/downloadFile', () => ({
  downloadBlob: jest.fn(() => 'downloaded'),
}));
jest.mock('../../../src/reporting/copyReport', () => ({
  ...jest.requireActual('../../../src/reporting/copyReport'),
  writeReportToClipboard: jest.fn(async () => 'rich'),
}));

import ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import { downloadHtml, downloadPdf, printHtml, saveBlob } from '../../../src/reporting/template/exportHtml';
import { downloadBlob } from '../../../src/reporting/downloadFile';
import { writeReportToClipboard } from '../../../src/reporting/copyReport';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { rawTemplate } from '../../__fixtures__/templates';

// Synthetic data only.
const items = [
  { itemID: 'f1', itemType: 'Finding', itemText: 'Synthetic finding' },
  { itemID: 'i1', itemType: 'Impression', itemText: 'Synthetic impression' },
];
const TEMPLATE_HTML =
  '<section data-section-name="Findings"><h4>Findings</h4><p>Template default text</p></section>';
const LETTER_HTML =
  '<section data-section-name="Findings"><h4>Findings</h4><p>Synthetic letter text</p></section>';

function makeEditor(): EditorPort {
  let html = '';
  return {
    getRoot: () => document.createElement('div'),
    getHtml: () => html,
    setHtml: (next: string) => {
      html = next;
    },
    hasContent: () => html.trim() !== '',
    setLoading: () => undefined,
    setLocked: () => undefined,
    setImageResolver: () => undefined,
    setKeyImages: () => undefined,
  } as unknown as EditorPort;
}

const template = rawTemplate();

type State = { name: string; letterStatus?: string; letterHtml?: string; words: RegExp; status: string };
const STATES: State[] = [
  { name: 'the template before Generate', words: /(Technique|T1)/, status: 'Draft' },
  { name: 'a saved draft', letterStatus: 'Draft', letterHtml: LETTER_HTML, words: /Synthetic letter text/, status: 'Draft' },
  { name: 'a preliminary report', letterStatus: 'Preliminary', letterHtml: LETTER_HTML, words: /Synthetic letter text/, status: 'Preliminary' },
  { name: 'a signed report', letterStatus: 'Signed', letterHtml: LETTER_HTML, words: /Synthetic letter text/, status: 'Signed' },
];

async function ready(state: State) {
  const api = {
    getReport: jest.fn(async () => ({
      reportID: 'r1',
      items,
      templateId: template.templateId,
      ...(state.letterHtml ? { letterHtml: state.letterHtml, letterStatus: state.letterStatus } : {}),
    })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [template]),
    getUserData: jest.fn(async () => ({})),
  } as unknown as ReportApiClient;
  const service = new ReportingDataService({ api, now: () => new Date(2026, 11, 7, 15, 30) } as any);
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  service.attachEditor(makeEditor());
  await service.initialize();
  return service;
}

const blobs = (mock: unknown) => (mock as jest.Mock).mock.calls.map(([blob]) => blob as Blob);
const readBlob = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

beforeEach(() => {
  for (const mock of [saveBlob, downloadHtml, downloadPdf, printHtml, downloadBlob, writeReportToClipboard]) {
    (mock as jest.Mock).mockClear();
  }
});

describe.each(STATES)('exports from $name', state => {
  it('Download PDF saves a PDF of the report', async () => {
    const service = await ready(state);
    await expect(service.exportPdf()).resolves.toBe(true);
    expect(downloadPdf).toHaveBeenCalledTimes(1);
  });

  it('Download HTML saves the report', async () => {
    const service = await ready(state);
    await expect(service.exportHtml()).resolves.toBe(true);
    expect(downloadHtml).toHaveBeenCalledTimes(1);
    expect((downloadHtml as jest.Mock).mock.calls[0][0]).toMatch(state.words);
  });

  it('Print prints the report', async () => {
    const service = await ready(state);
    await expect(service.printReport()).resolves.toBe(true);
    expect((printHtml as jest.Mock).mock.calls[0][0]).toMatch(state.words);
  });

  it('Copy copies the report', async () => {
    const service = await ready(state);
    await expect(service.copyReport()).resolves.toBe('rich');
    expect((writeReportToClipboard as jest.Mock).mock.calls[0][0].text).toMatch(state.words);
  });

  it('JSON and CSV carry the report and its status', async () => {
    const service = await ready(state);
    await expect(service.exportStructured('json')).resolves.toBe(true);
    const data = JSON.parse(await readBlob(blobs(saveBlob)[0]));
    expect(data.report.status).toBe(state.status);
    expect(data.sections.map((s: any) => s.text).join('\n')).toMatch(state.words);
    await expect(service.exportStructured('csv')).resolves.toBe(true);
    const csv = await readBlob(blobs(downloadBlob)[0]);
    expect(csv).toMatch(new RegExp(`\\r\\n(section|finding),r1,${state.status},`));
    expect(csv).toMatch(state.words);
  });
});
