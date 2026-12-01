import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { peopleApi, type PersonTimelineItem, type PersonRef } from '../api/endpoints';
import { Button, FinoraCard, SectionHeader, Skeleton } from '../design-system';
import { useInvalidateMoneyFigures } from '../lib/invalidateMoneyFigures';
import type { SeeAllState } from '../lib/payeePattern';
import { dayMonth, rupees, serverMessage } from '../lib/people';
import { trackNavigation } from '../lib/trackNavigation';

/** One line of the history, in the words of the approved loan mockup (and the app's person page). */
function describe(item: PersonTimelineItem): string {
  const amount = rupees(item.amount);
  switch (item.kind) {
    case 'LENT': return `You lent ${amount}`;
    case 'PAID_BACK': return `Paid back ${amount}`;
    case 'BORROWED': return `You borrowed ${amount}`;
    case 'REPAID': return `You paid back ${amount}`;
    case 'CASH_SETTLED': return `Settled in cash ${amount}`;
    case 'LET_GO': return `Let go ${amount}`;
    case 'SHARE': return `Their share of a bill ${amount}`;
  }
}

/**
 * One person (spec §7, "Person page"): the balance both ways, the history of lent, back and shares,
 * the every-month rules for them (removed here), and whether they are family -- a family person is
 * never asked "lent?" or "settle it?". Reached from Insights' With people and a Ledger row, not the
 * sidebar.
 */
export default function Person() {
  const { personKey = '' } = useParams();
  // A fresh page per person: a name being typed, or a message, never carries from one to the next.
  return <PersonPage key={personKey} personKey={personKey} />;
}

