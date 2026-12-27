import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

type Step = (() => void) | null;

/** The name of what is open, with the one before and after it in the same account. */
export function DetailsHeader({ title, children, previous, next, onClose }: {
  title: string; children: ReactNode; previous: Step; next: Step;
  /** Left out beside the list, where there is nothing to close. */
  onClose?: () => void;
}) {
  return (
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1" aria-live="polite">
        <h2 className="font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-ink [overflow-wrap:anywhere]">{title}</h2>
        <p className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">{children}</p>
      </div>
      <button type="button" aria-label="Statement before" disabled={!previous} onClick={() => previous?.()} className="cover-icon"><ChevronLeft size={18} aria-hidden="true" /></button>
      <button type="button" aria-label="Statement after" disabled={!next} onClick={() => next?.()} className="cover-icon"><ChevronRight size={18} aria-hidden="true" /></button>
      {onClose && <button type="button" aria-label="Close" onClick={onClose} className="cover-icon"><X size={18} aria-hidden="true" /></button>}
    </div>
  );
}

export function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 text-sm ${strong ? 'mt-1 border-t border-ink/30 pt-2 font-semibold text-ink' : ''}`}>
      <dt className={strong ? '' : 'text-muted'}>{label}</dt>
      <dd className="text-right font-medium tabular-nums text-ink [font-weight:inherit]">{value}</dd>
    </div>
  );
}
