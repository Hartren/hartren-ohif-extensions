/**
 * Stand-in for @cornerstonejs/tools: only the cine tool state the capture reads. Like the real
 * one (utilities/cine/state.js), playClip keeps per-viewport data whose intervalId is set while
 * the clip plays and cleared by stopClip.
 */
const state = new Map<Element, { intervalId?: number }>();

export const utilities = {
  cine: {
    getToolState: (element: Element) => state.get(element),
    playClip: (element: Element) => {
      state.set(element, { intervalId: 1 });
    },
    stopClip: (element: Element) => {
      const data = state.get(element);
      if (data) {
        data.intervalId = undefined;
      }
    },
  },
};

export function resetCineState(): void {
  state.clear();
}
