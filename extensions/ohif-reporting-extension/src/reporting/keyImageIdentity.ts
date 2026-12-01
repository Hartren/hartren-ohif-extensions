/**
 * Hidden identity of a Key image, stored on the item's `imageId` (already a field on
 * the Hartren API's report image). `itemText` stays the picture (a data URL or a stored-image
 * address), so the standalone report editor, the letter, and `getImageUrl` keep working unchanged.
 *
 * The value is `s:<series>|i:<instance>` or `s:<series>|i:<instance>|f:<frame>`, with an
 * `auto:` prefix when measurement sync added the image. Series, instance and frame are
 * readable numbers only (never a DICOM UID, a cornerstone image id, or a series
 * description). Both series and instance are required; otherwise nothing is stamped
 * and there is no dedupe.
 */

export const AUTO_KEY_IMAGE_PREFIX = 'auto:';

/** Our identity only: both series and instance are digits, with an optional digit frame. */
const IDENTITY = /^s:[0-9]+\|i:[0-9]+(?:\|f:[0-9]+)?$/;
const DIGITS = /^[0-9]+$/;

function digits(value: string | undefined): string | undefined {
  const text = value?.trim() ?? '';
  return DIGITS.test(text) ? text : undefined;
}

export function keyImageIdentity(parts: { series?: string; instance?: string; frame?: string }): string | null {
  const series = digits(parts.series);
  const instance = digits(parts.instance);
  if (!series || !instance) {
    return null;
  }
  const frame = digits(parts.frame);
  return frame ? `s:${series}|i:${instance}|f:${frame}` : `s:${series}|i:${instance}`;
}

export function autoKeyImageId(identity: string): string {
  return `${AUTO_KEY_IMAGE_PREFIX}${identity}`;
}

export function parseKeyImageId(imageId: unknown): { identity: string; auto: boolean } | null {
  if (typeof imageId !== 'string') {
    return null;
  }
  const raw = imageId.trim();
  if (!raw) {
    return null;
  }
  const auto = raw.startsWith(AUTO_KEY_IMAGE_PREFIX);
  const identity = auto ? raw.slice(AUTO_KEY_IMAGE_PREFIX.length) : raw;
  if (!IDENTITY.test(identity)) {
    return null;
  }
  return { identity, auto };
}

export function frameFromMeasurement(measurement: any): string | undefined {
  const value = measurement?.frameNumber ?? measurement?.metadata?.frameNumber;
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return digits(String(value));
}