function PersonPage({ personKey }: { personKey: string }) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const personQ = useQuery({ queryKey: ['people', 'person', personKey], queryFn: () => peopleApi.person(personKey), enabled: !!personKey });
  const [failed, setFailed] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function save(write: () => Promise<unknown>, done: string | null = null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    try {
      await write();
      refreshFigures();
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      setSaved(done);
    } catch (err) {
      setFailed(serverMessage(err, "Couldn't save that. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const p = personQ.data;

  // Rename (people spec Part 8): null while not editing, else what is in the Name field.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    // The field that had the focus is gone: hand it back, so a keyboard user keeps their place.
    if (nameDraft === null && wasEditing.current) renameButton.current?.focus();
    wasEditing.current = nameDraft !== null;
  }, [nameDraft]);
  async function saveName(name: string | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    try {
      const kept = await peopleApi.renamePerson(personKey, name);
      // Transactions narrowed to this person, gone back to from here, opens with the new name.
      queryClient.setQueriesData<PersonRef>({ queryKey: ['people', 'of-payment'] },
        (known) => (known?.personKey === kept.personKey ? kept : known));
      refreshFigures();
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      setNameDraft(null);
      // The server keeps the bank's name for one with nothing to see in it.
      setSaved(name !== null && kept.label === name.trim() ? 'Name saved.' : "Back to the bank's name.");
    } catch (err) {
      // The field stays open with what was typed, so it can be fixed.
      setFailed(serverMessage(err, "Couldn't save that. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <Link to="/app/insights" onClick={() => trackNavigation('insights', 'contextual')} className="inline-flex items-center gap-1 text-xs font-medium text-primary">
        <ArrowLeft size={14} aria-hidden /> Insights
      </Link>

      {personQ.isLoading ? (
        <Skeleton.Region label="Loading this person">
          <Skeleton.Block className="h-24 w-full" />
        </Skeleton.Region>
      ) : !p ? (
        <FinoraCard>
          <p className="text-muted text-sm">Couldn&apos;t load this person. Try again later.</p>
        </FinoraCard>
      ) : (
        <>
          <FinoraCard>
            {nameDraft === null ? (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className="text-xl font-semibold text-ink">{p.label}</h1>
                <Button ref={renameButton} size="sm" variant="secondary" disabled={busy} onClick={() => { setFailed(null); setNameDraft(p.label); }}>
                  Rename
                </Button>
              </div>
            ) : (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (nameDraft.trim() === p.label) { setNameDraft(null); setFailed(null); } else void saveName(nameDraft);
                }}
              >
                <label className="flex flex-col gap-1 text-xs text-muted">
                  Name
                  <input
                    autoFocus
                    value={nameDraft}
                    maxLength={60}
                    // Someone else's name: never corrected, nor filled in with the user's own.
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setNameDraft(null); setFailed(null); } }}
                    className="rounded-md border border-border bg-surface px-3 py-1.5 text-base text-ink"
                  />
                </label>
                <Button size="sm" type="submit" disabled={busy}>Save name</Button>
                <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => { setNameDraft(null); setFailed(null); }}>
                  Cancel
                </Button>
              </form>
            )}
            {p.bankLabel && (
              <p className="text-xs text-muted mt-1">
                {`Bank name: ${p.bankLabel}`}
                {' '}
                <button type="button" className="text-primary font-medium" disabled={busy} onClick={() => void saveName(null)}>
                  Use the bank&apos;s name
                </button>
              </p>
            )}
            <p className={`text-lg font-semibold mt-1 ${p.owedToUser > 0 ? 'text-success' : p.owedToUser < 0 ? 'text-danger' : 'text-ink'}`}>
              {p.owedToUser > 0 ? `Owes you ${rupees(p.owedToUser)}` : p.owedToUser < 0 ? `You owe ${rupees(-p.owedToUser)}` : 'All settled'}
            </p>
            {p.owedToUser !== 0 && p.since && <p className="text-xs text-muted">{`Open since ${dayMonth(p.since)}`}</p>}
            {p.paymentTxnId && (
              <Link
                to={`/app/transactions?person=${encodeURIComponent(p.paymentTxnId)}`}
                state={{ payee: p.label, incoming: false, both: true } satisfies SeeAllState}
                onClick={() => trackNavigation('transactions', 'contextual')}
                className="inline-block mt-2 text-sm font-medium text-primary underline"
              >
                Show all payments
              </Link>
            )}
            {p.owedToUser !== 0 && (
              // Settling here, any time: Insights only asks after the balance has been open 60 days.
              // "Let it go" is only for what they owe the user (D2).
              <div className="flex flex-wrap gap-2 mt-3">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void save(() => peopleApi.settle(personKey, 'CASH'), 'Settled in cash.')}>
                  {p.owedToUser > 0 ? 'Paid in cash' : 'Paid them in cash'}
                </Button>
                {p.owedToUser > 0 && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void save(() => peopleApi.settle(personKey, 'LET_GO'), 'Let go.')}>
                    Let it go
                  </Button>
                )}
              </div>
            )}
          </FinoraCard>

          {p.timeline.length > 0 && (
            <FinoraCard>
              <SectionHeader title="History" />
              <ul>
                {p.timeline.map((item, i) => {
                  const entryId = item.entryId;
                  return (
                    <li key={entryId ?? `${item.date}-${item.kind}-${item.txnId ?? i}`} className="flex items-center gap-3 text-sm border-b border-dashed py-2 last:border-b-0">
                      <span className="w-14 text-2xs text-muted">{dayMonth(item.date)}</span>
                      <span className="flex-1 text-ink">{describe(item)}</span>
                      {/* A share has no entry: it is undone on its bill. An older server sends no ids. */}
                      {entryId && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void save(() => peopleApi.deleteEntry(entryId), 'Undone.')}
                          aria-label={`Undo ${describe(item).toLowerCase()}`}
                          className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                        >
                          Undo
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </FinoraCard>
          )}

          {p.rules.length > 0 && (
            <FinoraCard>
              <SectionHeader title="Every month" />
              <ul>
                {p.rules.map((r) => {
                  const name = r.billCategory ?? 'bill';
                  return (
                    <li key={r.id} className="flex items-center gap-3 text-sm border-b border-dashed py-2 last:border-b-0">
                      <span className="flex-1 min-w-0">
                        <span className="block text-ink">{`${name} shares, every month`}</span>
                        {r.billMerchant && <span className="block text-2xs text-muted truncate">{r.billMerchant}</span>}
                      </span>
                      <Button size="sm" variant="danger" disabled={busy} aria-label={`Remove the ${name} rule`} onClick={() => void save(() => peopleApi.removeSplitRule(r.id))}>
                        Remove
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </FinoraCard>
          )}

          <FinoraCard>
            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={p.family}
                disabled={busy}
                onChange={(e) => void save(() => peopleApi.setFamily(personKey, e.target.checked))}
                aria-label="Family"
                className="mt-1"
              />
              <span>
                <span className="block font-medium text-ink">Family</span>
                <span className="block text-xs text-muted">Money with family is never asked about as a loan.</span>
              </span>
            </label>
          </FinoraCard>
          {saved && <p role="status" className="text-success text-xs">{saved}</p>}
          {failed && <p role="alert" className="text-danger text-xs">{failed}</p>}
        </>
      )}
    </div>
  );
}
