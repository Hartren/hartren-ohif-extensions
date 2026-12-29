import { useCallback, useEffect, useRef, useState } from 'react';

interface Guard {
  running: boolean;
  listeners: Set<(running: boolean) => void>;
}

// Kept on the shared service object, so every surface that can start a new report sees the same guard.
const GUARD = Symbol.for('hartren.newReportGuard');

function guardOf(owner: object): Guard {
  const holder = owner as { [GUARD]?: Guard };
  if (!holder[GUARD]) {
    Object.defineProperty(holder, GUARD, { value: { running: false, listeners: new Set() }, configurable: true });
  }
  return holder[GUARD]!;
}

function setRunning(guard: Guard, running: boolean) {
  guard.running = running;
  guard.listeners.forEach(listener => listener(running));
}

/**
 * Runs one new-report start at a time for `owner` (the service that creates reports). A second start
 * from any surface is ignored while one is running.
 */
export function useNewReportGuard(owner: object | null | undefined) {
  const fallback = useRef<object>({});
  const guard = guardOf(owner ?? fallback.current);
  const [starting, setStarting] = useState(guard.running);
  useEffect(() => {
    guard.listeners.add(setStarting);
    setStarting(guard.running);
    return () => {
      guard.listeners.delete(setStarting);
    };
  }, [guard]);
  const isStarting = useCallback(() => guard.running, [guard]);
  const run = useCallback(
    async (start: () => Promise<unknown>) => {
      if (guard.running) return;
      setRunning(guard, true);
      try {
        await start();
      } finally {
        setRunning(guard, false);
      }
    },
    [guard]
  );
  return { starting, isStarting, run };
}
