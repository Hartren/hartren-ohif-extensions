/**
 * Section titles are not editable (same file as the standalone report editor's):
 * locked on screen and never saved locked; typing over, deleting, merging or pasting over a title is refused;
 * Generate never rewrites one. Field bodies stay editable.
 */
import { EditorController } from '../../../src/reporting/editor/EditorController';

const LETTER =
  '<div class="panel-body">' +
  '<section id="Findings" data-section-name="Findings"><h4>Findings</h4><div id="Finding" data-field-type="GENERATIVE"><div data-generative><p id="f1">Liver normal.</p><p id="f2">Spleen normal.</p></div></div></section>' +
  '<section id="Impression" data-section-name="Impression"><h4>Impression</h4><p><label for="Imp">Impression label</label></p><div id="Imp" data-field-type="GENERATIVE"><div data-generative><p id="i1">No acute finding.</p></div></div></section>' +
  '</div>';

function setup() {
  document.body.innerHTML = '<div id="editor"></div>';
  const root = document.getElementById('editor') as HTMLElement;
  const controller = new EditorController(root, { historyDebounceMs: 400 });
  controller.setHtml(LETTER);
  return { root, controller };
}

const caretAt = (node: Node, offset: number) => {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
};
const select = (a: Node, ao: number, b: Node, bo: number) => {
  const range = document.createRange();
  range.setStart(a, ao);
  range.setEnd(b, bo);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
};
const key = (root: HTMLElement, name: string) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  root.dispatchEvent(event);
  return event.defaultPrevented;
};
const input = (root: HTMLElement, inputType: string) => {
  const event = new Event('beforeinput', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'inputType', { value: inputType });
  root.dispatchEvent(event);
  return event.defaultPrevented;
};
const paste = (root: HTMLElement) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => 'pasted', types: ['text/plain'], files: [], items: [] } });
  root.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('section titles', () => {
  it('are locked on screen, field labels are locked too, and the saved letter carries no lock', () => {
    const { root, controller } = setup();
    root.querySelectorAll('section > h4').forEach(title => expect(title.getAttribute('contenteditable')).toBe('false'));
    expect(root.querySelector('label')!.getAttribute('contenteditable')).toBe('false');
    expect(controller.getHtml()).not.toMatch(/<label[^>]*contenteditable/);
    expect(controller.getHtml()).not.toMatch(/<h4[^>]*contenteditable/);
  });

  it('stay locked after undo, a restored letter and a new Key images section', () => {
    const { root, controller } = setup();
    root.querySelector('#f1')!.textContent = 'typed';
    root.dispatchEvent(new Event('input', { bubbles: true }));
    controller.undo();
    expect(root.querySelector('section > h4')!.getAttribute('contenteditable')).toBe('false');
    controller.insertImage({ itemId: 'NEW1', storedSrc: '/api/StructuredReport/Image?itemId=NEW1', displaySrc: 'blob:x' });
    expect(root.querySelector('[data-key-images] > h4')!.getAttribute('contenteditable')).toBe('false');
  });

  it('Backspace at the start of the first line under a title is refused; inside the text it is not', () => {
    const { root } = setup();
    caretAt(root.querySelector('#f1')!.firstChild!, 0);
    expect(key(root, 'Backspace')).toBe(true);
    caretAt(root.querySelector('#f1')!.firstChild!, 3);
    expect(key(root, 'Backspace')).toBe(false);
    caretAt(root.querySelector('#f2')!.firstChild!, 0);
    expect(key(root, 'Backspace')).toBe(false);
  });

  it('Delete at the end of the field above the next title is refused', () => {
    const { root } = setup();
    const text = root.querySelector('#f2')!.firstChild as Text;
    caretAt(text, text.length);
    expect(key(root, 'Delete')).toBe(true);
    expect(input(root, 'deleteContentForward')).toBe(true);
    caretAt(text, 1);
    expect(key(root, 'Delete')).toBe(false);
  });

  it('a selection across a title takes no typing, deleting, cut or paste; one inside a field does', () => {
    const { root } = setup();
    select(root.querySelector('#f2')!.firstChild!, 2, root.querySelector('#i1')!.firstChild!, 2);
    expect(key(root, 'x')).toBe(true);
    expect(input(root, 'insertText')).toBe(true);
    expect(input(root, 'deleteContentBackward')).toBe(true);
    expect(paste(root)).toBe(true);
    select(root.querySelector('#f1')!.firstChild!, 0, root.querySelector('#f2')!.firstChild!, 3);
    expect(input(root, 'insertText')).toBe(false);
    expect(key(root, 'x')).toBe(false);
  });

  it('a caret in a title takes no typing', () => {
    const { root } = setup();
    caretAt(root.querySelector('section > h4')!.firstChild!, 2);
    expect(input(root, 'insertText')).toBe(true);
    expect(paste(root)).toBe(true);
  });

  it('Generate fills fields and never rewrites a title or a section with a title', () => {
    const { root, controller } = setup();
    controller.applyResults([
      { xpath: "//section[@id='Findings']/h4", value: 'Overwritten', itemIds: [] },
      { xpath: "//section[@id='Impression']", value: 'Overwritten', itemIds: [] },
      { xpath: "//*[@id='Finding']", value: '<p>Generated finding.</p>', itemIds: [] },
    ] as any);
    expect(root.querySelector('#Findings > h4')!.textContent).toBe('Findings');
    expect(root.querySelector('#Impression > h4')!.textContent).toBe('Impression');
    expect(root.querySelector('#Finding')!.textContent).toContain('Generated finding.');
  });
});

