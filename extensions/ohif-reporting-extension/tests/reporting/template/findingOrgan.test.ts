import { gen, rawTemplate } from '../../__fixtures__/templates';
import { OTHER_ORGAN, organForFinding } from '../../../src/reporting/template/findingOrgan';
import { normaliseTemplates } from '../../../src/reporting/template/normaliseTemplates';
import type { ReportTemplate } from '../../../src/reporting/types';

/** A Findings section with the given field HTML, normalised as the panel does (adds Other). */
function withFindings(...fields: { template: string; displayName?: string }[]): ReportTemplate {
  const [template] = normaliseTemplates([
    rawTemplate({ sections: [{ sectionName: 'Findings', displayName: 'Findings', sectionType: 1, fields: fields.map(f => ({ name: '', ...f })) }] }),
  ]);
  return template;
}

const field = (id: string, organ: string, extra = '') =>
  `<div id="${id}" data-field-type="GENERATIVE" data-organ="${organ}" data-content-type="FINDING" ${extra}><div data-generative></div></div>`;

describe('organForFinding (a finding typed by hand)', () => {
  it('takes the data-organ of the field whose organ the text names', () => {
    const [template] = normaliseTemplates([rawTemplate()]); // Brain, Ventricles
    expect(organForFinding('Ventricles are mildly enlarged.', template)).toBe('Ventricles');
    expect(organForFinding('No acute brain abnormality.', template)).toBe('Brain');
  });

  it('is Other when no field fits', () => {
    const [template] = normaliseTemplates([rawTemplate()]);
    expect(organForFinding('Small lipoma in the left thigh.', template)).toBe(OTHER_ORGAN);
    expect(OTHER_ORGAN).toBe('Other');
  });

  it('is Other with no template, or a template without organ fields: never blank', () => {
    expect(organForFinding('Liver is enlarged.', undefined)).toBe('Other');
    expect(organForFinding('Liver is enlarged.', withFindings({ template: gen('findings', 'finding') }))).toBe('Other');
    expect(organForFinding('', withFindings({ template: field('liver', 'Liver') }))).toBe('Other');
  });

  it('matches whole words, any case, singular or plural, and hyphenated organ tags as words', () => {
    const template = withFindings(
      { template: field('kidneys', 'kidneys') },
      { template: field('parenchyma', 'lung-parenchyma') },
      { template: field('liver', 'Liver') }
    );
    expect(organForFinding('Left KIDNEY measures 10 cm.', template)).toBe('kidneys');
    expect(organForFinding('Nodule in the lung parenchyma, 4 mm.', template)).toBe('lung-parenchyma');
    expect(organForFinding('Deliverable artefact.', template)).toBe('Other'); // "liver" inside a word
  });

  it('also matches the field’s spoken name (verbal trigger) and its label', () => {
    const template = withFindings(
      { template: field('heart', 'heart-pericardium', 'data-field-verbal-trigger="Heart"') },
      { template: field('bones', 'osseous-chest-wall'), displayName: 'Bones' }
    );
    expect(organForFinding('Heart size is normal.', template)).toBe('heart-pericardium');
    expect(organForFinding('Degenerative changes of the bones.', template)).toBe('osseous-chest-wall');
  });

  it('the organ the text names first wins; at the same place the longer name wins', () => {
    const template = withFindings(
      { template: field('kidney', 'Kidney') },
      { template: field('left-kidney', 'Left kidney') },
      { template: field('liver', 'Liver') }
    );
    expect(organForFinding('Liver lesion abutting the kidney.', template)).toBe('Liver');
    expect(organForFinding('Left kidney cyst.', template)).toBe('Left kidney');
  });

  it('skips the reserved other/any tags, non-finding AI fields and catch-all "Findings" labels', () => {
    const template = withFindings(
      { template: field('additional', 'other', 'data-field-verbal-trigger="Additional"') },
      { template: field('anything', 'any') },
      { template: `<div id="imp" data-field-type="GENERATIVE" data-organ="Liver" data-content-type="IMPRESSION"></div>` },
      { template: field('general', 'abdomen', 'data-field-verbal-trigger="General findings"') }
    );
    expect(organForFinding('Additional small cyst; any other change.', template)).toBe('Other');
    expect(organForFinding('Liver is normal.', template)).toBe('Other');
    expect(organForFinding('General findings unremarkable.', template)).toBe('Other');
    expect(organForFinding('Abdomen unremarkable.', template)).toBe('abdomen');
  });

  it('a field with several organ tags gives the one the text names', () => {
    const template = withFindings({ template: field('solid', 'Liver, Spleen') });
    expect(organForFinding('Spleen is enlarged.', template)).toBe('Spleen');
  });
});
