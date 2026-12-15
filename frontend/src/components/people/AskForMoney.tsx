import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { peopleApi } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { Button, useDialogA11y } from '../../design-system';
import { UPI_ID, rupees, serverMessage } from '../../lib/people';
import { UPI_PAYMENT_LIMIT_PAISE, fullAskPaise, paiseLabel, parseAmount, payeeOf, reminderText, showsGalleryNotice, upiPayUrl } from '../../lib/upiPay';
import { PaymentCard, type CardContent } from './PaymentCard';

interface Ask {
  label: string;
  owed: number;
}

type Step = { kind: 'prompt'; who: Ask; change: boolean } | { kind: 'sheet'; who: Ask; upiId: string };

/**
 * "Ask <person>": a UPI QR card for what they owe, paid to the user's own UPI id (asked for once and
 * saved). The card is drawn here in the browser and shared or downloaded by the user; Fynora sends
 * nothing and asks nothing of the server beyond the saved UPI id. Returns the call and what the
 * page renders for it.
 */
export function useAskForMoney(): { ask: (who: Ask) => void; prompt: ReactNode } {
  const queryClient = useQueryClient();
  // The payee's name the request carries: the user's own.
  const { fullName } = useAuth();
  const [step, setStep] = useState<Step | null>(null);
  const opening = useRef(false);

  async function ask(who: Ask) {
    if (opening.current) return;
    opening.current = true;
    try {
      // A failed re-read (offline, server down) falls back to the UPI id already in the cache, so
      // someone who saved one is not asked for it again just because the request failed.
      const saved = await queryClient.fetchQuery({
        queryKey: ['people', 'preferences'], queryFn: () => peopleApi.preferences(), staleTime: 60_000,
      }).catch(() => queryClient.getQueryData<{ ownUpiId: string | null }>(['people', 'preferences']) ?? null);
      setStep(saved?.ownUpiId ? { kind: 'sheet', who, upiId: saved.ownUpiId } : { kind: 'prompt', who, change: false });
    } finally {
      opening.current = false;
    }
  }

  let shown: ReactNode = null;
  if (step?.kind === 'prompt') {
    shown = (
      <UpiIdPrompt
        who={step.who}
        change={step.change}
        onClose={() => setStep(null)}
        onSaved={(ownUpiId) => {
          queryClient.setQueryData(['people', 'preferences'], { ownUpiId });
          setStep({ kind: 'sheet', who: step.who, upiId: ownUpiId });
        }}
      />
    );
  } else if (step?.kind === 'sheet') {
    shown = (
      <AskDialog
        key={step.upiId}
        who={step.who}
        upiId={step.upiId}
        fullName={fullName}
        onClose={() => setStep(null)}
        onChangeUpiId={() => setStep({ kind: 'prompt', who: step.who, change: true })}
      />
    );
  }
  return { ask: (who) => void ask(who), prompt: shown };
}

type AmountMode = 'full' | 'other' | 'choose';
const FILE_NAME = 'fynora-payment-request.png';

