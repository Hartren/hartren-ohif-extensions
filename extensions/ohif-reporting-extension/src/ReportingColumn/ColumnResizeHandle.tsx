import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DOCKED_DEFAULT_WIDTH,
  DOCKED_MIN_WIDTH,
  clampDockedWidth,
  maxDockedWidth,
  readDockedWidth,
  widthAfterKey,
  writeDockedWidth,
} from './columnResize';

/**
 * Manual width of the docked Reporting column (see columnResize.ts).
 * `width` is null until the user picks one: the column then keeps its default CSS width.
 */
export function useDockedWidth(columnRef: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number | null>(() => readDockedWidth());
  const [stageWidth, setStageWidth] = useState(0);

  const measureStage = useCallback(() => {
    const stage = columnRef.current?.parentElement;
    const measured = stage?.getBoundingClientRect().width ?? 0;
    setStageWidth(measured);
    return measured;
  }, [columnRef]);

  useEffect(() => {
    measureStage();
    const stage = columnRef.current?.parentElement;
    if (!stage || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => measureStage());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [columnRef, measureStage]);

  const choose = useCallback(
    (next: number | null) => {
      if (next == null) {
        setWidth(null);
        writeDockedWidth(null);
        return;
      }
      const clamped = clampDockedWidth(next, measureStage() || stageWidth);
      setWidth(clamped);
      writeDockedWidth(clamped);
    },
    [measureStage, stageWidth]
  );

  // A narrower stage (window resized, side panel opened) keeps the column within its maximum.
  const shown = width == null ? null : stageWidth > 0 ? clampDockedWidth(width, stageWidth) : width;
  const current = shown ?? (columnRef.current?.getBoundingClientRect().width || DOCKED_DEFAULT_WIDTH);

  return { width: shown, current, stageWidth, choose, measureStage };
}

export function ColumnResizeHandle({
  width,
  stageWidth,
  onChange,
  onReset,
  measureStage,
}: {
  width: number;
  stageWidth: number;
  onChange: (width: number) => void;
  onReset: () => void;
  measureStage: () => number;
}) {
  const drag = useRef<{ startX: number; startWidth: number; stageWidth: number } | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const column = event.currentTarget.parentElement;
    drag.current = {
      startX: event.clientX,
      startWidth: column?.getBoundingClientRect().width || width,
      stageWidth: measureStage() || stageWidth,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) {
      return;
    }
    // The handle is on the left edge: moving left makes the column wider.
    onChange(clampDockedWidth(start.startWidth + (start.startX - event.clientX), start.stageWidth));
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return;
    }
    drag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const stage = measureStage() || stageWidth;
    const next = widthAfterKey(event.key, width, stage);
    if (next == null) {
      return;
    }
    event.preventDefault();
    onChange(next);
  };

  const max = maxDockedWidth(stageWidth);
  return (
    <div
      className="rpt-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Reporting panel"
      aria-valuemin={DOCKED_MIN_WIDTH}
      aria-valuemax={max}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      data-testid="reporting-resize-handle"
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
    />
  );
}
