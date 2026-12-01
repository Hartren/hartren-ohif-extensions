/**
 * Resizing a placed image from any of its four corners. Pure geometry, so the
 * handles and the drag can be tested without layout. Same rules as the standalone report editor's.
 *
 * Only the width is set; the height follows, so the picture keeps its aspect ratio.
 */

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

export const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];

/** Readable name of each corner, for the handle's label. */
export const CORNER_LABEL: Record<Corner, string> = {
  nw: 'top-left',
  ne: 'top-right',
  sw: 'bottom-left',
  se: 'bottom-right',
};

/** The smallest width a drag can make an image. */
export const MIN_IMAGE_WIDTH = 48;

/** Half the handle's size: a handle is centred on its corner. */
const HANDLE_HALF = 6;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where each corner handle goes, relative to the scrolling wrapper that holds the paper and the
 * handles. `scroll` is the wrapper's scroll offset.
 */
export function cornerPositions(image: Box, wrapper: Box, scroll: { left: number; top: number }): Record<Corner, { left: number; top: number }> {
  const x = (value: number) => value - wrapper.left + scroll.left - HANDLE_HALF;
  const y = (value: number) => value - wrapper.top + scroll.top - HANDLE_HALF;
  return {
    nw: { left: x(image.left), top: y(image.top) },
    ne: { left: x(image.right), top: y(image.top) },
    sw: { left: x(image.left), top: y(image.bottom) },
    se: { left: x(image.right), top: y(image.bottom) },
  };
}

/**
 * The width after dragging `corner` by `dx` pixels from a start width: a right corner grows the
 * image when dragged right, a left corner when dragged left. Kept between MIN_IMAGE_WIDTH and `max`.
 */
export function resizedWidth(corner: Corner, startWidth: number, dx: number, max: number): number {
  const grow = corner === 'ne' || corner === 'se' ? dx : -dx;
  return Math.round(Math.min(Math.max(MIN_IMAGE_WIDTH, max), Math.max(MIN_IMAGE_WIDTH, startWidth + grow)));
}
