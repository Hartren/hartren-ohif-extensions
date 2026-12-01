/** The largest image the report takes, whether uploaded in Report data or captured by the Assistant. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Raster types the letter will upload: PNG, JPEG, GIF, WebP, or BMP. Empty and SVG are refused. */
export const ALLOWED_IMAGE_TYPE = /^(image\/(png|jpe?g|gif|webp|bmp))$/i;

export function isAllowedImageType(type: string | null | undefined): boolean {
  return ALLOWED_IMAGE_TYPE.test(String(type || '').trim());
}

/** The size in bytes of the data a base64 `data:` URL carries, without decoding it. */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}
