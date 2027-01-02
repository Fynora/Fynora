import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Whole seconds left until a moment, and a way to set that moment. Worked out from the clock each
 * time rather than counted down, because a tab in the background runs its timers late.
 */
export function useCountdown(): [secondsLeft: number, countTo: (moment: number) => void] {
  const [left, setLeft] = useState(0);
  const until = useRef(0);

  const update = useCallback(() => setLeft(Math.max(0, Math.ceil((until.current - Date.now()) / 1000))), []);
  const countTo = useCallback((moment: number) => { until.current = moment; update(); }, [update]);

  const running = left > 0;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [running, update]);

  return [left, countTo];
}
