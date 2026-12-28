/**
 * Manual width of the docked Reporting column.
 *
 * The docked column has a default width (440px, see ReportingColumn.css). A drag handle on its left edge,
 * or the arrow keys while the handle has focus, sets another width. The width stays between a minimum and a
 * maximum: the maximum is the smaller of a share of the stage and the stage minus a usable image width.
 * The chosen width is kept in this browser, like the panel's other view settings.
 */

export const DOCKED_DEFAULT_WIDTH = 440;
export const DOCKED_MIN_WIDTH = 320;
/** The docked column never takes more than this share of the stage (its CSS max-width). */
export const DOCKED_MAX_SHARE = 0.6;
/** The image beside the column keeps at least this width. */
export const MIN_IMAGE_WIDTH = 320;
/** Pixels per arrow key press. */
export const RESIZE_STEP = 16;
export const DOCKED_WIDTH_KEY = 'hartren.reporting.dockedWidth';

/** The largest docked width for a stage of `stageWidth` px. Never below the minimum. */
export function maxDockedWidth(stageWidth: number): number {
  if (!Number.isFinite(stageWidth) || stageWidth <= 0) {
    return DOCKED_DEFAULT_WIDTH;
  }
  const byShare = Math.floor(stageWidth * DOCKED_MAX_SHARE);
  const byImage = Math.floor(stageWidth - MIN_IMAGE_WIDTH);
  return Math.max(DOCKED_MIN_WIDTH, Math.min(byShare, byImage));
}

/** `width` rounded and kept between the minimum and the maximum for `stageWidth`. */
export function clampDockedWidth(width: number, stageWidth: number): number {
  if (!Number.isFinite(width)) {
    return DOCKED_DEFAULT_WIDTH;
  }
  return Math.round(Math.min(Math.max(width, DOCKED_MIN_WIDTH), maxDockedWidth(stageWidth)));
}

/**
 * The width after a key press on the handle, or null when the key is not a resize key.
 * The handle is on the left edge: ArrowLeft moves it left and makes the column wider, ArrowRight narrower.
 * Home goes to the minimum, End to the maximum.
 */
export function widthAfterKey(key: string, width: number, stageWidth: number): number | null {
  switch (key) {
    case 'ArrowLeft':
      return clampDockedWidth(width + RESIZE_STEP, stageWidth);
    case 'ArrowRight':
      return clampDockedWidth(width - RESIZE_STEP, stageWidth);
    case 'Home':
      return DOCKED_MIN_WIDTH;
    case 'End':
      return maxDockedWidth(stageWidth);
    default:
      return null;
  }
}

/** The width saved in this browser, or null. */
export function readDockedWidth(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): number | null {
  try {
    const raw = storage?.getItem(DOCKED_WIDTH_KEY);
    if (raw == null || raw === '') {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Saves the width in this browser; null forgets it (back to the default). */
export function writeDockedWidth(width: number | null, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeStorage()): void {
  try {
    if (width == null) {
      storage?.removeItem(DOCKED_WIDTH_KEY);
    } else {
      storage?.setItem(DOCKED_WIDTH_KEY, String(Math.round(width)));
    }
  } catch {
    // Storage can be unavailable (private mode, blocked site data): the width then lasts for this page only.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
