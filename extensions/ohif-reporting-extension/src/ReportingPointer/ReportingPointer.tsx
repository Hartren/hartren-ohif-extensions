import React, { useEffect, useRef, useState } from 'react';

interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const sameLine = (a: Line | null, b: Line | null) =>
  a === b || (!!a && !!b && a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2);

/**
 * A thin gold connector from the assistant widget to the template section it is asking about.
 * It follows the section while the report scrolls, and clears itself (see ReportingStateService).
 * Drawn over the viewer stage, which is its positioned parent.
 */
export default function ReportingPointer({ servicesManager }) {
  const { reportingStateService, reportingDataService } = servicesManager.services;
  const [section, setSection] = useState<string | null>(() => reportingStateService.getPointer());
  const [line, setLine] = useState<Line | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const { unsubscribe } = reportingStateService.subscribe(
      reportingStateService.EVENTS.POINTER_CHANGED,
      ({ section: next }: { section: string | null }) => setSection(next)
    );
    return unsubscribe;
  }, [reportingStateService]);

  // Any click dismisses the pointer.
  useEffect(() => {
    if (!section) {
      return;
    }
    const dismiss = () => reportingStateService.clearPointer();
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [section, reportingStateService]);

  useEffect(() => {
    if (!section) {
      setLine(null);
      return;
    }

    let frame = 0;
    const update = () => {
      const stage = svgRef.current?.getBoundingClientRect();
      const target = reportingDataService.getSectionRect(section);
      const head = document
        .querySelector('#floating-assistant .assistant-toggle-button')
        ?.getBoundingClientRect();

      if (stage && target && head) {
        // From the middle of the widget to the left edge of the section, kept inside the section.
        const next: Line = {
          x1: Math.round(head.left + head.width / 2 - stage.left),
          y1: Math.round(head.top + head.height / 2 - stage.top),
          x2: Math.round(target.left - stage.left),
          y2: Math.round(target.top + Math.min(target.height / 2, 28) - stage.top),
        };
        setLine(previous => (sameLine(previous, next) ? previous : next));
      } else {
        setLine(null);
      }
      frame = requestAnimationFrame(update);
    };

    update();
    return () => {
      cancelAnimationFrame(frame);
      reportingDataService.clearSectionFocus();
    };
  }, [section, reportingDataService]);

  return (
    <svg ref={svgRef} className="rpt-pointer" aria-hidden="true">
      {line && (
        <>
          <line {...line} className="rpt-pointer-line" />
          <circle cx={line.x2} cy={line.y2} r={4} className="rpt-pointer-dot" />
        </>
      )}
    </svg>
  );
}
