import { sessionNameOf } from '../../src/utils/sessionName';

describe('sessionNameOf', () => {
  it('is patient, study description and study date', () => {
    expect(sessionNameOf({ PatientName: 'DOE^JANE^^', StudyDescription: 'CT  CHEST\tW CONTRAST', StudyDate: '20260302' })).toBe(
      'DOE, JANE · CT CHEST W CONTRAST · 2026-03-02'
    );
  });

  it('reads a DICOM JSON person name', () => {
    expect(sessionNameOf({ PatientName: [{ Alphabetic: 'DOE^JOHN' }] })).toBe('DOE, JOHN');
    expect(sessionNameOf({ PatientName: { Alphabetic: 'ROE^ANN' }, StudyDate: '2026-01-05' })).toBe('ROE, ANN · 2026-01-05');
  });

  it('leaves out what the study does not carry, and is empty when it carries nothing', () => {
    expect(sessionNameOf({ StudyDescription: 'MR BRAIN' })).toBe('MR BRAIN');
    expect(sessionNameOf({})).toBe('');
    expect(sessionNameOf(null)).toBe('');
  });

  it('is never longer than 120 characters', () => {
    const name = sessionNameOf({ PatientName: 'A^B', StudyDescription: 'X'.repeat(300) });
    expect(name.length).toBeLessThanOrEqual(120);
    expect(name.endsWith('…')).toBe(true);
  });
});
