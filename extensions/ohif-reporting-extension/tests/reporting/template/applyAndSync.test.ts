import { gen, items, rawTemplate } from '../../__fixtures__/templates';
import { APPLIED_CLASS, applyResults, cleanXPath, findTarget, renderUnplacedFindings } from '../../../src/reporting/template/applyResults';
import { normaliseTemplates } from '../../../src/reporting/template/normaliseTemplates';
import { isBlankHtml, syncTemplateFromDom } from '../../../src/reporting/template/syncFromDom';
import { buildEditorHtml } from '../../../src/reporting/template/templateHtml';
import type { GenerateReportResult } from '../../../src/reporting/types';

function mount() {
  const [template] = normaliseTemplates([rawTemplate()]);
  const root = document.createElement('div');
  root.innerHTML = buildEditorHtml(template);
  document.body.innerHTML = '';
  document.body.appendChild(root);
  return { template, root };
}

const result = (xpath: string | null, value: string | null, itemIds: string[] | null = []): GenerateReportResult => ({
  xpath,
  value,
  itemIds,
  contentType: null,
});

describe('findTarget / cleanXPath', () => {
  it('finds an element by id inside the editor', () => {
    const { root } = mount();
    expect(findTarget(root, "//*[@id='brain']")!.id).toBe('brain');
  });

  it('never looks outside the editor, even when the host page reuses the id', () => {
    const { root } = mount();
    const outsider = document.createElement('div');
    outsider.id = 'host-only';
    document.body.appendChild(outsider);
    expect(findTarget(root, "//*[@id='host-only']")).toBeNull();
    expect(findTarget(root, '/html/body/div[@id="host-only"]')).toBeNull();
  });

  it('returns null for empty, missing and invalid paths', () => {
    const { root } = mount();
    expect(findTarget(root, '')).toBeNull();
    expect(findTarget(root, null)).toBeNull();
    expect(findTarget(root, "//*[@id='nope']")).toBeNull();
    expect(findTarget(root, '//[[[')).toBeNull();
  });

  it('drops a trailing attribute or text() step', () => {
    expect(cleanXPath("//input[@value='x']/@checked")).toBe("//input[@value='x']");
    expect(cleanXPath("//*[@id='a']/text()")).toBe("//*[@id='a']");
    expect(cleanXPath("//*[@id='a']")).toBe("//*[@id='a']");
  });
});

