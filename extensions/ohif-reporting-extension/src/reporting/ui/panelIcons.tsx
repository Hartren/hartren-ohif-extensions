import React from 'react';

/** Small line icons of the panel chrome, drawn in the current text colour. */
function Icon({ size = 14, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

type P = { size?: number };

export const ChevronDownIcon = (p: P) => <Icon {...p}><path d="m4 6 4 4 4-4" /></Icon>;
export const ChevronUpIcon = (p: P) => <Icon {...p}><path d="m4 10 4-4 4 4" /></Icon>;
export const CloseIcon = (p: P) => <Icon {...p}><path d="m4 4 8 8M12 4l-8 8" /></Icon>;
export const TickIcon = (p: P) => <Icon {...p}><path d="m3.5 8.5 3 3 6-7" /></Icon>;
export const LockGlyph = (p: P) => (
  <Icon {...p}>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
    <path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7" />
  </Icon>
);
export const SingleViewIcon = (p: P) => <Icon {...p}><rect x="2.5" y="3.5" width="11" height="9" rx="1.5" /></Icon>;
export const SplitViewIcon = (p: P) => (
  <Icon {...p}>
    <rect x="2.5" y="3.5" width="11" height="9" rx="1.5" />
    <path d="M8 3.5v9" />
  </Icon>
);
export const CheckReportIcon = (p: P) => (
  <Icon {...p}>
    <rect x="3.5" y="3" width="9" height="11" rx="1.5" />
    <path d="M6.5 2h3v2h-3zM6 9l1.5 1.5L10.5 7.5" />
  </Icon>
);
export const HighlightIcon = (p: P) => (
  <Icon {...p}>
    <path d="M7 2.5 8.2 6 11.5 7.2 8.2 8.4 7 12 5.8 8.4 2.5 7.2 5.8 6Z" />
    <path d="M12 10.5v3M10.5 12h3" />
  </Icon>
);
export const LinkIcon = (p: P) => (
  <Icon {...p}>
    <path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.8.8" />
    <path d="M9.2 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.8-.8" />
  </Icon>
);
export const WarningIcon = (p: P) => (
  <Icon {...p}>
    <path d="M8 2.2 14.3 13.2H1.7Z" />
    <path d="M8 6.5v3M8 11.4h.01" />
  </Icon>
);
export const InfoIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.5v3.5M8 5h.01" />
  </Icon>
);
