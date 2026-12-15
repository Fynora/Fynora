import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  insightsApi, peopleApi, transactionsApi, type BillOption, type BillShare, type PeopleSuggestion, type PeopleSuggestions,
} from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { dayMonth, rupees, serverMessage } from '../../lib/people';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import type { Transaction } from '../../types';
import { toLocalDateString } from '../../utils/date';
import { PeopleQuestion } from './PeopleQuestion';

/** The picker's window: two weeks before the payment, then two weeks after (spec §6 A). */
const WINDOW_DAYS = 14;

interface Payment {
  txnId: string;
  label: string;
  amount: number;
  date: string;
}

type Props =
  /** A credit: which bill is it a share of? `options` are the server's, best first; null: look them up. */
  | { mode: 'bill'; credit: Payment; options: BillOption[] | null; onClose: () => void }
  /** A bill ("Split this"): whose money was a share of it? */
  | { mode: 'credit'; bill: Payment & { category: string | null }; onClose: () => void };

interface Option {
  id: string;
  category: string | null;
  payee: string;
  date: string;
  amount: number;
  /** What is left of the bill after its shares; for a credit, its amount. */
  remaining: number;
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return toLocalDateString(new Date(y, m - 1, d + days));
}

function fromTransaction(t: Transaction): Option {
  const amount = Math.abs(t.amount);
  return { id: t.id, category: t.categoryName || null, payee: t.merchant || t.description, date: t.date, amount, remaining: amount };
}

/** Before the anchor date first, nearest first; then after it, nearest first. */
function nearestFirst(options: Option[], anchor: string): Option[] {
  const at = (d: string) => new Date(`${d}T00:00:00`).getTime();
  const distance = (o: Option) => Math.abs(at(o.date) - at(anchor));
  return [...options].sort((a, b) => (Number(a.date > anchor) - Number(b.date > anchor)) || distance(a) - distance(b));
}

/**
 * Links a credit to a bill as someone's share of it -- the web form of the app's bill picker
 * (mobile/src/components/people/BillPickerSheet.tsx; screens 2 and 3 of the approved share mockup).
 * The first bill is chosen for the user, who still confirms. "Something else" searches every
 * expense, for a share that came back outside the two weeks. Once linked, "every month?" is asked
 * in place when the server now suggests it for this credit.
 */
