import {
  DROP_PLACEHOLDER_ATTR,
  dataImageSrcsFromHtml,
  dataUrlToFile,
  imageFilesFromDataTransfer,
  moveDropPlaceholder,
  pasteCarriesImage,
  stripDataImages,
  stripDataImagesFromHtml,
} from '../../../src/reporting/editor/dropPaste';

function transfer(parts: { files?: File[]; html?: string; items?: DataTransferItem[] }): DataTransfer {
  const files = parts.files ?? [];
  return {
    files,
    items: parts.items ?? [],
    getData: (type: string) => (type === 'text/html' ? parts.html ?? '' : ''),
  } as unknown as DataTransfer;
}

describe('dropPaste', () => {
  it('collects image files from a drop or paste', () => {
    const png = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
    const txt = new File(['hi'], 'n.txt', { type: 'text/plain' });
    expect(imageFilesFromDataTransfer(transfer({ files: [png, txt] })).map(f => f.name)).toEqual(['a.png']);
  });

  it('adds one pasted image once, though the browser lists it as files and as items', () => {
    const listed = new File([new Uint8Array([1])], 'image.png', { type: 'image/png' });
    const fromItem = new File([new Uint8Array([1])], 'image.png', { type: 'image/png' });
    const item = { kind: 'file', type: 'image/png', getAsFile: () => fromItem } as unknown as DataTransferItem;
    expect(imageFilesFromDataTransfer(transfer({ files: [listed], items: [item] }))).toEqual([listed]);
    expect(imageFilesFromDataTransfer(transfer({ items: [item] }))).toEqual([fromItem]);
  });

  it('finds inlined data: images in pasted HTML and converts them to files', () => {
    const src = 'data:image/png;base64,AQID';
    const html = `<p><img src="${src}" alt=""></p>`;
    expect(dataImageSrcsFromHtml(html)).toEqual([src]);
    expect(pasteCarriesImage(transfer({ html }))).toBe(true);
    const file = dataUrlToFile(src, 'pasted-image');
    expect(file).toBeTruthy();
    expect((file as File).type).toBe('image/png');
  });

  it('strips leftover data: images from saved HTML, keeping stored /api/ pictures', () => {
    const html = stripDataImagesFromHtml(
      '<img src="data:image/png;base64,AAA" alt="gone"><img src="data:image/png;base64,BBB" data-image-src="/api/StructuredReport/Image?itemId=1" alt="kept">'
    );
    expect(html).not.toContain('data:image');
    expect(html).toContain('/api/StructuredReport/Image?itemId=1');
    expect(html).toContain('alt="kept"');
    expect(html).not.toContain('gone');
  });

  it('moves a live drop placeholder to the caret and clears it with stripDataImages', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    root.innerHTML = '<p id="host">hello</p>';
    const host = root.querySelector('#host') as HTMLElement;
    const range = document.createRange();
    range.setStart(host.firstChild as Text, 2);
    range.collapse(true);
    const doc = root.ownerDocument as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
    doc.caretRangeFromPoint = () => range;
    const node = moveDropPlaceholder(root, 1, 1);
    expect(node.getAttribute(DROP_PLACEHOLDER_ATTR)).toBe('');
    expect(root.contains(node)).toBe(true);
    stripDataImages(root);
    expect(root.querySelector(`[${DROP_PLACEHOLDER_ATTR}]`)).toBeNull();
    root.remove();
  });

  it('strips uppercase DATA:, blob: and javascript: image URLs, keeping a stored address', () => {
    const html = stripDataImagesFromHtml(
      '<img src=" DATA:image/png;base64,AAA " alt="gone"><img src="blob:http://localhost/x" alt="blob"><img src="javascript:alert(1)" alt="js"><img src="blob:http://localhost/y" data-image-src="/api/StructuredReport/Image?itemId=1" alt="kept">'
    );
    expect(html).not.toMatch(/DATA:|blob:|javascript:/i);
    expect(html).not.toContain('gone');
    expect(html).toContain('alt="kept"');
    expect(html).toContain('/api/StructuredReport/Image?itemId=1');
  });

  it('converts an uppercase DATA: URL with leading space to a file', () => {
    const file = dataUrlToFile(' DATA:image/png;base64,AQID ', 'pasted-image');
    expect(file).toBeTruthy();
    expect((file as File).type).toBe('image/png');
  });
});
