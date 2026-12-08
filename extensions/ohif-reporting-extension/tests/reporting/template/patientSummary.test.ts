/**
 * The optional Patient summary AI Draft field (data-content-type friendlysummary), after Recommendation.
 * Generate fills it like any other AI Draft field; Save HTML and Download PDF print it when filled and
 * leave it out, heading too, when it is empty. Synthetic text only.
 */
import { applyResults } from '../../../src/reporting/template/applyResults';
import { buildExportHtml } from '../../../src/reporting/template/exportHtml';
import { renderPdf } from '../../../src/reporting/template/exportPdf';
import type { GenerateReportResult } from '../../../src/reporting/types';

const field = (id: string, type: string, required: boolean, header: string, section: string) =>
  `<section id="${section}" data-section-name="${section}" data-section-required="${required}"><header class="level1">${header}</header><div>` +
  `<div id="${id}" data-field-id="${id}" data-field-type="GENERATIVE" data-field-required="${required}" data-content-type="${type}">` +
  `<div data-generative></div><div data-template></div><div data-personalize></div></div></div></section>`;

const LETTER =
  field('findings', 'FINDING', true, 'Findings', 'Findings') +
  field('impression', 'IMPRESSION', true, 'Impression', 'Impression') +
  field('recommendation', 'RECOMMENDATION', false, 'Recommendation', 'Recommendation') +
  field('patient-summary', 'FRIENDLYSUMMARY', false, 'Patient summary', 'PatientSummary');

const result = (id: string, value: string, itemIds: string[] = ['f1']): GenerateReportResult => ({
  xpath: `//*[@id='${id}']`,
  value,
  itemIds,
  contentType: null,
});

const BASE = [result('findings', '<p>The liver is enlarged.</p>'), result('impression', '<ol><li>Hepatomegaly.</li></ol>')];
const SUMMARY = result('patient-summary', '<p>This exam shows that your liver is larger than usual. Talk with your doctor about these results.</p>');

function letterWith(results: GenerateReportResult[]): string {
  const root = document.createElement('div');
  root.innerHTML = LETTER;
  document.body.innerHTML = '';
  document.body.appendChild(root);
  applyResults(root, results);
  return root.innerHTML;
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('Patient summary field', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('Generate writes the summary into the field', () => {
    const root = document.createElement('div');
    root.innerHTML = LETTER;
    document.body.appendChild(root);
    const outcome = applyResults(root, [...BASE, SUMMARY]);
    expect(outcome.applied).toBe(3);
    expect(root.querySelector('#patient-summary [data-generative]')!.textContent).toContain('your liver is larger than usual');
  });

  it('a filled summary is in the exported report, after the Impression', () => {
    const doc = parse(buildExportHtml(letterWith([...BASE, SUMMARY])));
    const text = doc.body.textContent ?? '';
    expect(doc.querySelector('[data-section-name="PatientSummary"]')).not.toBeNull();
    expect(text).toContain('Patient summary');
    expect(text.indexOf('Hepatomegaly')).toBeLessThan(text.indexOf('your liver is larger than usual'));
  });

  it('with no summary the export leaves the section out and still has the rest of the report', () => {
    const doc = parse(buildExportHtml(letterWith(BASE)));
    const text = doc.body.textContent ?? '';
    expect(doc.querySelector('[data-section-name="PatientSummary"]')).toBeNull();
    expect(text).not.toContain('Patient summary');
    expect(text).toContain('The liver is enlarged.');
    expect(text).toContain('Hepatomegaly.');
  });

  it('a blank summary value never clears or fills the field', () => {
    const root = document.createElement('div');
    root.innerHTML = LETTER;
    document.body.appendChild(root);
    applyResults(root, [...BASE, result('patient-summary', '')]);
    expect(root.querySelector('#patient-summary [data-generative]')!.textContent).toBe('');
    expect(parse(buildExportHtml(root.innerHTML)).querySelector('[data-section-name="PatientSummary"]')).toBeNull();
  });

  it.each([
    ['with', [...BASE, SUMMARY], true],
    ['without', BASE, false],
  ])('Download PDF lays out the letter %s a summary', async (_label, results, hasSummary) => {
    let laidOut = '';
    const read = (frameDoc: Document) => {
      laidOut = frameDoc.body.textContent ?? '';
      return { runs: [], boxes: [], images: [], breaks: [], height: 100 };
    };
    const pdf = await renderPdf(buildExportHtml(letterWith(results as GenerateReportResult[])), { read, loadFonts: async () => ({}) as never });
    expect(pdf.length).toBeGreaterThan(0);
    expect(laidOut).toContain('Hepatomegaly.');
    expect(laidOut.includes('your liver is larger than usual')).toBe(hasSummary);
    expect(laidOut.includes('Patient summary')).toBe(hasSummary);
  });
});
