import {
  extractImageModalities,
  imageStudyContextFromDisplaySets,
  isExcludedStudyDisplaySet,
  studyContextFieldsOf,
} from '../src/services/OHIFAssistantService/studyContext';

describe('studyContext image-only filtering', () => {
  test('extractImageModalities drops non-image modalities and keeps unique image modalities', () => {
    expect(extractImageModalities('PT\\CT\\SR\\SEG\\KO')).toEqual(['PT', 'CT']);
    expect(extractImageModalities(['CT', 'PR', 'RTSTRUCT', 'MR', 'DOC', 'OT', 'REG'])).toEqual(['CT', 'MR']);
    expect(extractImageModalities('SR')).toEqual([]);
  });

  test('imageStudyContextFromDisplaySets excludes non-image and synthetic KO display sets', () => {
    const displaySets = [
      {
        StudyInstanceUID: '1.2.3',
        Modality: 'SR',
        SeriesDescription: 'Structured Report',
        instances: [{ Modality: 'SR', StudyDescription: 'NPETSB' }],
      },
      {
        StudyInstanceUID: '1.2.3',
        Modality: 'SEG',
        SeriesDescription: 'Organ segmentation',
        instances: [{ Modality: 'SEG' }],
      },
      {
        StudyInstanceUID: '1.2.3',
        Modality: 'KO',
        SeriesDescription: 'Key images',
        instances: [{ Modality: 'KO' }],
      },
      {
        StudyInstanceUID: '1.2.3',
        Modality: 'CT',
        SeriesDescription: 'CT ATTEN COR KO 1',
        instances: [{ Modality: 'CT', SeriesDescription: 'CT ATTEN COR KO 1' }],
      },
      {
        StudyInstanceUID: '1.2.3',
        Modality: 'PT',
        SeriesDescription: 'PET AC 3D BODY',
        instances: [{ Modality: 'PT', StudyDescription: 'NPETSB', BodyPartExamined: 'CHEST' }],
      },
      {
        StudyInstanceUID: '1.2.3',
        Modality: 'CT',
        SeriesDescription: 'CT ATTEN COR',
        instances: [{ Modality: 'CT', StudyDescription: 'NPETSB', BodyPartExamined: 'CHEST' }],
      },
    ];

    expect(isExcludedStudyDisplaySet(displaySets[0])).toBe(true);
    expect(isExcludedStudyDisplaySet(displaySets[1])).toBe(true);
    expect(isExcludedStudyDisplaySet(displaySets[2])).toBe(true);
    expect(isExcludedStudyDisplaySet(displaySets[3])).toBe(true);
    expect(isExcludedStudyDisplaySet(displaySets[4])).toBe(false);
    expect(isExcludedStudyDisplaySet(displaySets[5])).toBe(false);

    const summary = imageStudyContextFromDisplaySets(displaySets);
    expect(summary.imageModalities).toEqual(['PT', 'CT']);
    expect(summary.imageSeriesDescriptions).toEqual(['PET AC 3D BODY', 'CT ATTEN COR']);

    const fields = studyContextFieldsOf(
      summary.primaryInstance,
      summary.imageSeriesDescriptions,
      summary.imageModalities,
    );
    expect(fields?.modality).toBe('PT\\CT');
    expect(fields?.seriesDescriptions).toEqual(['PET AC 3D BODY', 'CT ATTEN COR']);
    expect(fields?.bodyPart).toBe('CHEST');
  });
  test('sends typed image-only series with each series modality and description', () => {
    const summary = imageStudyContextFromDisplaySets([
      { Modality: 'SR', SeriesDescription: 'Structured report' },
      { Modality: 'PT', SeriesDescription: 'PET AC 3D BODY' },
      { instances: [{ Modality: 'CT', SeriesDescription: 'CT ATTEN COR' }] },
      { Modality: 'SEG', SeriesDescription: 'Segmentation' },
      { Modality: 'PT', SeriesDescription: 'PET AC 3D BODY' },
      { Modality: 'PT\\CT', SeriesDescription: 'Fused' },
      { Modality: 'CT' },
    ]);
    const expected = [
      { modality: 'PT', description: 'PET AC 3D BODY' },
      { modality: 'CT', description: 'CT ATTEN COR' },
      { modality: 'PT\\CT', description: 'Fused' },
    ];
    expect(summary.imageSeries).toEqual(expected);
    expect(studyContextFieldsOf(summary.primaryInstance, summary.imageSeriesDescriptions, summary.imageModalities, summary.imageSeries)?.series)
      .toEqual(expected);
    expect(studyContextFieldsOf(null, [], [], [
      { modality: 'SR', description: 'Structured report' },
      { modality: 'MR', description: '  T1 axial  ' },
    ])).toEqual({ series: [{ modality: 'MR', description: 'T1 axial' }] });
  });
});
