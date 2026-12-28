/**
 * DICOM SR TID 1500 import keeps the structured Finding Site coded concept. Synthetic data only.
 */
import { buildDicomSrReportItems, parseDicomSrDataset } from '../../src/reporting/dicomSr';
import { findingSiteCodeOfItem } from '../../src/reporting/priorComparison';

const code = (CodeValue: string, CodingSchemeDesignator: string, CodeMeaning: string) => [
  { CodeValue, CodingSchemeDesignator, CodeMeaning },
];

const tid1500 = (siteCode: unknown) => ({
  SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.33',
  Modality: 'SR',
  ContentTemplateSequence: [{ TemplateIdentifier: '1500' }],
  ConceptNameCodeSequence: code('126000', 'DCM', 'Imaging Measurement Report'),
  StudyInstanceUID: '1.2.3.4',
  ContentSequence: [
    {
      RelationshipType: 'CONTAINS',
      ValueType: 'CONTAINER',
      ConceptNameCodeSequence: code('126010', 'DCM', 'Imaging Measurements'),
      ContentSequence: [
        {
          RelationshipType: 'CONTAINS',
          ValueType: 'CONTAINER',
          ConceptNameCodeSequence: code('125007', 'DCM', 'Measurement Group'),
          ContentSequence: [
            {
              RelationshipType: 'HAS OBS CONTEXT',
              ValueType: 'TEXT',
              ConceptNameCodeSequence: code('112039', 'DCM', 'Tracking Identifier'),
              TextValue: 'L1',
            },
            {
              RelationshipType: 'HAS CONCEPT MOD',
              ValueType: 'CODE',
              ConceptNameCodeSequence: code('363698007', 'SCT', 'Finding Site'),
              ConceptCodeSequence: siteCode,
            },
            {
              RelationshipType: 'CONTAINS',
              ValueType: 'NUM',
              ConceptNameCodeSequence: code('410668003', 'SCT', 'Diameter'),
              MeasuredValueSequence: [
                { NumericValue: '1.9', MeasurementUnitsCodeSequence: code('mm', 'UCUM', 'millimeter') },
              ],
            },
          ],
        },
      ],
    },
  ],
});

describe('DICOM SR Finding Site code', () => {
  it('keeps scheme, code and meaning of the Finding Site and stores them on the imported item', () => {
    const parsed = parseDicomSrDataset(tid1500(code('45653009', 'SCT', 'Upper lobe of lung')));
    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0].findingSiteCode).toEqual({ scheme: 'SCT', code: '45653009', meaning: 'Upper lobe of lung' });
    const [item] = buildDicomSrReportItems(parsed);
    const payload = JSON.parse(item.itemText);
    expect(payload.findingSiteCode).toEqual({ scheme: 'SCT', code: '45653009', meaning: 'Upper lobe of lung' });
    expect(payload.findingSite).toBe('Upper lobe of lung');
    expect(findingSiteCodeOfItem(item)).toEqual({ scheme: 'SCT', code: '45653009', meaning: 'Upper lobe of lung' });
  });

  it('keeps a RadLex site code with its own scheme', () => {
    const parsed = parseDicomSrDataset(tid1500(code('RID1302', 'RADLEX', 'Lower lobe of lung')));
    expect(parsed.measurements[0].findingSiteCode).toEqual({ scheme: 'RADLEX', code: 'RID1302', meaning: 'Lower lobe of lung' });
  });

  it('stores no finding site code when the SR has no Finding Site', () => {
    const sr = tid1500(code('45653009', 'SCT', 'Upper lobe of lung'));
    sr.ContentSequence[0].ContentSequence[0].ContentSequence.splice(1, 1);
    const parsed = parseDicomSrDataset(sr);
    expect(parsed.measurements[0].findingSiteCode).toBeUndefined();
    const [item] = buildDicomSrReportItems(parsed);
    expect(JSON.parse(item.itemText).findingSiteCode).toBeUndefined();
  });
});
