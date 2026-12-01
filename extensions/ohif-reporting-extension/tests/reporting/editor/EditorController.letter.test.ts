import { rawTemplate } from '../../__fixtures__/templates';
import { normaliseTemplates } from '../../../src/reporting/template/normaliseTemplates';
import { buildEditorHtml } from '../../../src/reporting/template/templateHtml';
import {
  DEFAULT_FORMAT_STATE,
  EditorController,
  fontNameOf,
  fontSizeKeyOf,
} from '../../../src/reporting/editor/EditorController';
import { PLACEHOLDER_IMAGE } from '../../../src/reporting/editor/images';
import { IMAGE_RETRY_DELAYS_MS } from '../../../src/reporting/editor/EditorController';

const [template] = normaliseTemplates([rawTemplate()]);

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

const STORED = '/api/StructuredReport/Image?session=s&structuredReportId=r&itemId=IMG1';
/** How the address reads inside an attribute of saved markup. */
const STORED_IN_MARKUP = STORED.replace(/&/g, '&amp;');
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('EditorController: the lock of a signed letter', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('stops all editing, and says so to assistive technology', () => {
    const { root, controller } = setup();
    controller.setHtml(buildEditorHtml(template));
    controller.setLocked(true);
    expect(controller.isLocked()).toBe(true);
    expect(controller.isEditable()).toBe(false);
    expect(root.getAttribute('contenteditable')).toBe('false');
    expect(root.getAttribute('aria-readonly')).toBe('true');
    expect(root.classList.contains('rr-locked')).toBe(true);
  });

  it('disables every form control without touching the saved markup', () => {
    const { root, controller } = setup();
    controller.setHtml('<input type="text" value="a"><select><option>x</option></select><textarea>t</textarea>');
    const before = controller.getHtml();
    controller.setLocked(true);
    root.querySelectorAll('input, select, textarea').forEach(control => {
      expect((control as HTMLInputElement).disabled).toBe(true);
    });
    expect(controller.getHtml()).toBe(before);
    expect(controller.getHtml()).not.toContain('disabled');
  });

  it('disables the controls of a document that is put in while locked', () => {
    const { root, controller } = setup();
    controller.setLocked(true);
    controller.setHtml('<input type="text">');
    expect((root.querySelector('input') as HTMLInputElement).disabled).toBe(true);
  });

  it('gives editing back when unlocked', () => {
    const { root, controller } = setup();
    controller.setHtml('<input type="text">');
    controller.setLocked(true);
    controller.setLocked(false);
    expect(root.getAttribute('contenteditable')).toBe('true');
    expect((root.querySelector('input') as HTMLInputElement).disabled).toBe(false);
    expect(root.classList.contains('rr-locked')).toBe(false);
  });

  it('read-only (before Edit): no typing or picking, the lock is not saved, and Generate still applies', () => {
    const { root, controller } = setup();
    controller.setHtml('<input type="text" value="a"><select><option>x</option></select>');
    const before = controller.getHtml();
    controller.setReadOnly(true);
    expect(controller.isReadOnly()).toBe(true);
    expect(controller.isLocked()).toBe(false);
    expect(controller.isEditable()).toBe(false);
    expect(root.getAttribute('contenteditable')).toBe('false');
    expect(root.getAttribute('aria-readonly')).toBe('true');
    expect(root.classList.contains('rr-readonly')).toBe(true);
    expect((root.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(controller.getHtml()).toBe(before);
    expect(controller.getHtml()).not.toContain('disabled');

    controller.setHtml('<select><option>y</option></select>');
    expect((root.querySelector('select') as HTMLSelectElement).disabled).toBe(true);

    controller.setLoading(true);
    controller.setLoading(false);
    expect(root.getAttribute('contenteditable')).toBe('false');

    controller.setReadOnly(false);
    expect(root.getAttribute('contenteditable')).toBe('true');
    expect(root.getAttribute('aria-readonly')).toBe('false');
    expect((root.querySelector('select') as HTMLSelectElement).disabled).toBe(false);
  });

  it('stays locked through loading: the skeleton going away does not unlock', () => {
    const { root, controller } = setup();
    controller.setLocked(true);
    controller.setLoading(true);
    controller.setLoading(false);
    expect(root.getAttribute('contenteditable')).toBe('false');
  });

  it('stays read-only while loading even when not locked, and is editable again after', () => {
    const { root, controller } = setup();
    controller.setLoading(true);
    expect(root.getAttribute('contenteditable')).toBe('false');
    controller.setLoading(false);
    expect(root.getAttribute('contenteditable')).toBe('true');
  });

  it('refuses undo, redo and formatting while locked', () => {
    const { root, controller } = setup();
    controller.setHtml('<p>one</p>');
    root.innerHTML = '<p>two</p>';
    root.dispatchEvent(new Event('input', { bubbles: true }));
    jest.advanceTimersByTime(500);
    expect(controller.canUndo()).toBe(true);

    controller.setLocked(true);
    expect(controller.canUndo()).toBe(false);
    expect(controller.canRedo()).toBe(false);
    controller.undo();
    expect(root.innerHTML).toBe('<p>two</p>');

    const exec = jest.fn();
    (document as any).execCommand = exec;
    controller.exec('bold');
    expect(exec).not.toHaveBeenCalled();
    delete (document as any).execCommand;
  });

  it('ignores a paste and Enter while locked', () => {
    const { root, controller } = setup();
    controller.setHtml('<p>keep</p>');
    controller.setLocked(true);

    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'pasted text' } });
    root.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(root.textContent).toBe('keep');

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    root.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(root.querySelectorAll('br')).toHaveLength(0);
  });

  it('refuses to place an image while locked', () => {
    const { controller } = setup();
    controller.setHtml('<section data-section-name="A"></section>');
    controller.setLocked(true);
    expect(controller.insertImage({ itemId: 'I', storedSrc: 'data:image/png;base64,AAAA', displaySrc: '' })).toBe(false);
  });
});