export function BillPickerModal(props: Props) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const anchor = props.mode === 'bill' ? props.credit : props.bill;
  const [searching, setSearching] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [searchFor, setSearchFor] = useState('');
  const [chosenId, setChosenId] = useState<string | null>(null);
  /** "Who paid a share?": the credits ticked, by id; null until the user changes them (the nearest one). */
  const [ticked, setTicked] = useState<string[] | null>(null);
  const [linking, setLinking] = useState(false);
  const inFlight = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** {@code billLeft}: what was left of the bill when linking; the figures refresh right after, this one too. */
  /** {@code replaced}: these credits' own earlier links to the bill, which the link replaced (Part 4). */
  const [linked, setLinked] = useState<{ shares: BillShare[]; option: Option; billLeft: number; replaced: number } | null>(null);
  const [everyMonth, setEveryMonth] = useState<PeopleSuggestion | null>(null);
  /** People spec Part 4: the share amount as typed, for the one payment it was typed against. */
  const [typed, setTyped] = useState<{ id: string; text: string } | null>(null);
  const panelRef = useDialogA11y({ onClose: props.onClose, closeDisabled: linking });

  // The search waits for a pause in typing, so each letter is not a request.
  useEffect(() => {
    const timer = setTimeout(() => setSearchFor(keyword.trim()), 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  const given = props.mode === 'bill' ? props.options : null;
  const windowQ = useQuery({
    queryKey: ['people', 'pick', props.mode, anchor.txnId],
    queryFn: () => transactionsApi.search({
      type: props.mode === 'bill' ? 'EXPENSE' : 'INCOME',
      dateFrom: addDays(anchor.date, -WINDOW_DAYS),
      dateTo: addDays(anchor.date, WINDOW_DAYS),
      size: 50,
    }),
    enabled: !searching && given === null,
  });
  const searchQ = useQuery({
    queryKey: ['people', 'pick', 'search', searchFor],
    queryFn: () => transactionsApi.search({ type: 'EXPENSE', keyword: searchFor || undefined, size: 30, sortField: 'date', sortDir: 'desc' }),
    enabled: searching,
  });

  // What the search found, before asking the server which of it a link can still take.
  const found: Option[] = useMemo(() => {
    // A transfer, refund or reversal is not spending: the server refuses a share on it, so never offer one.
    const plain = (t: Transaction) => t.id !== anchor.txnId && t.reconciliationStatus === 'OK';
    if (searching) return (searchQ.data?.content ?? []).filter(plain).map(fromTransaction);
    if (given) return [];
    const rows = (windowQ.data?.content ?? [])
      .filter(plain)
      // A share comes from a person; a bill can be paid to anyone.
      .filter((t) => props.mode === 'bill' || t.counterpartyType === 'PERSON');
    return nearestFirst(rows.map(fromTransaction), anchor.date);
  }, [searching, searchQ.data, given, windowQ.data, anchor.txnId, anchor.date, props.mode]);
  const foundIds = found.map((o) => o.id);
  // "Who paid a share?" also asks what is left of the bill itself: the ticks add up to at most that.
  // "Share of which bill?" asks what is left of the credit: the share is at most that (Part 4).
  const askIds = [...foundIds, props.mode === 'credit' ? props.bill.txnId : props.credit.txnId];
  // A bill with a loan answer, or a bill or credit with nothing left, would be refused: leave it out,
  // and count what is left of the rest. An older server cannot say: the list stays as found.
  const linkableQ = useQuery({
    queryKey: ['people', 'linkable', askIds],
    queryFn: () => peopleApi.linkable(askIds),
    // The server's own bills need no checking, but the credit they would take from still does.
    enabled: foundIds.length > 0 || props.mode === 'bill',
    retry: false,
  });
  const options: Option[] = useMemo(() => {
    // The suggested bills are already ones the link can take; a search replaces them.
    if (given && !searching) {
      return given.map((b) => ({ id: b.billId, category: b.category, payee: b.payeeLabel, date: b.date, amount: b.amount, remaining: b.remaining }));
    }
    // Nothing until the server says what the link can take, so a refused one never flashes up.
    if (linkableQ.isPending && foundIds.length > 0) return [];
    if (!linkableQ.data) return found;
    const left = new Map(linkableQ.data.map((l) => [l.id, l.remaining]));
    return found.filter((o) => left.has(o.id)).map((o) => ({ ...o, remaining: left.get(o.id) as number }));
  }, [given, searching, found, foundIds.length, linkableQ.data, linkableQ.isPending]);

  const chosen = options.find((o) => o.id === chosenId) ?? options[0] ?? null;

  // People spec Part 11: several credits to one bill. What is left of the bill: the server's figure;
  // left out of its answer, a link would be refused, so nothing; an older server, the whole bill.
  const billLeft = props.mode === 'credit'
    ? (linkableQ.data ? (linkableQ.data.find((l) => l.id === props.bill.txnId)?.remaining ?? 0) : props.bill.amount)
    : 0;
  // A bill already all shared: the server leaves it out, and any link would be refused.
  const nothingLeft = props.mode === 'credit' && billLeft <= 0;
  const tickedIds = ticked ?? (options[0] && !nothingLeft ? [options[0].id] : []);
  // In the order shown, which is the order they are linked in; each takes what the bill has left.
  const tickedCredits = options.filter((o) => tickedIds.includes(o.id));
  const coveredAtMost = tickedCredits.reduce((sum, o) => sum + Math.min(o.remaining, Math.max(0, billLeft - sum)), 0);
  const billCovered = coveredAtMost >= billLeft;
  function toggle(id: string) {
    setTicked((prev) => {
      const now = prev ?? tickedIds;
      return now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    });
  }
  // People spec Part 4: one share being linked gets an amount, the most that fits until lowered.
  // Several ticked: each takes as much as fits (Sid 2026-12-03), so no field.
  const linkingOne = props.mode === 'bill' ? chosen : (tickedCredits.length === 1 ? tickedCredits[0] : null);
  // What is left of the credit: the server's figure; left out of its answer, nothing; an older server, all of it.
  const creditLeft = props.mode === 'bill'
    ? (linkableQ.data ? (linkableQ.data.find((l) => l.id === props.credit.txnId)?.remaining ?? 0) : props.credit.amount)
    : (linkingOne?.remaining ?? 0);
  // A pair already linked: the server replaces that link with this one, so the amount is the pair's
  // total, and what is left of either side counts that link back in (Part 4). A rule's share stays.
  const oneBillId = props.mode === 'credit' ? props.bill.txnId : (linkingOne?.id ?? null);
  const billSharesQ = useQuery({
    queryKey: ['people', 'bill-shares', oneBillId],
    queryFn: () => peopleApi.billShares(oneBillId as string),
    enabled: oneBillId !== null,
    retry: false,
  });
  const earlierOf = (creditId: string) => (billSharesQ.data ?? [])
    .filter((s) => s.creditId === creditId && !s.fromRule)
    .reduce((sum, s) => sum + s.amount, 0);
  const earlier = linkingOne ? earlierOf(props.mode === 'bill' ? props.credit.txnId : linkingOne.id) : 0;
  const most = linkingOne ? Math.max(0, Math.min(creditLeft, props.mode === 'bill' ? linkingOne.remaining : billLeft) + earlier) : 0;
  // Unread links: a typed amount could shrink a link the app cannot see, so no field; the link
  // takes as much as fits, as before Part 4.
  const amountShown = linkingOne !== null && most > 0 && billSharesQ.isSuccess;
  const amountField = typed && linkingOne && typed.id === linkingOne.id ? typed.text : amountText(most);
  const reading = readShareAmount(amountField, most);
  // Untouched, or typed back up to the most: no amount, so the server's own cap stands.
  const lowered = amountShown && reading.ok && Math.round(reading.amount * 100) < Math.round(most * 100) ? reading.amount : undefined;
  const canLinkOne = linkingOne !== null && most > 0 && !billSharesQ.isPending && (!amountShown || reading.ok);
  const loading = (searching ? searchQ.isLoading : given === null && windowQ.isLoading) || linkableQ.isLoading;

  async function linkTicked() {
    if (tickedCredits.length < 2 || props.mode !== 'credit' || inFlight.current) return;
    inFlight.current = true;
    setLinking(true);
    setFailed(null);
    try {
      // All or none: a refusal leaves every one of them unlinked, and the picker open to change the ticks.
      const shares = await peopleApi.linkAll(props.bill.txnId, tickedCredits.map((o) => o.id));
      refreshFigures();
      // Several at once: no "every month?" here; Insights still asks it of each.
      setLinked({ shares, option: tickedCredits[0], billLeft, replaced: tickedCredits.reduce((sum, o) => sum + earlierOf(o.id), 0) });
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't link them. Please try again."));
    } finally {
      inFlight.current = false;
      setLinking(false);
    }
  }

  async function linkChosen() {
    const one = linkingOne;
    if (!one || !canLinkOne || inFlight.current) return;
    inFlight.current = true;
    setLinking(true);
    setFailed(null);
    const creditId = props.mode === 'bill' ? props.credit.txnId : one.id;
    const billId = props.mode === 'bill' ? one.id : props.bill.txnId;
    try {
      const share = await peopleApi.link(creditId, billId, lowered);
      refreshFigures();
      setLinked({ shares: [share], option: one, billLeft, replaced: earlier });
      // Screen 3: the same sender in other months? The server says, once the link is in.
      const next = await queryClient.fetchQuery<PeopleSuggestions>({
        queryKey: ['people', 'suggestions'], queryFn: () => peopleApi.suggestions(), staleTime: 0,
      }).catch(() => null);
      setEveryMonth(next?.items.find((s) => s.kind === 'EVERY_MONTH' && s.txnId === creditId) ?? null);
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't link it. Please try again."));
    } finally {
      inFlight.current = false;
      setLinking(false);
    }
  }

  function doneText(): string {
    if (!linked) return '';
    const bill = props.mode === 'bill'
      ? { date: linked.option.date, name: linked.option.category ?? linked.option.payee, remaining: linked.option.remaining }
      : { date: props.bill.date, name: props.bill.category ?? props.bill.label, remaining: linked.billLeft };
    // What the server's own figure will be: what was left of the bill, plus the links these replaced,
    // less these shares.
    const shared = linked.shares.reduce((sum, s) => sum + s.amount, 0);
    return `Your share of the ${dayMonth(bill.date)} ${bill.name} is now ${rupees(Math.max(0, bill.remaining + linked.replaced - shared))}.`;
  }

  const title = props.mode === 'bill' ? 'Share of which bill?' : 'Who paid a share?';
  const subtitle = props.mode === 'bill'
    ? `${rupees(props.credit.amount)} from ${props.credit.label} · ${dayMonth(props.credit.date)}`
    : `${rupees(props.bill.amount)} to ${props.bill.label} · ${dayMonth(props.bill.date)}`;
  // A lowered amount is named on the button, so it never reads as linking the whole credit.
  const fitsNote = earlier > 0
    ? `${exactRupees(earlier)} is linked already. This amount replaces it; up to ${exactRupees(most)} fits.`
    : `Up to ${exactRupees(most)} fits. Lower it if only part was a share.`;
  const part = (joiner: string) => (lowered !== undefined ? `${exactRupees(lowered)} ${joiner}` : '');
  const linkLabel = (o: Option) => (props.mode === 'bill'
    ? `Link ${part('')}to ${dayMonth(o.date)} ${o.category ?? o.payee}`
    : `Link ${part('of ')}${dayMonth(o.date)} ${rupees(o.amount)}`);

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={linking ? undefined : props.onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="bill-picker-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto"
        >
          <div className="flex items-center justify-between mb-1">
            <h3 id="bill-picker-title" className="font-semibold text-ink text-sm">{linked ? 'Linked.' : title}</h3>
            <button type="button" onClick={props.onClose} disabled={linking} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>

          {linked ? (
            <div className="space-y-3">
              <p className="text-sm text-ink">{doneText()}</p>
              {everyMonth ? (
                <PeopleQuestion
                  item={everyMonth}
                  today={toLocalDateString(new Date())}
                  paidBackKindId={null}
                  onAck={() => {
                    // The page asks the same question: once the server has the answer, it goes there too.
                    void insightsApi.acknowledge(everyMonth.kind, everyMonth.ackKey)
                      .then(() => {
                        void queryClient.invalidateQueries({ queryKey: ['insight-acknowledgements'] });
                        void queryClient.invalidateQueries({ queryKey: ['people', 'suggestions'] });
                      })
                      .catch(() => {});
                    props.onClose();
                  }}
                  onAnswered={props.onClose}
                  // Not offered on an every-month question; there only to satisfy the other kinds.
                  onPickBill={() => {}}
                  onAsk={() => {}}
                  onOpenPayment={() => {}}
                />
              ) : (
                <Button onClick={props.onClose}>Done</Button>
              )}
            </div>
          ) : (
            <>
              <p className="text-xs text-muted mb-3">{subtitle}</p>
              {searching && (
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="Search your payments"
                  aria-label="Search your payments"
                  autoFocus
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm mb-3"
                />
              )}
              <div className="max-h-64 overflow-y-auto -mx-1" role={props.mode === 'bill' ? 'radiogroup' : 'group'} aria-label={title}>
                {options.length === 0 ? (
                  <p className="text-muted text-xs px-1">
                    {loading ? 'Looking…' : props.mode === 'bill' ? 'No payments here.' : 'No money from people in these two weeks.'}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {options.map((o) => {
                      const selected = props.mode === 'bill' ? chosen?.id === o.id : tickedIds.includes(o.id);
                      // Once the ticks cover the bill, another would have nothing left to take.
                      const off = props.mode === 'credit' && !selected && billCovered;
                      return (
                        <li key={o.id}>
                          <label
                            className={`w-full px-2 py-2 rounded-lg border flex items-center gap-3 ${off ? 'opacity-50' : 'cursor-pointer'} ${selected ? 'border-primary' : 'border-border'}`}
                          >
                            <input
                              type={props.mode === 'bill' ? 'radio' : 'checkbox'}
                              name="bill-picker"
                              checked={selected}
                              disabled={off || linking}
                              onChange={() => (props.mode === 'bill' ? setChosenId(o.id) : toggle(o.id))}
                              aria-label={`${o.category ?? 'No category'}, ${dayMonth(o.date)}, ${o.payee}, ${rupees(o.amount)}`}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-ink text-sm truncate">{`${o.category ?? 'No category'} · ${dayMonth(o.date)}`}</span>
                              <span className="block text-muted text-2xs truncate">{o.payee}</span>
                            </span>
                            <span className={`text-sm font-medium whitespace-nowrap ${props.mode === 'bill' ? 'text-danger' : 'text-success'}`}>
                              {`${props.mode === 'bill' ? '−' : '+'}${rupees(o.amount)}`}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              {props.mode === 'bill' && !searching && (
                <p className="text-2xs text-muted mt-2">
                  Bills in the 2 weeks around it, nearest first. &ldquo;Something else&rdquo; searches all your payments.
                </p>
              )}
              {props.mode === 'credit' && options.length > 0 && (
                <p className="text-2xs text-muted mt-2">
                  {nothingLeft
                    ? 'Nothing is left of this bill to share.'
                    : `${rupees(linkingOne && reading.ok ? Math.max(0, reading.amount - earlier) : coveredAtMost)} of ${rupees(billLeft)} ticked`}
                </p>
              )}
              {amountShown && linkingOne && (
                <div className="mt-3">
                  <label htmlFor="share-amount" className="block text-xs text-muted mb-1">Share amount (₹)</label>
                  <input
                    id="share-amount"
                    inputMode="decimal"
                    value={amountField}
                    onChange={(e) => setTyped({ id: linkingOne.id, text: e.target.value })}
                    disabled={linking}
                    aria-invalid={!reading.ok}
                    aria-describedby="share-amount-note"
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-card text-ink"
                  />
                  <p id="share-amount-note" className={`text-2xs mt-1 ${reading.ok ? 'text-muted' : 'text-danger'}`}>
                    {reading.ok ? fitsNote : reading.message}
                  </p>
                </div>
              )}
              {props.mode === 'bill' && linkingOne && most <= 0 && !linkableQ.isPending && !billSharesQ.isPending && (
                <p className="text-2xs text-muted mt-2">Nothing is left of this money to share.</p>
              )}
              {failed && <p role="alert" className="text-danger text-xs mt-2">{failed}</p>}
              <div className="flex flex-wrap gap-2 mt-4">
                {props.mode === 'bill' && chosen && (
                  <Button onClick={() => void linkChosen()} loading={linking} disabled={!canLinkOne}>{linkLabel(chosen)}</Button>
                )}
                {props.mode === 'credit' && tickedCredits.length === 1 && (
                  <Button onClick={() => void linkChosen()} loading={linking} disabled={!canLinkOne}>{linkLabel(tickedCredits[0])}</Button>
                )}
                {props.mode === 'credit' && tickedCredits.length > 1 && (
                  <Button onClick={() => void linkTicked()} loading={linking}>{`Link ${tickedCredits.length} shares`}</Button>
                )}
                {props.mode === 'bill' && !searching && (
                  <Button variant="secondary" onClick={() => setSearching(true)} disabled={linking}>Something else</Button>
                )}
                <Button variant="secondary" onClick={props.onClose} disabled={linking}>Cancel</Button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
