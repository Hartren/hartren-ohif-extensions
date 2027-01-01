import {
  buildDicomSrReportItems,
  detectOhifDicomSrDisplaySets,
  DICOM_SEG_SOP_CLASS_UID,
  parseDicomSrDataset,
  resolveDicomSrReferences,
} from '../../src/reporting/dicomSr';
import { candidateProvenanceLabel, candidateProvenanceTooltip, candidateViewportTarget } from '../../src/reporting/externalAi';

function codeItem(value: string, scheme: string, meaning: string) {
  return [{ CodeValue: value, CodingSchemeDesignator: scheme, CodeMeaning: meaning }];
}

// Distinct UIDs: (121232) "Source Series for Segmentation" is the source CT series, not the SEG series.
const CT_SERIES_UID = '1.2.826.0.1.3680043.8.498.200';
const SEG_SERIES_UID = '1.2.826.0.1.3680043.8.498.8001';
const SEG_SOP_UID = '1.2.826.0.1.3680043.8.498.9001';

function makeTid1500WithSegAndAlgorithm(overrides?: {
  omitGroupAlgorithm?: boolean;
  includeContributingEquipment?: boolean;
  includeTopLevelEquipment?: boolean;
  sourceSeriesUid?: string;
}) {
  const groupChildren: Record<string, unknown>[] = [
    {
      ValueType: 'TEXT',
      ConceptNameCodeSequence: codeItem('112039', 'DCM', 'Tracking Identifier'),
      TextValue: 'L1',
    },
    {
      ValueType: 'UIDREF',
      ConceptNameCodeSequence: codeItem('112040', 'DCM', 'Tracking Unique Identifier'),
      UID: '1.2.826.0.1.3680043.8.498.1001',
    },
    {
      ValueType: 'CODE',
      ConceptNameCodeSequence: codeItem('363698007', 'SCT', 'Finding Site'),
      ConceptCodeSequence: codeItem('39607008', 'SCT', 'Lung'),
    },
  ];

  if (!overrides?.omitGroupAlgorithm) {
    groupChildren.push(
      {
        ValueType: 'TEXT',
        ConceptNameCodeSequence: codeItem('111001', 'DCM', 'Algorithm Name'),
        TextValue: 'nnUNet-Lung',
      },
      {
        ValueType: 'TEXT',
        ConceptNameCodeSequence: codeItem('111003', 'DCM', 'Algorithm Version'),
        TextValue: '2.4.1',
      },
      {
        ValueType: 'TEXT',
        ConceptNameCodeSequence: codeItem('122405', 'DCM', 'Algorithm Manufacturer'),
        TextValue: 'OpenMed',
      }
    );
  }

  groupChildren.push(
    {
      ValueType: 'NUM',
      ConceptNameCodeSequence: codeItem('103339001', 'SCT', 'Long axis'),
      MeasuredValueSequence: [
        {
          NumericValue: '14.2',
          MeasurementUnitsCodeSequence: codeItem('mm', 'UCUM', 'mm'),
        },
      ],
    },
    {
      ValueType: 'IMAGE',
      ConceptNameCodeSequence: codeItem('121191', 'DCM', 'Referenced Segment'),
      ReferencedSOPSequence: [
        {
          ReferencedSOPClassUID: DICOM_SEG_SOP_CLASS_UID,
          ReferencedSOPInstanceUID: SEG_SOP_UID,
          ReferencedSegmentNumber: 4,
        },
      ],
    },
    {
      ValueType: 'UIDREF',
      ConceptNameCodeSequence: codeItem('121232', 'DCM', 'Source Series for Segmentation'),
      UID: overrides?.sourceSeriesUid ?? CT_SERIES_UID,
    }
  );

  return {
    SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.33',
    SOPInstanceUID: '1.2.826.0.1.3680043.8.498.7001',
    StudyInstanceUID: '1.2.826.0.1.3680043.8.498.100',
    SeriesInstanceUID: '1.2.826.0.1.3680043.8.498.7000',
    Modality: 'SR',
    ContentTemplateSequence: [{ TemplateIdentifier: '1500' }],
    ...(overrides?.includeContributingEquipment
      ? {
          ContributingEquipmentSequence: [
            {
              Manufacturer: 'ContribOrg',
              ManufacturerModelName: 'ContribModel',
              SoftwareVersions: '3.1.0; extra-build',
            },
          ],
        }
      : {}),
    ...(overrides?.includeTopLevelEquipment
      ? {
          Manufacturer: 'TopOrg',
          ManufacturerModelName: 'TopModel',
          SoftwareVersions: '1.0.2; top-build',
        }
      : {}),
    ContentSequence: [
      {
        ValueType: 'CONTAINER',
        ConceptNameCodeSequence: codeItem('126010', 'DCM', 'Imaging Measurements'),
        ContentSequence: [
          {
            ValueType: 'CONTAINER',
            ConceptNameCodeSequence: codeItem('125007', 'DCM', 'Measurement Group'),
            ContentSequence: groupChildren,
          },
        ],
      },
    ],
  };
}

