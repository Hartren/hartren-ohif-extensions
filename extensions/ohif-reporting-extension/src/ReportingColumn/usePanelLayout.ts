import { useLayoutEffect, useRef, useState } from 'react';
import type { ExpandedLayout, ResolvedPresentationConfig } from '../sdk/presentationConfig';

/** The rendered width of an element, or 0 while it is unknown. */
export function useElementWidth(ref: React.RefObject<HTMLElement>, key: unknown): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, key]);
  return width;
}

/**
 * Single or split view while the panel is expanded. Kept in memory for as long as the panel stays
 * expanded; every new expansion starts from the configured default.
 */
export function usePanelLayout(ref: React.RefObject<HTMLElement>, mode: string, config: ResolvedPresentationConfig) {
  const expanded = mode === 'expanded';
  const width = useElementWidth(ref, mode);
  const [choice, setChoice] = useState<{ mode: string; layout: ExpandedLayout }>({ mode, layout: config.expandedLayout });
  let chosen = choice.layout;
  if (choice.mode !== mode) {
    chosen = config.expandedLayout;
    setChoice({ mode, layout: chosen });
  }
  const canSplit = width === 0 || width >= config.splitMinWidth;
  const layout: ExpandedLayout = expanded && canSplit ? chosen : 'single';

  // Focus and caret survive a layout change when their field is still shown.
  const kept = useRef<{ element: HTMLElement; range: Range | null } | null>(null);
  const remember = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && ref.current?.contains(active) && active.closest('.rr-view')) {
      const selection = document.getSelection();
      const range = selection && selection.rangeCount > 0 && active.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
      kept.current = { element: active, range };
    }
  };
  useLayoutEffect(() => {
    const saved = kept.current;
    kept.current = null;
    if (!saved || !saved.element.isConnected || saved.element.closest('[data-active="false"]')) return;
    if (document.activeElement !== saved.element) saved.element.focus({ preventScroll: true });
    const selection = document.getSelection();
    if (saved.range && selection && saved.element.contains(saved.range.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(saved.range);
    }
  }, [layout, mode]);

  return {
    layout,
    split: layout === 'split',
    canSplit,
    narrow: width > 0 && width < config.narrowPanelWidth,
    choose: (next: ExpandedLayout) => setChoice({ mode, layout: next }),
    /** Keeps focus where it is when a layout control is pressed with a pointer. */
    keepFocus: (event: React.MouseEvent) => {
      remember();
      if (kept.current) event.preventDefault();
    },
  };
}
