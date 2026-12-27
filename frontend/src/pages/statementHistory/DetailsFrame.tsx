import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { GlassPanel } from '../../components/GlassPanel';
import { useDialogA11y } from '../../design-system';

const NAME = 'Statement details';

/**
 * Where the details are shown. On a wide screen, a panel beside the list that never takes focus.
 * On a smaller one, a drawer from the right, or a sheet from the bottom on a phone (`.cover-over`),
 * which holds focus and gives it back to the row that opened it.
 */
export function DetailsFrame({ wide, open, shownId, onClose, children }: {
  wide: boolean; open: boolean;
  /** What is being shown. The frame goes back to its top when this changes. */
  shownId: string | null; onClose: () => void; children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = 0; }, [shownId]);
  if (wide) return <GlassPanel ref={box} aria-label={NAME} className="cover-beside">{children}</GlassPanel>;
  return open ? <Over shownId={shownId} onClose={onClose}>{children}</Over> : null;
}

function Over({ shownId, onClose, children }: { shownId: string | null; onClose: () => void; children: ReactNode }) {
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
      <div ref={panel} role="dialog" aria-modal="true" aria-label={NAME} tabIndex={-1} className="cover-over">{children}</div>
    </>
  );
}
