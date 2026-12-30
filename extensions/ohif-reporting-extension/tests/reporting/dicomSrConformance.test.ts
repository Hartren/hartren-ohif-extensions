/** DICOM SR import reads both the conformant and the earlier export encoding. Synthetic data only. */
import { buildDicomSrReportItems, parseDicomSrDataset } from '../../src/reporting/dicomSr';

const srCode = (CodeValue, CodingSchemeDesignator, CodeMeaning) => [{ CodeValue, CodingSchemeDesignator, CodeMeaning }];
const SR_CT = "1.2.840.10008.5.1.4.1.1.2";
const SR_HARTREN = "2.25.167005870502236183675450677396692496664";
const srText = (c, meaning, TextValue) => ({ RelationshipType: "CONTAINS", ValueType: "TEXT", ConceptNameCodeSequence: srCode(c, "DCM", meaning), TextValue });
const srImage = (RelationshipType, extra = {}) => ({ RelationshipType, ValueType: "IMAGE", ReferencedSOPSequence: [{ ReferencedSOPClassUID: SR_CT, ReferencedSOPInstanceUID: "1.2.3.30" }], ...extra });
const sr2d = () => ({ RelationshipType: "INFERRED FROM", ValueType: "SCOORD", GraphicType: "POLYLINE", GraphicData: [10, 20, 30, 40], ContentSequence: [srImage("SELECTED FROM")] });
const sr3d = () => ({ RelationshipType: "INFERRED FROM", ValueType: "SCOORD3D", GraphicType: "POLYLINE", GraphicData: [1, 2, 3, 4, 5, 6], ReferencedFrameOfReferenceUID: "1.2.3.99" });
const srNum = (children) => ({ RelationshipType: "CONTAINS", ValueType: "NUM", ConceptNameCodeSequence: srCode("103339001", "SCT", "Long Axis"), MeasuredValueSequence: [{ NumericValue: "12", MeasurementUnitsCodeSequence: srCode("mm", "UCUM", "millimeter") }], ContentSequence: children });
const srContainer = (c, scheme, meaning, ContentSequence) => ({ RelationshipType: "CONTAINS", ValueType: "CONTAINER", ConceptNameCodeSequence: srCode(c, scheme, meaning), ContentSequence });
const srDoc = (group, { observer = SR_HARTREN, evidence = true, extra = [] } = {}) => ({
  SOPClassUID: "1.2.840.10008.5.1.4.1.1.88.34",
  Modality: "SR",
  StudyInstanceUID: "1.2.3",
  SeriesInstanceUID: "1.2.3.500",
  ContentTemplateSequence: [{ TemplateIdentifier: "1500" }],
  ...(evidence ? { CurrentRequestedProcedureEvidenceSequence: [{ StudyInstanceUID: "1.2.3", ReferencedSeriesSequence: [{ SeriesInstanceUID: "1.2.3.20", ReferencedSOPSequence: [{ ReferencedSOPClassUID: SR_CT, ReferencedSOPInstanceUID: "1.2.3.30" }] }] }] } : {}),
  ContentSequence: [
    { RelationshipType: "HAS OBS CONTEXT", ValueType: "UIDREF", ConceptNameCodeSequence: srCode("121012", "DCM", "Device Observer UID"), UID: observer },
    srContainer("126010", "DCM", "Imaging Measurements", [srContainer("125007", "DCM", "Measurement Group", [srText("112039", "Tracking Identifier", "L1"), ...group])]),
    ...extra,
  ],
});

const LEGACY_SERIES = null;
function srSummary(parsed) {
  const m = parsed.measurements[0];
  const stored = m ? JSON.parse(buildDicomSrReportItems(parsed)[0].itemText) : {};
  return [parsed.findings.map((f) => f.text), parsed.sections[0]?.heading ?? null, m?.sopUid ?? null, m?.seriesUid ?? null, stored.srGeometry ?? null, stored.conceptCode?.code ?? null];
}

describe('DICOM SR conformant encoding', () => {
  it('reads a Comment finding and the image under a 2D SCOORD', () => {
    expect(srSummary(parseDicomSrDataset(srDoc([srText("121106", "Comment", "Synthetic nodule."), srNum([sr2d()])])))).toEqual([["Synthetic nodule."], "Finding", "1.2.3.30", "1.2.3.20", { kind: "image", graphicType: "POLYLINE", points: [[10, 20], [30, 40]], sopClassUid: SR_CT }, "103339001"]);
  });
  it('reads the group-level image beside a SCOORD3D', () => {
    expect(srSummary(parseDicomSrDataset(srDoc([srText("121106", "Comment", "Synthetic nodule."), srImage("CONTAINS", { ConceptNameCodeSequence: srCode("121112", "DCM", "Source of Measurement") }), srNum([sr3d()])])))).toEqual([["Synthetic nodule."], "Finding", "1.2.3.30", "1.2.3.20", { kind: "patient", graphicType: "POLYLINE", points: [[1, 2, 3], [4, 5, 6]], sopClassUid: SR_CT, frameOfReferenceUid: "1.2.3.99" }, "103339001"]);
  });
  it('reads a Comment finding from an export with the registered-root Device Observer UID', () => {
    const doc = srDoc([srText("121106", "Comment", "Synthetic nodule."), srNum([sr2d()])], { observer: "1.3.6.1.4.1.68283.1.2" });
    expect(srSummary(parseDicomSrDataset(doc))).toEqual([["Synthetic nodule."], "Finding", "1.2.3.30", "1.2.3.20", { kind: "image", graphicType: "POLYLINE", points: [[10, 20], [30, 40]], sopClassUid: SR_CT }, "103339001"]);
  });

  it('still reads the earlier TEXT Finding and sibling image', () => {
    expect(srSummary(parseDicomSrDataset(srDoc([srText("121071", "Finding", "Synthetic nodule."), srNum([sr3d(), srImage("INFERRED FROM")])], { evidence: false })))).toEqual([["Synthetic nodule."], "Finding", "1.2.3.30", LEGACY_SERIES, null, "103339001"]);
  });
  it('leaves comments from other producers alone', () => {
    expect(srSummary(parseDicomSrDataset(srDoc([srText("121106", "Comment", "My label"), srNum([srImage("INFERRED FROM")])], { observer: "1.2.3.4" })))).toEqual([[], null, "1.2.3.30", "1.2.3.20", { kind: "reference", sopClassUid: SR_CT }, "103339001"]);
  });
  it('skips the Comment that holds a non-numeric measurement', () => {
    expect(srSummary(parseDicomSrDataset(srDoc([srText("121106", "Comment", "Synthetic nodule."), srText("121106", "Comment", "Length: n/a")])))).toEqual([["Synthetic nodule."], "Finding", null, null, null, null]);
  });
  it('labels qualitative Comment findings as Finding', () => {
    expect(srSummary(parseDicomSrDataset(srDoc([], { extra: [srContainer("C0034375", "UMLS", "Qualitative Evaluations", [srText("121106", "Comment", "Synthetic nodule.")])] })))).toEqual([["Synthetic nodule."], "Finding", null, null, null, null]);
  });
});
