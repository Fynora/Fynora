import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * An icon over a short label, sharing its row evenly with its siblings -- the trip page's actions and
 * the settle panel's, as the phone has them. `danger` tints a delete.
 */
export function ActionTile({ icon: Icon, label, onClick, disabled, danger }: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-w-0 flex-col items-center justify-center gap-1 min-h-16 px-2 py-2.5 rounded-lg border border-border bg-primary-light/40 text-xs font-medium text-center leading-tight transition-colors hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        danger ? 'text-danger' : 'text-ink'}`}
    >
      <Icon aria-hidden="true" className="h-5 w-5" />
      <span>{label}</span>
    </button>
  );
}

/** The row the tiles share equally. */
export function ActionTiles({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`grid grid-flow-col auto-cols-fr gap-2 ${className}`}>{children}</div>;
}