describe('applyResults', () => {
  it('A1/A27: writes HTML into an AI field, keeping its data-generative child, and marks it', () => {
    const { root } = mount();
    const outcome = applyResults(root, [result("//*[@id='brain']", '<p>Right frontal <b>cavity</b>.</p>', ['F1'])]);
    const field = root.querySelector('#brain')!;
    expect(outcome.applied).toBe(1);
    expect(field.querySelector(':scope > [data-generative]')!.innerHTML).toBe('<p>Right frontal <b>cavity</b>.</p>');
    expect(field.classList.contains(APPLIED_CLASS)).toBe(true);
  });

  it('keeps a placed key image and its width when Generate rewrites the field', () => {
    const { root } = mount();
    const field = root.querySelector('#brain')!;
    const generative = field.querySelector(':scope > [data-generative]')!;
    generative.insertAdjacentHTML(
      'beforeend',
      '<img data-report-item="IMG1" width="50%" src="/api/StructuredReport/Image?itemId=IMG1" alt="Key image">'
    );
    applyResults(root, [result("//*[@id='brain']", '<p>Right frontal cavity.</p>', ['F1'])]);
    expect(generative.querySelector('p')!.textContent).toBe('Right frontal cavity.');
    const image = generative.querySelector('img[data-report-item="IMG1"]') as HTMLImageElement;
    expect(image).not.toBeNull();
    expect(image.getAttribute('width')).toBe('50%');
    expect(image.getAttribute('src')).toBe('/api/StructuredReport/Image?itemId=IMG1');
  });

  it('replaces a model echo of the same image with the kept copy', () => {
    const { root } = mount();
    const generative = root.querySelector('#brain > [data-generative]')!;
    generative.insertAdjacentHTML(
      'beforeend',
      '<img data-report-item="IMG1" width="320" src="/api/StructuredReport/Image?itemId=IMG1" alt="Key image">'
    );
    applyResults(root, [
      result(
        "//*[@id='brain']",
        '<p>Cavity.</p><img data-report-item="IMG1" src="blob:https://broken/1" alt="Key image">',
        ['F1']
      ),
    ]);
    const images = Array.from(generative.querySelectorAll('img'));
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute('data-report-item')).toBe('IMG1');
    expect(images[0].getAttribute('src')).toBe('/api/StructuredReport/Image?itemId=IMG1');
    expect(images[0].getAttribute('width')).toBe('320');
  });

  it('A32: model text is sanitised (no script, handlers, ids or forms)', () => {
    const { root } = mount();
    applyResults(root, [
      result("//*[@id='brain']", '<p onclick="x()">Hi</p><script>alert(1)</script><input value="x"><img src=x onerror=alert(1)>', ['F1']),
    ]);
    const html = root.querySelector('#brain')!.innerHTML;
    expect(html).not.toMatch(/script|onclick|onerror|<input/i);
    expect(html).toContain('Hi');
  });

  it('A29: a null or empty value does not wipe existing text', () => {
    const { root } = mount();
    applyResults(root, [result("//*[@id='brain']", '<p>Keep me</p>', ['F1'])]);
    applyResults(root, [result("//*[@id='brain']", null), result("//*[@id='brain']", '')]);
    expect(root.querySelector('#brain')!.textContent).toBe('Keep me');
  });

  it('A21: an XPath that matches nothing is counted and ignored', () => {
    const { root } = mount();
    const outcome = applyResults(root, [result("//*[@id='nope']", '<p>x</p>', ['F1'])]);
    expect(outcome.missing).toBe(1);
    expect(outcome.applied).toBe(0);
  });

  it('A24: text inputs and textareas get plain text only', () => {
    const { root } = mount();
    applyResults(root, [
      result("//*[@id='reader']", '<p>Dr <b>Who</b></p>'),
      result("//*[@id='notes']", '<p>Line</p>'),
    ]);
    expect((root.querySelector('#reader') as HTMLInputElement).value).toBe('Dr Who');
    expect(root.querySelector('#reader')!.getAttribute('value')).toBe('Dr Who');
    expect((root.querySelector('#notes') as HTMLTextAreaElement).value).toBe('Line');
  });

  it('A25: a select option is chosen by "true" and the others are cleared', () => {
    const { root } = mount();
    applyResults(root, [result("//*[@id='sequence']/option[@value='t2']", 'true')]);
    const options = Array.from(root.querySelectorAll('#sequence option'));
    expect(options[1].hasAttribute('selected')).toBe(true);
    expect(options[0].hasAttribute('selected')).toBe(false);
    expect((root.querySelector('#sequence') as HTMLSelectElement).value).toBe('t2');
  });

  it('A25: a select given a value picks the matching option', () => {
    const { root } = mount();
    applyResults(root, [result("//*[@id='sequence']", 'T2')]);
    expect((root.querySelector('#sequence') as HTMLSelectElement).value).toBe('t2');
  });

  it('A26/A28: checkboxes are ticked together as a group', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//input[@id='c1']/@checked", 'true'),
      result("//input[@id='c2']/@checked", 'false'),
    ]);
    expect((root.querySelector('#c1') as HTMLInputElement).checked).toBe(true);
    expect(root.querySelector('#c1')!.hasAttribute('checked')).toBe(true);
    expect((root.querySelector('#c2') as HTMLInputElement).checked).toBe(false);
    expect(outcome.applied).toBe(2);
  });

  it('A29: no results, or a non-list, changes nothing', () => {
    const { root } = mount();
    const before = root.innerHTML;
    expect(applyResults(root, [])).toEqual({ applied: 0, missing: 0, unplacedItemIds: [] });
    expect(applyResults(root, null as any).applied).toBe(0);
    expect(root.innerHTML).toBe(before);
  });

  it('A22: the entry without a target is not written anywhere; only its uncited items are reported', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      result(null, null, ['F1', 'F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']); // F1 was cited by the brain field
    expect(root.querySelector('#Other')!.textContent!.trim()).toBe('');
  });

  it('reports nothing unplaced when every finding was cited', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>x</p>', ['F1', 'F2']),
      result(null, null, ['F1', 'F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual([]);
  });

  it('lists an impression-only orphan in Other', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      result("//*[@id='impression']", '<p>Local sulcal effacement.</p>', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']);
    expect(renderUnplacedFindings(root, [items[1]])).toBe(true);
    expect(root.querySelector('#Other')!.textContent).toContain(
      'Sinuses: Mucosal thickening in the left maxillary sinus.'
    );
  });

  it('a finding saved under Other is listed in Other without an "Other: " prefix', () => {
    const { root } = mount();
    const typed = { itemID: 'T1', itemType: 'Finding', itemText: 'Small lipoma in the left thigh.', organ: 'Other' };
    expect(renderUnplacedFindings(root, [typed])).toBe(true);
    const listed = root.querySelector('#Other [data-rr-unplaced]')!.textContent;
    expect(listed).toBe('Small lipoma in the left thigh.');
  });

  it('a Findings-field citation still removes the finding from Other', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1', 'F2']),
      result("//*[@id='impression']", '<p>Also cites F2.</p>', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual([]);
    expect(renderUnplacedFindings(root, [])).toBe(true);
    expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(0);
  });

  it('a citation by a second Findings field still counts as placed and is not shown in Other', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      result("//*[@id='ventricles']", '<p>Ventricle text</p>', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual([]);
    expect(renderUnplacedFindings(root, [])).toBe(true);
    expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(0);
  });

  it('a citation whose xpath does not resolve stays unplaced and is shown in Other', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      result("//*[@id='nope']", '<p>Missing field</p>', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']);
    expect(renderUnplacedFindings(root, [items[1]])).toBe(true);
    expect(root.querySelector('#Other')!.textContent).toContain(
      'Mucosal thickening in the left maxillary sinus.'
    );
  });

  it('a recommendation-only citation is listed in Other', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      result("//*[@id='recommendation']", '<p>Follow up the sinus finding.</p>', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']);
    expect(renderUnplacedFindings(root, [items[1]])).toBe(true);
    expect(root.querySelector('#Other')!.textContent).toContain(
      'Mucosal thickening in the left maxillary sinus.'
    );
  });

  it('a non-empty write to an MRRT textarea marked FINDING counts as placement', () => {
    const { root } = mount();
    const notes = root.querySelector('#notes') as HTMLTextAreaElement;
    notes.setAttribute('data-content-type', 'FINDING');
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      {
        xpath: "//textarea[@id='notes']",
        value: 'Synthetic.',
        itemIds: ['F2'],
        contentType: 'FINDING',
      },
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual([]);
  });

  it('an MRRT input or select citation does not hide an orphan, even when marked FINDING', () => {
    const { root } = mount();
    const input = document.createElement('input');
    input.id = 'mrrt-side';
    input.setAttribute('data-content-type', 'FINDING');
    root.querySelector('#notes')!.parentElement!.appendChild(input);
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      { xpath: "//input[@id='mrrt-side']/@value", value: 'Left', itemIds: ['F2'], contentType: 'FINDING' },
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']);
  });

  describe('legacy MRRT Findings textarea', () => {
    // Shaped like a legacy MRRT template: plain textareas, the Findings textarea marked with typed metadata,
    // plus the Other field the editor adds to the Findings section. Synthetic text only.
    const legacyRoot = (findingsAttrs = ' data-content-type="finding"') => {
      const root = document.createElement('div');
      root.innerHTML =
        '<section data-section-name="Technique"><p><textarea id="T2" name="Technique">Synthetic technique.</textarea></p></section>' +
        '<section data-section-name="Findings"><p><textarea id="T4" name="Findings"' +
        findingsAttrs +
        '>Synthetic default.</textarea></p>' +
        '<div id="Other" data-field-type="GENERATIVE" data-content-type="finding"><div data-generative=""></div></div></section>' +
        '<section data-section-name="Impression"><p><textarea id="T5" name="Impression" data-content-type="impression">Synthetic default.</textarea></p></section>';
      document.body.innerHTML = '';
      document.body.appendChild(root);
      return root;
    };
    const four = ['R1', 'R2', 'R3', 'R4'];
    const allText = 'Synthetic finding one. Synthetic finding two. Synthetic finding three. Synthetic finding four.';

    it('all four findings written to the Findings textarea produce no Other block', () => {
      const root = legacyRoot();
      const outcome = applyResults(root, [
        { xpath: "//textarea[@id='T4']", value: allText, itemIds: four, contentType: 'finding' },
        { xpath: "//textarea[@id='T5']", value: 'Synthetic impression.', itemIds: ['I1', 'R1'], contentType: 'impression' },
        result(null, null, four),
      ]);
      expect(outcome.unplacedItemIds).toEqual([]);
      const shown = outcome.unplacedItemIds.map(id => items.find(item => item.itemID === id)!).filter(Boolean);
      renderUnplacedFindings(root, shown);
      expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(0);
      expect((root.querySelector('#T4') as HTMLTextAreaElement).value).toBe(allText);
    });

    it('findings addressed by name on the marked textarea also count', () => {
      const root = legacyRoot();
      const outcome = applyResults(root, [
        { xpath: "//textarea[@name='Findings']", value: allText, itemIds: four, contentType: null },
        result(null, null, four),
      ]);
      expect(outcome.unplacedItemIds).toEqual([]);
    });

    it('an unmarked Findings textarea does not count (no guessing from names)', () => {
      const root = legacyRoot('');
      const outcome = applyResults(root, [
        { xpath: "//textarea[@id='T4']", value: allText, itemIds: four, contentType: 'finding' },
        result(null, null, four),
      ]);
      expect(outcome.unplacedItemIds).toEqual(four);
    });

    it('impression-only and uncited findings stay unplaced', () => {
      const root = legacyRoot();
      const outcome = applyResults(root, [
        { xpath: "//textarea[@id='T4']", value: 'Synthetic finding one. Synthetic finding two.', itemIds: ['R1', 'R2'], contentType: 'finding' },
        { xpath: "//textarea[@id='T5']", value: 'Synthetic impression.', itemIds: ['I1', 'R3'], contentType: 'impression' },
        result(null, null, ['R3', 'R4']),
      ]);
      expect(outcome.unplacedItemIds).toEqual(['R3', 'R4']);
    });

    it('an empty write to the Findings textarea leaves its findings unplaced', () => {
      const root = legacyRoot();
      const outcome = applyResults(root, [
        { xpath: "//textarea[@id='T4']", value: '', itemIds: four, contentType: 'finding' },
        result(null, null, four),
      ]);
      expect(outcome.unplacedItemIds).toEqual(four);
    });

    it('a rejected write to a protected Findings textarea leaves its findings unplaced', () => {
      const root = legacyRoot();
      const textarea = root.querySelector('#T4') as HTMLTextAreaElement;
      // A section title is protected from Generate writes.
      const title = root.ownerDocument.createElement('h4');
      const paragraph = textarea.parentElement!;
      paragraph.replaceWith(title);
      title.appendChild(textarea);
      const outcome = applyResults(root, [
        { xpath: "//textarea[@id='T4']", value: allText, itemIds: four, contentType: 'finding' },
        result(null, null, four),
      ]);
      expect(textarea.value).not.toBe(allText);
      expect(outcome.unplacedItemIds).toEqual(four);
    });

  });

  it('uses the letter field type, not the result contentType, and ignores attribute xpaths', () => {
    const { root } = mount();
    const claimed = result("//*[@id='impression']", '<p>Claims to be a finding.</p>', ['F2']);
    claimed.contentType = 'finding';
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      claimed,
      result("//input[@id='c1']/@checked", 'true', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']);
  });

  it('still lists an orphan in Other when the marker carries extra fields such as reason', () => {
    const { root } = mount();
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      {
        xpath: null,
        value: null,
        itemIds: ['F2'],
        contentType: null,
        reason: 'no-field',
        source: 'future-api',
      },
    ]);
    expect(outcome.unplacedItemIds).toEqual(['F2']);
    expect(renderUnplacedFindings(root, [items[1]])).toBe(true);
    expect(root.querySelector('#Other')!.textContent).toContain(
      'Mucosal thickening in the left maxillary sinus.'
    );

    const also = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F1']),
      {
        xpath: null,
        value: null,
        itemIds: ['F2'],
        contentType: null,
        reason: 'model-miss',
      },
    ]);
    expect(also.unplacedItemIds).toEqual(['F2']);
  });

  it('treats upper-case FINDING the same as finding', () => {
    const { root } = mount();
    root.querySelector('#brain')!.setAttribute('data-content-type', 'FINDING');
    const outcome = applyResults(root, [
      result("//*[@id='brain']", '<p>Brain text</p>', ['F2']),
      result(null, null, ['F2']),
    ]);
    expect(outcome.unplacedItemIds).toEqual([]);
  });
});

