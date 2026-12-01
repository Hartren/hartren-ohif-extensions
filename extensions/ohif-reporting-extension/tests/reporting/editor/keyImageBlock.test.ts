/**
 * Key images in the viewer: a drop, a move, a delete or a redraw keeps
 * every picture of the Key images block in its own holder, so each one can be selected and resized.
 */
import { renderKeyImages } from '../../../src/reporting/template/templateHtml';
import { EditorController } from '../../../src/reporting/editor/EditorController';
import { DROP_PLACEHOLDER_ATTR } from '../../../src/reporting/editor/dropPaste';

const src = (id: string) => `/api/StructuredReport/Image?itemId=${id}`;
const imageItem = (id: string) => ({ itemID: id, itemType: 'Image', itemText: src(id) });

function setup() {
  document.body.innerHTML = '<div id="editor"></div>';
  const root = document.getElementById('editor') as HTMLElement;
  const controller = new EditorController(root, { historyDebounceMs: 400 });
  controller.setHtml('<div class="panel-body"><section id="Impression" data-section-name="Impression"><div data-generative>Impression</div></section></div>');
  controller.setKeyImages(renderKeyImages(['uIg59G9K', '6MvQDdVB', 'UYmLce2Q'].map(imageItem)));
  return { root, controller };
}

const pic = (root: HTMLElement, id: string) => root.querySelector(`img[data-report-item="${id}"]`) as HTMLElement;
const gridOrder = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('.sc-image-container > .key-image__item > img')).map(img => img.getAttribute('data-report-item'));
const emptyHolders = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('.key-image__item')).filter(holder => !holder.querySelector('img')).map(holder => holder.id);
const looseInBlock = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[data-key-images] img[data-report-item]'))
    .filter(img => !img.closest('.sc-image-container .key-image__item'))
    .map(img => img.getAttribute('data-report-item'));
const placeholderBefore = (node: Element) => {
  const marker = document.createElement('span');
  marker.setAttribute(DROP_PLACEHOLDER_ATTR, '');
  node.before(marker);
  return marker;
};

