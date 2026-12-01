import { formatNow, readPath, readUserPath, resolvePlaceholders } from '../../../src/reporting/template/placeholders';

const study = {
  PatientID: 'P-001',
  PatientName: { Alphabetic: 'DOE^JANE' },
  StudyDate: '20261012',
  Referring: [{ Name: 'Dr A' }, { Phone: '123' }],
};

const sources = {
  getDicomValue: (path: string) => readPath(study, path),
  getUserValue: (path: string) => readUserPath({ Radiologist: { Name: 'Dr Rad', Id: 7 }, Empty: '' }, path),
  now: () => new Date(2026, 9, 12, 8, 5, 9),
};

describe('resolvePlaceholders (P16)', () => {
  it('resolves {{D:...}} from the study, case-insensitively', () => {
    expect(resolvePlaceholders('ID {{D:PatientID}} / {{d:PatientName.Alphabetic}}', sources)).toBe('ID P-001 / DOE^JANE');
  });

  it('resolves {{U:...}} from the user data', () => {
    expect(resolvePlaceholders('By {{U:Radiologist.Name}} #{{u:Radiologist.Id}}', sources)).toBe('By Dr Rad #7');
  });

  it('resolves {{DateTime.Now}} to YYYY-MM-DD HH:mm:ss', () => {
    expect(resolvePlaceholders('{{DateTime.Now}}', sources)).toBe('2026-10-12 08:05:09');
    expect(formatNow(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02 03:04:05');
  });

  it('leaves unresolved placeholders exactly as written', () => {
    expect(resolvePlaceholders('{{D:Nothing}} {{U:Missing.Path}} {{U:Empty}} {{Unknown}}', sources)).toBe(
      '{{D:Nothing}} {{U:Missing.Path}} {{U:Empty}} {{Unknown}}'
    );
  });

  it('leaves everything alone without sources', () => {
    expect(resolvePlaceholders('{{D:PatientID}}', {})).toBe('{{D:PatientID}}');
  });

  it('escapes HTML in resolved values', () => {
    const evil = { ...sources, getDicomValue: () => '<img src=x onerror=alert(1)>' };
    const out = resolvePlaceholders('{{D:PatientID}}', evil);
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('does not treat $ patterns in values as replacement syntax', () => {
    const dollars = { ...sources, getDicomValue: () => "$& $1 $'" };
    expect(resolvePlaceholders('[{{D:PatientID}}]', dollars)).toBe("[$&amp; $1 $&#39;]");
  });
});

describe('readPath', () => {
  it('walks arrays by finding the first item with the key', () => {
    expect(readPath(study, 'Referring.Phone')).toBe('123');
  });
  it('returns an empty string for missing paths and objects', () => {
    expect(readPath(study, 'Nope.Deeper')).toBe('');
    expect(readPath(study, 'PatientName')).toBe('');
    expect(readPath(null, 'PatientID')).toBeUndefined();
  });
});
