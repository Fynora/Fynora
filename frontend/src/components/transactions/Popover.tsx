import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** The least room between the box and either side of the screen. */
const EDGE = 16;

/**
 * A button and the glass box it opens. The box closes with Escape, on a press outside and when focus moves on,
 * and gives focus back to its button. `children` gets the way to close it.
 */
export function Popover({ label, name, trigger, className = '', side = 'left', children }: {
  /** What a screen reader calls the button. Left out when the words on it are enough. */
  label?: string;
  /** What it calls the box. */
  name: string;
  trigger: ReactNode;
  className?: string;
  /** Which edge of the button the box lines up with. */
  side?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // It lines up with its button, which on a phone can be too far to one side for all of the box to fit.
  useLayoutEffect(() => {
    if (!open) return;
    const put = () => {
      const at = box.current;
      if (!at) return;
      at.style.transform = '';
      const { left, right } = at.getBoundingClientRect();
      const by = Math.max(EDGE - left, Math.min(0, document.documentElement.clientWidth - EDGE - right));
      if (by) at.style.transform = `translateX(${by}px)`;
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    box.current?.scrollIntoView?.({ block: 'nearest' });
    (box.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? box.current)?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  return (
    <div
      // Takes focus because Safari gives a pressed button none: it would go to something around this box, which reads
      // as focus moving on, and the press meant to close the box would open it again.
      ref={root} tabIndex={-1} className="relative outline-none"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        // Only this box: what is under it (the payment's details) listens for Escape as well.
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    >
      <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)} className={`tx-button ${className}`}>
        {trigger}
      </button>
      {open && (
        <div ref={box} role="dialog" aria-label={name} tabIndex={-1} className={`glass-menu tx-pop ${side === 'right' ? 'is-right' : ''}`}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