describe('renderUnplacedFindings (A23)', () => {
  const sinus = items[1];

  it('lists the findings in Other, escaped, and replaces the list on the next render instead of stacking', () => {
    const { root } = mount();
    expect(renderUnplacedFindings(root, [sinus])).toBe(true);
    expect(root.querySelector('#Other')!.textContent).toContain('Sinuses: Mucosal thickening in the left maxillary sinus.');

    renderUnplacedFindings(root, [{ ...sinus, itemText: '<b>x</b>' }]);
    expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(1);
    expect(root.querySelector('#Other')!.innerHTML).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('removes the list when there are no unplaced findings any more', () => {
    const { root } = mount();
    renderUnplacedFindings(root, [sinus]);
    expect(renderUnplacedFindings(root, [])).toBe(true);
    expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(0);
  });

  it('returns false when the template has no Other field', () => {
    const root = document.createElement('div');
    root.innerHTML = '<section><div id="impression"></div></section>';
    document.body.appendChild(root);
    expect(renderUnplacedFindings(root, [sinus])).toBe(false);
  });
});

describe('syncTemplateFromDom (C9, P15)', () => {
  it('copies typed text, selections and ticks into the working template', () => {
    const { template, root } = mount();
    (root.querySelector('#reader') as HTMLInputElement).setAttribute('value', 'Dr Typed');
    (root.querySelector('#notes') as HTMLTextAreaElement).value = 'My notes';
    (root.querySelector('#sequence') as HTMLSelectElement).value = 't2';
    (root.querySelector('#c1') as HTMLInputElement).checked = true;
    (root.querySelector('#c1') as HTMLInputElement).setAttribute('checked', 'checked');

    const changed = syncTemplateFromDom(template, root);

    const field = (section: number, index = 0) => template.sections[section].fields[index];
    expect(field(0).template).toContain('value="Dr Typed"');
    expect(field(2).template).toContain('My notes');
    expect(field(2).template).toMatch(/<option value="t2" selected="selected">/);
    expect(field(2).template).toMatch(/<input type="checkbox" id="c1" value="contrast" checked="checked">/);
    expect(field(0).edited).toBe(true);
    expect(changed).toBe(2); // the reader field and the technique field (select, notes and boxes are one field)
  });

  it('copies the text of an AI field into its data-generative child, and then sends it as existing text', () => {
    const { template, root } = mount();
    applyResults(root, [result("//*[@id='brain']", '<p>Generated.</p>', ['F1'])]);
    syncTemplateFromDom(template, root);

    const stored = template.sections[1].fields[0].template;
    const doc = new DOMParser().parseFromString(stored, 'text/html');
    expect(doc.querySelector('#brain > [data-generative]')!.innerHTML).toBe('<p>Generated.</p>');
    // the helper container that is not shown in the editor is still there for the API
    expect(doc.querySelector('#brain > [data-template]')).not.toBeNull();
  });

  it('reads text typed into the data-generative child', () => {
    const { template, root } = mount();
    root.querySelector('#ventricles > [data-generative]')!.innerHTML = 'Typed by hand';
    syncTemplateFromDom(template, root);
    expect(template.sections[1].fields[1].template).toContain('<div data-generative="">Typed by hand</div>');
  });

  it('treats a cleared field (only a stray <br>) as empty', () => {
    const { template, root } = mount();
    applyResults(root, [result("//*[@id='brain']", '<p>Text</p>', ['F1'])]);
    syncTemplateFromDom(template, root);
    root.querySelector('#brain > [data-generative]')!.innerHTML = '<br>';
    syncTemplateFromDom(template, root);
    expect(template.sections[1].fields[0].template).toContain('<div data-generative=""></div>');
  });

  it('changes nothing, and marks nothing edited, when the editor still matches the template', () => {
    const { template, root } = mount();
    expect(syncTemplateFromDom(template, root)).toBe(0);
    expect(template.sections.every(section => section.fields.every(field => !field.edited))).toBe(true);
  });

  it('skips fields that are not in the editor', () => {
    const { template } = mount();
    const empty = document.createElement('div');
    expect(syncTemplateFromDom(template, empty)).toBe(0);
  });

  it('survives a rebuild: a draft restored into a new page still maps to the same fields', () => {
    const first = mount();
    first.root.querySelector('#reader')!.setAttribute('value', 'Dr Draft');
    const draft = first.root.innerHTML;

    const second = mount(); // a fresh page load: names are regenerated, but they are stable
    second.root.innerHTML = draft;
    syncTemplateFromDom(second.template, second.root);
    expect(second.template.sections[0].fields[0].template).toContain('value="Dr Draft"');
  });
});

describe('isBlankHtml', () => {
  it.each([
    ['', true],
    ['<br>', true],
    ['<p>&nbsp;</p>', true],
    ['  <div> </div> ', true],
    ['<p>text</p>', false],
    ['<img src="x">', false],
  ])('%j -> %s', (html, expected) => {
    expect(isBlankHtml(html)).toBe(expected);
  });
});

describe('gen fixture', () => {
  it('builds a field the way the API returns it', () => {
    expect(gen('a', 'finding', 'Liver')).toContain('data-organ="Liver"');
  });
});
