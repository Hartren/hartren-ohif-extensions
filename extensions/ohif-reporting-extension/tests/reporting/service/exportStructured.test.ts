jest.mock('../../../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../../../src/reporting/template/exportHtml'),
  saveBlob: jest.fn(async () => 'downloaded'),
}));
jest.mock('../../../src/reporting/downloadFile', () => ({
  downloadBlob: jest.fn(() => 'downloaded'),
}));

import ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import { saveBlob } from '../../../src/reporting/template/exportHtml';
import { downloadBlob } from '../../../src/reporting/downloadFile';
import type { EditorPort } from '../../../src/reporting/editor/EditorPort';
import type { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { OrderStatus } from '../../../src/reporting/orders/OrderStatus';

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

async function ready(options: { items?: any[]; editorHtml?: string | null; study?: unknown; header?: unknown } = {}) {
  const api = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: options.items ?? items, header: options.header ?? null })),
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

const callsOf = (mock: unknown) => (mock as jest.Mock).mock.calls.map(([blob, name]) => ({ blob: blob as Blob, name: name as string }));
/** Files handed to the shared saveBlob (the JSON path) and to the plain downloadBlob (the CSV path). */
const saved = () => callsOf(saveBlob);
const downloaded = () => callsOf(downloadBlob);
const readBlob = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

beforeEach(() => {
  (saveBlob as jest.Mock).mockClear();
  (downloadBlob as jest.Mock).mockClear();
});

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

  it('takes patient name, MRN and accession from the report order header, and keeps the DICOM values it lacks', async () => {
    const service = await ready({
      study: { PatientName: 'TEST^PATIENT', PatientID: 'SYN-1', StudyDate: '20261201', AccessionNumber: 'SYN-ACC', Modality: 'CT' },
      header: { patientName: 'ORDER, PATIENT', patientId: 'SYN-ORDER-1', accessionNumber: 'SYN-A1; SYN-A2' },
    });
    await expect(service.exportStructured('json')).resolves.toBe(true);
    const data = JSON.parse(await readBlob(saved()[0].blob));
    expect(data.header).toMatchObject({
      patientName: 'ORDER, PATIENT',
      patientId: 'SYN-ORDER-1',
      accessionNumber: 'SYN-A1; SYN-A2',
      studyDate: '2026-12-01',
      modality: 'CT',
    });

    const plain = await ready({ study: { PatientName: 'TEST^PATIENT', PatientID: 'SYN-1', AccessionNumber: 'SYN-ACC' }, header: { patientId: ' ' } });
    (saveBlob as jest.Mock).mockClear();
    await expect(plain.exportStructured('json')).resolves.toBe(true);
    expect(JSON.parse(await readBlob(saved()[0].blob)).header).toMatchObject({ patientName: 'TEST, PATIENT', patientId: 'SYN-1', accessionNumber: 'SYN-ACC' });
  });

  it('saves the CSV file', async () => {
    const service = await ready();
    await expect(service.exportStructured('csv')).resolves.toBe(true);
    const [{ blob, name }] = downloaded();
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
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it('JSON goes through the shared saveBlob, the old path that opens it in a tab on iOS', async () => {
    const service = await ready();
    await expect(service.exportStructured('json')).resolves.toBe(true);
    expect(downloadBlob).not.toHaveBeenCalled();
    const [{ blob, name }] = saved();
    expect(name).toBe('Report-2026-12-07-1530.json');
    expect(blob.type).toBe('application/json;charset=utf-8');
  });

  it('CSV goes through the plain downloadBlob, never through saveBlob', async () => {
    const service = await ready();
    await expect(service.exportStructured('csv')).resolves.toBe(true);
    expect(saveBlob).not.toHaveBeenCalled();
    const [{ blob, name }] = downloaded();
    expect(name).toBe('Report-2026-12-07-1530.csv');
    expect(blob.type).toBe('text/csv;charset=utf-8');
  });

  it("JSON: 'not-saved' when the phone Save button is dismissed", async () => {
    (saveBlob as jest.Mock).mockResolvedValueOnce('cancelled');
    const service = await ready();
    await expect(service.exportStructured('json')).resolves.toBe('not-saved');
  });
});

describe('ReportingDataService order status subscription', () => {
  it('keeps the orders.subscribe unsubscribe and calls it on destroy', async () => {
    const unsubscribe = jest.fn();
    const spy = jest.spyOn(OrderStatus.prototype, 'subscribe').mockReturnValue(unsubscribe);
    try {
      const service = await ready();
      expect(spy).toHaveBeenCalledTimes(1);
      service.destroy();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      service.destroy();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('ReportingDataService order status subscription after a mode exit and re-enter', () => {
  const settled = (reportId = 'r1') =>
    ({ kind: 'ready', reportId, match: {}, confirming: false, confirmError: null }) as any;

  it('destroy then mode enter: one order confirm gives exactly one header read', async () => {
    const service = await ready();
    const getReport = (service as any).api.getReport as jest.Mock;
    const emit = () => (service.getOrders() as any).setState(settled());
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));

    getReport.mockClear();
    emit();
    await settle();
    expect(getReport).toHaveBeenCalledTimes(1);

    service.destroy(); // onModeExit
    emit();
    await settle();
    expect(getReport).toHaveBeenCalledTimes(1);

    service.subscribeOrders(); // onModeEnter
    service.subscribeOrders(); // a repeated mode enter does not add a second listener
    emit();
    await settle();
    expect(getReport).toHaveBeenCalledTimes(2);
  });
});
