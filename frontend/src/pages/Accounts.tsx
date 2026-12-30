import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { EditAccountDialog } from '../components/EditAccountDialog';
import { GlassPanel } from '../components/GlassPanel';
import { Skeleton } from '../design-system';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import { localDateKey } from '../lib/dashboardQuickSort';
import { trackNavigation } from '../lib/trackNavigation';
import { rememberWhichBankAnswered, shouldAskWhichBank } from '../lib/whichBankPrompt';
import type { Account } from '../types';
import { AccountDetails } from './accounts/AccountDetails';
import { AccountList } from './accounts/AccountList';
import { AddAccountDialog } from './accounts/AddAccountDialog';
import { CorrectBalanceDialog } from './accounts/CorrectBalanceDialog';
import { DeleteAccountDialog } from './accounts/DeleteAccountDialog';
import { FirstAccount } from './accounts/FirstAccount';
import { NetWorthPanel } from './accounts/NetWorthPanel';
import { PlusOffer, PlusWindow } from './accounts/PlusOffer';
import { useAccountsPage } from './accounts/useAccountsPage';
import { FREE_ACCOUNT_LIMIT } from './billing/billingStatus';
import { DetailsFrame } from './statementHistory/DetailsFrame';

/** Said after a delete. Takes the focus, whose button may have gone, unless the details drawer holds it. */
function Deleted({ name }: { name: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!document.querySelector('[aria-modal="true"]')) box.current?.focus(); }, []);
  return <GlassPanel ref={box} role="status" tabIndex={-1} className="scroll-mt-28 text-sm text-ink [overflow-wrap:anywhere]">{name} was deleted from Fynora.</GlassPanel>;
}

