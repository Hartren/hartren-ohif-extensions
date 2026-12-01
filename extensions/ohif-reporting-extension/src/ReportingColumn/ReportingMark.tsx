import React from 'react';

/**
 * The Reporting mark: a viewport with a tick. Drawn with `currentColor`, so it takes the gold of the
 * surrounding control. (The client has not supplied an asset; replace this file when they do.)
 */
const SVG_BASE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
  focusable: false as const,
};

/**
 * Expand icon — shown when the panel is docked (440 px).
 * Two diagonal arrows pointing outward to indicate the panel will go full-width.
 */
export function ExpandIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...SVG_BASE} width={size} height={size} viewBox="0 0 24 24">
      {/* top-left arrow */}
      <polyline points="4 14 4 4 14 4" />
      <line x1="4" y1="4" x2="9.5" y2="9.5" />
      {/* bottom-right arrow */}
      <polyline points="20 10 20 20 10 20" />
      <line x1="20" y1="20" x2="14.5" y2="14.5" />
    </svg>
  );
}

/**
 * Dock icon — shown when the panel is expanded (full-width).
 * Two diagonal arrows pointing inward to indicate the panel will shrink back.
 */
export function DockIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...SVG_BASE} width={size} height={size} viewBox="0 0 24 24">
      {/* top-left arrow (pointing in) */}
      <polyline points="9.5 4 4 4 4 9.5" />
      <line x1="4" y1="4" x2="10" y2="10" />
      {/* bottom-right arrow (pointing in) */}
      <polyline points="14.5 20 20 20 20 14.5" />
      <line x1="20" y1="20" x2="14" y2="14" />
    </svg>
  );
}

/**
 * New report icon: a page with a plus, beside Expand / Dock.
 */
export function NewReportIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...SVG_BASE} width={size} height={size} viewBox="0 0 24 24">
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
      <polyline points="14 3 14 8 19 8" />
      <line x1="12" y1="11" x2="12" y2="17" />
      <line x1="9" y1="14" x2="15" y2="14" />
    </svg>
  );
}

/**
 * Chevron used on the rail to open the panel (points left, into the viewer).
 */
export function OpenChevronIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...SVG_BASE} width={size} height={size} viewBox="0 0 24 24">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

export function ReportingMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M8 12.5l2.8 2.8L16.5 9.5" />
    </svg>
  );
}