describe('Key images block', () => {
  it('moving a picture within the block keeps it in its own holder and leaves no empty holder', () => {
    const { root, controller } = setup();
    // A real drop's target is the element under the pointer: the next picture.
    expect(controller.moveImage('uIg59G9K', pic(root, 'UYmLce2Q'))).toBe(true);
    expect(looseInBlock(root)).toEqual([]);
    expect(emptyHolders(root)).toEqual([]);
    expect(pic(root, 'uIg59G9K').parentElement!.id).toBe('imageuIg59G9K');
  });

  it('a move uses the drop placeholder even though the drop target is not the placeholder', () => {
    const { root, controller } = setup();
    placeholderBefore(root.querySelector('#image6MvQDdVB')!);
    expect(controller.moveImage('UYmLce2Q', pic(root, 'uIg59G9K'))).toBe(true);
    expect(gridOrder(root)).toEqual(['uIg59G9K', 'UYmLce2Q', '6MvQDdVB']);
    expect(root.querySelector(`[${DROP_PLACEHOLDER_ATTR}]`)).toBeNull();
  });

  it('moving a picture out of the block to a field takes no empty holder with it', () => {
    const { root, controller } = setup();
    const field = root.querySelector('[data-generative]')!;
    const marker = document.createElement('span');
    marker.setAttribute(DROP_PLACEHOLDER_ATTR, '');
    field.appendChild(marker);
    expect(controller.moveImage('6MvQDdVB', pic(root, 'UYmLce2Q'))).toBe(true);
    expect(pic(root, '6MvQDdVB').parentElement).toBe(field);
    expect(root.querySelector('#image6MvQDdVB')).toBeNull();
  });

  it('a picture inserted on the block gets a holder in the grid, at the drop placeholder', () => {
    const { root, controller } = setup();
    placeholderBefore(root.querySelector('#imageUYmLce2Q')!);
    controller.insertImage({ itemId: 'NEW1', storedSrc: src('NEW1'), displaySrc: 'blob:new1' }, pic(root, 'uIg59G9K'));
    expect(gridOrder(root)).toEqual(['uIg59G9K', '6MvQDdVB', 'NEW1', 'UYmLce2Q']);
    const placed = pic(root, 'NEW1');
    expect(placed.parentElement!.id).toBe('imageNEW1');
    expect(placed.classList.contains('key-image-img')).toBe(true);
    expect(placed.getAttribute('width')).toBe('217px');
  });

  it('placing a picture with the cursor in the Key images block puts it in a holder in the grid', () => {
    const { root, controller } = setup();
    const range = document.createRange();
    range.selectNodeContents(root.querySelector('[data-key-images] h4')!);
    range.collapse(false);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    controller.insertImage({ itemId: 'NEW3', storedSrc: src('NEW3') });
    expect(pic(root, 'NEW3').parentElement!.id).toBe('imageNEW3');
    expect(looseInBlock(root)).toEqual([]);
  });

  it('inserting a picture already in the block on the block keeps one copy', () => {
    const { root, controller } = setup();
    controller.insertImage({ itemId: 'UYmLce2Q', storedSrc: src('UYmLce2Q') }, root.querySelector('.sc-image-container'));
    expect(root.querySelectorAll('img[data-report-item="UYmLce2Q"]')).toHaveLength(1);
    expect(emptyHolders(root)).toEqual([]);
  });

  it('removeImage removes the holder too', () => {
    const { root, controller } = setup();
    controller.removeImage('6MvQDdVB');
    expect(root.querySelector('#image6MvQDdVB')).toBeNull();
    expect(gridOrder(root)).toEqual(['uIg59G9K', 'UYmLce2Q']);
  });

  it('the redraw never puts an id on the letter twice, also when an older drop left a picture loose in the block', () => {
    const { root, controller } = setup();
    // As the standalone report editor used to save it: uIg59G9K moved out of its holder to the end of the section, hWzIKabR loose.
    const section = root.querySelector('[data-key-images]')!;
    const loose = pic(root, 'uIg59G9K');
    section.appendChild(loose);
    section.insertAdjacentHTML('beforeend', `<img data-report-item="hWzIKabR" src="${src('hWzIKabR')}" width="373px">`);
    controller.setKeyImages(renderKeyImages(['uIg59G9K', 'UYmLce2Q', 'hWzIKabR'].map(imageItem)));
    const ids = Array.from(root.querySelectorAll('img[data-report-item]')).map(img => img.getAttribute('data-report-item'));
    expect(ids.sort()).toEqual(['UYmLce2Q', 'hWzIKabR', 'uIg59G9K']);
    expect(root.contains(loose)).toBe(true);
  });

  it('the redraw keeps the size a picture in the grid was resized to', () => {
    const { root, controller } = setup();
    const picture = pic(root, 'UYmLce2Q');
    picture.setAttribute('width', '307px');
    picture.removeAttribute('height');
    picture.style.width = '307px';
    controller.setKeyImages(renderKeyImages(['uIg59G9K', 'UYmLce2Q', 'NEW2'].map(imageItem)));
    const redrawn = pic(root, 'UYmLce2Q');
    expect(redrawn.getAttribute('width')).toBe('307px');
    expect(redrawn.hasAttribute('height')).toBe(false);
    expect(pic(root, 'NEW2').getAttribute('width')).toBe('217');
  });

  it('the saved letter keeps no selection or just-placed marks from the standalone report editor', () => {
    const { root, controller } = setup();
    pic(root, 'uIg59G9K').classList.add('is-selected', 'hartren-new');
    const saved = controller.getHtml();
    expect(saved).not.toMatch(/is-selected|hartren-new/);
    expect(saved).toMatch(/class="key-image-img"/);
    expect(pic(root, 'uIg59G9K').classList.contains('is-selected')).toBe(true);
  });
});

