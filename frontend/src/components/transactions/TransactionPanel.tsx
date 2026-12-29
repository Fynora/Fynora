import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeftRight, ChevronDown, ChevronUp, Pencil, Trash2, Users, X } from 'lucide-react';
import { transactionsApi, type CategoryOption, type RefundPurchase, type TransactionExplanation } from '../../api/endpoints';
import { ConfirmDialog } from '../../design-system';
import { CARD_INSTALMENT_LABEL, CARD_INSTALMENT_NOTE } from '../../lib/cardInstalment';
import { counterpartyLabel } from '../../lib/counterpartyLabel';
import { formatForeignAmount } from '../../lib/foreignAmount';
import { monthOf, spendingIn } from '../../lib/fyn';
import { KINDS } from '../../lib/ledgerWords';
import { seeAllHref, type SeeAllState } from '../../lib/payeePattern';
import { readPayment } from '../../lib/readPayment';
import { rowTitle } from '../../lib/rowTitle';
import { trackNavigation } from '../../lib/trackNavigation';
import { exactPaise } from '../../pages/dashboard/rupees';
import { DetailsFrame } from '../../pages/statementHistory/DetailsFrame';
import type { Account, Transaction } from '../../types';
import { formatDate } from '../../utils/date';
import { useFyn } from '../fyn/useFyn';
import { CountsAsSection } from '../inflow/CountsAsSection';
import { BillPickerModal } from '../people/BillPickerModal';
import { PeopleModal, qualifiesForPeople } from '../people/PeopleModal';
import { personPath } from '../people/WithPeopleCard';
import { RefundDetails } from '../RefundDetails';
import { BankCorrectionModal } from './BankCorrectionModal';
import { CategoryTile } from './CategoryTile';
import type { Change } from './ChangeNote';
import { EditTransactionModal } from './EditTransactionModal';
import { MarkTransferModal } from './MarkTransferModal';
import { PayeeMark } from './TransactionRow';

type Window = 'edit' | 'transfer' | 'people' | 'bill' | 'credit' | 'correction' | 'delete';

interface Props {
  /** Null while none is open. */
  transaction: Transaction | null;
  /** Beside the list. Otherwise over it. */
  wide: boolean;
  accounts: Account[];
  categories: CategoryOption[];
  /** The person's own part of a shared bill. */
  share: number | undefined;
  onClose: () => void;
  onStep: (by: 1 | -1) => void;
  canStep: (by: 1 | -1) => boolean;
  /** Another payment, which may not be in the list; `takeFocus`: focus goes to its details. */
  onOpen: (t: Transaction, takeFocus?: boolean) => void;
  /** Its category is to be changed, from this button; `confirm`: the one it has is right. */
  onCategory: (t: Transaction, button: HTMLElement, confirm?: true) => void;
  /** Something was saved. `latest` is the payment after it, when the server sent it; `said` what to tell. */
  onChanged: (latest?: Transaction, said?: Change) => void;
  onDeleted: (t: Transaction) => void;
}

/** Deleted already, in another tab or on the phone, is what was asked for. */
const removeOnce = (id: string) => transactionsApi.remove(id).catch((e: { response?: { status?: number } }) => { if (e.response?.status !== 404) throw e; });

