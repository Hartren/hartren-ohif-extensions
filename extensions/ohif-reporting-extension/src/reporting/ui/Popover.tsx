import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface Box { top: number; left: number; right: number; bottom: number }

export interface Placement {
  top: number;
  left: number;
  side: 'above' | 'below';
}

/**
 * Places a floating box beside an anchor, inside `bounds`. The preferred side is used when the box fits
 * there, otherwise the other side; when neither fits, the box is kept inside the bounds.
 */
export function placeFloating({
  anchor,
  size,
  bounds,
  prefer = 'below',
  align = 'start',
  gap = 6,
  margin = 8,
}: {
  anchor: Box;
  size: { width: number; height: number };
  bounds: Box;
  prefer?: 'above' | 'below';
  align?: 'start' | 'center' | 'end';
  gap?: number;
  margin?: number;
}): Placement {
  const above = anchor.top - gap - size.height;
  const below = anchor.bottom + gap;
  const fitsAbove = above >= bounds.top + margin;
  const fitsBelow = below + size.height <= bounds.bottom - margin;
  let side: 'above' | 'below' = prefer;
  if (prefer === 'above' && !fitsAbove && (fitsBelow || bounds.bottom - anchor.bottom > anchor.top - bounds.top)) side = 'below';
  if (prefer === 'below' && !fitsBelow && (fitsAbove || anchor.top - bounds.top > bounds.bottom - anchor.bottom)) side = 'above';
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const wanted =
    align === 'center' ? (anchor.left + anchor.right - size.width) / 2 : align === 'end' ? anchor.right - size.width : anchor.left;
  return {
    side,
    top: Math.round(clamp(side === 'above' ? above : below, bounds.top + margin, bounds.bottom - margin - size.height)),
    left: Math.round(clamp(wanted, bounds.left + margin, bounds.right - margin - size.width)),
  };
}

/**
 * Keeps a fixed-position overlay beside an anchor and inside the viewport, also when the anchor moves
 * or the window is resized.
 */
function useViewportPlacement(
  open: boolean,
  getAnchor: () => Element | null | undefined,
  panelRef: React.RefObject<HTMLElement>,
  prefer: 'above' | 'below',
  align: 'start' | 'center' | 'end'
): Placement | null {
  const [placement, setPlacement] = useState<Placement | null>(null);
  const anchorOf = useRef(getAnchor);
  anchorOf.current = getAnchor;
  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return undefined;
    }
    const update = () => {
      const anchor = anchorOf.current();
      const panel = panelRef.current;
      if (!anchor || !panel) return;
      const next = placeFloating({
        anchor: anchor.getBoundingClientRect(),
        size: { width: panel.offsetWidth, height: panel.offsetHeight },
        bounds: { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight },
        prefer,
        align,
        gap: 10,
      });
      setPlacement(prev => (prev && prev.top === next.top && prev.left === next.left && prev.side === next.side ? prev : next));
    };
    update();
    // A movable anchor changes its own inline style or that of an ancestor.
    const moves = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
    for (let el = anchorOf.current(); el && el !== document.body; el = el.parentElement) {
      moves?.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    const anchor = anchorOf.current();
    if (anchor) sizes?.observe(anchor);
    if (panelRef.current) sizes?.observe(panelRef.current);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      moves?.disconnect();
      sizes?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, panelRef, prefer, align]);
  return placement;
}

/** Open state for an uncontrolled popover. */
export function usePopoverState(initial = false) {
  const [open, setOpen] = useState(initial);
  const toggle = useCallback(() => setOpen(value => !value), []);
  return { open, setOpen, toggle };
}

/** Open overlays, newest last: Escape closes only the newest. */
const openOverlays: object[] = [];

/**
 * Closes an open overlay on Escape and on a press outside `inside`. Escape is consumed so the
 * surrounding panel does not close too.
 */
