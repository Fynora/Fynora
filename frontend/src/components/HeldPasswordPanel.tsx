import { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { importJobsApi, type ImportJobProgress } from '../api/endpoints';
import { PDF_PASSWORD_INVALID } from '../api/errorCodes';
import { PDF_PASSWORD_HINT } from '../api/importFailureMessages';
import { LOCKED_CLOSED_DETAIL, canAddHeldPassword, isWaitingForPassword } from '../lib/importJob';
import { PasswordInput } from './PasswordInput';

/**
 * Adds the password of a locked statement held for review (V379; owner's decisions, 2026-12-15),
 * so our team can open it. Shown only while the server says the customer can add it
 * ({@link canAddHeldPassword}); renders nothing otherwise.
 *
 * <b>At the moment of the hold</b> the import page still has the password the customer just typed
 * for this very upload, and passes it as `rememberedPassword`: then this asks only for consent, one
 * tap. The page forgets it on every way out ({@link Props.onForget}). <b>Later</b> -- the import
 * detail page, or the import page after the password was forgotten -- it asks for the password.
 *
 * Kept for this review only and deleted when it ends, which is what the consent line says. "Not
 * now" only hides the panel; nothing is stored about it.
 */
interface Props {
  job: ImportJobProgress;
  /** The password typed for this upload a moment ago, when the page still has it. */
  rememberedPassword?: string | null;
  /** The page must drop `rememberedPassword`: used, declined, or no longer useful. */
  onForget?: () => void;
  /** The job as the server now has it, after the password was added (or found added). */
  onJob: (job: ImportJobProgress) => void;
}

export const HELD_PASSWORD_CONSENT = 'Fynora keeps this password only for this check and deletes it '
  + "when the check ends. We'll never ask you for it by email.";
export const HELD_PASSWORD_INVALID = "That password didn't open this statement — check it and try again.";
export const HELD_PASSWORD_OFFLINE = "Couldn't reach Fynora. If the password went through, this page "
  + 'will show it in a moment.';
export const HELD_PASSWORD_FAILED = "We couldn't add the password. Please try again.";
export const HELD_PASSWORD_ADDED = 'Password added. Our team can open the statement now.';

export function HeldPasswordPanel({ job, rememberedPassword, onForget, onJob }: Props) {
  const [password, setPassword] = useState('');
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The panel goes once the password is in; this line says why, rather than leave it to vanish.
  const [added, setAdded] = useState(false);
  // The remembered password is offered as a single tap; once it fails (it cannot normally -- it
  // opened the file a moment ago -- but saving may have been switched off since) the field takes over.
  const offerRemembered = !!rememberedPassword;
  // "Not now" removes the button that had focus: hand it to the one that takes its place, so a
  // keyboard or screen-reader user is not dropped back at the top of the page.
  const reopenRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (hidden) reopenRef.current?.focus();
  }, [hidden]);

  if (added && !isWaitingForPassword(job)) {
    return <p className="mt-3 text-sm text-success" role="status" data-testid="held-password-added">{HELD_PASSWORD_ADDED}</p>;
  }
  if (!canAddHeldPassword(job)) return null;
  // "Not now" folds the panel to one button rather than removing it: the hold's own sentence still
  // says to add the password below, and that has to stay true.
  if (hidden) {
    return (
      <button
        ref={reopenRef}
        type="button"
        onClick={() => setHidden(false)}
        className="mt-3 text-sm font-medium text-primary hover:underline"
      >
        Add the password
      </button>
    );
  }
  const closed = job.status === 'FAILED';

  async function send(value: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await importJobsApi.addHeldPassword(job.jobId, value);
      setPassword('');
      onForget?.();
      setAdded(true);
      onJob(next);
    } catch (e: any) {
      const code = e.response?.data?.errorCode;
      if (!e.response) {
        // The request may have reached the server and saved the password before the connection
        // dropped: ask again rather than leave the customer adding it twice.
        setError(HELD_PASSWORD_OFFLINE);
        try {
          const now = await importJobsApi.progress(job.jobId);
          if (!isWaitingForPassword(now)) {
            setError(null);
            setAdded(true);
          }
          onJob(now);
          if (!canAddHeldPassword(now)) onForget?.();
        } catch {
          // Still offline: the message above stands, and the field keeps what was typed.
        }
      } else if (code === PDF_PASSWORD_INVALID) {
        setError(HELD_PASSWORD_INVALID);
        onForget?.();
      } else {
        // 429 (too many tries), 409 (the statement is no longer waiting -- decided, or the password
        // arrived some other way) and the rest: the server's own sentence, then the job as it is now.
        setError(e.response.data?.message ?? HELD_PASSWORD_FAILED);
        if (e.response.status === 409) {
          onForget?.();
          try { onJob(await importJobsApi.progress(job.jobId)); } catch { /* the message stands */ }
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function notNow() {
    setHidden(true);
    setPassword('');
    onForget?.();
  }

  return (
    <div className="mt-4 rounded-lg border border-border p-4 space-y-3" data-testid="held-password-panel">
      <div className="flex items-start gap-2">
        <KeyRound size={16} className="text-primary flex-shrink-0 mt-0.5" />
        <p className="text-sm font-semibold text-ink">
          {offerRemembered ? 'Let our team use the password you just entered?' : "Add the statement's password"}
        </p>
      </div>
      {closed && (
        <p className="text-xs text-muted" data-testid="held-password-closed">{LOCKED_CLOSED_DETAIL}</p>
      )}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          if (offerRemembered) void send(rememberedPassword!);
          else if (password) void send(password);
        }}
      >
        {!offerRemembered && (
          <div>
            <label htmlFor="held-password" className="block text-sm font-medium text-ink mb-1">
              Statement password
            </label>
            {/* The bank's password for this document, not a Fynora credential: no password manager. */}
            <PasswordInput
              id="held-password"
              autoComplete="off"
              className="w-full border border-border rounded px-3 py-2 pr-10 text-sm"
              value={password}
              onChange={setPassword}
              disabled={busy}
              aria-describedby="held-password-help"
            />
            <p id="held-password-help" className="text-xs text-muted mt-1">{PDF_PASSWORD_HINT}</p>
          </div>
        )}
        <p className="text-xs text-muted" data-testid="held-password-consent">{HELD_PASSWORD_CONSENT}</p>
        {error && (
          <p className="text-xs text-danger" role="alert" data-testid="held-password-error">{error}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy || (!offerRemembered && !password)}
            className="bg-primary text-on-primary text-sm font-semibold rounded-lg px-4 py-2 hover:opacity-90 disabled:opacity-50"
          >
            {busy ? 'Adding…' : offerRemembered ? 'Keep password for this check' : 'Add password'}
          </button>
          <button
            type="button"
            onClick={notNow}
            disabled={busy}
            className="text-sm font-medium text-muted hover:text-ink px-3 py-2 disabled:opacity-50"
          >
            Not now
          </button>
        </div>
      </form>
    </div>
  );
}