/** One payment's details, the windows its actions open, and the keys that move through payments. */
export function TransactionPanel(props: Props) {
  const { transaction: t, wide, onClose, onStep } = props;
  // On the document, not the box: beside the list, focus is usually on a row. It is added once and before any
  // window's own listener, so when Escape closes a window that window is still there to be seen here.
  const latest = useRef({ t, wide, onClose, onStep });
  useEffect(() => { latest.current = { t, wide, onClose, onStep }; });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const now = latest.current;
      const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (!now.t || (!by && e.key !== 'Escape') || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const at = e.target as HTMLElement;
      if (at.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"]:not(.cover-over), [aria-haspopup][aria-expanded="true"]')) return;
      const windows = document.querySelectorAll('[aria-modal="true"]');
      const top = windows[windows.length - 1];
      if (top && !top.querySelector('[data-payment-details]')) return;
      if (by) {
        e.preventDefault();
        now.onStep(by);
      } else if (now.wide) now.onClose(); // Over the list, the frame closes itself.
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return t && <Details {...props} transaction={t} />;
}

function Details({ transaction: t, wide, accounts, categories, share, onClose, onStep, canStep, onOpen, onCategory, onChanged, onDeleted }: Props & { transaction: Transaction }) {
  const [window, setWindow] = useState<Window | null>(null);
  const [failed, setFailed] = useState<{ id: string; words: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const fyn = useFyn();
  const title = rowTitle(t);
  const received = t.type === 'INCOME';
  const account = accounts.find((a) => a.id === t.accountId);
  const accountName = account && (account.name || account.bank.shortName);
  const month = t.date.slice(0, 7);
  const close = () => setWindow(null);

  // An answer can come after the person has moved on to another payment, or closed this one.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    shown.current = t.id;
    return () => { shown.current = null; };
  }, [t.id]);

  // Its question was answered, and the button that was pressed went with it.
  const asked = useRef(t.needsCategoryReview);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (asked.current && !t.needsCategoryReview && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    asked.current = t.needsCategoryReview;
  }, [t.needsCategoryReview]);

  async function run(action: () => Promise<Transaction | void>, words: string) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await action();
    } catch {
      setFailed({ id: t.id, words });
    } finally {
      setBusy(false);
    }
  }
  const openPurchase = (purchase: RefundPurchase) => void run(async () => {
    const found = await readPayment(purchase.id, purchase.date);
    if (!found) throw new Error('not in its day');
    if (shown.current === t.id) onOpen(found, true); // the link that was pressed is gone
  }, "Couldn't open that payment.");

  const payment = { txnId: t.id, label: title, amount: Math.abs(t.amount), date: t.date };
  const kind = counterpartyLabel(t.counterpartyType, t.type, t.relationship);
  const foreign = formatForeignAmount(t.foreignCurrency, t.foreignAmount);
  const step = (by: 1 | -1, name: string, Icon: typeof ChevronUp) => (
    <button type="button" aria-label={name} disabled={!canStep(by)} onClick={() => onStep(by)} className="cover-icon"><Icon size={18} aria-hidden="true" /></button>
  );

  return (
    <>
      <DetailsFrame name="Payment details" wide={wide} open shownId={t.id} onClose={onClose}>
        <div data-payment-details>
          <div className="-mr-2 -mt-1 flex justify-end">
            {step(-1, 'Previous payment', ChevronUp)}
            {step(1, 'Next payment', ChevronDown)}
            <button type="button" aria-label="Close" onClick={onClose} className="cover-icon"><X size={18} aria-hidden="true" /></button>
          </div>
          <header className="flex items-start gap-3">
            <PayeeMark transaction={t} size={44} />
            <div className="min-w-0">
              <h2 ref={heading} tabIndex={-1} className="break-words font-display text-lg font-semibold leading-tight text-ink outline-none">{title}</h2>
              {kind && <p className="text-sm text-muted">{kind.full}</p>}
            </div>
          </header>
          <p className={`mt-3 font-display text-[1.75rem] font-semibold leading-tight tabular-nums ${received ? 'text-success' : 'text-danger'}`}>{received ? '+' : '-'}{exactPaise(t.amount)}</p>
          {foreign && <p className="text-sm text-muted">{foreign}</p>}
          <p className="mt-1 text-sm text-muted">{formatDate(t.date, { weekday: 'long' })}, {formatDate(t.date, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          {failed?.id === t.id && <p role="alert" className="mt-3 text-sm text-danger">{failed.words}</p>}

          {t.needsCategoryReview && (
            <Part>
              {/* With no category the server still sends a name for it, "Uncategorized": saying Yes to that would make a category of it. */}
              <p className="text-sm font-medium text-ink">{t.categoryId ? `Is ${t.categoryName} right for this payment?` : 'Which category is this payment?'}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {t.categoryId && <button type="button" onClick={(e) => onCategory(t, e.currentTarget, true)} className="dash-button">Yes</button>}
                <button type="button" onClick={(e) => onCategory(t, e.currentTarget)} className="dash-button">{t.categoryId ? 'Choose another' : 'Choose a category'}</button>
              </div>
            </Part>
          )}
          {t.pendingBankCorrection && (
            <Part>
              <p className="text-sm font-medium text-ink">The bank reported a different value for this payment.</p>
              <button type="button" onClick={() => setWindow('correction')} className="dash-button mt-2.5">See what changed</button>
            </Part>
          )}
          <Why
            key={t.id} transaction={t} category={categories.find((c) => c.id === t.categoryId)} onOpenPurchase={openPurchase} onChanged={() => onChanged()}
            onCategory={(button) => onCategory(t, button)}
          />

          <Part>
            <dl className="tx-facts">
              {accountName && <Fact name="Account">{accountName}{account.accountNumberMasked && ` (${account.accountNumberMasked})`}</Fact>}
              {share !== undefined && <Fact name="Your share">{exactPaise(share)}</Fact>}
              {t.balanceAfter != null && <Fact name="Balance after">{exactPaise(t.balanceAfter)}</Fact>}
              {t.referenceNumber && <Fact name="Bank reference"><span className="break-all">{t.referenceNumber}</span><Copy key={t.id} text={t.referenceNumber} /></Fact>}
              {t.recurring && <Fact name="Repeats">Every month</Fact>}
              {t.cardInstalment && <Fact name="Card"><span className="block">{CARD_INSTALMENT_LABEL}</span><small className="block text-xs text-muted">{CARD_INSTALMENT_NOTE}</small></Fact>}
              {t.tags?.length > 0 && <Fact name="Tags">{t.tags.join(', ')}</Fact>}
              {t.notes && <Fact name="Notes"><span className="whitespace-pre-line">{t.notes}</span></Fact>}
            </dl>
          </Part>

          <Part title="What the bank wrote">
            <p className="break-words text-sm text-ink">{t.description || 'Nothing'}</p>
            <Source id={t.id} />
          </Part>

          <Part>
            <div className="space-y-2">
              <Action icon={Pencil} onClick={() => setWindow('edit')}>Edit</Action>
              {t.reconciliationStatus === 'OK' && <Action icon={ArrowLeftRight} onClick={() => setWindow('transfer')}>Mark as transfer</Action>}
              {t.reconciliationStatus === 'TRANSFER' && (
                <Action icon={ArrowLeftRight} disabled={busy} onClick={() => void run(async () => onChanged(await transactionsApi.unmarkTransfer(t.id)), "Couldn't change this. Try again.")}>Not a transfer</Action>
              )}
              {qualifiesForPeople(t) && <Action icon={Users} onClick={() => setWindow('people')}>Money with people</Action>}
              <Action icon={Trash2} danger disabled={busy} onClick={() => setWindow('delete')}>Delete</Action>
            </div>
            <div className="mt-3 flex flex-col items-start gap-1">
              <Link to={seeAllHref(t.id)} state={{ payee: title, incoming: received } satisfies SeeAllState} onClick={wide ? undefined : onClose} className="dash-link text-left">All payments with {title}</Link>
              {fyn.on && !received && t.reconciliationStatus === 'OK' && t.categoryId && (
                <button
                  type="button" className="dash-link text-left"
                  onClick={() => { trackNavigation('ask-fyn', 'contextual'); onClose(); fyn.ask(spendingIn(month, t.categoryName)); }}
                >
                  Ask Fyn about {t.categoryName} in {monthOf(month)}
                </button>
              )}
            </div>
          </Part>
        </div>
      </DetailsFrame>

      {/* Outside the panel: its blur would hold a window inside it. */}
      {window === 'edit' && (
        <EditTransactionModal
          transaction={t} onClose={close}
          onSaved={(remembered, latest) => { close(); onChanged(latest, remembered ? { text: 'Fynora will use this for future transactions like this one.' } : undefined); }}
        />
      )}
      {window === 'transfer' && <MarkTransferModal transaction={t} onClose={close} onMarked={(latest) => { close(); onChanged(latest); }} />}
      {window === 'correction' && <BankCorrectionModal transaction={t} onClose={close} onAcknowledged={(latest) => { close(); onChanged(latest); }} />}
      {window === 'people' && (
        <PeopleModal
          transaction={t} onClose={() => { close(); onChanged(); }} onShareOfABill={() => setWindow('bill')} onSplit={() => setWindow('credit')}
          onOpenPerson={(personKey) => { close(); void navigate(personPath(personKey)); }}
        />
      )}
      {window === 'bill' && <BillPickerModal mode="bill" credit={payment} options={null} onClose={() => { close(); onChanged(); }} />}
      {window === 'credit' && <BillPickerModal mode="credit" bill={{ ...payment, category: t.categoryName || null }} onClose={() => { close(); onChanged(); }} />}
      {window === 'delete' && (
        <ConfirmDialog
          title="Delete this payment from Fynora?" confirmLabel="Delete" danger onCancel={close}
          message={`Your ${accountName ? `${accountName} ` : ''}balance in Fynora may change. Nothing changes at your bank. This can't be undone.`}
          onConfirm={() => { close(); void run(async () => { await removeOnce(t.id); onDeleted(t); }, "Couldn't delete this payment. Try again."); }}
        />
      )}
    </>
  );
}

function Part({ title, className = '', children }: { title?: string; className?: string; children: ReactNode }) {
  return (
    <section className={`tx-part ${className}`}>
      {title && <h3 className="mb-1.5 text-[13px] font-medium text-muted">{title}</h3>}
      {children}
    </section>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}

function Action({ icon: Icon, danger, disabled, onClick, children }: { icon: typeof Pencil; danger?: boolean; disabled?: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`cover-action ${danger ? '!text-danger' : ''}`}>
      <Icon size={16} aria-hidden="true" />{children}
    </button>
  );
}

function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setSaid('Copied');
    } catch {
      setSaid("Couldn't copy");
    }
  }
  return (
    <span className="ml-2 inline-flex items-center gap-2">
      <button type="button" aria-label="Copy bank reference" onClick={() => void copy()} className="dash-link">Copy</button>
      <span role="status" className="text-[13px] text-muted">{said}</span>
    </span>
  );
}

