import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { useWheelScrollX, wheelToScrollX } from '../../src/hooks/useWheelScrollX';

const wheel = (init: Partial<WheelEvent> = {}) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...init });

describe('wheelToScrollX', () => {
  it('turns a vertical wheel into the same horizontal distance: down goes right, up goes left', () => {
    expect(wheelToScrollX(wheel({ deltaY: 100 }), 300)).toBe(100);
    expect(wheelToScrollX(wheel({ deltaY: -40 }), 300)).toBe(-40);
  });

  it('follows the vertical part of a mostly vertical diagonal swipe', () => {
    expect(wheelToScrollX(wheel({ deltaX: 10, deltaY: 50 }), 300)).toBe(50);
  });

  it('reads a wheel that reports lines or pages, not pixels', () => {
    expect(wheelToScrollX(wheel({ deltaY: 3, deltaMode: 1 }), 300)).toBe(48);
    expect(wheelToScrollX(wheel({ deltaY: -1, deltaMode: 2 }), 300)).toBe(-300);
  });

  it('leaves to the browser what is not a vertical wheel: no movement, a horizontal gesture, a zoom', () => {
    expect(wheelToScrollX(wheel({ deltaY: 0 }), 300)).toBe(0);
    expect(wheelToScrollX(wheel({ deltaX: 40, deltaY: 10 }), 300)).toBe(0);
    expect(wheelToScrollX(wheel({ deltaX: 30, deltaY: 30 }), 300)).toBe(0);
    expect(wheelToScrollX(wheel({ deltaY: 100, ctrlKey: true }), 300)).toBe(0);
  });
});

/** jsdom does no layout: say how wide the strip is and how much of it shows. */
function size(element: HTMLElement, scrollWidth: number, clientWidth: number) {
  Object.defineProperty(element, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(element, 'clientWidth', { configurable: true, value: clientWidth });
}

function Strip({ show = true }: { show?: boolean }) {
  const ref = useWheelScrollX<HTMLDivElement>();
  return show ? <div data-testid="strip" ref={ref} /> : null;
}

afterEach(() => cleanup());

describe('useWheelScrollX', () => {
  const mount = (scrollWidth = 900, clientWidth = 300) => {
    const utils = render(<Strip />);
    const strip = screen.getByTestId('strip');
    size(strip, scrollWidth, clientWidth);
    return { strip, ...utils };
  };

  it('moves the strip right when the wheel turns down and left when it turns up, and takes the event', () => {
    const { strip } = mount();
    // fireEvent returns false when the event was cancelled: the page does not scroll as well
    expect(fireEvent.wheel(strip, { deltaY: 120 })).toBe(false);
    expect(strip.scrollLeft).toBe(120);
    expect(fireEvent.wheel(strip, { deltaY: -50 })).toBe(false);
    expect(strip.scrollLeft).toBe(70);
  });

  it('stops at both ends of the strip', () => {
    const { strip } = mount(900, 300); // 600px of travel
    fireEvent.wheel(strip, { deltaY: 5000 });
    expect(strip.scrollLeft).toBe(600);
    fireEvent.wheel(strip, { deltaY: -5000 });
    expect(strip.scrollLeft).toBe(0);
  });

  it('does not swallow a wheel turn that cannot move the strip any further', () => {
    const { strip } = mount();
    expect(fireEvent.wheel(strip, { deltaY: -100 })).toBe(true); // already at the start
    strip.scrollLeft = 600;
    expect(fireEvent.wheel(strip, { deltaY: 100 })).toBe(true); // already at the end
    expect(strip.scrollLeft).toBe(600);
  });

  it('leaves a strip that fits in its box alone', () => {
    const { strip } = mount(300, 300);
    expect(fireEvent.wheel(strip, { deltaY: 100 })).toBe(true);
    expect(strip.scrollLeft).toBe(0);
  });

  it('leaves a horizontal gesture to the browser', () => {
    const { strip } = mount();
    expect(fireEvent.wheel(strip, { deltaX: 80, deltaY: 5 })).toBe(true);
    expect(strip.scrollLeft).toBe(0);
  });

  it('registers a listener that can cancel the event (React wheel handlers are passive)', () => {
    const add = jest.spyOn(HTMLElement.prototype, 'addEventListener');
    mount();
    const wheelListeners = add.mock.calls
      .map((call, index) => ({ call, target: add.mock.instances[index] as unknown as HTMLElement }))
      .filter(({ call }) => call[0] === 'wheel');
    add.mockRestore();

    // React registers its own wheel listener on its root, and that one is passive. The strip's is not.
    const onStrip = wheelListeners.filter(({ target }) => target.dataset?.testid === 'strip');
    expect(onStrip).toHaveLength(1);
    expect(onStrip[0].call[2]).toEqual({ passive: false });
  });

  it('stops listening when the strip goes away', () => {
    const { strip, unmount } = mount();
    unmount();
    fireEvent.wheel(strip, { deltaY: 100 });
    expect(strip.scrollLeft).toBe(0);
  });

  it('follows a strip that mounts, unmounts and mounts again', () => {
    const { rerender } = render(<Strip show={false} />);
    expect(screen.queryByTestId('strip')).toBeNull();

    rerender(<Strip show />);
    const first = screen.getByTestId('strip');
    size(first, 900, 300);
    fireEvent.wheel(first, { deltaY: 100 });
    expect(first.scrollLeft).toBe(100);

    rerender(<Strip show={false} />);
    rerender(<Strip show />);
    const second = screen.getByTestId('strip');
    size(second, 900, 300);
    fireEvent.wheel(second, { deltaY: 70 });
    expect(second.scrollLeft).toBe(70);
    // the first element is gone: its listener must be too
    fireEvent.wheel(first, { deltaY: 100 });
    expect(first.scrollLeft).toBe(100);
  });
});