/** The Ask dialog: which amount, the card for it, and ways to send it. */
function AskDialog({ who, upiId, fullName, onClose, onChangeUpiId }: {
  who: Ask; upiId: string; fullName: string | null; onClose: () => void; onChangeUpiId: () => void;
}) {
  const panelRef = useDialogA11y({ onClose });
  const owedPaise = Math.round(who.owed * 100);
  const [mode, setMode] = useState<AmountMode>('full');
  const [other, setOther] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [shareFailed, setShareFailed] = useState(false);
  const [created] = useState(() => new Date());

  const parsed = mode === 'other' ? (other.trim() ? parseAmount(other, owedPaise) : null) : null;
  // Above what one UPI payment can be, "full" asks for that much now and the rest later.
  const overLimit = owedPaise > UPI_PAYMENT_LIMIT_PAISE;
  const amountPaise: number | null | undefined = mode === 'full' ? fullAskPaise(owedPaise)
    : mode === 'choose' ? null
    : parsed && 'paise' in parsed ? parsed.paise : undefined;
  const ready = amountPaise !== undefined;
  const payeeName = payeeOf(upiId, fullName);
  const url = ready ? upiPayUrl({ upiId, payeeName: fullName, amountPaise }) : null;
  const card = useMemo<CardContent | null>(
    () => (url ? { amountPaise: amountPaise ?? null, payeeName, upiId, url, created } : null),
    [url, amountPaise, payeeName, upiId, created],
  );

  const onBlob = useCallback((b: Blob | null) => setBlob(b), []);
  const file = useMemo(() => (blob && card ? new File([blob], FILE_NAME, { type: 'image/png' }) : null), [blob, card]);
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setHref(null); return; }
    const u = URL.createObjectURL(file);
    setHref(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const canShareFiles = typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
    && (!file || navigator.canShare({ files: [file] }));

  async function shareQr() {
    if (!file) return;
    setMessage(null);
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      // A closed share sheet is the user's choice. Anything else gets the download instead; the
      // error itself is not shown or logged, as nothing in it helps and the card holds a UPI id.
      if ((err as { name?: string } | null)?.name === 'AbortError') return;
      setShareFailed(true);
      setMessage("We couldn't share the QR code. Download it instead.");
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Copied.');
    } catch {
      setMessage("Your browser didn't allow copying. Select the text and copy it instead.");
    }
  }

  const optionClass = (on: boolean) =>
    `flex-1 text-center text-xs font-semibold rounded-lg border px-2 py-2 cursor-pointer ${on ? 'border-primary bg-primary/10 text-ink' : 'border-border text-muted hover:text-ink'}`;

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ask-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-sm max-h-[92vh] overflow-y-auto p-5 pointer-events-auto space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 id="ask-title" className="font-semibold text-ink text-sm">{`Ask ${who.label}`}</h3>
            <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>
          <p className="text-xs text-muted">{`Owes you ${paiseLabel(owedPaise)}`}</p>
          <fieldset className="flex gap-2">
            <legend className="sr-only">Amount to ask for</legend>
            {([['full', overLimit ? `${paiseLabel(UPI_PAYMENT_LIMIT_PAISE)} now` : `Full ${paiseLabel(owedPaise)}`], ['other', 'Other amount'], ['choose', 'Let them choose']] as const).map(([value, label]) => (
              <label key={value} className={optionClass(mode === value)}>
                <input
                  type="radio"
                  name="ask-amount"
                  value={value}
                  checked={mode === value}
                  onChange={() => { setMode(value); setMessage(null); setShareFailed(false); }}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </fieldset>
          {mode === 'other' && (
            <div className="space-y-1">
              <input
                type="text"
                inputMode="decimal"
                value={other}
                onChange={(e) => setOther(e.target.value)}
                placeholder="500"
                aria-label="Amount in rupees"
                autoComplete="off"
                autoFocus
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
              {parsed && 'error' in parsed && <p role="alert" className="text-danger text-xs">{parsed.error}</p>}
            </div>
          )}
          {card && <PaymentCard card={card} onBlob={onBlob} />}
          {overLimit && (
            <p className="text-xs text-muted">
              Each request here can be for up to ₹1,00,000 (some banks allow less). Ask for the rest once this is paid.
            </p>
          )}
          {ready && showsGalleryNotice(amountPaise ?? null) && (
            <p className="text-xs text-muted">
              Saved images can pay only up to ₹2,000 in some apps (Google Pay). For more than that, scan the code with the camera or pay to the UPI ID.
            </p>
          )}
          {canShareFiles && !shareFailed ? (
            <Button type="button" className="w-full" disabled={!file} onClick={() => void shareQr()}>Share QR</Button>
          ) : (
            href ? (
              <a href={href} download={FILE_NAME} className="inline-flex w-full items-center justify-center rounded-lg font-semibold bg-primary text-on-primary hover:bg-primary-dark px-4 py-2 text-sm">
                Download QR
              </a>
            ) : (
              <Button type="button" className="w-full" disabled>Download QR</Button>
            )
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <button type="button" className="text-primary font-semibold" onClick={() => void copy(upiId)}>Copy UPI ID</button>
            <button type="button" className="text-primary font-semibold disabled:opacity-50" disabled={!ready} onClick={() => void copy(reminderText({ upiId, amountPaise: amountPaise ?? null }))}>Copy reminder</button>
            <button type="button" className="text-primary font-semibold disabled:opacity-50" disabled={!url} onClick={() => url && void copy(url)}>Copy UPI link</button>
          </div>
          {message && <p role="status" className="text-xs text-muted">{message}</p>}
          <button type="button" className="text-xs text-muted underline" onClick={onChangeUpiId}>Change UPI ID</button>
        </div>
      </div>
    </>
  );
}

/**
 * Hands text to the user to send themselves: the browser's share sheet where it has one, else the
 * clipboard, else the text itself to copy by hand. Returns what the page should say afterwards, or
 * null after the share sheet (which says it all) or once the user closed it. {@code what} names it
 * ("UPI request", "summary").
 */
export async function handOver(text: string, what: string, to: string): Promise<string | null> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ text });
      return null;
    } catch (err) {
      // A closed share sheet is the user's choice. Anything else -- the browser refusing it, as it
      // does once the click is a few awaits behind -- falls through to copying.
      if ((err as { name?: string } | null)?.name === 'AbortError') return null;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return `Copied the ${what}. Send it to ${to} yourself.`;
  } catch {
    return `Copy this ${what} and send it to ${to} yourself: ${text}`;
  }
}

function UpiIdPrompt({ who, change, onClose, onSaved }: { who: Ask; change: boolean; onClose: () => void; onSaved: (ownUpiId: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const panelRef = useDialogA11y({ onClose, closeDisabled: saving });

  async function save() {
    const upi = value.trim();
    if (!UPI_ID.test(upi)) {
      setError("Enter a UPI ID like name@bank.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await peopleApi.setOwnUpiId(upi);
      onSaved(upi);
    } catch (err) {
      setError(serverMessage(err, "We couldn't save it. Please try again."));
      setSaving(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={saving ? undefined : onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="upi-id-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-sm p-5 pointer-events-auto space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 id="upi-id-title" className="font-semibold text-ink text-sm">{change ? 'Change your UPI ID' : `Ask ${who.label} for ${rupees(who.owed)}`}</h3>
            <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>
          <p className="text-xs text-muted">
            {change
              ? 'New QR codes will use this UPI ID.'
              : "The QR uses your UPI ID, so payments go to it. Check it's yours. You share the request yourself; Fynora doesn't send anything."}
          </p>
          <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-3">
            <input
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="name@bank"
              aria-label="Your UPI ID"
              autoComplete="off"
              autoFocus
              className="w-full border border-border rounded-lg px-3 py-2 text-sm"
            />
            {error && <p role="alert" className="text-danger text-xs">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" loading={saving}>Save</Button>
              <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
