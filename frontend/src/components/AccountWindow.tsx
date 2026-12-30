import { useEffect, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { useDialogA11y } from '../design-system';

/** The window the account forms open in. It comes after the details drawer on the page, and above it. */
export function AccountWindow({ title, busy = false, alert = false, describedBy, onClose, children }: {
  title: string; busy?: boolean;
  /** Asks before something that can't be undone. */
  alert?: boolean;
  /** The id of what it says, read out with the title. */
  describedBy?: string; onClose: () => void; children: ReactNode;
}) {
  const panelRef = useDialogA11y({ onClose, closeDisabled: busy });
  // The button that was pressed is off while saving, which drops the focus.
  useEffect(() => { if (!busy && document.activeElement === document.body) panelRef.current?.focus(); }, [busy, panelRef]);
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
      // Pressed, not clicked: selecting text and letting go out here is a click here too.
      onMouseDown={(e) => { if (e.target !== e.currentTarget || busy) return; e.preventDefault(); onClose(); }}
    >
      <div
        ref={panelRef} role={alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby="account-window-title" aria-describedby={describedBy} tabIndex={-1}
        className="glass-menu max-h-[88dvh] w-full max-w-[460px] overflow-y-auto rounded-[20px] p-5 focus:outline-none sm:p-6"
      >
        <h2 id="account-window-title" className="font-display text-lg font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** A label, whatever it is for, and what is wrong with it. */
export function Labelled({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">{label}</label>
      {children}
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-[13px] text-danger">{error}</p>}
    </div>
  );
}

export function TextField({ id, label, error, help, onText, inputRef, ...input }: {
  id: string; label: string; error?: string;
  /** The id of a line elsewhere that explains the field. */
  help?: string; onText: (text: string) => void; inputRef?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'onChange'>) {
  return (
    <Labelled id={id} label={label} error={error}>
      <input
        autoComplete="off" {...input} ref={inputRef} id={id} onChange={(e) => onText(e.target.value)}
        aria-invalid={error ? true : undefined} aria-describedby={[error && `${id}-error`, help].filter(Boolean).join(' ') || undefined}
        className="cover-field w-full px-3 disabled:opacity-60"
      />
    </Labelled>
  );
}

export function WindowButtons({ busy = false, disabled = false, label, onClose }: { busy?: boolean; disabled?: boolean; label?: string; onClose: () => void }) {
  return (
    <div className="mt-5 flex justify-end gap-2.5">
      <button type="button" onClick={onClose} disabled={busy} className="cover-action !w-auto">Cancel</button>
      {label && <button type="submit" disabled={busy || disabled} className="cover-action is-main !w-auto">{label}</button>}
    </div>
  );
}

/** Why nothing was saved, or, with `asking`, a question before it is. Scrolled to, as a tall window can hide it. */
export function Problem({ asking = false, children }: { asking?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // Not in jsdom.
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest' }); }, [children]);
  return (
    <div ref={box} role="alert" className={`mt-4 rounded-xl px-3.5 py-3 text-sm text-ink [overflow-wrap:anywhere] ${asking ? 'bg-warning-bg' : 'bg-danger-bg'}`}>{children}</div>
  );
}
