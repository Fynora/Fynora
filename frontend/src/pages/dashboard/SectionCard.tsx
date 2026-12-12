import type { ReactNode } from 'react';
import { GlassPanel } from '../../components/GlassPanel';

/** One section of the dashboard: its heading, what sits beside it, and its rows. */
export function SectionCard({ title, aside, children, className = '', id }: {
  title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string;
}) {
  return (
    <GlassPanel id={id} tabIndex={id ? -1 : undefined} className={className}>
      <div className="flex min-h-[2.25rem] flex-wrap items-center justify-between gap-x-3 border-b border-ink/10 pb-2">
        <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </GlassPanel>
  );
}

/** What a section says when its own request failed. The rest of the page carries on. */
export function SectionFailed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-5 text-sm">
      <p className="text-muted">{text}</p>
      <button type="button" onClick={onRetry} className="dash-link">Try again</button>
    </div>
  );
}
