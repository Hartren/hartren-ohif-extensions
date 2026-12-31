import React, { useState } from 'react';

export type AssistantMicState = 'off' | 'listening' | 'speaking' | 'paused' | 'error';

export const MIC_PILL_LABELS: Record<AssistantMicState, string> = {
  off: 'Assistant off',
  listening: 'Assistant on',
  speaking: 'Assistant speaking',
  paused: 'Paused',
  error: 'Mic unavailable',
};

const icons = {
  mic: (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
      <path d="M6 11a6 6 0 0 0 12 0M12 17v3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
  'mic-off': (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
      <path d="M6 11a6 6 0 0 0 12 0M12 17v3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M5 5l14 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ),
  wave: (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 12h2M8 7v10M12 4v16M16 7v10M20 12h2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  ),
  pause: (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" />
      <rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" />
    </svg>
  ),
  warn: (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3.8L21.2 20H2.8L12 3.8z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12 10v5M12 17.5v.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
  speaker: (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 10h3l5-4v12l-5-4H4z" fill="currentColor" />
      <path d="M16 9c1.2.8 2 1.8 2 3s-.8 2.2-2 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
  'speaker-off': (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 10h3l5-4v12l-5-4H4z" fill="currentColor" />
      <path d="M16 9.2l6 6M22 9.2l-6 6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
};

const MIC_ICONS: Record<AssistantMicState, keyof typeof icons> = {
  off: 'mic-off',
  listening: 'mic',
  speaking: 'wave',
  paused: 'pause',
  error: 'warn',
};

export function readMicState(state: {
  micState?: unknown;
  isSpeeking?: unknown;
  isListening?: unknown;
  state?: unknown;
} | null | undefined): AssistantMicState {
  const raw = state?.micState;
  if (raw === 'off' || raw === 'listening' || raw === 'speaking' || raw === 'paused' || raw === 'error') {
    return raw;
  }
  if (state?.isSpeeking) return 'speaking';
  if (state?.isListening || state?.state === 'listen') return 'listening';
  if (state?.state === 'pause' || state?.isListening === false) return 'paused';
  return 'off';
}


export const MIC_METER_BARS = 5;

/** Heights (percent) for the 5 listening-pill bars. Silence is a flat row; speech raises them. */
export function micMeterBarPercents(level: number): number[] {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  const weights = [0.45, 0.7, 1, 0.7, 0.45];
  const min = 18;
  if (clamped < 0.04) return weights.map(() => min);
  return weights.map((w) => Math.round(min + (100 * w - min) * clamped));
}

/** Bars shown on the collapsed 40px mic button while listening: the middle 3 of the 5. */
export const MIC_METER_COMPACT_BARS = 3;

/**
 * The level bars. Expanded: 5 bars beside the label. Collapsed (compact): the middle 3 bars,
 * small, beside the mic icon, so the button still shows that audio is being captured.
 */
function MicLevelMeter({ level, compact = false }: { level: number; compact?: boolean }) {
  const all = micMeterBarPercents(level);
  const heights = compact ? all.slice(1, 1 + MIC_METER_COMPACT_BARS) : all;
  return (
    <span className={`htrn-mic-meter${compact ? ' compact' : ''}`} aria-hidden="true">
      {heights.map((height, index) => (
        <span key={index} style={{ height: `${height}%` }} />
      ))}
    </span>
  );
}

/** What a replacement control receives to render the button in the microphone's place. */
export type MicReplacementTrigger = (props: {
  ref: React.RefObject<HTMLButtonElement>;
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  'aria-haspopup': 'dialog' | 'menu' | 'listbox';
  onClick: () => void;
}) => React.ReactElement;

/** A control shown instead of the microphone, in the same button shape. It never starts dictation. */
export interface MicReplacement {
  icon: React.ReactNode;
  /** Short text beside the icon when the controls are expanded. */
  label: string;
  /** Accessible name and tooltip. */
  title: string;
  render: (trigger: MicReplacementTrigger) => React.ReactNode;
}

type Props = {
  micState: AssistantMicState;
  speakerOn: boolean;
  speakerDisabled?: boolean;
  micDisabled?: boolean;
  micLevel?: number;
  /** aria-pressed: only isListening, never speaking. */
  isListening?: boolean;
  /** Tooltip for the mic, e.g. "Dictate to the Assistant". The state still follows it. */
  micTitle?: string;
  micReplacement?: MicReplacement;
  onToggleMic: () => void;
  onToggleSpeaker: () => void;
};

export default function AssistantMicCluster({
  micState,
  speakerOn,
  speakerDisabled = false,
  micDisabled = false,
  micLevel = 0,
  isListening,
  micTitle,
  micReplacement,
  onToggleMic,
  onToggleSpeaker,
}: Props) {
  const micLabel = MIC_PILL_LABELS[micState];
  const speakerLabel = speakerOn ? 'Speaker on' : 'Speaker off';
  const micPressed = isListening ?? micState === 'listening';

  const onPillKeyDown = (action: () => void, disabled: boolean) =>
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && !disabled) action();
      }
    };

  // Always start collapsed so the chips are out of the way. Expand lasts only
  // for this mount. While collapsed, the mic and speaker still toggle directly.
  const [collapsed, setCollapsed] = useState(true);
  const toggleCollapsed = () => setCollapsed((prev) => !prev);

  return (
    <div className={`htrn-mic-cluster${collapsed ? ' collapsed' : ''}`}>
      <div className="htrn-mic-pills">
        {micReplacement ? micReplacement.render(triggerProps => (
          <button
            type="button"
            className="htrn-mic-pill locked"
            {...triggerProps}
            onKeyDown={onPillKeyDown(triggerProps.onClick, false)}
            aria-label={micReplacement.title}
            title={micReplacement.title}
          >
            {micReplacement.icon}
            <span className="htrn-pill-label">{micReplacement.label}</span>
          </button>
        )) : (
        <button
          type="button"
          data-hartren-slot="assistant.mic"
          className={`htrn-mic-pill ${micState}`}
          onClick={onToggleMic}
          onKeyDown={onPillKeyDown(onToggleMic, micDisabled)}
          disabled={micDisabled}
          aria-label="Assistant mic"
          aria-pressed={micPressed}
          title={micTitle ? `${micTitle} (${micLabel})` : micLabel}
        >
          {icons[MIC_ICONS[micState]]}
          <span className="htrn-pill-label" aria-live="polite">{micLabel}</span>
          {micState === 'listening' ? <MicLevelMeter level={micLevel} compact={collapsed} /> : null}
        </button>
        )}
        <button
          type="button"
          className={`htrn-speaker-pill${speakerOn ? ' on' : ''}`}
          onClick={onToggleSpeaker}
          onKeyDown={onPillKeyDown(onToggleSpeaker, speakerDisabled)}
          disabled={speakerDisabled}
          aria-label="Assistant speaker"
          aria-pressed={speakerOn}
          title={speakerLabel}
        >
          {icons[speakerOn ? 'speaker' : 'speaker-off']}
          <span className="htrn-pill-label" aria-live="polite">{speakerLabel}</span>
        </button>
      </div>
      <button
        type="button"
        className="htrn-chips-toggle"
        aria-label={collapsed ? 'Show Assistant controls' : 'Hide Assistant controls'}
        aria-expanded={!collapsed}
        title={collapsed ? 'Show Assistant controls' : 'Hide Assistant controls'}
        onClick={toggleCollapsed}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          {collapsed
            ? <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            : <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
        </svg>
      </button>
    </div>
  );
}
