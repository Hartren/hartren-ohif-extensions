import {
  buildStructuredReportExport,
  csvField,
  guardCsvFormula,
  UTF8_BOM,
  hasStructuredContent,
  structuredReportCsv,
  structuredReportJson,
  CSV_COLUMNS,
  type StructuredExportInput,
} from '../../src/reporting/exportStructured';
import type { ReportItem } from '../../src/reporting/types';

// Synthetic data only: no real patient.
const measurement = (id: string, data: Record<string, unknown>): ReportItem => ({
  itemID: id,
  itemType: 'Measurement',
  itemText: JSON.stringify(data),
});

const items: ReportItem[] = [
  { itemID: 'c1', itemType: 'ClinicalInfo', itemText: 'Headache' },
  {
    itemID: 'f1',
    itemType: 'Finding',
    itemText: 'Nodule in the right upper lobe, 12 mm.',
    organ: 'Lung',
    links: [
      { linkId: 'l1', measurementItemId: 'm1', state: 'linked' },
      { linkId: 'l2', measurementItemId: 'm2', state: 'suggested' },
      { linkId: 'l3', measurementItemId: 'm3', state: 'rejected' },
    ],
  },
  { itemID: 'f2', itemType: 'Finding', itemText: 'No pleural effusion, "clear" bases.' },
  { itemID: 'i1', itemType: 'Impression', itemText: '12 mm right upper lobe nodule.\nFollow-up CT in 6 months.' },
  { itemID: 'r1', itemType: 'Recommendation', itemText: 'CT chest in 6 months.' },
  measurement('m1', { name: 'Nodule', value: '12', unit: 'mm', location: 'series 3, image 45', sourceUid: 'hidden-1', studyUid: '1.2.3' }),
  measurement('m2', { name: 'Nodule short axis', value: '8', unit: 'mm' }),
  measurement('m3', { name: 'Rejected one', value: '5', unit: 'mm' }),
  measurement('m4', { name: 'Liver', value: '15', unit: 'cm' }),
  { itemID: 'x1', itemType: 'ReportInstruction', itemText: 'Be brief' },
];

const letter = `<!DOCTYPE html><html><body>
<section data-section-name="Indication"><header>INDICATION</header><p>Headache</p></section>
<section data-section-name="Findings"><header>FINDINGS :</header><p>Nodule in the right upper lobe, 12 mm.</p><p>No pleural effusion.</p></section>
<section data-section-name="KeyImages"><header>Key images</header><img src="data:image/png;base64,AAAA" alt="Key image"></section>
<section data-section-name="Impression"><header>IMPRESSION</header><p>12 mm right upper lobe nodule.</p></section>
</body></html>`;

const input = (overrides: Partial<StructuredExportInput> = {}): StructuredExportInput => ({
  items,
  letterHtml: letter,
  reportId: 'rep-1',
  letterStatus: 'Preliminary',
  letterUpdatedAt: '2026-12-07T18:00:00Z',
  template: { templateId: 'user/chest', name: 'CT Chest' },
  header: {
    patientName: 'TEST, PATIENT',
    patientId: 'SYN-001',
    studyDate: '2026-12-01',
    accessionNumber: 'ACC-1',
    studyDescription: 'CT CHEST',
    modality: 'CT',
  },
  now: new Date('2026-12-07T20:00:00Z'),
  ...overrides,
});