/** Every account with its balance and the date that balance is from, and the net worth they make. */
export default function Accounts() {
  const navigate = useNavigate();
  const page = useAccountsPage();
  const showSkeleton = useDelayedLoading(page.status === 'loading');
  /** The window that is open over the page, and for which account. */
  const [open, setOpen] = useState<{ kind: 'bank' | 'edit' | 'balance' | 'delete'; account: Account } | null>(null);

  const [adding, setAdding] = useState<'choice' | 'hand' | 'full' | 'refused' | null>(null);
  const [deleted, setDeleted] = useState<Account | null>(null);

  const today = localDateKey(new Date());
  const { accounts, chosen } = page;
  const shownId = page.wide ? chosen?.id ?? null : null;
  // Unknown plans count as not full: the server's limit is the real check, and its refusal opens the same window.
  const full = page.plan === 'free' && accounts.length >= FREE_ACCOUNT_LIMIT;
  const toPlans = () => { trackNavigation('subscription', 'contextual'); void navigate('/app/billing'); };
  const show = (kind: 'bank' | 'edit' | 'balance' | 'delete', account: Account) => { setDeleted(null); setOpen({ kind, account }); };
  /** A window that got no answer closed: what it was to change may have changed. */
  const closed = (unsure?: boolean) => { setOpen(null); setAdding(null); if (unsure) page.refreshAll(); };
  function startAdding(how: 'choice' | 'hand') {
    setDeleted(null);
    setAdding(full ? 'full' : how);
    // Plus may have been bought since, on a phone or in another tab. The window then turns into the one for adding.
    if (full) page.readPlanAgain();
  }
  const refused = () => { setAdding('refused'); page.readPlanAgain(); };
  const offering = adding === 'refused' || (adding === 'full' && full);
  const choose = (id: string) => { setDeleted(null); page.choose(id); };
  /** On a narrow screen the next account's drawer covers the page. */
  const behindDrawer = !page.wide && chosen !== null;
  const toImport = () => { trackNavigation('import-statement', 'contextual'); void navigate('/app/import'); };

  function saved() {
    // Saving "Other bank" again is an answer too, so it is not asked a second time.
    if (open?.kind === 'bank') rememberWhichBankAnswered(open.account.id);
    setOpen(null);
    page.refreshAll();
  }

  function added(account: Account) {
    // The window goes first and gives the focus back, so the details drawer returns it to the same button.
    flushSync(() => setAdding(null));
    page.added(account);
    page.refreshAll();
  }

  function removed(account: Account) {
    // As in added: the window gives the focus back before the page changes under it.
    flushSync(() => setOpen(null));
    page.removed(account.id);
    setDeleted(account);
    page.refreshAll();
  }

  return (
    <div className="pb-6">
      <div className="mb-[18px] flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-ink">Accounts</h1>
        {page.status === 'ready' && accounts.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {full && accounts.length === FREE_ACCOUNT_LIMIT && <p className="text-sm text-muted">{FREE_ACCOUNT_LIMIT} of {FREE_ACCOUNT_LIMIT} accounts on the Free plan</p>}
            <button type="button" onClick={() => startAdding('choice')} className="cover-action is-main !w-auto"><Plus size={18} aria-hidden="true" />Add account</button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-[18px]">
        {deleted && !behindDrawer && <Deleted key={deleted.id} name={deleted.name} />}
        {page.gone && <GlassPanel role="status" className="text-sm text-ink">This account is no longer here.</GlassPanel>}
        {page.stale && (
          <div role="status" className="dash-stale !m-0">
            <p>We couldn't refresh. Showing what was last loaded.</p>
            <button type="button" onClick={page.retry} className="dash-link">Try again</button>
          </div>
        )}

        {page.status !== 'ready' && showSkeleton && (
          <Skeleton.Region label="Loading accounts">
            <div className="grid gap-[18px]">
              <Skeleton.Block className="h-60 w-full rounded-[20px]" />
              {[0, 1].map((i) => <Skeleton.Block key={i} className="h-56 w-full rounded-[20px]" />)}
            </div>
          </Skeleton.Region>
        )}
        {page.status === 'failed' && !showSkeleton && (
          <GlassPanel role="alert" className="py-10 text-center">
            <h2 className="font-display text-base font-semibold text-ink">We couldn't load your accounts.</h2>
            <button type="button" onClick={page.retry} className="dash-button mt-4 !min-h-[44px]">Try again</button>
          </GlassPanel>
        )}

        {page.status === 'ready' && accounts.length === 0 && <FirstAccount onImport={toImport} onByHand={() => startAdding('hand')} />}
        {page.status === 'ready' && accounts.length > 0 && (
          <>
            <NetWorthPanel
              accounts={accounts} summary={page.summary} holdings={page.holdings} failed={page.summaryFailed} today={today}
              chosenId={shownId} onChoose={choose} onRetry={page.retrySummary}
            />
            <div className={`cover-two${page.wide ? ' has-details' : ''}`}>
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-[18px]">
                <AccountList
                  accounts={accounts} statementsFor={page.statementsFor} today={today} chosenId={shownId}
                  onChoose={choose} onChooseBank={(account) => show('bank', account)}
                />
                {full && <PlusOffer accounts={accounts} onPlans={toPlans} />}
              </div>
              <DetailsFrame name="Account details" wide={page.wide} open={chosen !== null} shownId={chosen?.id ?? null} onClose={page.close}>
                {deleted && behindDrawer && <p role="status" className="mb-4 rounded-xl bg-ink/5 px-3.5 py-3 text-sm text-ink [overflow-wrap:anywhere]">{deleted.name} was deleted from Fynora.</p>}
                {chosen && (
                  <AccountDetails
                    account={chosen} asked={shouldAskWhichBank(chosen)} today={today}
                    statements={page.statementsFor(chosen.id)} statementsFailed={page.statementsFailed} onRetryStatements={page.retryStatements}
                    onEnterBalance={() => show('balance', chosen)} onEdit={() => show('edit', chosen)} onDelete={() => show('delete', chosen)}
                    onClose={page.wide ? undefined : page.close}
                  />
                )}
              </DetailsFrame>
            </div>
          </>
        )}
      </div>

      {open?.kind === 'balance' && <CorrectBalanceDialog account={open.account} today={today} onClose={closed} onSaved={saved} />}
      {offering && <PlusWindow accounts={accounts} onPlans={toPlans} onClose={() => closed()} />}
      {adding && !offering && <AddAccountDialog accounts={accounts} byHand={adding === 'hand'} onImport={toImport} onAdded={added} onLimit={refused} onClose={closed} />}
      {open?.kind === 'delete' && <DeleteAccountDialog account={open.account} hasOthers={accounts.length > 1} onDeleted={() => removed(open.account)} onClose={closed} />}
      {open && (open.kind === 'edit' || open.kind === 'bank') && (
        <EditAccountDialog account={open.account} answeringWhichBank={open.kind === 'bank'} onClose={closed} onSaved={saved} />
      )}
    </div>
  );
}
