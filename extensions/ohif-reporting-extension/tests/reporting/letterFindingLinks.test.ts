// Finding links in the generated draft. Synthetic data only.
import {
  checkFindingLinkMismatches,
  draftLinkCandidates,
  findingLinkDetails,
  letterFindingLinks,
  linkGeneratedFindings,
  markMismatchesForExport,
  type LetterFindingLink,
} from '../../src/reporting/letterFindingLinks';

// The same checks as the standalone editor's tests, written with Jest's expect.
const assert = {
  equal: (actual: unknown, expected: unknown, _message?: string) => expect(actual).toBe(expected),
  match: (actual: string, pattern: RegExp) => expect(actual).toMatch(pattern),
  doesNotMatch: (actual: string, pattern: RegExp) => expect(actual).not.toMatch(pattern),
  deepEqual: (actual: unknown, expected: unknown) => expect(actual).toEqual(expected),
  ok: (actual: unknown, _message?: string) => expect(actual).toBeTruthy(),
};
import { buildExportHtml } from '../../src/reporting/template/exportHtml';
import { buildStructuredReportExport, structuredReportCsv } from '../../src/reporting/exportStructured';

const STUDY = "2.25.999000111";
const measurement = (id, value, unit = "mm") => ({ itemID: id, itemType: "Measurement", itemText: JSON.stringify({ name: "Length", value, unit, studyUid: STUDY, location: "series 3, image 142" }) });
const finding = (id, text, links) => ({ itemID: id, itemType: "Finding", itemText: text, links });
const link = (linkId, measurementItemId, extra = {}) => ({ linkId, state: "linked", measurementItemId, keyImageItemId: "I1", snapshot: { value: "8.2", unit: "mm" }, ...extra });

function letter(fields: string): HTMLElement {
  const root = document.createElement("article");
  root.innerHTML = fields;
  document.body.appendChild(root);
  return root;
}
const spans = (root: HTMLElement) => Array.from(root.querySelectorAll("span[data-finding-link]"));

const baseItems = () => [
  finding("F1", "8 mm nodule in the right upper lobe.", [link("L1", "M1")]),
  measurement("M1", "8.2"),
  { itemID: "I1", itemType: "Image", itemText: "data:image/png;base64,AAAA", imageId: "auto:s:3|i:142" },
  finding("F2", "A 4 mm cyst in the liver."),
];
const generated = () => letter('<section data-section-name="Findings"><div id="Finding" data-field-type="GENERATIVE" data-source-items="F1 M1 F2"><p>Lungs: 8 mm nodule in the right upper lobe.</p><p>A 4 mm cyst in the liver.</p><p>A 6 mm lesion is mentioned but was never measured.</p></div></section>');

it("1. Generate keeps the link on a finding that uses a viewer measurement", () => {
  const root = generated();
  assert.equal(linkGeneratedFindings(root, baseItems()), 1);
  const [span] = spans(root);
  assert.equal(span.getAttribute("data-finding-link"), "L1");
  assert.equal(span.getAttribute("data-measurement"), "M1");
  assert.equal(span.getAttribute("data-key-image"), "I1");
  assert.match(span.textContent, /8 mm nodule in the right upper lobe/);
  assert.equal(span.hasAttribute("data-link-mismatch"), false);
});

it("out of scope: a size never measured, and an unlinked finding, stay plain text", () => {
  const root = generated();
  linkGeneratedFindings(root, baseItems());
  const ps = root.querySelectorAll("p");
  assert.equal(ps[1].querySelector("span"), null, "unlinked finding");
  assert.equal(ps[2].querySelector("span"), null, "never measured");
  // A cited measurement with no finding link is not inferred either.
  const items = [finding("F3", "Small nodule."), measurement("M3", "6")];
  const other = letter('<div data-source-items="F3 M3"><p>Small nodule.</p></div>');
  assert.equal(linkGeneratedFindings(other, items), 0);
});

it("suggested links are not carried into the generated letter", () => {
  const items = baseItems();
  items[0].links[0].state = "suggested";
  const root = generated();
  assert.equal(linkGeneratedFindings(root, items), 0);
  assert.equal(spans(root).length, 0);
  assert.equal(draftLinkCandidates(items).length, 0);
});