export function useDismiss({
  open,
  inside,
  onDismiss,
  outside = true,
}: {
  open: boolean;
  inside: () => Array<Element | null | undefined>;
  onDismiss: (reason: 'escape' | 'outside') => void;
  outside?: boolean;
}) {
  const latest = useRef({ inside, onDismiss });
  latest.current = { inside, onDismiss };
  useEffect(() => {
    if (!open) return undefined;
    const token = {};
    openOverlays.push(token);
    const contains = (target: EventTarget | null) =>
      target instanceof Node && latest.current.inside().some(element => element?.contains(target));
    const onPointer = (event: Event) => {
      if (!contains(event.target)) latest.current.onDismiss('outside');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || openOverlays[openOverlays.length - 1] !== token) return;
      const target = event.target instanceof Element ? event.target : null;
      // A modal dialog above the overlay keeps its own Escape.
      if (target?.closest('[aria-modal="true"]') && !contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onDismiss('escape');
    };
    if (outside) {
      document.addEventListener('pointerdown', onPointer, true);
      document.addEventListener('mousedown', onPointer, true);
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      openOverlays.splice(openOverlays.indexOf(token), 1);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('mousedown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, outside]);
}

export interface PopoverTriggerProps {
  ref: React.RefObject<HTMLButtonElement>;
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  'aria-haspopup': 'dialog' | 'menu' | 'listbox';
  onClick: () => void;
}

interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible name of the overlay. */
  label: string;
  trigger: (props: PopoverTriggerProps) => React.ReactNode;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  role?: 'dialog' | 'menu' | 'group';
  haspopup?: 'dialog' | 'menu' | 'listbox';
  side?: 'above' | 'below';
  align?: 'start' | 'end' | 'stretch';
  className?: string;
  panelClassName?: string;
  /** Moves focus into the overlay when the user opens it. */
  autoFocus?: boolean;
  testId?: string;
  /**
   * Renders the overlay on the page body and keeps it inside the viewport, for anchors that move.
   * `anchor` picks the element to place it beside; the trigger's wrapper by default.
   */
  floating?: { anchor?: (trigger: HTMLElement | null) => Element | null | undefined; align?: 'start' | 'center' | 'end' };
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/** A trigger and an overlay anchored to it. Escape or an outside press closes it; focus returns to the trigger. */
export function Popover({
  open,
  onOpenChange,
  label,
  trigger,
  children,
  role = 'dialog',
  haspopup = 'dialog',
  side = 'below',
  align = 'start',
  className,
  panelClassName,
  autoFocus = true,
  testId,
  floating,
}: PopoverProps) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openedByUser = useRef(false);

  const close = useCallback(() => {
    onOpenChange(false);
    triggerRef.current?.focus();
  }, [onOpenChange]);

  useDismiss({
    open,
    inside: () => [rootRef.current, panelRef.current],
    onDismiss: reason => {
      if (reason === 'escape') {
        close();
        return;
      }
      const hadFocus = !!panelRef.current?.contains(document.activeElement);
      onOpenChange(false);
      if (hadFocus) {
        // The press may land on something that takes no focus: then focus goes back to the trigger.
        window.setTimeout(() => {
          const active = document.activeElement;
          if (!active || active === document.body) triggerRef.current?.focus();
        }, 0);
      }
    },
  });

  const placement = useViewportPlacement(
    open && !!floating,
    () => floating?.anchor?.(rootRef.current) ?? rootRef.current,
    panelRef,
    side,
    floating?.align ?? 'center'
  );

  useLayoutEffect(() => {
    if (!open) {
      openedByUser.current = false;
      return;
    }
    if (autoFocus && openedByUser.current) {
      const panel = panelRef.current;
      const target = panel?.querySelector<HTMLElement>('[data-autofocus="true"]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
      target?.focus({ preventScroll: true });
    }
  }, [open, autoFocus]);

  const panel = open && (
    <div
      ref={panelRef}
      id={id}
      role={role}
      aria-label={label}
      tabIndex={-1}
      className={`rpt-popover-panel${panelClassName ? ` ${panelClassName}` : ''}`}
      data-side={floating ? placement?.side ?? side : side}
      data-align={floating ? undefined : align}
      data-floating={floating ? 'true' : undefined}
      style={floating ? { position: 'fixed', top: placement?.top ?? 0, left: placement?.left ?? 0 } : undefined}
      data-testid={testId}
    >
      {typeof children === 'function' ? children(close) : children}
    </div>
  );

  return (
    <div ref={rootRef} className={`rpt-popover${className ? ` ${className}` : ''}`} data-open={open ? 'true' : undefined}>
      {trigger({
        ref: triggerRef,
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        'aria-haspopup': haspopup,
        onClick: () => {
          openedByUser.current = !open;
          onOpenChange(!open);
        },
      })}
      {floating && panel ? createPortal(panel, document.body) : panel}
    </div>
  );
}
