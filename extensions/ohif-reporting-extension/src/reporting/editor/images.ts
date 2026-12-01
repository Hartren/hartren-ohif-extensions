/**
 * Images in the report document.
 *
 * An image the server stores is reached through an address like
 * `/api/StructuredReport/Image?session=..&structuredReportId=..&itemId=..` and needs the bearer
 * token, so an `<img>` cannot load it by itself. In the document such an image keeps that address in
 * `data-image-src` and shows a placeholder until the editor has fetched the bytes and swapped in a
 * `blob:` URL. When the document is saved or exported the address goes back into `src`, so the
 * stored letter never holds a `blob:` URL (which would be dead after a reload).
 *
 * Every image the user placed on the letter carries `data-report-item` (the image item's id).
 */

/** A 1x1 transparent GIF: shown until the real picture has been fetched. */
export const PLACEHOLDER_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const STORED_IMAGE_PATH = /\/StructuredReport\/Image\?/i;

/** True for the address of an image the server stores. */
export function isStoredImageSrc(src: string | null | undefined): boolean {
  return !!src && STORED_IMAGE_PATH.test(src);
}

/** The `itemId` query parameter of a stored image's address. */
export function itemIdOfStoredSrc(src: string): string | null {
  const query = src.split('?')[1]?.split('#')[0] ?? '';
  return new URLSearchParams(query).get('itemId');
}

/** Whether an `<img>` still shows the placeholder. */
export function isPlaceholder(image: Element): boolean {
  return image.getAttribute('src') === PLACEHOLDER_IMAGE;
}

/**
 * Stops the browser from requesting a stored image without a token: the address moves to
 * `data-image-src` and the placeholder takes its place. Run after markup has been put into the editor.
 */
export function deferStoredImages(root: ParentNode): void {
  root.querySelectorAll('img').forEach(image => {
    const src = image.getAttribute('src');
    if (isStoredImageSrc(src)) {
      image.setAttribute('data-image-src', src as string);
      image.setAttribute('src', PLACEHOLDER_IMAGE);
      if (!image.hasAttribute('data-report-item')) {
        const itemId = itemIdOfStoredSrc(src as string);
        if (itemId) {
          image.setAttribute('data-report-item', itemId);
        }
      }
    }
  });
}

/**
 * The reverse, for a copy that is saved or exported: each stored image gets its address back in `src`.
 * Images that were never deferred (data URLs, web addresses) are left as they are.
 */
export function restoreStoredImages(root: ParentNode): void {
  root.querySelectorAll('img[data-image-src]').forEach(image => {
    image.setAttribute('src', image.getAttribute('data-image-src') as string);
    image.removeAttribute('data-image-src');
  });
}

/** Turns a blob into a `data:` URL, so an exported file holds its pictures. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The image could not be read.'));
    reader.readAsDataURL(blob);
  });
}
