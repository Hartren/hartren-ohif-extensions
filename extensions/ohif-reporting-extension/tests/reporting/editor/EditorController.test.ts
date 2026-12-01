import { items, rawTemplate } from '../../__fixtures__/templates';
import { normaliseTemplates } from '../../../src/reporting/template/normaliseTemplates';
import { buildEditorHtml, renderKeyImages } from '../../../src/reporting/template/templateHtml';
import { EditorController } from '../../../src/reporting/editor/EditorController';

const [template] = normaliseTemplates([rawTemplate()]);
const IMAGE = { itemID: 'PIC1', itemType: 'Image', itemText: '/api/StructuredReport/Image?session=s1&structuredReportId=r1&itemId=PIC1' };

function setup(options: ConstructorParameters<typeof EditorController>[1] = {}) {
  document.body.innerHTML = '<div id="editor"></div>';
  const root = document.getElementById('editor') as HTMLElement;
  const changes: string[] = [];
  const controller = new EditorController(root, {
    onChange: () => changes.push('change'),
    historyDebounceMs: 400,
    ...options,
  });
  return { root, controller, changes };
}

const type = (root: HTMLElement, element: Element, html: string) => {
  element.innerHTML = html;
  root.dispatchEvent(new Event('input', { bubbles: true }));
};

const key = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

function caretAtEnd(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

const paste = (target: Element, data: { html?: string; text?: string }) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (type: string) => (type === 'text/html' ? data.html ?? '' : data.text ?? '') },
  });
  target.dispatchEvent(event);
  return event;
};

