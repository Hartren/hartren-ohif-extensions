import { MIC_PILL_LABELS } from '../../src/ui/AssistantMic/AssistantMicCluster';

describe('MIC_PILL_LABELS', () => {
  it('uses Assistant on, not Listening, for the listening state', () => {
    expect(MIC_PILL_LABELS.listening).toBe('Assistant on');
    expect(MIC_PILL_LABELS.off).toBe('Assistant off');
    expect(Object.values(MIC_PILL_LABELS).join(' ')).not.toMatch(/Listening/);
  });
});

/**
 * the cluster starts collapsed and the collapsed style hid the level bars, so nothing showed
 * that audio was being captured. While listening, the collapsed 40px mic shows compact bars.
 */
describe('mic level meter on the collapsed mic', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { render, fireEvent, screen, cleanup } = require('@testing-library/react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { default: AssistantMicCluster, MIC_METER_COMPACT_BARS } = require('../../src/ui/AssistantMic/AssistantMicCluster');
  const cluster = (props: Record<string, unknown> = {}) => React.createElement(AssistantMicCluster, {
    micState: 'listening', speakerOn: false, micLevel: 0.6, onToggleMic: () => {}, onToggleSpeaker: () => {}, ...props,
  });
  const meter = () => document.querySelector('.htrn-mic-pill .htrn-mic-meter') as HTMLElement | null;
  afterEach(() => cleanup());

  it('collapsed and listening: compact bars render on the mic and follow the level', () => {
    const view = render(cluster());
    expect(document.querySelector('.htrn-mic-cluster.collapsed')).not.toBeNull();
    expect(meter()).not.toBeNull();
    expect(meter()!.classList.contains('compact')).toBe(true);
    expect(meter()!.children).toHaveLength(MIC_METER_COMPACT_BARS);
    const loud = parseFloat((meter()!.children[1] as HTMLElement).style.height);
    view.rerender(cluster({ micLevel: 0 }));
    const quiet = parseFloat((meter()!.children[1] as HTMLElement).style.height);
    expect(loud).toBeGreaterThan(quiet);
  });

  it('no meter when the mic is off, paused or speaking; expanded it is the full meter', () => {
    for (const micState of ['off', 'paused', 'speaking', 'error']) {
      const view = render(cluster({ micState }));
      expect(meter()).toBeNull();
      view.unmount();
    }
    render(cluster());
    fireEvent.click(screen.getByRole('button', { name: 'Show Assistant controls' }));
    expect(meter()!.classList.contains('compact')).toBe(false);
    expect(meter()!.children).toHaveLength(5);
  });
});
