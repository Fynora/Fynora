import { useLayoutEffect, useRef } from 'react';
import { rupees } from './rupees';

const COUNT_MS = 600;

/**
 * A whole-rupee amount that counts up to its first value once; a later value simply replaces it. It writes to the page itself, so counting costs no
 * React render, and it holds its final width from the start, so the words around it do not move.
 */
export function CountUp({ value, animate }: { value: number; animate: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = useRef(value);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !animate || value !== first.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.style.minWidth = `${el.offsetWidth}px`;
    el.textContent = rupees(0);
    let start: number | null = null;
    let frame = requestAnimationFrame(function step(now) {
      start ??= now;
      const t = Math.min(1, (now - start) / COUNT_MS);
      el.textContent = rupees(value * (1 - (1 - t) ** 4));
      if (t < 1) frame = requestAnimationFrame(step);
      else el.style.minWidth = '';
    });
    return () => {
      cancelAnimationFrame(frame);
      el.textContent = rupees(value);
      el.style.minWidth = '';
    };
  }, [value, animate]);

  return <span ref={ref} className="inline-block whitespace-nowrap tabular-nums">{rupees(value)}</span>;
}
