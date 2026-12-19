import {
  DRAFT_GROUPS,
  itemSourceLabel,
  isReportInstructionType,
  itemNoun,
  otherItems,
  LETTER_GROUPS,
  describeMeasurement,
  formatMeasurement,
  groupItems,
  labelForType,
  capLocation,
  LOCATION_MAX,
  measurementLocationText,
  otherTypes,
  parseMeasurement,
} from '../../src/reporting/itemGroups';
import type { ReportItem } from '../../src/reporting/types';

const item = (itemID: string, itemType: string, itemText = 'x'): ReportItem => ({ itemID, itemType, itemText });

describe('item groups', () => {
  it('lists the letter groups in the order the letter reads, then the draft inputs', () => {
    expect(LETTER_GROUPS.map(group => group.label)).toEqual([
      'Indication',
      'Technique',
      'Comparison',
      'Findings',
      'Impression',
      'Recommendations',
      'Patient summary',
    ]);
    expect(DRAFT_GROUPS.map(group => group.label)).toEqual(['Report instructions', 'Measurements', 'Prior reports', 'Images']);
  });

  it('uses the item types the server stores', () => {
    expect([...LETTER_GROUPS, ...DRAFT_GROUPS].map(group => group.type)).toEqual([
      'ClinicalInfo',
      'Technique',
      'Comparison',
      'Finding',
      'Impression',
      'Recommendation',
      'Summary',
      'ReportInstruction',
      'Measurement',
      'PriorReport',
      'Image',
    ]);
  });

  it('groups items by type and keeps their order', () => {
    const groups = groupItems([item('1', 'Finding'), item('2', 'Impression'), item('3', 'Finding')]);
    expect(groups.Finding.map(i => i.itemID)).toEqual(['1', '3']);
    expect(groups.Impression.map(i => i.itemID)).toEqual(['2']);
  });

  it('puts an item without a type with the findings', () => {
    expect(groupItems([{ itemID: '1', itemType: '', itemText: 'x' }]).Finding).toHaveLength(1);
  });

  it('finds the types that have no group of their own', () => {
    const groups = groupItems([item('1', 'Finding'), item('2', 'PatientInfo'), item('3', 'Image'), item('4', 'ReportItem')]);
    expect(otherTypes(groups)).toEqual(['PatientInfo', 'ReportItem']);
  });

  it('knows the label of a type, and shows an unknown type as it is', () => {
    expect(labelForType('ClinicalInfo')).toBe('Indication');
    expect(labelForType('Summary')).toBe('Patient summary');
    expect(labelForType('PatientInfo')).toBe('PatientInfo');
  });

  it('reads the older Instruction and ContentInstruction items as Report instructions', () => {
    const groups = groupItems([item('1', 'Instruction'), item('2', 'Finding'), item('3', 'ContentInstruction'), item('4', 'ReportInstruction')]);
    expect(groups.ReportInstruction.map(i => i.itemID)).toEqual(['1', '3', '4']);
    expect(groups.Instruction).toBeUndefined();
    expect(groups.ContentInstruction).toBeUndefined();
    expect(otherTypes(groups)).toEqual([]);
    expect(otherItems([item('1', 'Instruction'), item('3', 'ContentInstruction')])).toEqual([]);
    for (const type of ['Instruction', 'ContentInstruction', 'ReportInstruction']) {
      expect(labelForType(type)).toBe('Report instructions');
      expect(itemNoun(type)).toBe('instruction');
    }
    expect(['reportinstruction', ' Instruction ', 'CONTENTINSTRUCTION', 'Finding', ''].map(isReportInstructionType)).toEqual([true, true, true, false, false]);
  });
});