describe('EditorController: formatting', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    delete (document as any).execCommand;
  });

  function withExec() {
    const calls: Array<[string, string | undefined]> = [];
    (document as any).execCommand = jest.fn((command: string, _ui: boolean, value?: string) => {
      calls.push([command, value]);
      return true;
    });
    return calls;
  }

  it.each([
    ['indent', undefined],
    ['outdent', undefined],
    ['bold', undefined],
  ] as const)('runs %s', (command, value) => {
    const { controller, changes } = setup();
    controller.setHtml('<p>text</p>');
    const calls = withExec();
    controller.exec(command, value);
    expect(calls).toEqual([[command, undefined]]);
    expect(changes).toContain('change');
  });

  it.each([
    ['fontName', 'Georgia'],
    ['fontSize', '4'],
    ['foreColor', '#c0392b'],
  ] as const)('runs %s with spans, not <font> elements', (command, value) => {
    const { controller } = setup();
    controller.setHtml('<p>text</p>');
    const calls = withExec();
    controller.exec(command, value);
    expect(calls).toEqual([
      ['styleWithCSS', 'true'],
      [command, value],
    ]);
  });

  it('puts the cursor back before a command when a toolbar control took the focus', () => {
    const { root, controller } = setup();
    controller.setHtml('<p id="p">hello world</p>');
    const text = root.querySelector('#p')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 5);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));

    // focus leaves the document (a toolbar select): the selection is no longer inside it
    selection.removeAllRanges();
    const calls = withExec();
    controller.exec('fontName', 'Arial');

    expect(calls[calls.length - 1]).toEqual(['fontName', 'Arial']);
    expect(document.getSelection()!.toString()).toBe('hello');
  });

  it('keeps working when the browser has no execCommand', () => {
    const { controller } = setup();
    controller.setHtml('<p>text</p>');
    expect(() => controller.exec('bold')).not.toThrow();
  });

  describe('format state', () => {
    it('is the default when the cursor is not in the document', () => {
      const { controller } = setup();
      controller.setHtml('<p>text</p>');
      document.getSelection()!.removeAllRanges();
      expect(controller.getFormatState()).toEqual(DEFAULT_FORMAT_STATE);
    });

    it('reads font, size, colour and emphasis of the text at the cursor', () => {
      const { root, controller } = setup();
      controller.setHtml(
        '<p id="p" style="font-family: Georgia, serif; font-size: 18px; color: rgb(192, 57, 43); font-weight: 700; font-style: italic; text-decoration: underline">x</p>'
      );
      const text = root.querySelector('#p')!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 0);
      range.collapse(true);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      expect(controller.getFormatState()).toEqual({
        font: 'Georgia',
        size: '4',
        color: '#c0392b',
        bold: true,
        italic: true,
        underline: true,
      });
    });

    it.each([
      ['"Palatino Linotype", Palatino, serif', 'Palatino'],
      ['Georgia, serif', 'Georgia'],
      ['"Times New Roman", Times', 'Times New Roman'],
      ['Arial, Helvetica', 'Arial'],
      ['Helvetica Neue', 'Arial'],
      ['"Courier New", monospace', 'Courier New'],
      ['Comic Sans MS', 'Palatino'],
      ['', 'Palatino'],
    ])('names the font of "%s" as %s', (family, name) => {
      expect(fontNameOf(family)).toBe(name);
    });

    it.each([
      [11, '2'],
      [15.9, '2'],
      [16, '3'],
      [17.9, '3'],
      [18, '4'],
      [23.9, '4'],
      [24, '5'],
      [40, '5'],
    ])('maps %ipx to size %s', (px, key) => {
      expect(fontSizeKeyOf(px)).toBe(key);
    });
  });
});

