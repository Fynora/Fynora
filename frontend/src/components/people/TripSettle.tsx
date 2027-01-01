import { useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Hand, QrCode, Share2 } from 'lucide-react';
import { peopleApi, type EventPerson } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { Button, useDialogA11y } from '../../design-system';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { rupees, serverMessage } from '../../lib/people';
import { tripItems, tripSummaryText, type TripScope } from '../../lib/personSummary';
import { upiPayUrl, UPI_PAYMENT_LIMIT_PAISE } from '../../lib/upiPay';
import { ActionTile, ActionTiles } from './ActionTile';
import { CashForm, cashInDoubt, cashSaved, cashUnsure } from './CashForm';
import { handOver, useAskForMoney } from './AskForMoney';
import { SummaryPreview } from './SummaryPreview';

/** "On this trip: …": both sides when both are open, as the trip's People row has them (R3). */
function tripLine(p: EventPerson): string {
  const sides = [
    p.owedToYou > 0 ? `owes you ${rupees(p.owedToYou)}` : null,
    p.youOwe > 0 ? `you owe ${rupees(p.youOwe)}` : null,
  ].filter(Boolean);
  return `On this trip: ${sides.length ? sides.join(', ') : 'settled'}`;
}

/**
 * Settling with one person from a trip page (People Part 16, PR 4): the person page's own tools, acting on
 * their whole balance as that page does (Sid 2026-12-14) -- one person, one balance, settled oldest first.
 * Only the summary is the trip's: its own lines, then what they come to. Opening Ask never marks anything
 * paid; only "Paid in cash" and "Let it go" write.
 */
