import { gen, rawTemplate, templateWithoutFindings } from '../../__fixtures__/templates';
import { OTHER_FIELD_NAME, normaliseTemplates, withGenerativeContainers } from '../../../src/reporting/template/normaliseTemplates';
import { buildEditorHtml, renderField, renderKeyImages } from '../../../src/reporting/template/templateHtml';
import { buildExportHtml } from '../../../src/reporting/template/exportHtml';
import { renderUnplacedFindings } from '../../../src/reporting/template/applyResults';

describe('normaliseTemplates (P17)', () => {
  it('gives every field a unique, stable name and does not change the input', () => {
    const raw = [rawTemplate()];
    const copy = JSON.stringify(raw);
    const first = normaliseTemplates(raw);
    const second = normaliseTemplates(raw);

    expect(JSON.stringify(raw)).toBe(copy);
    const names = first[0].sections.flatMap(section => section.fields.map(field => field.name));
    expect(new Set(names).size).toBe(names.length);
    // stable across loads, so a restored draft still matches
    expect(second[0].sections.flatMap(section => section.fields.map(field => field.name))).toEqual(names);
    expect(first[0].sections[1].fields[0].name).toBe('s1f0');
  });

  it('appends the Other field to the Findings section only', () => {
    const [template] = normaliseTemplates([rawTemplate()]);
    const findings = template.sections.find(section => section.sectionName === 'Findings')!;
    expect(findings.fields[findings.fields.length - 1].name).toBe(OTHER_FIELD_NAME);
    expect(findings.fields[findings.fields.length - 1].template).toContain('id="Other"');
    const others = template.sections.filter(section => section.sectionName !== 'Findings');
    expect(others.every(section => section.fields.every(field => field.name !== OTHER_FIELD_NAME))).toBe(true);
  });

  it('does not add a second Other field to a template that already has one', () => {
    const raw = rawTemplate();
    raw.sections[1].fields.push({ name: '', template: gen('Other', 'finding') });
    const [template] = normaliseTemplates([raw]);
    const count = template.sections[1].fields.filter(field => /id="Other"/.test(field.template)).length;
    expect(count).toBe(1);
  });

  it('the added Other field shows an "Other findings" label above the unplaced list, in the preview and the export', () => {
    const [template] = normaliseTemplates([rawTemplate()]);
    const findings = template.sections.find(section => section.sectionName === 'Findings')!;
    expect(findings.fields.at(-1)!.displayName).toBe('Other findings');
    const root = document.createElement('div');
    root.innerHTML = buildEditorHtml(template);
    renderUnplacedFindings(root, [{ itemID: 'F9', itemType: 'Finding', itemText: 'Synthetic renal cyst.' } as any]);
    const other = root.querySelector('#Other')!;
    const label = other.parentElement!.querySelector(':scope > label')!;
    expect(label.textContent).toBe('Other findings');
    expect(label.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(other.querySelector('li')!.textContent).toBe('Synthetic renal cyst.');
    const exported = new DOMParser().parseFromString(buildExportHtml(root.innerHTML), 'text/html');
    expect(exported.body.textContent).toMatch(/Other findings\s*Synthetic renal cyst\./);
  });

  it('an empty Other field\'s label is left out of the export, and a template\'s own Other field keeps its own label', () => {
    const [template] = normaliseTemplates([rawTemplate()]);
    const empty = new DOMParser().parseFromString(buildExportHtml(buildEditorHtml(template)), 'text/html');
    expect(empty.body.textContent).not.toContain('Other findings');
    const raw = rawTemplate();
    raw.sections[1].fields.push({ name: '', displayName: 'More', template: `<div><label>More</label>${gen('Other', 'finding')}</div>` });
    const [own] = normaliseTemplates([raw]);
    const html = buildEditorHtml(own);
    expect(html).not.toContain('Other findings');
    expect(html).toContain('More');
  });

  // The template's own catch-all field takes the unplaced findings; ours is not added.
  // Built like Template Builder output: a random field id, the label as the verbal trigger.
  const tbField = (id: string, label: string, extra = '') =>
    `<div class="field"><label>${label}</label><div id="${id}" data-field-id="${id}" data-field-type="GENERATIVE" data-field-verbal-trigger="${label}" data-field-required="false" data-content-type="finding"${extra}><div data-generative="true"></div></div></div>`;
  const ownOtherCases: Array<[string, any]> = [
    ['the MRI template\'s "Other" field', { name: '', displayName: 'Other', template: tbField('q7Lm2xQa', 'Other') }],
    ['the lung CT template\'s "Additional findings" field (CT Chest Pul...)', { name: '', displayName: 'Additional findings', template: tbField('aB3x9QpL', 'Additional findings') }],
    ['an "Other findings:" label only (no verbal trigger)', { name: '', displayName: 'Other findings:', template: '<div><label>Other findings:</label><div id="zz1" data-field-type="GENERATIVE"><div data-generative></div></div></div>' }],
    ['an additional-findings field id', { name: '', displayName: 'More', template: tbField('additional-findings', 'More') }],
    ['an AI field for the organ "other"', { name: '', displayName: 'Extra', template: tbField('k2', 'Extra', ' data-organ="other"') }],
  ];
  it.each(ownOtherCases)('%s: no second "Other findings" field, and unplaced findings go into it', (_name, field) => {
    const raw = rawTemplate();
    raw.sections[1].fields.push(field);
    const [template] = normaliseTemplates([raw]);
    const findings = template.sections[1];
    expect(findings.fields.some(f => f.name === OTHER_FIELD_NAME)).toBe(false);
    const html = buildEditorHtml(template);
    expect(html).not.toContain('Other findings</label>\n<div data-field-name="Other"');
    expect(html).not.toMatch(/id="Other"/);
    const root = document.createElement('div');
    root.innerHTML = html;
    expect(renderUnplacedFindings(root, [{ itemID: 'F9', itemType: 'Finding', itemText: 'Synthetic renal cyst.' } as any])).toBe(true);
    const own = root.querySelector('[data-rr-other]')!;
    expect(own).not.toBeNull();
    expect(own.querySelector('li')!.textContent).toBe('Synthetic renal cyst.');
  });

  it('a letter saved before the mark still puts unplaced findings in the template\'s own field', () => {
    const root = document.createElement('div');
    root.innerHTML = `<section>${tbField('aB3x9QpL', 'Additional findings')}</section>`;
    expect(renderUnplacedFindings(root, [{ itemID: 'F9', itemType: 'Finding', itemText: 'Synthetic renal cyst.' } as any])).toBe(true);
    expect(root.querySelector('#aB3x9QpL li')!.textContent).toBe('Synthetic renal cyst.');
  });

  it('marking the template\'s own catch-all changes only its opening tag; the rest is byte-for-byte the same', () => {
    const raw = rawTemplate();
    // Markup a DOM round trip would rewrite: single quotes, an entity, a void tag without a slash, attribute case.
    const template = "<div><label>Other &amp; misc</label><br><DIV id='misc' data-field-type='GENERATIVE' DATA-X=1><div data-generative></div></DIV></div>";
    raw.sections[1].fields.push({ name: '', displayName: 'Other', template });
    const [normalised] = normaliseTemplates([raw]);
    const own = normalised.sections[1].fields.find(f => f.template?.includes('data-rr-other'))!;
    expect(own.template).toBe(
      "<div><label>Other &amp; misc</label><br><DIV id='misc' data-field-type='GENERATIVE' DATA-X=1 data-rr-other><div data-generative></div></DIV></div>"
    );
  });

  it('when the opening tags cannot be matched one to one (a lowercase "generative"), it falls back to the parsed markup and still marks the right field', () => {
    const raw = rawTemplate();
    const template = '<div><label>Other</label><div id="misc" data-field-type="GENERATIVE"></div><div id="note" data-field-type="generative"></div></div>';
    raw.sections[1].fields.push({ name: '', displayName: 'Other', template });
    const [normalised] = normaliseTemplates([raw]);
    const own = normalised.sections[1].fields.find(f => f.template?.includes('data-rr-other'))!;
    const root = document.createElement('div');
    root.innerHTML = own.template!;
    expect(root.querySelectorAll('[data-rr-other]')).toHaveLength(1);
    expect(root.querySelector('[data-rr-other]')!.id).toBe('misc');
  });

  it('only the Findings section is searched: a catch-all-looking field in the Impression never takes findings', () => {
    const root = document.createElement('div');
    root.innerHTML =
      `<section data-section-name="Findings">${tbField('lu1', 'Lungs')}</section>` +
      `<section data-section-name="Impression">${tbField('imp-other', 'Additional')}</section>`;
    expect(renderUnplacedFindings(root, [{ itemID: 'F9', itemType: 'Finding', itemText: 'Synthetic renal cyst.' } as any])).toBe(false);
    expect(root.querySelector('#imp-other li')).toBeNull();
  });

  it('a Findings section without a catch-all still gets our Other findings field', () => {
    const raw = rawTemplate();
    raw.sections[1].fields.push({ name: '', displayName: 'Lungs', template: tbField('lu1', 'Lungs') });
    const [template] = normaliseTemplates([raw]);
    expect(template.sections[1].fields.at(-1)!.name).toBe(OTHER_FIELD_NAME);
  });

  it('has no Other field when the template has no Findings section', () => {
    const [template] = normaliseTemplates([templateWithoutFindings()]);
    expect(template.sections.flatMap(section => section.fields).some(field => field.name === OTHER_FIELD_NAME)).toBe(false);
  });

  it('copes with an empty or missing list', () => {
    expect(normaliseTemplates([])).toEqual([]);
    expect(normaliseTemplates(undefined as any)).toEqual([]);
  });
});

describe('withGenerativeContainers', () => {
  it('adds the three containers and moves stray content into data-generative', () => {
    const template = rawTemplate();
    template.sections[1].fields[0].template =
      '<div id="brain" data-field-type="GENERATIVE" data-content-type="finding">Existing text</div>';
    const prepared = withGenerativeContainers(template);
    const doc = new DOMParser().parseFromString(prepared.sections[1].fields[0].template, 'text/html');
    const field = doc.getElementById('brain')!;
    expect(field.querySelector(':scope > [data-generative]')!.textContent).toBe('Existing text');
    expect(field.querySelector(':scope > [data-template]')).not.toBeNull();
    expect(field.querySelector(':scope > [data-personalize]')).not.toBeNull();
  });

  it('keeps existing generative text and leaves other fields alone', () => {
    const template = rawTemplate();
    template.sections[1].fields[0].template =
      '<div id="brain" data-field-type="GENERATIVE" data-content-type="finding"><div data-generative><p>Done</p></div></div>';
    const before = template.sections[0].fields[0].template;
    const prepared = withGenerativeContainers(template);
    expect(prepared.sections[1].fields[0].template).toContain('<div data-generative=""><p>Done</p></div>');
    expect(prepared.sections[0].fields[0].template).toBe(before);
  });

  it('works on a copy', () => {
    const template = rawTemplate();
    const before = JSON.stringify(template);
    withGenerativeContainers(template);
    expect(JSON.stringify(template)).toBe(before);
  });
});

describe('buildEditorHtml', () => {
  const [template] = normaliseTemplates([rawTemplate()]);

  it('renders each section with its heading, and no Key Images section of its own', () => {
    const html = buildEditorHtml(template);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const names = Array.from(doc.querySelectorAll('section[data-section-name]')).map(s => s.getAttribute('data-section-name'));
    expect(names).toEqual(['History', 'Findings', 'Technique', 'Impression', 'Recommendation']);
    expect(doc.querySelector('section#Findings h4')!.textContent).toBe('Findings');
    expect(doc.body.textContent).not.toContain('Key Images');
  });

  describe('the top of the letter', () => {
    it('starts with the first section: no study line with patient details above it', () => {
      const doc = new DOMParser().parseFromString(buildEditorHtml(template), 'text/html');
      const first = doc.querySelector('.panel-body')!.firstElementChild!;
      expect(first.tagName).toBe('SECTION');
      expect(doc.querySelector('.mast')).toBeNull();
    });
  });

  it('tags controls and AI fields with their field name, and hides the helper divs', () => {
    const html = buildEditorHtml(template);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('#reader')!.getAttribute('data-field-name')).toBe('s0f0');
    expect(doc.querySelector('#brain')!.getAttribute('data-field-name')).toBe('s1f0');
    expect(doc.querySelector('#Other')!.getAttribute('data-field-name')).toBe('Other');
    expect(doc.querySelector('#sequence')!.getAttribute('data-field-name')).toBe('s2f0');
    expect(doc.querySelectorAll('[data-template], [data-personalize]')).toHaveLength(0);
    // the generative container itself stays
    expect(doc.querySelector('#brain > [data-generative]')).not.toBeNull();
  });

  it('does not add an images section even when the template has one of its own', () => {
    const withImages = JSON.parse(JSON.stringify(template));
    withImages.sections.push({ sectionName: 'Key images', displayName: 'Key images', sectionType: 1, fields: [] });
    const doc = new DOMParser().parseFromString(buildEditorHtml(withImages), 'text/html');
    expect(doc.querySelectorAll('section#Images')).toHaveLength(0);
    expect(doc.querySelectorAll('section[data-section-name="Key images"]')).toHaveLength(1);
  });

  it('renders single-line sections side by side', () => {
    const single = JSON.parse(JSON.stringify(template));
    single.sections[0].sectionType = 0;
    const doc = new DOMParser().parseFromString(buildEditorHtml(single), 'text/html');
    const section = doc.querySelector('section[data-section-name="History"]')!;
    expect(section.classList.contains('single-line')).toBe(true);
    expect(section.getAttribute('style')).toContain('display:flex');
    expect(section.querySelector('h4')!.textContent).toBe('History :');
  });

  it('escapes section names', () => {
    const odd = JSON.parse(JSON.stringify(template));
    odd.sections[0].sectionName = 'A"><img src=x onerror=alert(1)>';
    odd.sections[0].displayName = '<b>Bold</b>';
    const html = buildEditorHtml(odd);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('img')).toBeNull(); // the name stayed inside its attribute
    expect(doc.querySelector('section')!.getAttribute('data-section-name')).toBe('A"><img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt;');
  });

  it('renders an empty template without throwing', () => {
    expect(() => buildEditorHtml({ templateId: 'x', name: 'x', sections: [] })).not.toThrow();
  });
});

