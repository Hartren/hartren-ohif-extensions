import React from 'react';

/**
 * Icons of the Download menu and of a section's Copy button, the same marks the standalone report editor
 * uses there: a file with a down arrow for PDF and HTML, a printer for Print, two sheets for Copy.
 * Drawn on a 16 px grid in the panel's stroke style; they take the text colour.
 */
function Stroke({ size = 15, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function FileDownIcon({ size }: { size?: number }) {
  return (
    <Stroke size={size}>
      <path d="M9.5 1.75H4.25a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V5Z" />
      <path d="M9.5 1.75V5h3.25" />
      <path d="M8 7.25v4.5M6 9.75l2 2 2-2" />
    </Stroke>
  );
}

export function PrinterIcon({ size }: { size?: number }) {
  return (
    <Stroke size={size}>
      <path d="M4.5 6V2.25h7V6" />
      <path d="M4.5 11.5H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.5" />
      <rect x="4.5" y="9.25" width="7" height="4.5" rx="0.5" />
    </Stroke>
  );
}

export function CopyIcon({ size }: { size?: number }) {
  return (
    <Stroke size={size}>
      <rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.25" />
      <path d="M3.25 10.75h-.25a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.75a1 1 0 0 1 1 1v.25" />
    </Stroke>
  );
}

export function CheckIcon({ size }: { size?: number }) {
  return (
    <Stroke size={size}>
      <path d="M3 8.5 6.5 12 13 4.5" />
    </Stroke>
  );
}