/** Why it is in its category, what a refund or a match has to do with it, and what money in counts as. */
function Why({ transaction: t, category, onOpenPurchase, onChanged, onCategory }: {
  transaction: Transaction; category: CategoryOption | undefined; onOpenPurchase: (p: RefundPurchase) => void; onChanged: () => void; onCategory: (button: HTMLElement) => void;
}) {
  // Under the payments' own key: whatever changes a payment reads its reasons again.
  const queryClient = useQueryClient();
  const queryKey = ['transactions', 'explanation', t.id];
  const { data: why, isError } = useQuery({ queryKey, queryFn: () => transactionsApi.explanation(t.id) });
  const [pickKind, setPickKind] = useState(false);
  const [version, setVersion] = useState(0); // reads "Counts as" again after a refund answer

  async function refundChanged() {
    onChanged();
    // RefundDetails goes on once its own answer has been read back.
    await queryClient.invalidateQueries({ queryKey });
    setPickKind(false);
    setVersion((v) => v + 1);
  }

  return (
    <>
      {why && <Matched why={why} />}
      {why?.refund && (
        <Part className="empty:hidden">
          <RefundDetails
            transactionId={t.id} date={t.date} refund={why.refund} onOpenPurchase={onOpenPurchase} onChanged={refundChanged}
            onMoreChoices={() => { setPickKind(true); setVersion((v) => v + 1); }}
          />
        </Part>
      )}
      <Part title="Category">
        <div className="flex items-center gap-3">
          <CategoryTile icon={category?.icon ?? 'tag'} color={category?.color ?? 'gray'} size={40} />
          <p className="min-w-0 flex-1 break-words text-[15px] font-semibold text-ink">{t.categoryName || 'No category'}</p>
          <button type="button" aria-label="Change category" aria-haspopup="dialog" onClick={(e) => onCategory(e.currentTarget)} className="dash-button">Change</button>
        </div>
        <div className="mt-2 text-sm text-muted">
          {isError && !why ? <p>Couldn&apos;t load why.</p> : !why ? <p>Loading…</p> : (
            <>
              <p>{why.summary}</p>
              {(why.evidence.length > 0 || why.confidence != null) && (
                <details className="tx-more">
                  <summary>More about this</summary>
                  {why.evidence.length > 0 && <ul className="list-inside list-disc space-y-1">{why.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul>}
                  {why.confidence != null && <p className="mt-1">{why.confidence}% confidence</p>}
                </details>
              )}
            </>
          )}
        </div>
      </Part>
      {t.type === 'INCOME' && (
        <Part className="empty:hidden">
          <CountsAsSection key={`${t.id} ${version}`} transactionId={t.id} startOpen={pickKind} onChanged={onChanged} />
        </Part>
      )}
    </>
  );
}

/** What it was matched as: a transfer, a duplicate, a refund. A refund that names its purchase says it better. */
function Matched({ why: { reconciliation: match, refund } }: { why: TransactionExplanation }) {
  if (!match || refund?.purchase) return null;
  return (
    <Part title={KINDS.find((k) => k.status === match.status)?.name}>
      <p className="text-sm text-ink">{match.summary}</p>
      {match.evidence.length > 0 && <ul className="mt-1 list-inside list-disc space-y-1 text-[13px] text-muted">{match.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul>}
    </Part>
  );
}

function Source({ id }: { id: string }) {
  const { data: source, isError } = useQuery({ queryKey: ['transactions', 'source', id], queryFn: () => transactionsApi.source(id) });
  if (isError && !source) return <p className="mt-2 text-sm text-muted">Couldn&apos;t load which statement this came from.</p>;
  if (!source) return null;
  if (!source.available || !source.statementImportId) {
    return (
      <p className="mt-2 text-sm text-muted">
        {source.statementDeleted ? 'The statement this came from was deleted.'
          : source.sourceLabel === 'CSV_IMPORT' ? 'Fynora has no record of which statement this came from.' : 'Not from a statement.'}
      </p>
    );
  }
  return (
    <p className="mt-2 text-sm text-muted">
      <span className="block break-words">{source.displayTitle || source.fileName}</span>
      <Link to={`/app/statements?statement=${encodeURIComponent(source.statementImportId)}`} onClick={() => trackNavigation('statement-history', 'contextual')} className="dash-link">Open statement</Link>
    </p>
  );
}