describe('renderField', () => {
  it('renders nothing for a field without a template and a label for one with a display name', () => {
    expect(renderField({ name: 'a', template: '' })).toBe('');
    expect(renderField({ name: 'a', displayName: 'Label', template: '' })).toContain('Label');
  });
});

describe('renderKeyImages (B12)', () => {
  it('shows only Image items with a safe source', () => {
    const html = renderKeyImages([
      { itemID: 'A', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' },
      { itemID: 'B', itemType: 'Image', itemText: 'javascript:alert(1)' },
      { itemID: 'C', itemType: 'Image', itemText: 'data:image/svg+xml;base64,AAAA' },
      { itemID: 'D', itemType: 'Finding', itemText: 'text' },
      { itemID: 'E', itemType: 'Image', itemText: 'https://x.test/y.png' },
    ]);
    expect(html).toContain('id="imageA"');
    expect(html).toContain('id="imageE"');
    expect(html).not.toContain('imageB');
    expect(html).not.toContain('imageC');
    expect(html).not.toContain('imageD');
  });

  it('shows an image the server stores, by its address', () => {
    const stored = '/api/StructuredReport/Image?session=s&structuredReportId=r&itemId=F';
    const html = renderKeyImages([{ itemID: 'F', itemType: 'Image', itemText: stored }]);
    expect(html).toContain('id="imageF"');
    expect(html).toContain('src="/api/StructuredReport/Image?session=s&amp;structuredReportId=r&amp;itemId=F"');
  });

  it('tags each picture with its item, so deleting the item can take it off the letter', () => {
    const html = renderKeyImages([{ itemID: 'A', itemType: 'Image', itemText: 'https://x.test/a.png' }]);
    expect(html).toContain('data-report-item="A"');
  });

  it('does not show another address under the /api path', () => {
    expect(renderKeyImages([{ itemID: 'G', itemType: 'Image', itemText: '/api/Other?x=1' }])).not.toContain('imageG');
    expect(renderKeyImages([{ itemID: 'H', itemType: 'Image', itemText: '//evil.test/x.png' }])).not.toContain('imageH');
  });
});

describe('buildExportHtml (G1)', () => {
  it('turns controls into text, drops hidden and editor-only markup, makes headings into <header>', () => {
    const editorHtml =
      '<section data-section-name="History" class="form-section rr-ai-applied"><h4>History</h4>' +
      '<input type="text" value="Dr X" data-field-name="s0f0" contenteditable="true">' +
      '<select><option value="a">A</option><option value="b" selected>B</option></select>' +
      '<textarea>Notes here</textarea>' +
      '<div data-input><label><input type="checkbox" checked value="c"> Contrast</label></div>' +
      '<div data-input><label><input type="checkbox" value="d"> Diffusion</label></div>' +
      '<p style="display: none">hidden</p>' +
      '</section>';
    const html = buildExportHtml(editorHtml);
    const doc = new DOMParser().parseFromString(html, 'text/html');

    expect(doc.querySelector('input, select, textarea')).toBeNull();
    expect(doc.body.textContent).toContain('Dr X');
    expect(doc.body.textContent).toContain('B');
    expect(doc.body.textContent).not.toContain('Diffusion'); // the unchecked box is dropped
    expect(doc.body.textContent).toContain('Contrast');
    expect(doc.body.textContent).toContain('Notes here');
    expect(doc.body.textContent).not.toContain('hidden');
    expect(doc.querySelector('h4')).toBeNull();
    expect(doc.querySelector('header')!.textContent).toBe('History');
    expect(html).not.toMatch(/data-field-name|contenteditable|rr-ai-applied/);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  });

  it('does not throw on empty input', () => {
    expect(() => buildExportHtml('')).not.toThrow();
  });
});