describe('A letter with no Key images block gets one when a picture is added', () => {
  function bare(extra = '') {
    document.body.innerHTML = '<div id="editor"></div>';
    const root = document.getElementById('editor') as HTMLElement;
    const controller = new EditorController(root, { historyDebounceMs: 400 });
    controller.setHtml(
      `<div class="panel-body"><section id="Findings" data-section-name="Findings"><header>Findings</header><div data-generative>F</div></section><section id="Impression" data-section-name="Impression"><header>Impression</header><div data-generative>I</div></section>${extra}</div>`
    );
    return { root, controller };
  }

  it('insertImage with no drop spot creates the Key images section after the last section and puts the picture in a holder', () => {
    const { root, controller } = bare();
    expect(controller.insertImage({ itemId: 'NEW1', storedSrc: src('NEW1') })).toBe(true);
    const block = root.querySelector('section#KeyImages[data-key-images="auto"]') as HTMLElement;
    expect(block).not.toBeNull();
    expect(block.querySelector('h4')!.textContent).toBe('Key images');
    expect(block.previousElementSibling!.id).toBe('Impression');
    expect(pic(root, 'NEW1').parentElement!.id).toBe('imageNEW1');
    expect(pic(root, 'NEW1').closest('.image-section-body > .sc-image-container > .key-image__item')).not.toBeNull();
    controller.insertImage({ itemId: 'NEW2', storedSrc: src('NEW2') });
    expect(root.querySelectorAll('[data-key-images]')).toHaveLength(1);
    expect(gridOrder(root)).toEqual(['NEW1', 'NEW2']);
  });

  it('the created section goes before the signature', () => {
    const { root, controller } = bare('<div class="rr-signature">Signed</div>');
    controller.insertImage({ itemId: 'NEW1', storedSrc: src('NEW1') });
    const block = root.querySelector('[data-key-images]')!;
    expect(block.nextElementSibling!.className).toBe('rr-signature');
  });

  it('a drop on a section heading creates the section; a drop in a field stays in the field', () => {
    const { root, controller } = bare();
    controller.insertImage({ itemId: 'HEAD', storedSrc: src('HEAD') }, root.querySelector('#Findings header'));
    expect(pic(root, 'HEAD').closest('[data-key-images] .key-image__item')).not.toBeNull();
    const field = root.querySelector('#Impression [data-generative]')!;
    const { root: root2, controller: controller2 } = bare();
    controller2.insertImage({ itemId: 'FIELD', storedSrc: src('FIELD') }, root2.querySelector('#Impression [data-generative]'));
    expect(pic(root2, 'FIELD').parentElement).toBe(root2.querySelector('#Impression [data-generative]'));
    expect(root2.querySelector('[data-key-images]')).toBeNull();
    expect(field).toBeTruthy();
  });

  it('a template images block is used: no second Key images section', () => {
    const { root, controller } = bare('<section data-section-name="Images"><header>Images</header><div class="image-section-body"></div></section>');
    controller.insertImage({ itemId: 'TPL', storedSrc: src('TPL') });
    expect(root.querySelector('[data-key-images]')).toBeNull();
    expect(pic(root, 'TPL').closest('.image-section-body')!.parentElement!.getAttribute('data-section-name')).toBe('Images');
  });

  it('a later redraw from Report data keeps the picture once, in the created section', () => {
    const { root, controller } = bare();
    controller.insertImage({ itemId: 'NEW1', storedSrc: src('NEW1') });
    controller.setKeyImages(renderKeyImages([imageItem('NEW1')]));
    expect(root.querySelectorAll('img[data-report-item="NEW1"]')).toHaveLength(1);
    expect(root.querySelectorAll('[data-key-images]')).toHaveLength(1);
  });
});