describe('EditorController', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  describe('document', () => {
    it('is an editable, labelled text box', () => {
      const { root } = setup();
      expect(root.getAttribute('contenteditable')).toBe('true');
      expect(root.getAttribute('role')).toBe('textbox');
      expect(root.getAttribute('aria-multiline')).toBe('true');
    });

    it('sanitises what it is given and starts a fresh history', () => {
      const { root, controller } = setup();
      controller.setHtml('<p onclick="x()">Hi</p><script>alert(1)</script>');
      expect(root.innerHTML).toBe('<p>Hi</p>');
      expect(controller.canUndo()).toBe(false);
      expect(controller.canRedo()).toBe(false);
    });

    it('hasContent is false for an empty document and true once there is text or a control', () => {
      const { controller } = setup();
      expect(controller.hasContent()).toBe(false);
      controller.setHtml('<p>x</p>');
      expect(controller.hasContent()).toBe(true);
      controller.setHtml('<input type="text">');
      expect(controller.hasContent()).toBe(true);
    });

    it('getHtml leaves out the skeleton and the section outline (draft and export stay clean)', () => {
      const { controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      controller.setLoading(true);
      controller.focusSection('Findings');
      const html = controller.getHtml();
      expect(html).not.toMatch(/skeleton|rr-section-focus/);
      expect(html).toContain('data-section-name="Findings"');
    });
  });

  describe('undo and redo (F5)', () => {
    it('groups typing into one step and undoes and redoes it', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">start</p>');
      const p = root.querySelector('#p')!;

      type(root, p, 'start a');
      type(root, p, 'start ab'); // same burst
      jest.advanceTimersByTime(500);
      expect(controller.canUndo()).toBe(true);

      controller.undo();
      expect(root.querySelector('#p')!.innerHTML).toBe('start');
      expect(controller.canRedo()).toBe(true);

      controller.redo();
      expect(root.querySelector('#p')!.innerHTML).toBe('start ab');
    });

    it('undo flushes typing that has not been recorded yet', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">a</p>');
      type(root, root.querySelector('#p')!, 'ab');
      controller.undo(); // before the debounce fires
      expect(root.querySelector('#p')!.innerHTML).toBe('a');
    });

    it('a new edit after an undo drops the redo branch', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">0</p>');
      type(root, root.querySelector('#p')!, '1');
      jest.advanceTimersByTime(500);
      controller.undo();
      type(root, root.querySelector('#p')!, '2');
      jest.advanceTimersByTime(500);
      expect(controller.canRedo()).toBe(false);
    });

    it('keeps at most `historyLimit` steps', () => {
      const { root, controller } = setup({ historyLimit: 3 });
      controller.setHtml('<p id="p">0</p>');
      for (const text of ['1', '2', '3', '4']) {
        type(root, root.querySelector('#p')!, text);
        jest.advanceTimersByTime(500);
      }
      let steps = 0;
      while (controller.canUndo()) {
        controller.undo();
        steps += 1;
      }
      expect(steps).toBe(2);
    });

    it('Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y drive the history', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">a</p>');
      type(root, root.querySelector('#p')!, 'ab');
      jest.advanceTimersByTime(500);

      const undo = key(root, { key: 'z', ctrlKey: true });
      expect(undo.defaultPrevented).toBe(true);
      expect(root.querySelector('#p')!.innerHTML).toBe('a');

      key(root, { key: 'z', ctrlKey: true, shiftKey: true });
      expect(root.querySelector('#p')!.innerHTML).toBe('ab');

      key(root, { key: 'z', ctrlKey: true });
      key(root, { key: 'y', ctrlKey: true });
      expect(root.querySelector('#p')!.innerHTML).toBe('ab');
    });

    it('leaves Ctrl+Z to the browser inside an input or textarea', () => {
      const { root, controller } = setup();
      controller.setHtml('<input id="i" type="text"><textarea id="t"></textarea>');
      expect(key(root.querySelector('#i')!, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(key(root.querySelector('#t')!, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
    });

    it('reports a user change when undoing', () => {
      const { root, controller, changes } = setup();
      controller.setHtml('<p id="p">a</p>');
      type(root, root.querySelector('#p')!, 'ab');
      changes.length = 0;
      controller.undo();
      expect(changes).toContain('change');
    });
  });

  describe('Enter (F1, F2)', () => {
    it('inserts a line break in rich text and never a new block', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">line</p>');
      caretAtEnd(root.querySelector('#p')!);
      const event = key(root.querySelector('#p')!, { key: 'Enter' });
      expect(event.defaultPrevented).toBe(true);
      expect(root.querySelectorAll('p')).toHaveLength(1);
      expect(root.querySelectorAll('br').length).toBeGreaterThanOrEqual(1);
    });

    it('puts a second <br> at the end of a block so the new line shows', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">line</p>');
      caretAtEnd(root.querySelector('#p')!);
      key(root.querySelector('#p')!, { key: 'Enter' });
      expect(root.querySelectorAll('#p br')).toHaveLength(2);
    });

    it('does not intercept Enter in a textarea', () => {
      const { root, controller } = setup();
      controller.setHtml('<textarea id="t"></textarea>');
      expect(key(root.querySelector('#t')!, { key: 'Enter' }).defaultPrevented).toBe(false);
    });

    it('swallows Enter in a single-line input without inserting anything', () => {
      const { root, controller } = setup();
      controller.setHtml('<p>a</p><input id="i" type="text">');
      const before = root.innerHTML;
      const event = key(root.querySelector('#i')!, { key: 'Enter' });
      expect(event.defaultPrevented).toBe(true);
      expect(root.innerHTML).toBe(before);
    });
  });

  describe('paste (F13)', () => {
    it('inserts sanitised formatting and drops scripts, styles and tables', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">x</p>');
      caretAtEnd(root.querySelector('#p')!);
      const event = paste(root.querySelector('#p')!, {
        html: '<div class="Word" style="mso:1"><b>Bold</b><script>alert(1)</script><table><tr><td>cell</td></tr></table></div>',
      });
      expect(event.defaultPrevented).toBe(true);
      const html = root.innerHTML;
      expect(html).toContain('<b>Bold</b>');
      expect(html).not.toMatch(/script|<table|class=|style=/);
      expect(html).toContain('cell');
    });

    it('falls back to plain text when there is no HTML', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">x</p>');
      caretAtEnd(root.querySelector('#p')!);
      paste(root.querySelector('#p')!, { text: '<b>not markup</b>' });
      expect(root.querySelector('#p')!.textContent).toBe('x<b>not markup</b>');
      expect(root.querySelector('b')).toBeNull();
    });

    it('leaves pasting into an input to the input', () => {
      const { root, controller } = setup();
      controller.setHtml('<input id="i" type="text">');
      expect(paste(root.querySelector('#i')!, { text: 'abc' }).defaultPrevented).toBe(false);
    });

    it('records the paste as an undo step', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">x</p>');
      caretAtEnd(root.querySelector('#p')!);
      paste(root.querySelector('#p')!, { text: 'abc' });
      controller.undo();
      expect(root.querySelector('#p')!.textContent).toBe('x');
    });
  });

  describe('controls keep their state in the markup (F3, F4)', () => {
    it('text input, textarea, select, checkbox and radio write their state into attributes', () => {
      const { root, controller } = setup();
      controller.setHtml(
        '<input id="i" type="text"><textarea id="t"></textarea>' +
          '<select id="s"><option value="a">A</option><option value="b">B</option></select>' +
          '<input id="c" type="checkbox" value="v">' +
          '<input id="r1" type="radio" name="g" value="1"><input id="r2" type="radio" name="g" value="2" checked>'
      );
      const input = root.querySelector('#i') as HTMLInputElement;
      input.value = 'typed';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(input.getAttribute('value')).toBe('typed');

      const textarea = root.querySelector('#t') as HTMLTextAreaElement;
      textarea.value = 'one\ntwo\nthree';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      expect(textarea.textContent).toBe('one\ntwo\nthree');
      expect(textarea.getAttribute('rows')).toBe('3');

      const select = root.querySelector('#s') as HTMLSelectElement;
      select.value = 'b';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      expect(root.querySelector('#s option[value="b"]')!.hasAttribute('selected')).toBe(true);
      expect(root.querySelector('#s option[value="a"]')!.hasAttribute('selected')).toBe(false);

      const checkbox = root.querySelector('#c') as HTMLInputElement;
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      expect(checkbox.hasAttribute('checked')).toBe(true);

      const first = root.querySelector('#r1') as HTMLInputElement;
      first.checked = true;
      first.dispatchEvent(new Event('change', { bubbles: true }));
      expect(first.hasAttribute('checked')).toBe(true);
      expect(root.querySelector('#r2')!.hasAttribute('checked')).toBe(false);
      expect(root.innerHTML).toContain('value="typed"');
    });
  });

  describe('loading skeleton (F6)', () => {
    it('covers every section, blocks editing, and is removed again', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      controller.setLoading(true);
      expect(root.querySelectorAll('.form-section.skeleton').length).toBe(root.querySelectorAll('.form-section').length);
      expect(root.getAttribute('contenteditable')).toBe('false');
      expect(root.getAttribute('aria-busy')).toBe('true');
      expect(root.classList.contains('rr-loading')).toBe(true);

      controller.setLoading(false);
      expect(root.querySelectorAll('.skeleton')).toHaveLength(0);
      expect(root.getAttribute('contenteditable')).toBe('true');
      expect(root.getAttribute('aria-busy')).toBe('false');
    });

    it('turning loading off twice leaves it editable', () => {
      const { root, controller } = setup();
      controller.setLoading(true);
      controller.setLoading(false);
      controller.setLoading(false);
      expect(root.getAttribute('contenteditable')).toBe('true');
    });

    it('replacing the document while loading does not leave it stuck read-only', () => {
      const { root, controller } = setup();
      controller.setLoading(true);
      controller.setHtml(buildEditorHtml(template));
      controller.setLoading(false);
      expect(root.getAttribute('contenteditable')).toBe('true');
      expect(root.querySelectorAll('.skeleton')).toHaveLength(0);
    });

    it('refuses toolbar commands while it is read-only', () => {
      const { controller, changes } = setup();
      controller.setLoading(true);
      changes.length = 0;
      controller.exec('bold');
      expect(changes).toHaveLength(0);
    });
  });

  describe('suggestions', () => {
    it('applyResults writes into the document and is one undo step', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      const before = root.innerHTML;
      const outcome = controller.applyResults([
        { xpath: "//*[@id='brain']", value: '<p>Generated</p>', itemIds: ['F1'], contentType: null },
      ]);
      expect(outcome.applied).toBe(1);
      expect(root.querySelector('#brain')!.textContent).toBe('Generated');
      controller.undo();
      expect(root.innerHTML).toBe(before);
    });

    it('showUnplacedFindings lists them in Other', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      expect(controller.showUnplacedFindings([items[1]])).toBe(true);
      expect(root.querySelector('#Other')!.textContent).toContain('Sinuses');
    });
  });

  describe('sections and key images', () => {
    it('focusSection outlines the section (case-insensitive) and clearSectionFocus removes it', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      expect(controller.focusSection('findings')).toBe(true);
      expect(root.querySelector('[data-section-name="Findings"]')!.classList.contains('rr-section-focus')).toBe(true);
      controller.focusSection('Impression');
      expect(root.querySelectorAll('.rr-section-focus')).toHaveLength(1);
      controller.clearSectionFocus();
      expect(root.querySelectorAll('.rr-section-focus')).toHaveLength(0);
    });

    it('focusSection and getSectionRect return false / null for an unknown section', () => {
      const { controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      expect(controller.focusSection('Nope')).toBe(false);
      expect(controller.focusSection('')).toBe(false);
      expect(controller.getSectionRect('Nope')).toBeNull();
    });

    it('getSectionRect returns a box for a known section', () => {
      const { controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      expect(controller.getSectionRect('Findings')).toEqual({ top: 0, left: 0, width: 0, height: 0 });
    });

    it('setKeyImages replaces the images block of a template that has one', () => {
      const { root, controller } = setup();
      controller.setHtml(
        buildEditorHtml(template) + '<section data-section-name="Images"><div class="image-section-body"></div></section>'
      );
      controller.setKeyImages('<div class="image-section-body"><div id="imageNEW"></div></div>');
      expect(root.querySelector('#imageNEW')).not.toBeNull();
      expect(root.querySelectorAll('.image-section-body')).toHaveLength(1);
    });

    it('setKeyImages adds no block for a template without an images block when there are no images', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      const before = root.innerHTML;
      controller.setKeyImages(renderKeyImages([]));
      expect(root.innerHTML).toBe(before);
    });

    it('setKeyImages adds a labelled Key images block after the last section when the template has none', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template));
      controller.setKeyImages(renderKeyImages([IMAGE]));
      const block = root.querySelector('[data-key-images="auto"]')!;
      expect(block).not.toBeNull();
      expect(block.querySelector('h4')!.textContent).toBe('Key images');
      expect(block.querySelector('img[data-report-item="PIC1"]')).not.toBeNull();
      const sections = Array.from(root.querySelectorAll('section[data-section-name]'));
      expect(sections.at(-1)).toBe(block);
      // Again (another image change): still one block, with the new images.
      controller.setKeyImages(renderKeyImages([IMAGE, { ...IMAGE, itemID: 'PIC2' }]));
      expect(root.querySelectorAll('[data-key-images="auto"]')).toHaveLength(1);
      expect(root.querySelectorAll('[data-key-images="auto"] img')).toHaveLength(2);
      // The last image removed from Report data: the block goes too.
      controller.setKeyImages(renderKeyImages([]));
      expect(root.querySelector('[data-key-images="auto"]')).toBeNull();
      expect(root.querySelector('img[data-report-item]')).toBeNull();
    });

    it('setKeyImages uses the template\'s own images block and adds no second one', () => {
      const { root, controller } = setup();
      controller.setHtml(
        buildEditorHtml(template) + '<section data-section-name="Images"><div class="image-section-body"></div></section>'
      );
      controller.setKeyImages(renderKeyImages([IMAGE]));
      expect(root.querySelector('[data-key-images]')).toBeNull();
      expect(root.querySelectorAll('.image-section-body')).toHaveLength(1);
      expect(root.querySelector('section[data-section-name="Images"] img[data-report-item="PIC1"]')).not.toBeNull();
    });

    it('setKeyImages puts the Key images block before a signature block', () => {
      const { root, controller } = setup();
      controller.setHtml(buildEditorHtml(template) + '<div class="signature">Dr Synthetic</div>');
      controller.setKeyImages(renderKeyImages([IMAGE]));
      const block = root.querySelector('[data-key-images="auto"]')!;
      expect(block.nextElementSibling?.classList.contains('signature')).toBe(true);
    });
  });

  it('formatting commands do not throw without browser editing support', () => {
    const { controller } = setup();
    controller.setHtml('<p>text</p>');
    expect(() => controller.exec('bold')).not.toThrow();
    expect(controller.isActive('bold')).toBe(false);
  });

  it('destroy removes the listeners', () => {
    const { root, controller, changes } = setup();
    controller.setHtml('<p id="p">a</p>');
    controller.destroy();
    type(root, root.querySelector('#p')!, 'ab');
    expect(changes).toHaveLength(0);
  });
});
