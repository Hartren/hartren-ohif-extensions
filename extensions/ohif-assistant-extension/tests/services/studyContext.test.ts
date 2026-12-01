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
        ModalitiesInStudy: ['CT', 'SR'],
        StudyDescription: 'X'.repeat(300),
        RequestedProcedureDescription: 'Chest pain',
      },
      ['A', 'A', '', null, 'B', 'C', 'D', 'E', 'F', 'G']
    );
    expect(fields).toEqual({
      patientAge: '054Y',
      patientSex: 'F',
      modality: 'CT\\SR',
      studyDescription: 'X'.repeat(120),
      indication: 'Chest pain',
      seriesDescriptions: ['A', 'B', 'C', 'D', 'E', 'F'],
    });
    expect(JSON.stringify(fields)).not.toMatch(/DOE|MRN/);
  });

  it('is null when nothing usable is there', () => {
    expect(studyContextFieldsOf(null)).toBeNull();
    expect(studyContextFieldsOf({ PatientName: 'DOE^JANE', PatientAge: '   ' }, [''])).toBeNull();
  });
});