describe('EditorController: images', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const withStoredImage = (controller: EditorController) =>
    controller.setHtml(
      `<section data-section-name="Images"><div data-generative></div><img src="${STORED}" alt="Key image"></section>`
    );

  it('does not let the browser request a stored image without a token', () => {
    const { root, controller } = setup();
    withStoredImage(controller);
    const image = root.querySelector('img')!;
    expect(image.getAttribute('src')).toBe(PLACEHOLDER_IMAGE);
    expect(image.getAttribute('data-image-src')).toBe(STORED);
    expect(image.getAttribute('data-report-item')).toBe('IMG1');
  });

  it('shows the fetched picture, and keeps the address for saving', async () => {
    jest.useRealTimers();
    const { root, controller } = setup();
    const resolve = jest.fn(async () => 'blob:http://viewer/abc');
    controller.setImageResolver(resolve);
    withStoredImage(controller);
    await flush();
    const image = root.querySelector('img')!;
    expect(resolve).toHaveBeenCalledWith(STORED, 'IMG1');
    expect(image.getAttribute('src')).toBe('blob:http://viewer/abc');

    const saved = controller.getHtml();
    expect(saved).toContain(`src="${STORED_IN_MARKUP}"`);
    expect(saved).not.toContain('blob:');
    expect(saved).not.toContain('data-image-src');
  });

  it('fetches pictures for a resolver that is set after the document', async () => {
    jest.useRealTimers();
    const { root, controller } = setup();
    withStoredImage(controller);
    controller.setImageResolver(async () => 'blob:late');
    await flush();
    expect(root.querySelector('img')!.getAttribute('src')).toBe('blob:late');
  });

  it('leaves the placeholder when there is no picture, and when the fetch fails', async () => {
    jest.useRealTimers();
    const { root, controller } = setup();
    controller.setImageResolver(async () => null);
    withStoredImage(controller);
    await flush();
    expect(root.querySelector('img')!.getAttribute('src')).toBe(PLACEHOLDER_IMAGE);

    controller.setImageResolver(async () => {
      throw new Error('offline');
    });
    await flush();
    expect(root.querySelector('img')!.getAttribute('src')).toBe(PLACEHOLDER_IMAGE);
  });

  it('tries a picture that could not be fetched again on its own, without a click', async () => {
    const { root, controller } = setup();
    const resolve = jest.fn().mockResolvedValueOnce(null).mockResolvedValue('blob:ready');
    controller.setImageResolver(resolve);
    withStoredImage(controller);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(root.querySelector('img')!.getAttribute('src')).toBe(PLACEHOLDER_IMAGE);
    jest.advanceTimersByTime(IMAGE_RETRY_DELAYS_MS[0]);
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }
    expect(root.querySelector('img')!.getAttribute('src')).toBe('blob:ready');
  });

  it('stops trying a missing picture after a few tries', async () => {
    const { controller } = setup();
    const resolve = jest.fn(async () => null);
    controller.setImageResolver(resolve);
    withStoredImage(controller);
    for (let round = 0; round < IMAGE_RETRY_DELAYS_MS.length + 3; round += 1) {
      for (let i = 0; i < 5; i += 1) {
        await Promise.resolve();
      }
      jest.advanceTimersByTime(10_000);
    }
    const calls = resolve.mock.calls.length;
    jest.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(resolve.mock.calls.length).toBe(calls);
    expect(calls).toBeLessThanOrEqual(IMAGE_RETRY_DELAYS_MS.length + 3);
    controller.destroy();
  });

  it('moves a placed image to another section as the same element, keeping its picture', () => {
    const { root, controller } = setup();
    controller.setHtml('<section id="a"><p>A</p></section><section id="b"><p>B</p></section>');
    controller.insertImage({ itemId: 'IMG1', storedSrc: 'data:image/png;base64,AAAA' }, root.querySelector('#a'));
    const picture = root.querySelector('img[data-report-item="IMG1"]')!;
    expect(controller.moveImage('IMG1', root.querySelector('#b p'))).toBe(true);
    const moved = root.querySelectorAll('img[data-report-item="IMG1"]');
    expect(moved).toHaveLength(1);
    expect(moved[0]).toBe(picture);
    expect(root.querySelector('#b')!.contains(picture)).toBe(true);
    expect(picture.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(controller.moveImage('MISSING', root.querySelector('#a'))).toBe(false);
  });

  it('does not put a late picture into a document that has changed', async () => {
    jest.useRealTimers();
    const { root, controller } = setup();
    let answer: (url: string) => void = () => undefined;
    controller.setImageResolver(() => new Promise<string>(resolve => (answer = resolve)));
    withStoredImage(controller);
    controller.setHtml('<p>another document</p>');
    answer('blob:too-late');
    await flush();
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toBe('another document');
  });

  it('fetches the picture again after an undo brings the placeholder back', async () => {
    jest.useRealTimers();
    const { root, controller } = setup({ historyDebounceMs: 0 });
    controller.setImageResolver(async () => 'blob:pic');
    withStoredImage(controller);
    await flush();
    root.querySelector('[data-generative]')!.textContent = 'typed';
    root.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 5));
    controller.undo();
    await flush();
    expect(root.querySelector('img')!.getAttribute('src')).toBe('blob:pic');
  });

  describe('placing an image on the letter', () => {
    const image = { itemId: 'IMG1', storedSrc: STORED, displaySrc: 'blob:pic', alt: 'Key image' };

    it('puts it inside the field it was dropped on', () => {
      const { root, controller, changes } = setup();
      controller.setHtml(
        '<section data-section-name="Findings"><div id="liver"><div data-generative id="g1"></div></div></section>'
      );
      const field = root.querySelector('#g1')!;
      expect(controller.insertImage(image, field)).toBe(true);
      expect(field.querySelector('img')!.getAttribute('data-report-item')).toBe('IMG1');
      expect(field.querySelector('img')!.getAttribute('src')).toBe('blob:pic');
      expect(field.querySelector('img')!.getAttribute('data-image-src')).toBe(STORED);
      expect(changes).toContain('change');
    });

    it('puts it inside the field when the drop was on the field container, around its editable part', () => {
      const { root, controller } = setup();
      controller.setHtml(
        '<section data-section-name="Findings"><div id="liver" data-field-type="GENERATIVE"><div data-generative id="g1"></div></div></section>'
      );
      expect(controller.insertImage(image, root.querySelector('#liver'))).toBe(true);
      expect(root.querySelector('#g1 img')!.getAttribute('data-report-item')).toBe('IMG1');
      expect(root.querySelector('section > img')).toBeNull(); // not in the section next to the field
    });

    it('falls back to the section when the field it was dropped on has no editable part', () => {
      const { root, controller } = setup();
      controller.setHtml(
        '<section data-section-name="Findings"><div id="plain" data-field-type="TEXT"><span>fixed</span></div></section>'
      );
      expect(controller.insertImage(image, root.querySelector('#plain'))).toBe(true);
      expect(root.querySelector('#plain img')).toBeNull();
      expect(root.querySelector('section > img')).not.toBeNull();
    });

    it('a drop on a section heading of a letter with no Key images block goes in a new Key images section', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="Findings" id="sec"><h4 id="h">Findings</h4></section>');
      controller.insertImage(image, root.querySelector('#h'));
      expect(root.querySelector('#sec > img')).toBeNull();
      expect(root.querySelector('#sec + section[data-key-images] .key-image__item > img')).not.toBeNull();
    });

    it('puts it at the cursor when nothing was dropped and the cursor is in a field', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="A"><div data-generative><p id="p">hello</p></div></section>');
      const range = document.createRange();
      range.setStart(root.querySelector('#p')!.firstChild!, 2);
      range.collapse(true);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      controller.insertImage(image);
      expect(root.querySelector('#p')!.textContent).toBe('hello');
      expect(root.querySelector('#p img')).not.toBeNull();
      expect(root.querySelector('[data-key-images]')).toBeNull();
    });

    it('a cursor outside any field puts it in a new Key images section, not in the text', () => {
      const { root, controller } = setup();
      controller.setHtml('<p id="p">hello</p>');
      const range = document.createRange();
      range.setStart(root.querySelector('#p')!.firstChild!, 2);
      range.collapse(true);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      controller.insertImage(image);
      expect(root.querySelector('#p img')).toBeNull();
      expect(root.querySelector('[data-key-images] .key-image__item > img')).not.toBeNull();
    });

    it('with no cursor and no target it goes in a new Key images section at the end', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="A"><p>a</p></section>');
      document.getSelection()!.removeAllRanges();
      controller.insertImage(image);
      expect(root.lastElementChild!.getAttribute('data-key-images')).toBe('auto');
      expect(root.querySelector('[data-key-images] .key-image__item > img')!.getAttribute('data-report-item')).toBe('IMG1');
    });

    it('a target outside the document is ignored', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="A"></section>');
      const outside = document.createElement('div');
      document.body.appendChild(outside);
      controller.insertImage(image, outside);
      expect(outside.querySelector('img')).toBeNull();
      expect(root.querySelector('img')).not.toBeNull();
    });

    it('an image that is not a stored one keeps its own address', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="A"></section>');
      controller.insertImage({ itemId: 'D', storedSrc: 'data:image/png;base64,AAAA', displaySrc: '' });
      const placed = root.querySelector('img')!;
      expect(placed.getAttribute('src')).toBe('data:image/png;base64,AAAA');
      expect(placed.hasAttribute('data-image-src')).toBe(false);
      expect(controller.getHtml()).not.toContain('data:image');
    });

    it('can be undone', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="A"></section>');
      controller.insertImage(image, root.querySelector('section'));
      expect(root.querySelector('img')).not.toBeNull();
      controller.undo();
      expect(root.querySelector('img')).toBeNull();
    });

    it('saves the placed image by its stored address, not the blob', () => {
      const { root, controller } = setup();
      controller.setHtml('<section data-section-name="A"></section>');
      controller.insertImage(image, root.querySelector('section'));
      const saved = controller.getHtml();
      expect(saved).toContain(`src="${STORED_IN_MARKUP}"`);
      expect(saved).toContain('data-report-item="IMG1"');
      expect(saved).not.toContain('blob:');
    });
  });

  describe('taking an image off the letter', () => {
    it('removes every placement of that image and no other', () => {
      const { root, controller } = setup();
      controller.setHtml(
        '<section data-section-name="A"><img data-report-item="A1" src="data:image/png;base64,AAAA"><img data-report-item="A1" src="data:image/png;base64,AAAA"><img data-report-item="B2" src="data:image/png;base64,BBBB"></section>'
      );
      controller.removeImage('A1');
      const remaining = Array.from(root.querySelectorAll('img')).map(image => image.getAttribute('data-report-item'));
      expect(remaining).toEqual(['B2']);
    });

    it('is quiet when the image is not on the letter', () => {
      const { controller } = setup();
      controller.setHtml('<p>x</p>');
      expect(() => controller.removeImage('nope')).not.toThrow();
      expect(controller.canUndo()).toBe(false);
    });
  });
});
