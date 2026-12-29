import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { GlassPanel } from '../../components/GlassPanel';
import { useDialogA11y } from '../../design-system';

/**
 * Where the details are shown. On a wide screen, a panel beside the list that never takes focus.
 * On a smaller one, a drawer from the right, or a sheet from the bottom on a phone (`.cover-over`),
 * which holds focus and gives it back to the row that opened it.
 */
export function DetailsFrame({ name = 'Statement details', wide, open, shownId, onClose, children }: {
  /** What a screen reader calls it. */
  name?: string;
  wide: boolean; open: boolean;
  /** What is being shown. The frame goes back to its top when this changes. */
  shownId: string | null; onClose: () => void; children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = 0; }, [shownId]);
  if (wide) return <GlassPanel ref={box} aria-label={name} className="cover-beside">{children}</GlassPanel>;
  return open ? <Over name={name} shownId={shownId} onClose={onClose}>{children}</Over> : null;
}

function Over({ name, shownId, onClose, children }: { name: string; shownId: string | null; onClose: () => void; children: ReactNode }) {
  const panel = useDialogA11y({ onClose });
  useLayoutEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [panel, shownId]);
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = before; };
  }, []);
  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/40" data-testid="details-backdrop" onClick={onClose} />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={name} tabIndex={-1} className="cover-over">{children}</div>
    </>
  );
}