export function TripSettle({ person, trip, onClose }: { person: EventPerson; trip: TripScope; onClose: () => void }) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const { fullName } = useAuth();
  const key = person.personKey;
  // The person page's own query: what it shows and what this panel shows are one read.
  const personQ = useQuery({ queryKey: ['people', 'person', key], queryFn: () => peopleApi.person(key) });
  const { ask, prompt: askPrompt } = useAskForMoney();
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const inFlight = useRef(false);
  const opening = useRef(false);
  // Not while a settle is saving: closing would hide whether it landed (Escape, backdrop and Close alike).
  const panelRef = useDialogA11y({ onClose, closeDisabled: busy });

  const p = personQ.data;

  async function settle(write: () => Promise<unknown>, done: string, cash = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSaved(null);
    setFailed(null);
    try {
      await write();
      setCashOpen(false);
      // MONEY_FIGURE_KEYS includes 'people': this person, the trip and the list are read again, and a cash
      // settle that covers a friend's bill moves spending (D5).
      refreshFigures();
      setSaved(done);
    } catch (err) {
      setFailed((cash ? cashUnsure(err) : null) ?? serverMessage(err, "We couldn't save that. Please try again."));
      // The balance here may be an old one: read it again before anything more is typed against it.
      if (cash && cashInDoubt(err)) {
        refreshFigures();
        setCashOpen(false);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function openSummary() {
    if (!p || opening.current) return;
    opening.current = true;
    setShareNotice(null);
    try {
      let payUrl: string | null = null;
      if (p.owedToUser > 0) {
        const saved = await queryClient.fetchQuery({
          queryKey: ['people', 'preferences'], queryFn: () => peopleApi.preferences(), staleTime: 60_000,
        }).catch(() => null);
        if (saved?.ownUpiId) {
          // As on the person page: above one UPI payment's limit the link carries no amount.
          const owedPaise = Math.round(p.owedToUser * 100);
          payUrl = upiPayUrl({ upiId: saved.ownUpiId, payeeName: fullName, amountPaise: owedPaise > UPI_PAYMENT_LIMIT_PAISE ? null : owedPaise });
        }
      }
      setPreview(tripSummaryText(p, trip, payUrl));
    } finally {
      opening.current = false;
    }
  }

  // Ask and the summary each open their own dialog on top of the panel, which stays mounted under them:
  // Escape reaches only the topmost one, and focus goes back to the button that opened it.
  let overlay: ReactNode = askPrompt;
  if (!overlay && preview && p) {
    const shown = tripItems(p, trip);
    overlay = (
      <SummaryPreview
        to={p.label}
        text={preview}
        hasNotes={(shown.length ? shown : p.openItems ?? []).some((i) => !!i.note)}
        onClose={() => setPreview(null)}
        onShare={async () => {
          // Straight from the press: a browser only opens its share sheet from the click itself.
          const notice = await handOver(preview, 'summary', p.label);
          setPreview(null);
          setShareNotice(notice);
        }}
      />
    );
  }

  const net = Math.round((person.owedToYou - person.youOwe) * 100);
  const whole = p ? Math.round(p.owedToUser * 100) : 0;

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={busy ? undefined : onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="trip-settle-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto space-y-3"
        >
          <h3 id="trip-settle-title" className="font-semibold text-ink text-sm">{`Settle with ${person.name}`}</h3>
          <p className="text-sm text-ink">{tripLine(person)}</p>
          {personQ.isPending ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : !p ? (
            <div className="space-y-2">
              <p className="text-sm text-danger">We couldn&apos;t load this.</p>
              <Button size="sm" variant="secondary" onClick={() => void personQ.refetch()}>Try again</Button>
            </div>
          ) : (
            <>
              <p className={`text-base font-semibold ${p.owedToUser > 0 ? 'text-success' : p.owedToUser < 0 ? 'text-danger' : 'text-ink'}`}>
                {p.owedToUser > 0 ? `Owes you ${rupees(p.owedToUser)} in all` : p.owedToUser < 0 ? `You owe ${rupees(-p.owedToUser)} in all` : 'All settled'}
              </p>
              {p.owedToUser !== 0 && cashOpen && (
                <CashForm label={p.label} owed={p.owedToUser} busy={busy} onCancel={() => setCashOpen(false)}
                  onSave={(amount) => void settle(() => peopleApi.payCash(key, amount, p.owedToUser), cashSaved(amount, p.owedToUser), true)} />
              )}
              {p.owedToUser !== 0 && !cashOpen && (
                <>
                  {p.owedToUser > 0 && (
                    <Button className="w-full" onClick={() => ask({ label: p.label, owed: p.owedToUser })}>
                      <QrCode size={16} aria-hidden="true" />
                      {`Ask for ${rupees(p.owedToUser)}`}
                    </Button>
                  )}
                  <ActionTiles>
                    {tripSummaryText(p, trip, null) && (
                      <ActionTile icon={Share2} label="Share summary" onClick={() => void openSummary()} />
                    )}
                    <ActionTile icon={Banknote} label={p.owedToUser > 0 ? 'Paid in cash' : 'Paid them in cash'} disabled={busy}
                      onClick={() => { setSaved(null); setFailed(null); setCashOpen(true); }} />
                    {p.owedToUser > 0 && (
                      <ActionTile icon={Hand} label="Let it go" disabled={busy} onClick={() => void settle(() => peopleApi.settle(key, 'LET_GO'), 'Let go.')} />
                    )}
                  </ActionTiles>
                  {whole !== net && (
                    <p className="text-xs text-muted">{`This is everything with ${person.name}, not only this trip: ${rupees(Math.abs(p.owedToUser))}.`}</p>
                  )}
                </>
              )}
            </>
          )}
          {saved && <p role="status" className="text-xs text-success">{saved}</p>}
          {shareNotice && <p role="status" className="text-xs text-success break-all">{shareNotice}</p>}
          {failed && <p role="alert" className="text-xs text-danger">{failed}</p>}
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" disabled={busy} onClick={onClose}>Close</Button>
          </div>
        </div>
      </div>
      {overlay}
    </>
  );
}
