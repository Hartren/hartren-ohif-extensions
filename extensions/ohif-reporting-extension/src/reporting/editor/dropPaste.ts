/** Live drop placeholder that follows the pointer over the report. */
export const DROP_PLACEHOLDER_ATTR = 'data-image-drop-placeholder';
export const DROP_PLACEHOLDER_CLASS = 'rr-image-drop-placeholder';

/** Default width of a newly placed image, saved as a width attribute. */
export const DEFAULT_IMAGE_WIDTH = '50%';

export function dropPlaceholderOf(root: ParentNode | null | undefined): HTMLElement | null {
  return root?.querySelector?.(`[${DROP_PLACEHOLDER_ATTR}]`) ?? null;
}

export function clearDropPlaceholder(root: ParentNode | null | undefined): void {
  dropPlaceholderOf(root)?.remove();
}

export function setImageWidth(img: HTMLElement, width: string): void {
  const value = width || DEFAULT_IMAGE_WIDTH;
  img.setAttribute('width', value);
  img.style.width = value;
  img.style.maxWidth = '100%';
}

export function caretRangeFromPoint(root: HTMLElement, x: number, y: number): Range | null {
  const doc = root.ownerDocument;
  let range: Range | null = null;
  if (typeof doc.caretRangeFromPoint === 'function') {
    range = doc.caretRangeFromPoint(x, y);
  } else {
    const caretPositionFromPoint = (
      doc as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
    ).caretPositionFromPoint;
    const pos = caretPositionFromPoint?.call(doc, x, y);
    if (pos?.offsetNode) {
      range = doc.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
    }
  }
  if (range && root.contains(range.startContainer)) {
    return range;
  }
  const hit = typeof doc.elementFromPoint === 'function' ? doc.elementFromPoint(x, y) : null;
  if (!hit || !root.contains(hit)) {
    return null;
  }
  const host =
    hit.closest?.('[data-generative]') ||
    hit.closest?.('[data-field-type]') ||
    hit.closest?.('section, .form-section') ||
    root;
  const end = doc.createRange();
  end.selectNodeContents(host);
  end.collapse(false);
  return end;
}

export function moveDropPlaceholder(root: HTMLElement, x: number, y: number): HTMLElement {
  const range = caretRangeFromPoint(root, x, y);
  let node = dropPlaceholderOf(root);
  if (!node) {
    node = root.ownerDocument.createElement('span');
    node.setAttribute(DROP_PLACEHOLDER_ATTR, '');
    node.className = DROP_PLACEHOLDER_CLASS;
    node.setAttribute('aria-hidden', 'true');
  }
  if (range) {
    const start = range.startContainer;
    if (start === node || node.contains(start)) {
      return node;
    }
    range.insertNode(node);
  } else if (!root.contains(node)) {
    root.appendChild(node);
  }
  return node;
}

export function imageFilesFromDataTransfer(data: DataTransfer | null | undefined): File[] {
  if (!data) {
    return [];
  }
  const files: File[] = [];
  const seen = new Set<File>();
  const add = (file: File | null) => {
    if (file && file.type.startsWith('image/') && !seen.has(file)) {
      seen.add(file);
      files.push(file);
    }
  };
  Array.from(data.files || []).forEach(file => add(file));
  if (files.length) {
    // Browsers list one pasted image in both the files list and the items, as two different File
    // objects. Reading both would add the image twice.
    return files;
  }
  Array.from(data.items || []).forEach(item => {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      add(item.getAsFile());
    }
  });
  return files;
}

export function dataImageSrcsFromHtml(html: string): string[] {
  if (!html) {
    return [];
  }
  const srcs: string[] = [];
  const re = /<img\b[^>]*\bsrc\s*=\s*["']\s*(data:image[^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    srcs.push(match[1].trim());
  }
  return srcs;
}

export function pasteCarriesImage(data: DataTransfer | null | undefined): boolean {
  if (!data) {
    return false;
  }
  if (imageFilesFromDataTransfer(data).length) {
    return true;
  }
  return dataImageSrcsFromHtml(typeof data.getData === 'function' ? data.getData('text/html') : '').length > 0;
}

export function dataUrlToFile(dataUrl: string, name = 'pasted-image.png'): File | Blob | null {
  const match = String(dataUrl || '').trim().match(/^data:([^;,]+)?(;base64)?,(.*)$/is);
  if (!match) {
    return null;
  }
  const mime = (match[1] || 'image/png').toLowerCase();
  let bytes: Uint8Array;
  try {
    if (match[2]) {
      const binary = atob(match[3]);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(match[3]));
    }
  } catch {
    return null;
  }
  const ext = (mime.split('/')[1] || 'png').split('+')[0];
  const fileName = name.includes('.') ? name : `${name}.${ext}`;
  try {
    return new File([bytes], fileName, { type: mime });
  } catch {
    return new Blob([bytes], { type: mime });
  }
}

function isStoredImageUrl(src: string): boolean {
  return src.startsWith('/api/') || /^https?:\/\//i.test(src);
}

/** Drop leftover data: image URLs from saved or exported letter HTML. */
export function stripDataImages(root: ParentNode): void {
  root.querySelectorAll('img').forEach(img => {
    const src = (img.getAttribute('src') || '').trim();
    const kind = src.toLowerCase();
    const unsafe = kind.startsWith('data:') || kind.startsWith('blob:') || kind.startsWith('javascript:');
    if (!unsafe) {
      return;
    }
    const stored = (img.getAttribute('data-image-src') || '').trim();
    if (isStoredImageUrl(stored)) {
      img.setAttribute('src', stored);
      return;
    }
    img.remove();
  });
  clearDropPlaceholder(root);
}

export function stripDataImagesFromHtml(html: string): string {
  if (!html || typeof DOMParser === 'undefined') {
    return html || '';
  }
  const doc = new DOMParser().parseFromString(`<article id="hartren-letter">${html}</article>`, 'text/html');
  const root = doc.getElementById('hartren-letter');
  if (!root) {
    return html;
  }
  stripDataImages(root);
  return root.innerHTML;
}
