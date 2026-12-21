import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fingerprint, Loader2, Plus, Trash2 } from 'lucide-react';
import { adminMfaApi, passkeyApi, type PasskeyDto } from '../api/endpoints';
import { AUTH_MFA_CODE_NEEDED, AUTH_MFA_INVALID_CODE } from '../api/errorCodes';
import { useNotify } from '../context/NotificationContext';
import { addPasskey, PasskeyCancelled, passkeysSupported, suggestedPasskeyName } from '../lib/passkeys';
import { withSep } from '../lib/withSep';
import { ConfirmDialog } from './ConfirmDialog';
import { PasswordInput } from './PasswordInput';

const INPUT = 'w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';

function formatDate(iso: string): string {
  return withSep(new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }));
}

function AddPasskeyForm({ needsCode, onDone, onCancel }: {
  needsCode: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const notify = useNotify();
  const [name, setName] = useState(() => suggestedPasskeyName());
  const [currentPassword, setCurrentPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The server asked for a code although the two-step status said none was needed (it had not
  // loaded yet, or two-step was turned on in another tab): show the box from then on.
  const [codeAsked, setCodeAsked] = useState(false);
  const askForCode = needsCode || codeAsked;

  const add = useMutation({
    mutationFn: () => addPasskey(currentPassword, askForCode ? code.trim() : null, name.trim()),
    onSuccess: () => {
      notify.success('Passkey added. You can now sign in with it.');
      onDone();
    },
    onError: (err: any) => {
      if (err instanceof PasskeyCancelled) {
        setError('The passkey prompt was closed, so nothing was added.');
        return;
      }
      if (err?.response?.data?.errorCode === AUTH_MFA_CODE_NEEDED) {
        setCodeAsked(true);
        setError('Enter the code from your authenticator app as well.');
        return;
      }
      setError(err?.response?.data?.errorCode === AUTH_MFA_INVALID_CODE
        ? "That code didn't work. Check your authenticator app and try again."
        : (err?.response?.data?.message ?? err?.message ?? "The passkey couldn't be added. Try again."));
    },
  });

  const ready = name.trim().length > 0 && currentPassword.length > 0 && (!askForCode || code.trim().length > 0);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || add.isPending) return;
    setError(null);
    add.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-border pt-4 max-w-xs">
      <p className="text-sm text-ink font-medium">Confirm it's you to add a passkey</p>
      <div>
        <label htmlFor="passkey-name" className="block text-sm font-medium text-ink mb-1.5">Passkey name</label>
        <input id="passkey-name" type="text" maxLength={60} value={name}
          onChange={(e) => { setName(e.target.value); setError(null); }} className={INPUT} />
      </div>
      <div>
        <label htmlFor="passkey-password" className="block text-sm font-medium text-ink mb-1.5">Current password</label>
        <PasswordInput id="passkey-password" value={currentPassword}
          onChange={(v) => { setCurrentPassword(v); setError(null); }} className={`${INPUT} pr-10`} />
      </div>
      {askForCode && (
        <div>
          <label htmlFor="passkey-code" className="block text-sm font-medium text-ink mb-1.5">
            Authenticator code or recovery code
          </label>
          <input id="passkey-code" type="text" autoComplete="one-time-code" value={code} placeholder="123456"
            onChange={(e) => { setCode(e.target.value); setError(null); }} className={INPUT} />
        </div>
      )}
      {error && <p role="alert" className="text-sm text-danger bg-danger-bg rounded-lg px-3.5 py-2.5">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={!ready || add.isPending}
          className="inline-flex items-center gap-1.5 bg-primary hover:bg-primary-dark text-on-primary text-sm font-semibold rounded-lg px-4 py-2.5 disabled:opacity-50">
          {add.isPending && <Loader2 size={14} className="animate-spin" />}
          Continue
        </button>
        <button type="button" onClick={onCancel} className="text-muted hover:text-ink text-xs font-medium">Cancel</button>
      </div>
      <p className="text-xs text-muted">
        Your browser then asks for your fingerprint, face or screen lock, or a phone or security key.
      </p>
    </form>
  );
}

function PasskeyRow({ passkey, onRemove }: { passkey: PasskeyDto; onRemove: () => void }) {
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink truncate">
          {passkey.name}
          {passkey.synced && (
            <span className="ml-2 text-[11px] font-semibold text-muted border border-border rounded px-1.5 py-0.5">Synced</span>
          )}
        </p>
        <p className="text-xs text-muted">
          Added {formatDate(passkey.createdAt)}
          {' · '}
          {passkey.lastUsedAt ? `Last used ${formatDate(passkey.lastUsedAt)}` : 'Not used yet'}
        </p>
      </div>
      <button type="button" onClick={onRemove} aria-label={`Remove ${passkey.name}`}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-danger border border-border rounded-lg px-3 py-1.5 hover:bg-bg">
        <Trash2 size={14} /> Remove
      </button>
    </li>
  );
}

/**
 * Admin passkeys (V383): the signed-in admin's own passkeys. Rendered outside Settings' own
 * SYSTEM_SETTINGS gate, beside MfaSection, for the same reason: it is the admin's own account,
 * available whatever permissions they hold (AdminPasskeyController is gated on PORTAL_ADMIN).
 */
export function PasskeySection() {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PasskeyDto | null>(null);
  const supported = passkeysSupported();

  const list = useQuery({ queryKey: ['admin-passkeys'], queryFn: () => passkeyApi.list() });
  // Whether adding one also asks for the authenticator code: only when two-step is on. Shares
  // MfaSection's query, so it is one request for the page.
  const mfa = useQuery({ queryKey: ['admin-mfa-status'], queryFn: () => adminMfaApi.status(), retry: false });

  const remove = useMutation({
    mutationFn: (id: string) => passkeyApi.remove(id),
    onSuccess: () => {
      notify.success('Passkey removed.');
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-passkeys'] });
    },
    onError: (err: any) => {
      notify.error(err?.response?.data?.message ?? "The passkey couldn't be removed. Try again.");
      setRemoving(null);
    },
  });

  const passkeys = list.data ?? [];

  return (
    <div className="bg-card border border-border rounded-xl2 shadow-card p-6 space-y-4">
      <div className="flex items-center gap-2.5">
        <Fingerprint size={18} className="text-primary" />
        <h3 className="font-semibold text-ink">Passkeys</h3>
      </div>
      <p className="text-sm text-muted">
        Sign in with your fingerprint, face or screen lock instead of your password and code. Your
        password and authenticator code still work if you lose the device.
      </p>

      {list.isLoading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : list.isError && !list.data ? (
        <p className="text-sm text-danger">Could not load your passkeys. Please try again.</p>
      ) : passkeys.length > 0 ? (
        <ul className="divide-y divide-border border-y border-border">
          {passkeys.map((p) => <PasskeyRow key={p.id} passkey={p} onRemove={() => setRemoving(p)} />)}
        </ul>
      ) : (
        <p className="text-sm text-muted">No passkeys yet.</p>
      )}

      {!supported ? (
        <p className="text-sm text-muted">This browser can't make passkeys. Try a current version of Chrome, Safari, Edge or Firefox.</p>
      ) : adding ? (
        <AddPasskeyForm
          needsCode={mfa.data?.enabled === true}
          onCancel={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void queryClient.invalidateQueries({ queryKey: ['admin-passkeys'] });
          }}
        />
      ) : (
        <button type="button" onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink border border-border rounded-lg px-3.5 py-2 hover:bg-bg">
          <Plus size={14} /> Add a passkey
        </button>
      )}

      {removing && (
        <ConfirmDialog
          title="Remove this passkey?"
          message={`"${removing.name}" will no longer sign in to this account. You can add it again later.`}
          confirmLabel="Remove"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(removing.id)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}
