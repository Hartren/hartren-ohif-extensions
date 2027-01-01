import {
  formatDicomSrPriorSummary,
  formatMeasurementDisplay,
  formatMeasurementDisplayValue,
  groupMeasurementCandidatesByLesion,
  srSourceKeyOfItem,
} from '../src/reporting/measurementDisplay';
import { describeMeasurement } from '../src/reporting/itemGroups';
import { candidateProvenanceLabel, candidateProvenanceTooltip } from '../src/reporting/externalAi';
import { extractDicomSrPriorSummary, priorReportLabel } from '../src/reporting/priorReport';
import { formatDicomSrPriorText } from '../src/reporting/dicomSr';
import ReportingDataService from '../src/reporting/service/ReportingDataService';

describe('SR presentation, lesion grouping, display rounding, prior summary, and bound study header', () => {
  test('display rounding rounds mm to whole numbers and SUV to 1 decimal without altering stored values', () => {
    expect(formatMeasurementDisplayValue('7.97', 'mm', 'Long Axis')).toBe('8');
    expect(formatMeasurementDisplayValue('1.933496', 'mm', 'Short Axis')).toBe('2');
    expect(formatMeasurementDisplayValue('4.26', 'g/ml', 'SUVbw')).toBe('4.3');
    expect(formatMeasurementDisplayValue('0.507265', '{SUVbw}g/ml', 'SUVmax')).toBe('0.5');
    expect(formatMeasurementDisplayValue('6.112294', 'mm3', 'Volume')).toBe('6.1');

    const formatted = formatMeasurementDisplay('7.97', 'mm', 'Long Axis');
    expect(formatted).toMatchObject({ displayValue: '8', displayUnit: 'mm', formatted: '8 mm', rawValue: '7.97', rounded: true });

    expect(describeMeasurement({ name: 'Long Axis', value: '7.97', unit: 'mm' })).toBe('Long Axis: 8 mm');
    expect(describeMeasurement({ name: 'SUVmax', value: '4.26', unit: 'g/ml' })).toBe('SUVmax: 4.3 g/ml');
  });

  test('candidateProvenanceLabel shows From DICOM SR with full model/algorithm in tooltip', () => {
    const item = {
      itemID: 'c1',
      itemType: 'Measurement',
      itemText: '{}',
      source: 'DicomSr',
      provenance: { modelName: 'nnUNet', modelVersion: '2.9.2', source: 'DicomSr' },
      review: { state: 'pending' },
    } as any;

    expect(candidateProvenanceLabel(item)).toBe('From DICOM SR');
    expect(candidateProvenanceTooltip(item)).toBe('From DICOM SR · nnUNet 2.9.2');

    const accepted = { ...item, review: { state: 'accepted' } };
    expect(candidateProvenanceLabel(accepted)).toBe('From DICOM SR · Accepted');
  });

  test('groupMeasurementCandidatesByLesion groups by trackingUid, then trackingId, and leaves untracked ungrouped', () => {
    const items = [
      {
        itemID: 'm1',
        itemText: JSON.stringify({
          name: 'Long Axis',
          value: '14.2',
          unit: 'mm',
          trackingUid: '1.2.3.1',
          trackingId: 'L1',
          findingSite: 'upper lobe',
          laterality: 'left',
        }),
      },
      {
        itemID: 'm2',
        itemText: JSON.stringify({
          name: 'SUVmax',
          value: '5.44',
          unit: 'g/ml',
          trackingUid: '1.2.3.1',
          trackingId: 'L1',
        }),
      },
      {
        itemID: 'm3',
        itemText: JSON.stringify({
          name: 'Long Axis',
          value: '8.1',
          unit: 'mm',
          trackingId: 'L2',
          findingSite: 'Right lower lobe',
        }),
      },
      {
        itemID: 'm4',
        itemText: JSON.stringify({
          name: 'Liver span',
          value: '15.2',
          unit: 'cm',
        }),
      },
    ];

    const grouped = groupMeasurementCandidatesByLesion(items);
    expect(grouped).toHaveLength(3);
    expect(grouped[0].kind).toBe('lesion');
    if (grouped[0].kind === 'lesion') {
      expect(grouped[0].heading).toBe('Lesion 1 · Left upper lobe');
      expect(grouped[0].items).toHaveLength(2);
    }
    expect(grouped[1].kind).toBe('lesion');
    if (grouped[1].kind === 'lesion') {
      expect(grouped[1].heading).toBe('Lesion 2 · Right lower lobe');
    }
    expect(grouped[2].kind).toBe('ungrouped');
  });

  test('formatDicomSrPriorSummary and priorReportLabel format TID 1500 SR priors deterministically', () => {
    const full = formatDicomSrPriorSummary({
      template: 'TID1500',
      studyDate: '1960-01-06',
      measurements: [
        { name: 'Long Axis', value: '7.97', unit: 'mm', trackingUid: 'u1', trackingId: 'L1', findingSite: 'lower lobe', laterality: 'left' },
        { name: 'Long Axis', value: '6.11', unit: 'mm', trackingUid: 'u2', trackingId: 'L2', findingSite: 'lower lobe', laterality: 'right' },
      ],
    });
    expect(full?.text).toBe('Prior 1960-01-06 · Prior lesion 1 · Left lower lobe 8 mm · Prior lesion 2 · Right lower lobe 6 mm');

    const text = formatDicomSrPriorText({
      template: 'TID1500',
      studyDate: '1960-01-06',
      measurements: [
        { name: 'Long Axis', value: '7.97', unit: 'mm', trackingUid: 'u1', trackingId: 'L1', findingSite: 'lower lobe', laterality: 'left' },
      ],
      findings: [],
      sections: [],
    });
    expect(extractDicomSrPriorSummary(text)).toBe('Prior 1960-01-06 · Prior lesion 1 · Left lower lobe 8 mm');
    expect(priorReportLabel(0, text, { source: 'DicomSr' }).detail).toBe(
      'Prior 1960-01-06 · Prior lesion 1 · Left lower lobe 8 mm',
    );
    expect(priorReportLabel(0, 'Narrative prior report.', { source: 'Pdf' }).detail).toBe('23 characters');
  });

  test('ReportingDataService.getStudyLine stays bound to the report study and falls back when unbound', () => {
    const currentStudy = {
      StudyInstanceUID: '1.2.3.current',
      instances: [{ PatientName: 'CASE^CURRENT', PatientID: 'P-1', StudyDate: '20260614' }],
    };
    const priorStudy = {
      StudyInstanceUID: '1.2.3.prior',
      instances: [{ PatientName: 'CASE^CURRENT', PatientID: 'P-1', StudyDate: '20260106' }],
    };

    const svc = Object.create(ReportingDataService.prototype) as any;
    svc.reportStudyInstanceUid = '1.2.3.current';
    svc.reportStudy = '1.2.3.current';
    svc.getStudyMetadata = () => ({ studyInstanceUID: '1.2.3.prior', instance: priorStudy.instances[0] });
    svc.getDisplaySets = () => [currentStudy, priorStudy];

    expect(svc.getStudyLine()).toContain('2026-06-14');
    expect(svc.getStudyLine()).not.toContain('2026-01-06');

    // Falls back to active viewport study when report has no bound study
    svc.reportStudyInstanceUid = null;
    svc.reportStudy = null;
    expect(svc.getStudyLine()).toContain('2026-01-06');
  });

  test('ReportingDataService bulk accept/reject scopes to one SR source and emits CANDIDATES_BULK_REVIEWED', async () => {
    const svc = Object.create(ReportingDataService.prototype) as any;
    const broadcasted: any[] = [];
    svc.assertEditable = () => {};
    svc.broadcast = (event: string, payload: unknown) => broadcasted.push({ event, payload });
    svc.items = [
      { itemID: 'i1', itemType: 'Measurement', source: 'DicomSr', review: { state: 'pending' }, itemText: JSON.stringify({ srSopInstanceUid: 'sr-1' }) },
      { itemID: 'i2', itemType: 'Measurement', source: 'DicomSr', review: { state: 'edited' }, itemText: JSON.stringify({ srSopInstanceUid: 'sr-1' }) },
      { itemID: 'i3', itemType: 'Measurement', source: 'DicomSr', review: { state: 'pending' }, itemText: JSON.stringify({ srSopInstanceUid: 'sr-2' }) },
    ];
    svc.acceptCandidateItem = jest.fn(async (id: string) => ({ itemID: id, review: { state: 'accepted' } }));
    svc.rejectCandidateItem = jest.fn(async (id: string) => ({ itemID: id, review: { state: 'rejected' } }));

    expect(srSourceKeyOfItem(svc.items[0])).toBe('sr-1');

    const accepted = await svc.acceptAllCandidatesBySource('sr-1');
    expect(accepted).toHaveLength(1);
    expect(svc.acceptCandidateItem).toHaveBeenCalledTimes(1);
    expect(svc.acceptCandidateItem).toHaveBeenCalledWith('i1');
    expect(broadcasted[0]).toEqual({
      event: 'event::ReportingDataService:candidatesBulkReviewed',
      payload: { sourceId: 'sr-1', action: 'accept', items: accepted, count: 1 },
    });

    const rejected = await svc.rejectAllCandidatesBySource('sr-2');
    expect(rejected).toHaveLength(1);
    expect(svc.rejectCandidateItem).toHaveBeenCalledWith('i3');
  });
  test('keeps trackingId-only groups from different SRs separate', () => {
    const item = (sr: string) => ({
      source: 'DicomSr',
      itemText: JSON.stringify({ name: 'Long Axis', value: '5', unit: 'mm', trackingId: 'Lesion 1', srSopInstanceUid: sr }),
    });
    expect(groupMeasurementCandidatesByLesion([item('sr-1'), item('sr-1'), item('sr-2')])).toHaveLength(2);
  });
  test.each(['accept', 'reject'] as const)('rolls back bulk %s when a write fails partway', async action => {
    const svc = Object.create(ReportingDataService.prototype) as any;
    svc.epoch = 1;
    svc.assertEditable = () => {};
    svc.broadcast = jest.fn();
    svc.items = ['a', 'b', 'c'].map(itemID => ({
      itemID, itemType: 'Measurement', source: 'DicomSr', review: { state: 'pending' },
      itemText: JSON.stringify({ srSopInstanceUid: 'sr-1' }),
    }));
    svc.updateItem = jest.fn(async (id: string, changes: any) => {
      const item = svc.items.find((entry: any) => entry.itemID === id);
      item.review = changes.review;
      return item;
    });
    const failOnB = jest.fn(async (id: string) => {
      await svc.updateItem(id, { review: { state: action === 'accept' ? 'accepted' : 'rejected' } });
      if (id === 'b') throw new Error('write failed');
      return svc.items.find((entry: any) => entry.itemID === id);
    });
    svc.acceptCandidateItem = failOnB;
    svc.rejectCandidateItem = failOnB;
    const run = action === 'accept' ? svc.acceptAllCandidatesBySource('sr-1') : svc.rejectAllCandidatesBySource('sr-1');
    await expect(run).rejects.toThrow('write failed');
    expect(svc.items.map((item: any) => item.review.state)).toEqual(['pending', 'pending', 'pending']);
    expect(failOnB).toHaveBeenCalledTimes(2);
    expect(svc.broadcast).not.toHaveBeenCalled();
  });
});