it("2. clicking a linked sentence gives the measurement and its key image", () => {
  const root = generated();
  linkGeneratedFindings(root, baseItems());
  const details = findingLinkDetails(spans(root)[0], baseItems());
  assert.equal(details.measurementId, "M1");
  assert.match(details.label, /Length 8\.2 mm · series 3, image 142/);
  assert.equal(details.keyImageItemId, "I1");
  assert.equal(details.mismatch, false);
});

it("3. editing the linked value flags the link; editing it back clears the flag", () => {
  const root = generated();
  const items = baseItems();
  linkGeneratedFindings(root, items);
  const span = spans(root)[0];
  span.firstChild.nodeValue = span.firstChild.nodeValue.replace("8 mm", "12 mm");
  assert.equal(checkFindingLinkMismatches(root, items), true);
  assert.equal(span.getAttribute("data-link-mismatch"), "true");
  assert.equal(spans(root).length, 1, "the link is kept, not dropped");
  assert.equal(findingLinkDetails(span, items).mismatch, true);
  span.firstChild.nodeValue = span.firstChild.nodeValue.replace("12 mm", "8 mm");
  assert.equal(checkFindingLinkMismatches(root, items), true);
  assert.equal(span.hasAttribute("data-link-mismatch"), false);
  // A sentence with no measurement/size is not flagged as a measurement mismatch.
  span.firstChild.nodeValue = "Lungs: nodule in the right upper lobe.";
  checkFindingLinkMismatches(root, items);
  assert.equal(span.hasAttribute("data-link-mismatch"), false);
  // cm and rounding agree with mm.
  span.firstChild.nodeValue = "Lungs: 0.8 cm nodule in the right upper lobe.";
  checkFindingLinkMismatches(root, items);
  assert.equal(span.hasAttribute("data-link-mismatch"), false);
});

it("4. regenerate keeps links to measurements that still exist and removes links to deleted ones", () => {
  const items = [
    finding("F1", "8 mm nodule in the right upper lobe.", [link("L1", "M1")]),
    measurement("M1", "8.2"),
    finding("F4", "12 mm nodule in the left lower lobe.", [link("L4", "M4", { keyImageItemId: null })]),
    measurement("M4", "12"),
  ];
  const html = () => '<div data-source-items="F1 M1 F4 M4"><p>8 mm nodule in the right upper lobe.</p><p>12 mm nodule in the left lower lobe.</p></div>';
  let root = letter(html());
  assert.equal(linkGeneratedFindings(root, items), 2);
  // The reader flagged the first link; regenerate rewrites the field, and the link comes back.
  // M4 is deleted: its row is gone.
  const after = items.filter((i) => i.itemID !== "M4");
  root = letter(html());
  assert.equal(linkGeneratedFindings(root, after), 1);
  assert.equal(spans(root)[0].getAttribute("data-finding-link"), "L1");
  // A field Generate did not rewrite keeps its old span: the deleted measurement's link is removed there too.
  const kept = letter('<div data-source-items="F1"><p><span class="finding-link" data-finding-link="L4" data-measurement="M4">12 mm nodule in the left lower lobe.</span></p><p><span class="finding-link" data-finding-link="L1" data-measurement="M1">8 mm nodule in the right upper lobe.</span></p></div>');
  linkGeneratedFindings(kept, after);
  assert.deepEqual(spans(kept).map((s) => s.getAttribute("data-finding-link")), ["L1"]);
  assert.match(kept.textContent, /12 mm nodule in the left lower lobe\./, "text stays");
  // measurementRemoved on the link also removes it.
  const removedFlag = items.map((i) => i.itemID === "F4" ? { ...i, links: [link("L4", "M4", { measurementRemoved: true })] } : i);
  root = letter(html());
  linkGeneratedFindings(root, removedFlag);
  assert.deepEqual(spans(root).map((s) => s.getAttribute("data-finding-link")), ["L1"]);
});

