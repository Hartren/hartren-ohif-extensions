import { useCallback, useRef } from 'react';

// WheelEvent.deltaMode values; spelled out so this also runs where no WheelEvent global exists.
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;
const LINE_HEIGHT_PX = 16;

type WheelLike = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey'>;

/**
 * How far a wheel turn should move a horizontal strip, in pixels (positive scrolls right), or 0 when
 * the browser should deal with it: a pinch or zoom (ctrl), or a gesture that is already horizontal
 * (a trackpad swipe, shift + wheel).
 */
export function wheelToScrollX(event: WheelLike, pageWidth: number): number {
  if (event.ctrlKey || event.deltaY === 0 || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
    return 0;
  }
  if (event.deltaMode === DOM_DELTA_LINE) {
    return event.deltaY * LINE_HEIGHT_PX;
  }
  if (event.deltaMode === DOM_DELTA_PAGE) {
    return event.deltaY * pageWidth;
  }
  return event.deltaY;
}

/**
 * A callback ref that makes a horizontally scrolling strip follow the mouse wheel: scrolling down
 * moves it right, scrolling up moves it left.
 *
 * - A strip that is not wider than its box is left alone, and so is a wheel turn that cannot move it
 *   any further (at either end), so the event is never swallowed for nothing.
 * - The listener is attached by hand, not with React's `onWheel`, because React registers wheel
 *   handlers as passive and a passive handler cannot `preventDefault()`.
 * - It is a callback ref, so it follows an element that mounts and unmounts (the jump bar only exists
 *   once the report data has loaded).
 */
export function useWheelScrollX<T extends HTMLElement = HTMLElement>(): (element: T | null) => void {
  const detach = useRef<(() => void) | null>(null);

  return useCallback((element: T | null) => {
    detach.current?.();
    detach.current = null;
    if (!element) {
      return;
    }

    const onWheel = (event: WheelEvent) => {
      const delta = wheelToScrollX(event, element.clientWidth);
      const maxScroll = element.scrollWidth - element.clientWidth;
      if (!delta || maxScroll <= 0) {
        return;
      }
      const before = element.scrollLeft;
      element.scrollLeft = Math.min(maxScroll, Math.max(0, before + delta));
      if (element.scrollLeft !== before) {
        event.preventDefault();
      }
    };

    element.addEventListener('wheel', onWheel, { passive: false });
    detach.current = () => element.removeEventListener('wheel', onWheel);
  }, []);
}