describe('JSON export shape', () => {
  const data = buildStructuredReportExport(input());

  it('has the report, template and header metadata', () => {
    expect(data.format).toBe('hartren-report');
    expect(data.schemaVersion).toBe('1.0');
    expect(data.exportedAt).toBe('2026-12-07T20:00:00.000Z');
    expect(data.report).toEqual({ id: 'rep-1', status: 'Preliminary', updatedAt: '2026-12-07T18:00:00Z' });
    expect(data.template).toEqual({ id: 'user/chest', name: 'CT Chest', version: null });
    expect(data.header.patientName).toBe('TEST, PATIENT');
    expect(data.header.accessionNumber).toBe('ACC-1');
  });

  it('lists the letter sections as plain text, without their titles, and skips picture-only sections', () => {
    expect(data.sections).toEqual([
      { name: 'Indication', title: 'INDICATION', text: 'Headache' },
      { name: 'Findings', title: 'FINDINGS', text: 'Nodule in the right upper lobe, 12 mm.\nNo pleural effusion.' },
      { name: 'Impression', title: 'IMPRESSION', text: '12 mm right upper lobe nodule.' },
    ]);
  });

  it('lists findings with linked and suggested measurements and units; rejected links are left out', () => {
    expect(data.findings.map(f => [f.number, f.id, f.organ])).toEqual([
      [1, 'f1', 'Lung'],
      [2, 'f2', null],
    ]);
    expect(data.findings[0].measurements).toEqual([
      { id: 'm1', name: 'Nodule', value: '12', unit: 'mm', location: 'series 3, image 45', linkState: 'linked' },
      { id: 'm2', name: 'Nodule short axis', value: '8', unit: 'mm', location: null, linkState: 'suggested' },
    ]);
    expect(data.findings[1].measurements).toEqual([]);
  });

  it('keeps the reserved structured.cde null', () => {
    for (const finding of data.findings) {
      expect(finding.structured).toEqual({ location: null, cde: null });
    }
  });

  it('lists impression, recommendations and every measurement, with the findings each is listed under', () => {
    expect(data.impression).toEqual([{ id: 'i1', number: 1, text: '12 mm right upper lobe nodule.\nFollow-up CT in 6 months.' }]);
    expect(data.recommendation).toEqual([{ id: 'r1', number: 1, text: 'CT chest in 6 months.' }]);
    expect(data.measurements.map(m => [m.id, m.findingIds])).toEqual([
      ['m1', ['f1']],
      ['m2', ['f1']],
      ['m3', []],
      ['m4', []],
    ]);
  });

  it('never writes hidden viewer ids, DICOM UIDs or report instructions', () => {
    const json = structuredReportJson(data);
    expect(json).not.toContain('hidden-1');
    expect(json).not.toContain('1.2.3');
    expect(json).not.toContain('Be brief');
    expect(JSON.parse(json)).toEqual(data);
  });

  it('status is Draft when no letter was saved', () => {
    expect(buildStructuredReportExport(input({ letterStatus: null })).report.status).toBe('Draft');
  });

  it('a link whose measurement row is gone uses the snapshot the link recorded', () => {
    const gone = buildStructuredReportExport(
      input({
        items: [
          {
            itemID: 'f9',
            itemType: 'Finding',
            itemText: 'Lesion',
            links: [
              {
                linkId: 'l9',
                measurementItemId: 'gone',
                state: 'linked',
                measurementRemoved: true,
                snapshot: { label: 'Lesion', value: '7', unit: 'mm', location: 'series 2, image 10' },
              },
            ],
          },
        ],
      })
    );
    expect(gone.findings[0].measurements).toEqual([
      { id: 'gone', name: 'Lesion', value: '7', unit: 'mm', location: 'series 2, image 10', linkState: 'linked' },
    ]);
  });

  it('nothing to export without a letter and without items', () => {
    expect(hasStructuredContent(buildStructuredReportExport(input({ items: [], letterHtml: null })))).toBe(false);
    expect(hasStructuredContent(data)).toBe(true);
  });
});

/** A small RFC 4180 reader for the tests. */
function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && csv[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else {
      field += ch;
    }
  }
  return rows;
}

