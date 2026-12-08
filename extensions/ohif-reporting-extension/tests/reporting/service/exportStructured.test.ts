jest.mock('../../../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../../../src/reporting/template/exportHtml'),
  saveBlob: jest.fn(async () => 'downloaded'),
}));

import ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import { saveBlob } from '../../../src/reporting/template/exportHtml';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';

// Synthetic data only.
const items = [
  { itemID: 'f1', itemType: 'Finding', itemText: 'Synthetic finding' },
  { itemID: 'i1', itemType: 'Impression', itemText: 'Synthetic impression' },
];

function makeEditor(html: string): EditorPort {
  return {
    getRoot: () => document.createElement('div'),
    getHtml: () => html,
    setHtml: () => undefined,
    hasContent: () => html.trim() !== '',
    setLoading: () => undefined,
    setLocked: () => undefined,
    setImageResolver: () => undefined,
  } as unknown as EditorPort;
}

async function ready(options: { items?: any[]; editorHtml?: string | null; study?: unknown } = {}) {
  const api = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: options.items ?? items })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => []),
    getUserData: jest.fn(async () => ({})),
  } as unknown as ReportApiClient;
  const service = new ReportingDataService({
    api,
    getStudyMetadata: () => (options.study ? { studyInstanceUID: 'x', instance: options.study } : null),
    now: () => new Date(2026, 11, 7, 15, 30),
  } as any);
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  if (options.editorHtml !== null) {
    service.attachEditor(makeEditor(options.editorHtml ?? ''));
  }
  await service.initialize();
  return service;
}

const saved = () => (saveBlob as jest.Mock).mock.calls.map(([blob, name]) => ({ blob: blob as Blob, name: name as string }));
const readBlob = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

beforeEach(() => (saveBlob as jest.Mock).mockClear());

describe('ReportingDataService.exportStructured', () => {
  it('saves the JSON file with the dated report name', async () => {
    const service = await ready({
      editorHtml: '<section data-section-name="Findings"><h4>Findings</h4><p>Letter finding</p></section>',
      study: { PatientName: 'TEST^PATIENT', PatientID: 'SYN-1', StudyDate: '20261201' },
    });
    await expect(service.exportStructured('json')).resolves.toBe(true);
    const [{ blob, name }] = saved();
    expect(name).toBe('Report-2026-12-07-1530.json');
    expect(blob.type).toBe('application/json;charset=utf-8');
    const data = JSON.parse(await readBlob(blob));
    expect(data.report.id).toBe('r1');
    expect(data.header).toMatchObject({ patientName: 'TEST, PATIENT', patientId: 'SYN-1', studyDate: '2026-12-01' });
    expect(data.sections).toEqual([{ name: 'Findings', title: 'Findings', text: 'Letter finding' }]);
    expect(data.findings.map((f: any) => f.text)).toEqual(['Synthetic finding']);
  });

  it('saves the CSV file', async () => {
    const service = await ready();
    await expect(service.exportStructured('csv')).resolves.toBe(true);
    const [{ blob, name }] = saved();
    expect(name).toBe('Report-2026-12-07-1530.csv');
    expect(blob.type).toBe('text/csv;charset=utf-8');
    expect(await readBlob(blob)).toContain('finding,r1,Draft,');
  });

  it('exports the structured items even when there is no letter yet', async () => {
    const service = await ready({ editorHtml: null });
    await expect(service.exportStructured('json')).resolves.toBe(true);
  });

  it('false, and no file, when there is no letter and no structured data', async () => {
    const service = await ready({ items: [], editorHtml: null });
    await expect(service.exportStructured('csv')).resolves.toBe(false);
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it("'not-saved' when the phone Save button is dismissed", async () => {
    (saveBlob as jest.Mock).mockResolvedValueOnce('cancelled');
    const service = await ready();
    await expect(service.exportStructured('json')).resolves.toBe('not-saved');
  });
});
