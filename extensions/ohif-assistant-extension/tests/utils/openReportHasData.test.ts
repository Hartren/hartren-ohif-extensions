import { openReportHasData } from '../../src/utils/openReportHasData';

const service = (items: any[], extra: Record<string, unknown> = {}) => ({ getItems: () => items, ...extra });

describe('openReportHasData', () => {
  it('is false without a service or for an empty report', () => {
    expect(openReportHasData(undefined)).toBe(false);
    expect(openReportHasData(service([]))).toBe(false);
  });

  it('is false when the report only holds study metadata', () => {
    expect(
      openReportHasData(
        service([
          { itemType: 'StudyContext', itemText: 'CT chest' },
          { itemType: 'PatientInfo', itemText: 'Sample' },
          { itemType: 'ClinicalInfo', itemText: 'Cough' },
          { itemType: 'Finding', itemText: '   ' },
        ])
      )
    ).toBe(false);
  });

  it('is true for dictated or typed report data and for images', () => {
    expect(openReportHasData(service([{ itemType: 'Finding', itemText: 'Small nodule.' }]))).toBe(true);
    expect(openReportHasData(service([{ itemType: 'Impression', itemText: 'No acute finding.' }]))).toBe(true);
    expect(openReportHasData(service([{ itemType: { value: 'Measurement' }, itemText: '3.3 cm' }]))).toBe(true);
    expect(openReportHasData(service([{ itemType: 'Image', itemText: '' }]))).toBe(true);
  });

  it('is true for a generated, loaded or hand-edited letter', () => {
    expect(openReportHasData(service([], { hasRendered: () => true }))).toBe(true);
    expect(openReportHasData(service([], { isHandEdited: () => true }))).toBe(true);
  });
});
