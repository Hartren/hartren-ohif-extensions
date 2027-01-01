import {
  DICOM_SR_BADGE_LABEL,
  DICOM_SR_SOURCE,
  DicomSrError,
  buildDicomSrReportItems,
  detectOhifDicomSrDisplaySets,
  filterNewDicomSrItems,
  isDicomSrItem,
  parseDicomSrBuffer,
  parseDicomSrDataset,
} from '../../src/reporting/dicomSr';
import { itemSourceLabel } from '../../src/reporting/itemGroups';
import { PRIOR_ACCEPT, priorReportKind, readPriorReportText } from '../../src/reporting/priorReport';

// ---- Synthetic binary DICOM Part 10 encoder (fictional test fixtures only) ----

const encodeUtf8 = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function u16le(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function padEven(bytes: Uint8Array, padByte = 0x20): Uint8Array {
  if (bytes.length % 2 === 0) return bytes;
  return concatBytes([bytes, new Uint8Array([padByte])]);
}

function strElem(group: number, elem: number, vr: string, text: string): Uint8Array {
  const padded = padEven(encodeUtf8(text), vr === 'UI' ? 0x00 : 0x20);
  const longVrs = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UN', 'UR', 'UT']);
  if (longVrs.has(vr)) {
    return concatBytes([u16le(group), u16le(elem), encodeUtf8(vr), u16le(0), u32le(padded.length), padded]);
  }
  return concatBytes([u16le(group), u16le(elem), encodeUtf8(vr), u16le(padded.length), padded]);
}

function seqElem(group: number, elem: number, items: Uint8Array[]): Uint8Array {
  const body = concatBytes(items.map(itemBytes => concatBytes([u16le(0xfffe), u16le(0xe000), u32le(itemBytes.length), itemBytes])));
  return concatBytes([u16le(group), u16le(elem), encodeUtf8('SQ'), u16le(0), u32le(body.length), body]);
}

function codeItem(value: string, scheme: string, meaning: string): Uint8Array {
  return concatBytes([
    strElem(0x0008, 0x0100, 'SH', value),
    strElem(0x0008, 0x0102, 'SH', scheme),
    strElem(0x0008, 0x0104, 'LO', meaning),
  ]);
}

function wrapPart10(bodyBytes: Uint8Array): Uint8Array {
  return concatBytes([
    new Uint8Array(128),
    encodeUtf8('DICM'),
    strElem(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1'),
    bodyBytes,
  ]);
}

function buildSyntheticTid1500Dcm(): Uint8Array {
  const numNode = concatBytes([
    strElem(0x0040, 0xa040, 'CS', 'NUM'),
    seqElem(0x0040, 0xa043, [codeItem('410668003', 'SCT', 'Diameter')]),
    seqElem(0x0040, 0xa300, [
      concatBytes([
        strElem(0x0040, 0xa30a, 'DS', '9.5'),
        seqElem(0x0040, 0x08ea, [codeItem('mm', 'UCUM', 'millimeter')]),
      ]),
    ]),
    seqElem(0x0040, 0xa730, [
      concatBytes([
        strElem(0x0040, 0xa040, 'CS', 'IMAGE'),
        seqElem(0x0008, 0x1199, [
          concatBytes([
            strElem(0x0008, 0x1155, 'UI', '1.2.826.0.1.3680043.8.498.500.1.18'),
            strElem(0x0008, 0x1160, 'IS', '18'),
          ]),
        ]),
      ]),
    ]),
  ]);

  const measGroup = concatBytes([
    strElem(0x0040, 0xa040, 'CS', 'CONTAINER'),
    seqElem(0x0040, 0xa043, [codeItem('125007', 'DCM', 'Measurement Group')]),
    seqElem(0x0040, 0xa730, [
      concatBytes([
        strElem(0x0040, 0xa040, 'CS', 'TEXT'),
        seqElem(0x0040, 0xa043, [codeItem('112039', 'DCM', 'Tracking Identifier')]),
        strElem(0x0040, 0xa160, 'UT', 'Synthetic-Lesion-A'),
      ]),
      concatBytes([
        strElem(0x0040, 0xa040, 'CS', 'CODE'),
        seqElem(0x0040, 0xa043, [codeItem('363698007', 'SCT', 'Finding Site')]),
        seqElem(0x0040, 0xa168, [codeItem('10200004', 'SCT', 'Liver')]),
      ]),
      numNode,
    ]),
  ]);

  const body = concatBytes([
    strElem(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.88.33'),
    strElem(0x0008, 0x0018, 'UI', '1.2.826.0.1.3680043.8.498.500.99.1'),
    strElem(0x0008, 0x0020, 'DA', '20261118'),
    strElem(0x0008, 0x0060, 'CS', 'SR'),
    strElem(0x0020, 0x000d, 'UI', '1.2.826.0.1.3680043.8.498.500'),
    seqElem(0x0040, 0xa504, [strElem(0x0040, 0xdb00, 'CS', '1500')]),
    seqElem(0x0040, 0xa730, [
      concatBytes([
        strElem(0x0040, 0xa040, 'CS', 'CONTAINER'),
        seqElem(0x0040, 0xa043, [codeItem('126010', 'DCM', 'Imaging Measurements')]),
        seqElem(0x0040, 0xa730, [measGroup]),
      ]),
    ]),
  ]);

  return wrapPart10(body);
}

describe('DICOM SR import (TID 1500 & TID 2000)', () => {
  it('parses a synthetic binary TID 1500 .dcm into candidate Report Data items', () => {
    const parsed = parseDicomSrBuffer(buildSyntheticTid1500Dcm());
    expect(parsed.template).toBe('TID1500');
    expect(parsed.studyDate).toBe('2026-11-18');
    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0]).toMatchObject({
      value: '9.5',
      unit: 'mm',
      trackingId: 'Synthetic-Lesion-A',
      sopUid: '1.2.826.0.1.3680043.8.498.500.1.18',
      frame: 18,
    });

    const candidates = buildDicomSrReportItems(parsed);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].source).toBe(DICOM_SR_SOURCE);
    expect(isDicomSrItem(candidates[0])).toBe(true);
    expect(itemSourceLabel(candidates[0])).toBe(DICOM_SR_BADGE_LABEL);

    // Deduplication prevents silently duplicating or overwriting existing items
    expect(filterNewDicomSrItems(candidates, candidates)).toHaveLength(0);
  });

  it('auto-detects current-study TID 1500 and linked-prior TID 2000 SRs from OHIF displaySetService', () => {
    const currentStudyUid = '1.2.826.0.1.3680043.8.498.1000';
    const priorStudyUid = '1.2.826.0.1.3680043.8.498.0900';

    const servicesManager = {
      services: {
        displaySetService: {
          getActiveDisplaySets: () => [
            {
              displaySetInstanceUID: 'ds-ct-1',
              Modality: 'CT',
              StudyInstanceUID: currentStudyUid,
              instance: { Modality: 'CT', SOPClassUID: '1.2.840.10008.5.1.4.1.1.2' },
            },
            {
              displaySetInstanceUID: 'ds-sr-current',
              Modality: 'SR',
              StudyInstanceUID: currentStudyUid,
              instance: {
                SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.33',
                SOPInstanceUID: '1.2.826.0.1.3680043.8.498.1000.99.1',
                Modality: 'SR',
                StudyInstanceUID: currentStudyUid,
                StudyDate: '20261215',
                ContentTemplateSequence: [{ TemplateIdentifier: '1500' }],
                ContentSequence: [
                  {
                    ValueType: 'CONTAINER',
                    ConceptNameCodeSequence: [{ CodeValue: '125007', CodeMeaning: 'Measurement Group' }],
                    ContentSequence: [
                      {
                        ValueType: 'NUM',
                        ConceptNameCodeSequence: [{ CodeValue: '410668003', CodeMeaning: 'Diameter' }],
                        MeasuredValueSequence: [
                          {
                            NumericValue: '14.2',
                            MeasurementUnitsCodeSequence: [{ CodeValue: 'mm', CodeMeaning: 'millimeter' }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
            {
              displaySetInstanceUID: 'ds-sr-prior',
              Modality: 'SR',
              StudyInstanceUID: priorStudyUid,
              instance: {
                SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.11',
                SOPInstanceUID: '1.2.826.0.1.3680043.8.498.0900.99.1',
                Modality: 'SR',
                StudyInstanceUID: priorStudyUid,
                StudyDate: '20260601',
                ContentTemplateSequence: [{ TemplateIdentifier: '2000' }],
                ContentSequence: [
                  {
                    ValueType: 'CONTAINER',
                    ConceptNameCodeSequence: [{ CodeValue: '121072', CodeMeaning: 'Impressions' }],
                    ContentSequence: [
                      {
                        ValueType: 'TEXT',
                        ConceptNameCodeSequence: [{ CodeValue: '121073', CodeMeaning: 'Impression' }],
                        TextValue: 'Prior 10 mm pulmonary nodule, stable.',
                      },
                    ],
                  },
                ],
              },
            },
            // Unsupported template (e.g. OB-GYN TID 5000) is silently skipped
            {
              displaySetInstanceUID: 'ds-sr-unsupported',
              Modality: 'SR',
              StudyInstanceUID: currentStudyUid,
              instance: {
                SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.33',
                Modality: 'SR',
                ContentTemplateSequence: [{ TemplateIdentifier: '5000' }],
                ContentSequence: [],
              },
            },
          ],
        },
      },
    };

    const detected = detectOhifDicomSrDisplaySets(servicesManager, currentStudyUid);
    expect(detected).toHaveLength(2);

    const current = detected.find(d => d.displaySetInstanceUID === 'ds-sr-current');
    expect(current).toMatchObject({
      relation: 'current',
      template: 'TID1500',
      measurementCount: 1,
      studyDate: '2026-12-15',
    });

    const prior = detected.find(d => d.displaySetInstanceUID === 'ds-sr-prior');
    expect(prior).toMatchObject({
      relation: 'prior',
      template: 'TID2000',
      studyDate: '2026-06-01',
    });
    expect(prior?.parsed.priorText).toContain('Prior 10 mm pulmonary nodule, stable.');
  });

  it('supports .dcm DICOM SR files in priorReport.ts', async () => {
    expect(PRIOR_ACCEPT).toContain('.dcm');
    const bytes = buildSyntheticTid1500Dcm();
    const fakeFile = {
      name: 'synthetic-prior-sr.dcm',
      type: 'application/dicom',
      size: bytes.byteLength,
      text: async () => '',
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
    expect(priorReportKind(fakeFile)).toBe('dcm');
    const res = await readPriorReportText(fakeFile, async () => ({ text: '' }));
    expect(res.text).toContain('DICOM SR Prior (TID 1500 Measurement Report)');
    expect(res.text).toContain('10 mm');
    expect(res.text).toContain('"value":"9.5"');
  });

  it('rejects non-SR datasets with a safe DicomSrError', () => {
    expect(() => parseDicomSrDataset({ Modality: 'CT', SOPClassUID: '1.2.840.10008.5.1.4.1.1.2' })).toThrow(DicomSrError);
  });

  it('rejects deeply nested SQ sequences with DicomSrError instead of overflowing the stack', () => {
    const nested = (levels: number) => {
      let inner = strElem(0x0008, 0x0104, 'LO', 'Synthetic nested');
      for (let n = 0; n < levels; n++) inner = seqElem(0x0040, 0xa730, [inner]);
      return wrapPart10(inner);
    };
    let shallow: any;
    try {
      parseDicomSrBuffer(nested(40));
    } catch (err) {
      shallow = err;
    }
    // Read fully (the synthetic content is not an SR, so empty_sr is fine); it must not be rejected as unreadable.
    expect(shallow === undefined || (shallow instanceof DicomSrError && shallow.code === 'empty_sr')).toBe(true);
    for (const levels of [65, 5000]) {
      let caught: any;
      try {
        parseDicomSrBuffer(nested(levels));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(DicomSrError);
      expect(caught.code).toBe('not_dicom');
    }
  });

  it('does not detect the client-generated SR display set as an imported SR', () => {
    const studyUid = '1.2.826.0.1.3680043.8.498.1000';
    const srInstance = {
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.88.34',
      SOPInstanceUID: '1.2.826.0.1.3680043.8.498.1000.99.7',
      Modality: 'SR',
      StudyInstanceUID: studyUid,
      ContentTemplateSequence: [{ TemplateIdentifier: '1500' }],
      ContentSequence: [
        {
          ValueType: 'CONTAINER',
          ConceptNameCodeSequence: [{ CodeValue: '125007', CodeMeaning: 'Measurement Group' }],
          ContentSequence: [
            {
              ValueType: 'NUM',
              ConceptNameCodeSequence: [{ CodeValue: '410668003', CodeMeaning: 'Diameter' }],
              MeasuredValueSequence: [{ NumericValue: '14.2', MeasurementUnitsCodeSequence: [{ CodeValue: 'mm', CodeMeaning: 'millimeter' }] }],
            },
          ],
        },
      ],
    };
    const make = (extra: Record<string, unknown>) => ({
      services: {
        displaySetService: {
          getActiveDisplaySets: () => [{ displaySetInstanceUID: 'ds-sr-x', Modality: 'SR', StudyInstanceUID: studyUid, instance: srInstance, ...extra }],
        },
      },
    });
    expect(detectOhifDicomSrDisplaySets(make({}), studyUid).length).toBe(1);
    expect(detectOhifDicomSrDisplaySets(make({ isClientGenerated: true }), studyUid).length).toBe(0);
  });
});
