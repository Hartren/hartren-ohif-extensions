import React from 'react';

/** The icon name the viewer toolbar's Assistant button uses. */
export const ASSISTANT_TOOLBAR_ICON = 'assistantLogo';

/**
 * The Assistant logo for the viewer toolbar: the same mark as the Assistant head ({@link HartrenMark}),
 * same viewBox and paths, drawn in `currentColor` so it follows the toolbar's colours when the button
 * is active, inactive or hovered, like the other toolbar icons. 28px is the toolbar icon size.
 */
export default function AssistantToolbarIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg width={28} height={28} viewBox="0 0 135 135" aria-hidden="true" focusable="false" data-icon={ASSISTANT_TOOLBAR_ICON} {...props}>
      <g fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="square">
        <path d="M18 46 V18 H46" />
        <path d="M89 18 H117 V46" />
        <path d="M18 89 V117 H46" />
        <path d="M89 117 H117 V89" />
      </g>
      <rect x="61" y="32" width="10" height="71" fill="currentColor" />
    </svg>
  );
}