describe('DICOM SR TID 1500 provenance and click-to-slice reference resolution', () => {
  it('extracts Algorithm Name (111001) and Algorithm Version (111003) and labels From DICOM SR candidates', () => {
    const parsed = parseDicomSrDataset(makeTid1500WithSegAndAlgorithm());
    expect(parsed.modelName).toBe('nnUNet-Lung');
    expect(parsed.modelVersion).toBe('2.4.1');
    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0].modelName).toBe('nnUNet-Lung');
    expect(parsed.measurements[0].modelVersion).toBe('2.4.1');
    expect(parsed.measurements[0].segSopUid).toBe('1.2.826.0.1.3680043.8.498.9001');
    expect(parsed.measurements[0].segmentNumber).toBe(4);

    const items = buildDicomSrReportItems(parsed);
    expect(items).toHaveLength(1);
    expect(items[0].source).toBe('DicomSr');
    expect(items[0].review).toEqual({ state: 'pending' });
    expect(items[0].provenance).toEqual({
      modelName: 'nnUNet-Lung',
      modelVersion: '2.4.1',
      producer: 'OpenMed',
      source: 'DicomSr',
    });

    const badge = candidateProvenanceLabel({
      itemID: 'sr-1',
      itemType: items[0].itemType,
      itemText: items[0].itemText,
      source: items[0].source,
      provenance: items[0].provenance,
      review: items[0].review,
    });
    expect(badge).toBe('From DICOM SR');
    expect(candidateProvenanceTooltip({ itemID: 'i1', itemType: items[0].itemType, itemText: items[0].itemText, source: items[0].source, provenance: items[0].provenance, review: items[0].review })).toBe('From DICOM SR · nnUNet-Lung 2.4.1');
  });

  it('falls back to ContributingEquipmentSequence and then ManufacturerModelName/SoftwareVersions', () => {
    const fromContrib = parseDicomSrDataset(
      makeTid1500WithSegAndAlgorithm({
        omitGroupAlgorithm: true,
        includeContributingEquipment: true,
        includeTopLevelEquipment: true,
      })
    );
    expect(fromContrib.modelName).toBe('ContribModel');
    expect(fromContrib.modelVersion).toBe('3.1.0');

    const fromTop = parseDicomSrDataset(
      makeTid1500WithSegAndAlgorithm({
        omitGroupAlgorithm: true,
        includeTopLevelEquipment: true,
      })
    );
    expect(fromTop.modelName).toBe('TopModel');
    expect(fromTop.modelVersion).toBe('1.0.2');
  });

  it('resolves SR Referenced Segment through SEG PerFrameFunctionalGroupsSequence to the middle CT slice', () => {
    const parsed = parseDicomSrDataset(makeTid1500WithSegAndAlgorithm());

    const ctDisplaySet = {
      displaySetInstanceUID: 'ds-ct',
      Modality: 'CT',
      StudyInstanceUID: '1.2.826.0.1.3680043.8.498.100',
      SeriesInstanceUID: CT_SERIES_UID,
      instances: [
        { SOPInstanceUID: '1.2.826.0.1.3680043.8.498.201' },
        { SOPInstanceUID: '1.2.826.0.1.3680043.8.498.202' },
        { SOPInstanceUID: '1.2.826.0.1.3680043.8.498.203' },
      ],
    };

    const segDisplaySet = {
      displaySetInstanceUID: 'ds-seg',
      Modality: 'SEG',
      SOPClassUID: DICOM_SEG_SOP_CLASS_UID,
      StudyInstanceUID: '1.2.826.0.1.3680043.8.498.100',
      SeriesInstanceUID: SEG_SERIES_UID,
      instance: {
        SOPClassUID: DICOM_SEG_SOP_CLASS_UID,
        SOPInstanceUID: SEG_SOP_UID,
        SeriesInstanceUID: SEG_SERIES_UID,
        PerFrameFunctionalGroupsSequence: [
          {
            SegmentIdentificationSequence: [{ ReferencedSegmentNumber: 1 }],
            DerivationImageSequence: [
              { SourceImageSequence: [{ ReferencedSOPInstanceUID: '1.2.826.0.1.3680043.8.498.201' }] },
            ],
          },
          {
            SegmentIdentificationSequence: [{ ReferencedSegmentNumber: 4 }],
            DerivationImageSequence: [
              { SourceImageSequence: [{ ReferencedSOPInstanceUID: '1.2.826.0.1.3680043.8.498.201' }] },
            ],
          },
          {
            SegmentIdentificationSequence: [{ ReferencedSegmentNumber: 4 }],
            DerivationImageSequence: [
              { SourceImageSequence: [{ ReferencedSOPInstanceUID: '1.2.826.0.1.3680043.8.498.202' }] },
            ],
          },
          {
            SegmentIdentificationSequence: [{ ReferencedSegmentNumber: 4 }],
            DerivationImageSequence: [
              { SourceImageSequence: [{ ReferencedSOPInstanceUID: '1.2.826.0.1.3680043.8.498.203' }] },
            ],
          },
        ],
      },
    };

    // 121232 is the source CT series; the SEG series is not known until the SEG display set is matched.
    expect(parsed.measurements[0].seriesUid).toBe(CT_SERIES_UID);
    expect(parsed.measurements[0].segSeriesUid).toBeUndefined();

    const resolved = resolveDicomSrReferences(parsed, [ctDisplaySet, segDisplaySet]);
    expect(resolved.measurements[0].seriesUid).toBe(CT_SERIES_UID);
    expect(resolved.measurements[0].sopUid).toBe('1.2.826.0.1.3680043.8.498.202');

    const [candidate] = buildDicomSrReportItems(resolved);
    expect(candidate.image).toEqual({
      studyInstanceUid: '1.2.826.0.1.3680043.8.498.100',
      seriesInstanceUid: CT_SERIES_UID,
      sopInstanceUid: '1.2.826.0.1.3680043.8.498.202',
    });
    expect(candidate.image?.seriesInstanceUid).toBe(CT_SERIES_UID);
    expect(candidate.geometry).toEqual({
      kind: 'seg',
      seriesInstanceUid: SEG_SERIES_UID,
      sopInstanceUid: '1.2.826.0.1.3680043.8.498.9001',
      segmentNumber: 4,
    });

    const target = candidateViewportTarget({
      itemID: 'sr-1',
      itemType: candidate.itemType,
      itemText: candidate.itemText,
      source: candidate.source,
      image: candidate.image,
      geometry: candidate.geometry,
    });
    expect(target?.image?.seriesInstanceUid).toBe(CT_SERIES_UID);
    expect((target?.geometry as { seriesInstanceUid?: string } | undefined)?.seriesInstanceUid).toBe(SEG_SERIES_UID);
    expect(target?.image?.sopInstanceUid).toBe('1.2.826.0.1.3680043.8.498.202');
    expect(target?.geometry).toEqual(candidate.geometry);
  });

  it('classifies current TID 1500 SR and prior TID 2000 SR across two open studies', () => {
    const currentSr = makeTid1500WithSegAndAlgorithm();
    const priorSr = {
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.11',
      SOPInstanceUID: '1.2.826.0.1.3680043.8.498.7999',
      StudyInstanceUID: '1.2.826.0.1.3680043.8.498.50',
      SeriesInstanceUID: '1.2.826.0.1.3680043.8.498.5999',
      Modality: 'SR',
      ContentTemplateSequence: [{ TemplateIdentifier: '2000' }],
      ConceptNameCodeSequence: codeItem('18748-4', 'LN', 'Diagnostic Imaging Report'),
      ContentSequence: [
        {
          ValueType: 'TEXT',
          ConceptNameCodeSequence: codeItem('121071', 'DCM', 'Finding'),
          TextValue: 'Prior right upper lobe nodule measuring 11 mm.',
        },
      ],
    };

    const servicesManager = {
      services: {
        displaySetService: {
          getActiveDisplaySets: () => [
            { displaySetInstanceUID: 'ds-sr-current', Modality: 'SR', instance: currentSr },
            { displaySetInstanceUID: 'ds-sr-prior', Modality: 'SR', instance: priorSr },
          ],
        },
      },
    };

    const detected = detectOhifDicomSrDisplaySets(servicesManager, '1.2.826.0.1.3680043.8.498.100');
    expect(detected).toHaveLength(2);
    expect(detected[0].relation).toBe('current');
    expect(detected[0].template).toBe('TID1500');
    expect(detected[1].relation).toBe('prior');
    expect(detected[1].template).toBe('TID2000');
    expect(detected[1].parsed.priorText).toContain('Prior right upper lobe nodule measuring 11 mm.');
  });

  it('keeps 121232 as the source CT series fallback and takes the SEG series from the matched SEG display set', () => {
    // A standards-compliant SR whose 121232 names a CT series that differs from the SEG series.
    const parsed = parseDicomSrDataset(makeTid1500WithSegAndAlgorithm({ sourceSeriesUid: CT_SERIES_UID }));
    const segDisplaySet = {
      displaySetInstanceUID: 'ds-seg',
      Modality: 'SEG',
      SOPClassUID: DICOM_SEG_SOP_CLASS_UID,
      SeriesInstanceUID: SEG_SERIES_UID,
      instance: {
        SOPClassUID: DICOM_SEG_SOP_CLASS_UID,
        SOPInstanceUID: SEG_SOP_UID,
        SeriesInstanceUID: SEG_SERIES_UID,
        SharedFunctionalGroupsSequence: [
          {
            DerivationImageSequence: [
              { SourceImageSequence: [{ ReferencedSOPInstanceUID: '1.2.826.0.1.3680043.8.498.202' }] },
            ],
          },
        ],
        PerFrameFunctionalGroupsSequence: [
          { SegmentIdentificationSequence: [{ ReferencedSegmentNumber: 4 }] },
          { SegmentIdentificationSequence: [{ ReferencedSegmentNumber: 4 }] },
        ],
      },
    };

    // The CT series is not loaded, so the referenced SOP cannot be mapped: 121232 is the image fallback.
    const resolved = resolveDicomSrReferences(parsed, [segDisplaySet]);
    const [candidate] = buildDicomSrReportItems(resolved);
    expect(candidate.image?.seriesInstanceUid).toBe(CT_SERIES_UID);
    expect(candidate.image?.sopInstanceUid).toBe('1.2.826.0.1.3680043.8.498.202');
    expect(candidate.geometry?.seriesInstanceUid).toBe(SEG_SERIES_UID);
    expect(candidate.geometry?.seriesInstanceUid).not.toBe(CT_SERIES_UID);
  });

  it('resolves SEG derivation stored only in SharedFunctionalGroupsSequence with no per-frame groups', () => {
    const parsed = parseDicomSrDataset(makeTid1500WithSegAndAlgorithm());
    const ctDisplaySet = {
      Modality: 'CT',
      SeriesInstanceUID: CT_SERIES_UID,
      instances: [{ SOPInstanceUID: '1.2.826.0.1.3680043.8.498.203' }],
    };
    const segDisplaySet = {
      Modality: 'SEG',
      SOPClassUID: DICOM_SEG_SOP_CLASS_UID,
      SeriesInstanceUID: SEG_SERIES_UID,
      instance: {
        SOPClassUID: DICOM_SEG_SOP_CLASS_UID,
        SOPInstanceUID: SEG_SOP_UID,
        SeriesInstanceUID: SEG_SERIES_UID,
        SharedFunctionalGroupsSequence: [
          {
            DerivationImageSequence: [
              { SourceImageSequence: [{ ReferencedSOPInstanceUID: '1.2.826.0.1.3680043.8.498.203' }] },
            ],
          },
        ],
      },
    };
    const resolved = resolveDicomSrReferences(parsed, [ctDisplaySet, segDisplaySet]);
    expect(resolved.measurements[0].sopUid).toBe('1.2.826.0.1.3680043.8.498.203');
    expect(resolved.measurements[0].seriesUid).toBe(CT_SERIES_UID);
    expect(resolved.measurements[0].segSeriesUid).toBe(SEG_SERIES_UID);
  });
});
