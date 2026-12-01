import React from 'react';

/**
 * The Hartren mark used on the assistant head. Copied from the standalone report editor's head
 * (AssistantTray.tsx), same viewBox, size, paths and stroke. Only the two colours moved to CSS so they come from
 * the theme tokens: the frame is --rpt-ink (#1C2430) and the bar is --rpt-gold (#C4A574),
 * see theme/assistantTheme.css.
 */
export default function HartrenMark() {
    return (
        <svg className="assistant-toggle-icon hartren-mark" width="26" height="26" viewBox="0 0 135 135" aria-hidden="true">
            <g className="hartren-mark-frame" fill="none" strokeWidth="7" strokeLinecap="square">
                <path d="M18 46 V18 H46" /><path d="M89 18 H117 V46" /><path d="M18 89 V117 H46" /><path d="M89 117 H117 V89" />
            </g>
            <rect className="hartren-mark-bar" x="62" y="32" width="7" height="71" />
        </svg>
    );
}
