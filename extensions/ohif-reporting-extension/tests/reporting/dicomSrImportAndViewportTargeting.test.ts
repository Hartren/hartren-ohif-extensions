import {
  buildDicomSrReportItems,
  normalizeDicomSrPriorText,
  parseDicomSrDataset,
} from '../../src/reporting/dicomSr';
import { OhifViewerAdapter } from '../../src/sdk/OhifViewerAdapter';

function codeItem(CodeValue: string, CodingSchemeDesignator: string, CodeMeaning: string) {
  return [{ CodeValue, CodingSchemeDesignator, CodeMeaning }];
}

describe('DICOM SR plain metric names, conceptCode, and prior deduplication', () => {
  it('keeps plain metric names separate from findingSite and preserves conceptCode', () => {
    const parsed = parseDicomSrDataset({
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.33',
      Modality: 'SR',
      StudyInstanceUID: '1.2.3.4',
      SeriesInstanceUID: '1.2.3.4.5',
      ContentTemplateSequence: [{ TemplateIdentifier: '1500' }],
      ContentSequence: [
        {
          ValueType: 'CONTAINER',
          ConceptNameCodeSequence: codeItem('125007', 'DCM', 'Measurement Group'),
          ContentSequence: [
            {
              ValueType: 'TEXT',
              ConceptNameCodeSequence: codeItem('112039', 'DCM', 'Tracking Identifier'),
              TextValue: 'L1',
            },
            {
              ValueType: 'UIDREF',
              ConceptNameCodeSequence: codeItem('112040', 'DCM', 'Tracking Unique Identifier'),
              UID: '2.25.100',
            },
            {
              ValueType: 'CODE',
              ConceptNameCodeSequence: codeItem('363698007', 'SCT', 'Finding Site'),
              ConceptCodeSequence: codeItem('41224006', 'SCT', 'Lower lobe of lung'),
            },
            {
              ValueType: 'NUM',
              ConceptNameCodeSequence: codeItem('103339001', 'SCT', 'Long axis'),
              MeasuredValueSequence: [
                {
                  NumericValue: '7.97',
                  MeasurementUnitsCodeSequence: codeItem('mm', 'UCUM', 'millimeter'),
                },
              ],
            },
          ],
        },
      ],
    });

    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0].name).toBe('Long axis');
    expect(parsed.measurements[0].findingSite).toBe('Lower lobe of lung');
    expect(parsed.measurements[0].conceptCode).toEqual({
      scheme: 'SCT',
      code: '103339001',
      meaning: 'Long axis',
    });

    const items = buildDicomSrReportItems(parsed);
    const payload = JSON.parse(items[0].itemText);
    expect(payload.name).toBe('Long axis');
    expect(payload.location).toBe('Lower lobe of lung');
    expect(payload.conceptCode).toEqual({
      scheme: 'SCT',
      code: '103339001',
      meaning: 'Long axis',
    });
  });

  it('normalizes CRLF and outer whitespace for prior text deduplication', () => {
    expect(normalizeDicomSrPriorText('  line1\r\nline2  ')).toBe('line1\nline2');
  });
});

describe('OhifViewerAdapter viewport targeting', () => {
  it('scrolls and activates the existing viewport showing that study instead of overwriting the active viewport', async () => {
    let activeVp = 'vp-current';
    const setActiveViewportId = jest.fn((id: string) => {
      activeVp = id;
    });
    const setDisplaySetsForViewports = jest.fn();
    const currentSetIndex = jest.fn();
    const priorSetIndex = jest.fn();

    const viewports = new Map([
      ['vp-current', { displaySetInstanceUIDs: ['ds-current-ct'] }],
      ['vp-prior', { displaySetInstanceUIDs: ['ds-prior-ct'] }],
    ]);

    const adapter = new OhifViewerAdapter({
      services: {
        displaySetService: {
          getActiveDisplaySets: () => [
            {
              displaySetInstanceUID: 'ds-current-ct',
              StudyInstanceUID: '1.2.3.100',
              SeriesInstanceUID: '1.2.3.100.1',
              Modality: 'CT',
              instances: [{ SOPInstanceUID: '1.2.3.100.1.1' }],
            },
            {
              displaySetInstanceUID: 'ds-prior-ct',
              StudyInstanceUID: '1.2.3.200',
              SeriesInstanceUID: '1.2.3.200.1',
              Modality: 'CT',
              instances: [
                { SOPInstanceUID: '1.2.3.200.1.1' },
                { SOPInstanceUID: '1.2.3.200.1.2' },
              ],
            },
          ],
        },
        viewportGridService: {
          getState: () => ({ activeViewportId: activeVp, viewports }),
          getActiveViewportId: () => activeVp,
          setActiveViewportId,
          setDisplaySetsForViewports,
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: (id: string) =>
            id === 'vp-prior'
              ? { setImageIdIndex: priorSetIndex }
              : { setImageIdIndex: currentSetIndex },
        },
      },
    });

    await adapter.showImage({
      studyInstanceUid: '1.2.3.200',
      seriesInstanceUid: '1.2.3.200.1',
      sopInstanceUid: '1.2.3.200.1.2',
    });

    expect(setActiveViewportId).toHaveBeenCalledWith('vp-prior');
    expect(priorSetIndex).toHaveBeenCalledWith(1);
    expect(currentSetIndex).not.toHaveBeenCalled();
    expect(setDisplaySetsForViewports).not.toHaveBeenCalled();
  });
});
