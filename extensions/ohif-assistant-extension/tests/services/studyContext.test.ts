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

// The extra general header values, read from the DICOM header only.
describe('studyContextFieldsOf, general header values', () => {
  it('reads weight, history, comments, diagnoses, region, view, laterality and protocol', () => {
    const fields = studyContextFieldsOf({
      PatientWeight: 70,
      AdmittingDiagnosesDescription: 'Fictional diagnosis',
      AdditionalPatientHistory: 'Fictional history',
      PatientComments: 'Fictional comment',
      AnatomicRegionSequence: [{ CodeValue: 'T-D3000', CodingSchemeDesignator: 'SRT', CodeMeaning: 'Chest' }],
      ViewPosition: 'PA',
      ImageLaterality: 'R',
      ProtocolName: 'Chest routine',
      OtherPatientIDs: 'SIM-OTHER-1',
      InstitutionName: 'Synthetic Hospital',
      ReferringPhysicianName: 'WHO^DR',
    });
    expect(fields).toEqual({
      patientWeight: '70',
      admittingDiagnoses: 'Fictional diagnosis',
      patientHistory: 'Fictional history',
      patientComments: 'Fictional comment',
      anatomicRegion: 'Chest',
      viewPosition: 'PA',
      laterality: 'R',
      protocolName: 'Chest routine',
    });
    expect(JSON.stringify(fields)).not.toMatch(/T-D3000|SIM-OTHER|Synthetic|WHO/);
  });

  it('prefers the series Laterality over ImageLaterality, and ignores an empty region sequence', () => {
    expect(studyContextFieldsOf({ Laterality: 'L', ImageLaterality: 'R', AnatomicRegionSequence: [] })).toEqual({ laterality: 'L' });
  });
});
