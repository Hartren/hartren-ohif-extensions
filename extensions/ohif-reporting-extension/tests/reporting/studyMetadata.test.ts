import { getActiveStudyMetadata, studyLineOf } from '../../src/reporting/studyMetadata';

function services(overrides: { grid?: any; displaySet?: any } = {}) {
  const instance = { PatientID: 'P-001' };
  return {
    services: {
      viewportGridService: {
        getState: () => ({
          activeViewportId: 'vp1',
          viewports: new Map([['vp1', { displaySetInstanceUIDs: ['ds1'] }]]),
          ...overrides.grid,
        }),
      },
      displaySetService: {
        getDisplaySetByUID: (uid: string) => (uid === 'ds1' ? { StudyInstanceUID: '1.2.3', instances: [instance], ...overrides.displaySet } : undefined),
      },
    },
  };
}

describe('getActiveStudyMetadata (P16)', () => {
  it('returns the study UID and one instance of the active viewport', () => {
    expect(getActiveStudyMetadata(services())).toEqual({ studyInstanceUID: '1.2.3', instance: { PatientID: 'P-001' } });
  });

  it('works with the capitalised service name OHIF also registers', () => {
    const manager = services();
    const { displaySetService, ...rest } = manager.services as any;
    expect(getActiveStudyMetadata({ services: { ...rest, DisplaySetService: displaySetService } })).toMatchObject({ studyInstanceUID: '1.2.3' });
  });

  it.each([
    ['no services at all', undefined],
    ['no viewport grid service', { services: { displaySetService: {} } }],
    ['no display set service', { services: { viewportGridService: {} } }],
  ])('returns null with %s', (_label, manager) => {
    expect(getActiveStudyMetadata(manager)).toBeNull();
  });

  it('returns null when no viewport is active or it shows nothing', () => {
    expect(getActiveStudyMetadata(services({ grid: { activeViewportId: null } }))).toBeNull();
    expect(getActiveStudyMetadata(services({ grid: { activeViewportId: 'other' } }))).toBeNull();
    expect(getActiveStudyMetadata(services({ grid: { viewports: new Map([['vp1', { displaySetInstanceUIDs: [] }]]) } }))).toBeNull();
  });

  it('returns null when the display set has no instance or no study UID', () => {
    expect(getActiveStudyMetadata(services({ displaySet: { instances: [] } }))).toBeNull();
    expect(getActiveStudyMetadata(services({ displaySet: { StudyInstanceUID: undefined } }))).toBeNull();
  });

  it('never throws', () => {
    const broken = { services: { viewportGridService: { getState: () => { throw new Error('x'); } }, displaySetService: {} } };
    expect(getActiveStudyMetadata(broken)).toBeNull();
  });
});

// The line at the top of the letter and under the title of the column. See
// docs/patient-and-study-information.md: patient name, patient ID and the STUDY date (not the birth date).
describe('studyLineOf', () => {
  it('is the patient name, the patient ID and the study date, in that order', () => {
    expect(studyLineOf({ PatientName: 'DOE^JANE^^', PatientID: ' P-001 ', StudyDate: '20260302' })).toBe(
      'DOE, JANE · P-001 · 2026-03-02'
    );
  });

  it('reads a name given as an object, and joins every part of a name with a comma', () => {
    expect(studyLineOf({ PatientName: { Alphabetic: 'DOE^JANE' }, PatientID: 'P-001', StudyDate: '20260302' })).toBe(
      'DOE, JANE · P-001 · 2026-03-02'
    );
    expect(studyLineOf({ PatientName: 'DOE^JANE^M', PatientID: 'P-001', StudyDate: '20260302' })).toBe(
      'DOE, JANE, M · P-001 · 2026-03-02'
    );
  });

  it('shows the study date, not the date of birth', () => {
    const line = studyLineOf({ PatientName: 'DOE^JANE', PatientID: 'P-001', StudyDate: '19960131', PatientBirthDate: '19700101' });
    expect(line).toBe('DOE, JANE · P-001 · 1996-01-31');
    expect(line).not.toContain('1970');
  });

  it('shows a study date that is not YYYYMMDD as it is stored', () => {
    expect(studyLineOf({ PatientID: 'P-001', StudyDate: '1996.01.31' })).toBe('P-001 · 1996.01.31');
  });

  it('leaves out what the study does not carry, and is empty when it carries none of it', () => {
    expect(studyLineOf({ PatientID: 'P-001', StudyDate: '20260302' })).toBe('P-001 · 2026-03-02');
    expect(studyLineOf({ PatientName: 'DOE^JANE' })).toBe('DOE, JANE');
    expect(studyLineOf({})).toBe('');
    expect(studyLineOf(undefined)).toBe('');
    expect(studyLineOf(null)).toBe('');
  });
});
