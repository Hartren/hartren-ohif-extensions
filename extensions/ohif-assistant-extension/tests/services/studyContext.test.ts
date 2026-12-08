import { studyContextFieldsOf } from '../../src/services/OHIFAssistantService/studyContext';

// Only whitelisted clinical header values leave the viewer.
describe('studyContextFieldsOf', () => {
  it('reads only the whitelisted fields, trimmed and capped', () => {
    const fields = studyContextFieldsOf(
      {
        PatientName: 'DOE^JANE',
        PatientID: 'MRN-1',
        PatientAge: ' 054Y ',
        PatientSex: 'F',
        PatientBirthDate: ' 19700101 ',
        StudyDate: '20261201',
        AccessionNumber: 'ACC-9',
        ModalitiesInStudy: ['CT', 'SR'],
        StudyDescription: 'X'.repeat(300),
        RequestedProcedureDescription: 'Chest pain',
      },
      ['A', 'A', '', null, 'B', 'C', 'D', 'E', 'F', 'G']
    );
    expect(fields).toEqual({
      patientAge: '054Y',
      patientSex: 'F',
      patientBirthDate: '19700101',
      studyDate: '20261201',
      modality: 'CT\\SR',
      studyDescription: 'X'.repeat(120),
      indication: 'Chest pain',
      seriesDescriptions: ['A', 'B', 'C', 'D', 'E', 'F'],
    });
    expect(JSON.stringify(fields)).not.toMatch(/DOE|MRN|ACC-9/);
  });

  it('is null when nothing usable is there', () => {
    expect(studyContextFieldsOf(null)).toBeNull();
    expect(studyContextFieldsOf({ PatientName: 'DOE^JANE', PatientAge: '   ' }, [''])).toBeNull();
  });
});

// The confirmed order's exam reason is the indication the Assistant reads.
describe('withOrderIndication', () => {
  const { withOrderIndication } = jest.requireActual('../../src/services/OHIFAssistantService/studyContext');

  it('replaces the DICOM indication with the order exam reason, cleaned and capped', () => {
    const fields = { modality: 'CT', indication: 'DICOM reason' };
    expect(withOrderIndication(fields, ' Fictional\ncough  evaluation ')).toEqual({ modality: 'CT', indication: 'Fictional cough evaluation' });
    expect(withOrderIndication(null, 'x'.repeat(500))?.indication).toHaveLength(120);
  });

  it('keeps the DICOM indication when there is no exam reason', () => {
    const fields = { modality: 'CT', indication: 'DICOM reason' };
    expect(withOrderIndication(fields, null)).toBe(fields);
    expect(withOrderIndication(fields, '   ')).toBe(fields);
    expect(withOrderIndication(null, null)).toBeNull();
  });
});