describe('measurements', () => {
  it('round-trips name, value and unit', () => {
    const text = formatMeasurement({ name: ' Liver span ', value: '16.2', unit: ' cm ' });
    expect(JSON.parse(text!)).toEqual({ name: 'Liver span', value: '16.2', unit: 'cm' });
    expect(parseMeasurement(text!)).toEqual({ name: 'Liver span', value: '16.2', unit: 'cm' });
  });

  it('stores nothing when there is neither a name nor a value', () => {
    expect(formatMeasurement({ name: ' ', value: '', unit: 'cm' })).toBeNull();
  });

  it('accepts a value without a name, and a name without a value', () => {
    expect(formatMeasurement({ name: '', value: '4', unit: 'mm' })).not.toBeNull();
    expect(formatMeasurement({ name: 'Nodule', value: '', unit: '' })).not.toBeNull();
  });

  it('shows a plain string as the name', () => {
    expect(parseMeasurement('Spleen 11 cm')).toEqual({ name: 'Spleen 11 cm', value: '', unit: '' });
    expect(parseMeasurement('')).toEqual({ name: '', value: '', unit: '' });
  });

  it('does not treat JSON that is not an object as a measurement', () => {
    expect(parseMeasurement('[1,2]')).toEqual({ name: '[1,2]', value: '', unit: '' });
    expect(parseMeasurement('12')).toEqual({ name: '12', value: '', unit: '' });
  });

  it('describes a measurement as one line', () => {
    expect(describeMeasurement({ name: 'Liver span', value: '16.2', unit: 'cm' })).toBe('Liver span: 16.2 cm');
    expect(describeMeasurement({ name: 'Nodule', value: '', unit: '' })).toBe('Nodule');
    expect(describeMeasurement({ name: '', value: '4', unit: 'mm' })).toBe('4 mm');
    expect(
      describeMeasurement({ name: 'RLL nodule', value: '23.4', unit: 'mm', location: 'series 3, image 112' })
    ).toBe('RLL nodule: 23.4 mm (series 3, image 112)');
  });

  it('builds a visible location from the series number or description and the image number', () => {
    expect(measurementLocationText({ series: '3', instance: '45' })).toBe('series 3, image 45');
    expect(measurementLocationText({ seriesDescription: 'Axial Lung', instance: '45' })).toBe(
      'series Axial Lung, image 45'
    );
    expect(measurementLocationText({ series: '3', seriesDescription: 'Axial Lung', instance: '45' })).toBe(
      'series 3, image 45'
    );
    expect(measurementLocationText({})).toBe('');
  });

  it('stores location with name, value and unit, and never puts a uid in it', () => {
    const text = formatMeasurement({
      name: 'RLL nodule',
      value: '23.4',
      unit: 'mm',
      sourceUid: 'viewer-uid-1',
      series: '3',
      instance: '45',
    });
    expect(JSON.parse(text!)).toMatchObject({
      name: 'RLL nodule',
      value: '23.4',
      unit: 'mm',
      location: 'series 3, image 45',
      sourceUid: 'viewer-uid-1',
    });
    expect(JSON.parse(text!).location).not.toContain('viewer-uid-1');
    expect(parseMeasurement(text!).location).toBe('series 3, image 45');
  });

  it('caps a fallback location at 80 characters', () => {
    const long = 'L' + 'o'.repeat(120);
    const line = measurementLocationText({ seriesDescription: long, instance: '45' });
    expect(Array.from(line)).toHaveLength(LOCATION_MAX);
    expect(line.startsWith('series L')).toBe(true);
    expect(line).not.toMatch(/uid|1\.2\.3/i);
  });

  it('does not split a surrogate pair when capping location', () => {
    const emoji = '😀';
    const line = capLocation(`${'x'.repeat(79)}${emoji}y`);
    expect(Array.from(line)).toHaveLength(LOCATION_MAX);
    expect(line.endsWith(emoji)).toBe(true);
  });

  it('does not write unlinked, even when it was set on the row', () => {
    const stored = JSON.parse(formatMeasurement({ name: 'RLL nodule', value: '23.4', unit: 'mm', sourceUid: 'm1', unlinked: true })!);
    expect(stored.unlinked).toBeUndefined();
    expect(stored.sourceUid).toBe('m1');
    expect(parseMeasurement(JSON.stringify({ name: 'RLL nodule', value: '23.4', unit: 'mm', sourceUid: 'm1', unlinked: true })).unlinked).toBe(true);
  });
});

describe('itemSourceLabel', () => {
  it('tags only the items the server prefilled from the study', () => {
    expect(itemSourceLabel({ source: 'Dicom' })).toBe('DICOM');
    expect(itemSourceLabel({ source: 'order' })).toBe('Order');
    expect(itemSourceLabel({ source: 'User' })).toBeNull();
    expect(itemSourceLabel({ source: 'Dictation' })).toBeNull();
    expect(itemSourceLabel({})).toBeNull();
    expect(itemSourceLabel(null)).toBeNull();
  });
});
