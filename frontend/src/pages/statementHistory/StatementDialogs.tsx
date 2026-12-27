import { useEffect, useRef, useState } from 'react';
import { PasswordInput } from '../../components/PasswordInput';
import { ConfirmDialog } from '../../design-system';
import type { deleteLines } from '../../lib/statementRows';

const Problem = ({ text }: { text: string | null }) => (text ? <p role="alert" className="text-sm text-danger">{text}</p> : null);

/**
 * Reads the stored file again. A password is asked for only once the server says it needs one: a
 * saved one may open the file, and most have none.
 */
export function ImportAgainDialog({ name, busy, needsPassword, wrong, error, onSubmit, onClose }: {
  name: string; busy: boolean; needsPassword: boolean; wrong: boolean; error: string | null;
  onSubmit: (password?: string) => void; onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // The field is off while a password is being tried, which drops the focus.
  useEffect(() => { if (needsPassword && !busy) field.current?.focus(); }, [needsPassword, busy]);

  function submit() {
    if (busy) return;
    if (!needsPassword) onSubmit();
    else if (password) onSubmit(password);
    else field.current?.focus();
  }
  return (
    <ConfirmDialog
      title={`Import ${name} again?`} confirmLabel="Read it again" busy={busy} onConfirm={submit} onCancel={onClose}
      message="Fynora reads the stored file again and shows you what it found. Nothing changes until you confirm."
    >
      <p className="text-sm text-muted">The statement you have stays, and the new one is added beside it.</p>
      {needsPassword && (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label htmlFor="import-again-password" className="mb-1 block text-sm font-medium text-ink">Statement password</label>
          {/* The bank's password for one document, not a Fynora one, so a password manager is not offered it. */}
          <PasswordInput
            ref={field} id="import-again-password" autoComplete="off" value={password} onChange={setPassword} disabled={busy}
            aria-describedby="import-again-help" className="cover-field w-full px-3 pr-10"
          />
          <p id="import-again-help" role={wrong ? 'alert' : undefined} className={`mt-1 text-[13px] ${wrong ? 'text-danger' : 'text-muted'}`}>
            {wrong ? "That password didn't open this statement. Check it and try again." : 'The password your bank uses for this statement.'}
          </p>
        </form>
      )}
      <Problem text={error} />
    </ConfirmDialog>
  );
}

export function DeleteStatementDialog({ name, lines, busy, error, onConfirm, onClose }: {
  name: string; lines: ReturnType<typeof deleteLines>; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <ConfirmDialog title={`Delete ${name}?`} message={lines.main} confirmLabel="Delete statement" cancelLabel="Keep it" danger busy={busy} onConfirm={onConfirm} onCancel={onClose}>
      {lines.comesBack && <p className="text-sm text-ink">{lines.comesBack}</p>}
      <Problem text={error} />
    </ConfirmDialog>
  );
}

export function SummaryPlusDialog({ onPlans, onClose }: { onPlans: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog title="Fynora summary is part of Plus" message="A PDF of this statement, made by Fynora from your transactions." confirmLabel="See Plus" cancelLabel="Not now" onConfirm={onPlans} onCancel={onClose}>
      <p className="text-sm text-muted">Your original file is always free to download.</p>
    </ConfirmDialog>
  );
}
