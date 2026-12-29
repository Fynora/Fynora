import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AddAmountOwedDialog } from '../components/AddAmountOwedDialog';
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
import { FirstAccount } from './accounts/FirstAccount';
import { NetWorthPanel } from './accounts/NetWorthPanel';
import { useAccountsPage } from './accounts/useAccountsPage';
import { DetailsFrame } from './statementHistory/DetailsFrame';

/** Every account with its balance and the date that balance is from, and the net worth they make. */
export default function Accounts() {
  const navigate = useNavigate();
  const page = useAccountsPage();
  const showSkeleton = useDelayedLoading(page.status === 'loading');
  /** The window that is open over the page, and for which account. */
  const [open, setOpen] = useState<{ kind: 'bank' | 'edit' | 'balance'; account: Account } | null>(null);

  const today = localDateKey(new Date());
  const { accounts, chosen } = page;
  const shownId = page.wide ? chosen?.id ?? null : null;
  const toImport = () => { trackNavigation('import-statement', 'contextual'); void navigate('/app/import'); };

  function saved() {
    // Saving "Other bank" again is an answer too, so it is not asked a second time.
    if (open?.kind === 'bank') rememberWhichBankAnswered(open.account.id);
    setOpen(null);
    page.refreshAll();
  }

  return (
    <div className="pb-6">
      <h1 className="mb-[18px] font-display text-2xl font-semibold tracking-[-0.02em] text-ink">Accounts</h1>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-[18px]">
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

        {page.status === 'ready' && accounts.length === 0 && <FirstAccount onImport={toImport} />}
        {page.status === 'ready' && accounts.length > 0 && (
          <>
            <NetWorthPanel
              accounts={accounts} summary={page.summary} holdings={page.holdings} failed={page.summaryFailed} today={today}
              chosenId={shownId} onChoose={page.choose} onRetry={page.retrySummary}
            />
            <div className={`cover-two${page.wide ? ' has-details' : ''}`}>
              <AccountList
                accounts={accounts} statementsFor={page.statementsFor} today={today} chosenId={shownId}
                onChoose={page.choose} onChooseBank={(account) => setOpen({ kind: 'bank', account })}
              />
              <DetailsFrame name="Account details" wide={page.wide} open={chosen !== null} shownId={chosen?.id ?? null} onClose={page.close}>
                {chosen && (
                  <AccountDetails
                    account={chosen} asked={shouldAskWhichBank(chosen)} today={today}
                    statements={page.statementsFor(chosen.id)} statementsFailed={page.statementsFailed} onRetryStatements={page.retryStatements}
                    onEnterBalance={() => setOpen({ kind: 'balance', account: chosen })} onEdit={() => setOpen({ kind: 'edit', account: chosen })}
                    onClose={page.wide ? undefined : page.close}
                  />
                )}
              </DetailsFrame>
            </div>
          </>
        )}
      </div>

      {open?.kind === 'balance' && <AddAmountOwedDialog account={open.account} onClose={() => setOpen(null)} onSaved={saved} />}
      {open && open.kind !== 'balance' && (
        <EditAccountDialog account={open.account} answeringWhichBank={open.kind === 'bank'} onClose={() => setOpen(null)} onSaved={saved} />
      )}
    </div>
  );
}