it("5. links and mismatch flags carry into the signed letter and the exports", () => {
  const root = generated();
  const items = baseItems();
  linkGeneratedFindings(root, items);
  spans(root)[0].firstChild.nodeValue = spans(root)[0].firstChild.nodeValue.replace("8 mm", "12 mm");
  checkFindingLinkMismatches(root, items);
  // Signed snapshot: the letter as saved keeps the span and its flag.
  const signed = root.innerHTML;
  assert.match(signed, /data-finding-link="L1"/);
  assert.match(signed, /data-link-mismatch="true"/);
  // HTML / PDF / print / copy
  const printed = buildExportHtml(root.outerHTML);
  assert.match(printed, /data-finding-link="L1"/);
  assert.match(printed, /\[linked value edited\]/);
  assert.doesNotMatch(printed, /data-source-items/);
  // JSON and CSV
  const data = buildStructuredReportExport({ items, now: new Date("2026-12-19T00:00:00Z"), letterHtml: printed, reportId: "r1", letterStatus: "Signed", letterUpdatedAt: null, header: { patientName: "", patientId: "", studyDate: "", accessionNumber: "", studyDescription: "", modality: "" }, now: new Date("2026-12-19T00:00:00Z") });
  assert.equal(data.letterLinks.length, 1);
  assert.equal(data.letterLinks[0].measurementId, "M1");
  assert.equal(data.letterLinks[0].mismatch, true);
  assert.match(data.letterLinks[0].text, /12 mm nodule/);
  const csv = structuredReportCsv(data);
  assert.match(csv, /letter_link/);
  assert.match(csv, /link_id/);
  const clone = root.cloneNode(true);
  markMismatchesForExport(clone);
  markMismatchesForExport(clone);
  assert.equal(clone.querySelectorAll(".finding-link-flag").length, 1, "marker added once");
  assert.equal(letterFindingLinks(null, () => document).length, 0);
});

it("decimal size mismatch stays linked on the lesion while normal suggested bullets stay unlinked", () => {
  const items = [
    finding("F1", "A 3.3 cm spiculated cavitary mass in the posteromedial right lower lobe.", [link("L1", "M1", { state: "linked", snapshot: { value: "29.6", unit: "mm" } })]),
    finding("F2", "No other pulmonary consolidation.", [link("S2", "M1", { state: "suggested", snapshot: { value: "29.6", unit: "mm" } })]),
    finding("F3", "No pleural effusion.", [link("S3", "M1", { state: "suggested", snapshot: { value: "29.6", unit: "mm" } })]),
    finding("F4", "No bulky adenopathy.", [link("S4", "M1", { state: "suggested", snapshot: { value: "29.6", unit: "mm" } })]),
    finding("F5", "The airways are patent.", [link("S5", "M1", { state: "suggested", snapshot: { value: "29.6", unit: "mm" } })]),
    finding("F6", "Small calcified granuloma at the right apex.", [link("S6", "M1", { state: "suggested", snapshot: { value: "29.6", unit: "mm" } })]),
    finding("F7", "Otherwise unremarkable.", [link("S7", "M1", { state: "suggested", snapshot: { value: "29.6", unit: "mm" } })]),
    measurement("M1", "29.6", "mm"),
  ];
  const root = letter(
    '<section data-section-name="Findings"><div data-source-items="F1 F2 F3 F4 F5 F6 F7 M1">' +
    "<ul>" +
    "<li>3.3 cm spiculated cavitary mass in the posteromedial right lower lobe.</li>" +
    "<li>No other pulmonary consolidation.</li>" +
    "<li>Airways are patent.</li>" +
    "<li>Small calcified granuloma at the right apex.</li>" +
    "<li>No pleural effusion.</li>" +
    "<li>No bulky adenopathy.</li>" +
    "</ul></div></section>"
  );
  assert.equal(linkGeneratedFindings(root, items), 1);
  const linked = spans(root);
  assert.equal(linked.length, 1);
  assert.equal(linked[0].getAttribute("data-finding-link"), "L1");
  assert.equal(linked[0].getAttribute("data-finding"), "F1");
  assert.equal(linked[0].getAttribute("data-link-state"), "linked");
  assert.equal(linked[0].getAttribute("data-link-mismatch"), "true");
  assert.match(linked[0].textContent || "", /^3\.3 cm spiculated cavitary mass in the posteromedial right lower lobe\.$/);

  const lis = Array.from(root.querySelectorAll("li"));
  for (let i = 1; i < lis.length; i += 1) {
    assert.equal(lis[i].querySelector("span[data-finding-link]"), null, "normal bullet " + i + " must not be linked");
  }
});
