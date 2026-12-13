import { useCallback, useState } from 'react';

export interface Measured {
  /** The element's width in pixels, or null until it is known. */
  width: number | null;
  /** The root text size in pixels, read at the same moment: larger text needs more room. */
  rem: number;
}

/** An element's width, kept up to date while it is on the page. Give `ref` to the element. */
export function useElementWidth(): [(el: HTMLElement | null) => void | (() => void), Measured] {
  const [measured, setMeasured] = useState<Measured>({ width: null, rem: 16 });
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const width = el.clientWidth || null;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setMeasured((now) => (now.width === width && now.rem === rem ? now : { width, rem }));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, measured];
}