describe('field labels (field headers)', () => {
  const FIELDS =
    '<section id="Procedure" data-section-name="Procedure">H4FTechnique/h4]' +
    '<p><label for="technique">Technique</label><textarea id="technique">CT chest.</textarea></p></section>' +
    '<section id="Findings" data-section-name="Findings">H4FFindings/h4]' +
    '<div class="rr-other-findings"><label class="field-label">Other findings</label>' +
    '<div id="Other" data-field-type="GENERATIVE"><div data-generative><p id="o1">No other finding.</p></div></div></div>' +
    '<p><label><input type="checkbox" id="cb"> Urgent</label></p></section>';

  function setupFields() {
    document.body.innerHTML = '<div id="editor"></div>';
    const root = document.getElementById('editor') as HTMLElement;
    const controller = new EditorController(root, { historyDebounceMs: 400 });
    controller.setHtml(FIELDS.replace(/H4F/g, '<h4>').replace(/[/]h4]/g, '</h4>'));
    return { root, controller };
  }
  const labelOf = (root: HTMLElement, text: string) =>
    Array.from(root.querySelectorAll('label')).find(node => (node.textContent ?? '').trim().startsWith(text)) as HTMLElement;

  it('are locked on screen, a label that wraps its control is not, and the saved letter carries no lock', () => {
    const { root, controller } = setupFields();
    expect(labelOf(root, 'Technique').getAttribute('contenteditable')).toBe('false');
    expect(labelOf(root, 'Other findings').getAttribute('contenteditable')).toBe('false');
    expect(labelOf(root, 'Urgent').hasAttribute('contenteditable')).toBe(false);
    expect(controller.getHtml()).not.toMatch(/<label[^>]*contenteditable/);
    expect(controller.getHtml()).toContain('Other findings');
  });

  it('stay locked after undo, a restored letter and Generate', () => {
    const { root, controller } = setupFields();
    root.querySelector('#o1')!.textContent = 'typed';
    root.dispatchEvent(new Event('input', { bubbles: true }));
    controller.undo();
    expect(labelOf(root, 'Other findings').getAttribute('contenteditable')).toBe('false');
    controller.setHtml(FIELDS.replace(/H4F/g, '<h4>').replace(/[/]h4]/g, '</h4>'));
    expect(labelOf(root, 'Technique').getAttribute('contenteditable')).toBe('false');
    controller.applyResults([{ xpath: "//*[@id='Other']", value: '<p id="o1">Generated.</p>', itemIds: [] }] as any);
    expect(labelOf(root, 'Other findings').getAttribute('contenteditable')).toBe('false');
    expect(root.querySelector('#Other')!.textContent).toContain('Generated.');
  });

  it('Backspace at the start of a field body right after its label is refused; inside the text it is not', () => {
    const { root } = setupFields();
    caretAt(root.querySelector('#o1')!.firstChild!, 0);
    expect(key(root, 'Backspace')).toBe(true);
    expect(input(root, 'deleteContentBackward')).toBe(true);
    caretAt(root.querySelector('#o1')!.firstChild!, 3);
    expect(key(root, 'Backspace')).toBe(false);
    expect(input(root, 'deleteContentBackward')).toBe(false);
  });

  it('Delete at the end of the text right before a field label is refused', () => {
    const { root } = setupFields();
    const lead = document.createElement('span');
    lead.textContent = 'Before.';
    const label = labelOf(root, 'Other findings');
    label.parentElement!.insertBefore(lead, label);
    caretAt(lead.firstChild!, lead.firstChild!.textContent!.length);
    expect(key(root, 'Delete')).toBe(true);
    expect(input(root, 'deleteContentForward')).toBe(true);
    caretAt(lead.firstChild!, 2);
    expect(key(root, 'Delete')).toBe(false);
  });

  it('a caret in a field label takes no typing, deleting or paste', () => {
    const { root } = setupFields();
    caretAt(labelOf(root, 'Technique').firstChild!, 2);
    expect(input(root, 'insertText')).toBe(true);
    expect(input(root, 'deleteContentBackward')).toBe(true);
    expect(paste(root)).toBe(true);
  });

  it('a selection across a field label takes no typing, deleting, cut or paste; one inside the field value does', () => {
    const { root } = setupFields();
    const body = root.querySelector('#o1')!.firstChild!;
    select(labelOf(root, 'Other findings').firstChild!, 1, body, 4);
    expect(key(root, 'Backspace')).toBe(true);
    expect(key(root, 'Delete')).toBe(true);
    expect(input(root, 'insertText')).toBe(true);
    expect(paste(root)).toBe(true);
    const cut = new Event('cut', { bubbles: true, cancelable: true });
    root.dispatchEvent(cut);
    expect(cut.defaultPrevented).toBe(true);
    select(body, 0, body, 5);
    expect(key(root, 'Backspace')).toBe(false);
    expect(input(root, 'insertText')).toBe(false);
    expect(body.parentElement!.closest('[contenteditable="false"]')).toBeNull();
  });

  it('section titles stay locked beside field labels', () => {
    const { root } = setupFields();
    root.querySelectorAll('section > h4').forEach(title => expect(title.getAttribute('contenteditable')).toBe('false'));
  });
});