describe('CSV export', () => {

  it('starts with the header row and uses CRLF line ends', () => {
    const csv = structuredReportCsv(buildStructuredReportExport(input()));
    const lines = csv.split('\r\n');
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toBe(UTF8_BOM + CSV_COLUMNS.join(','));
    expect(csv.endsWith('\r\n')).toBe(true);
    // CRLF only between records: every LF is preceded by CR.
    let bare = 0;
    for (let i = 0; i < csv.length; i++) {
      if ((csv[i] === '\n' && csv[i - 1] !== '\r') || (csv[i] === '\r' && csv[i + 1] !== '\n')) bare++;
    }
    expect(bare).toBe(0);
    expect(parseCsv(csv)).toHaveLength(11);
  });

  it('one row per letter section, finding per measurement, impression, recommendation and unlisted measurement', () => {
    const csv = structuredReportCsv(buildStructuredReportExport(input()));
    const rows = parseCsv(csv).slice(1).map(row => row[0]);
    expect(rows).toEqual([
      'section',
      'section',
      'section',
      'finding',
      'finding',
      'finding',
      'impression',
      'recommendation',
      'measurement',
      'measurement',
    ]);
  });

  it('quotes fields with commas, quotes or line breaks (RFC 4180)', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a, b')).toBe('"a, b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\r\nline2"');
    expect(csvField('a\r\nb')).toBe('"a\r\nb"');
    expect(csvField(null)).toBe('');
  });

  it('quotes report text and keeps UTF-8 characters', () => {
    const csv = structuredReportCsv(buildStructuredReportExport(input()));
    expect(csv).toContain('"No pleural effusion, ""clear"" bases."');
    expect(csv).toContain('"12 mm right upper lobe nodule.\r\nFollow-up CT in 6 months."');
    expect(csvField('a\rb')).toBe('"a\r\nb"');
    const unicode = structuredReportCsv(
      buildStructuredReportExport(input({ items: [{ itemID: 'f1', itemType: 'Finding', itemText: 'Größe ≤ 3 mm, µ' }], letterHtml: null }))
    );
    expect(unicode).toContain('"Größe ≤ 3 mm, µ"');
  });
});

describe('CSV formula-injection guard', () => {
  it.each([
    ['=1+1', "'=1+1"],
    ['=HYPERLINK("https://x","open")', '\'=HYPERLINK("https://x","open")'],
    ['+x', "'+x"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['- 4 mm nodule', "'- 4 mm nodule"],
    ['\tled by a tab', "'\tled by a tab"],
    ['\rled by a CR', "'\rled by a CR"],
  ])('prefixes a single quote to %j', (cell, expected) => {
    expect(guardCsvFormula(cell)).toBe(expected);
  });

  it.each(['-45', '-3.2', '+3.2', '12', '0.5'])('leaves the plain number %j unchanged', cell => {
    expect(guardCsvFormula(cell)).toBe(cell);
  });

  it('leaves ordinary text unchanged', () => {
    expect(guardCsvFormula('Nodule, 12 mm')).toBe('Nodule, 12 mm');
    expect(guardCsvFormula('')).toBe('');
  });

  it('guards a finding dictated as a dash bullet in the CSV, and quotes it', () => {
    const csv = structuredReportCsv(
      buildStructuredReportExport(
        input({
          items: [
            { itemID: 'f1', itemType: 'Finding', itemText: '- 4 mm nodule' },
            { itemID: 'f2', itemType: 'Finding', itemText: '=1+1' },
            { itemID: 'i1', itemType: 'Impression', itemText: '@SUM(A1)' },
            measurement('m1', { name: 'HU', value: '-45', unit: 'HU' }),
          ],
          letterHtml: null,
        })
      )
    );
    const rows = parseCsv(csv.slice(UTF8_BOM.length));
    const col = (name: string) => CSV_COLUMNS.indexOf(name as (typeof CSV_COLUMNS)[number]);
    const findings = rows.filter(row => row[0] === 'finding');
    expect(findings.map(row => row[col('text')])).toEqual(["'- 4 mm nodule", "'=1+1"]);
    expect(rows.find(row => row[0] === 'impression')![col('text')]).toBe("'@SUM(A1)");
    expect(rows.find(row => row[0] === 'measurement')![col('measurement_value')]).toBe('-45');
  });

  it('guards a cell that starts with a tab (csvField, no quoting needed)', () => {
    expect(csvField('\tTabbed finding')).toBe("'\tTabbed finding");
  });

  it('guards a cell that starts with a CR, which becomes CRLF inside quotes', () => {
    expect(csvField('\rLed by CR')).toBe('"\'\r\nLed by CR"');
  });

  it('the JSON export stays raw', () => {
    const data = buildStructuredReportExport(
      input({ items: [{ itemID: 'f1', itemType: 'Finding', itemText: '=1+1' }, measurement('m1', { name: 'HU', value: '-45', unit: 'HU' })], letterHtml: null })
    );
    const json = structuredReportJson(data);
    expect(json.startsWith(UTF8_BOM)).toBe(false);
    expect(JSON.parse(json).findings[0].text).toBe('=1+1');
    expect(JSON.parse(json).measurements[0].value).toBe('-45');
  });
});
