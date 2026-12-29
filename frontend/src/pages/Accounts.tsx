import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EditAccountDialog } from '../components/EditAccountDialog';
import { GlassPanel } from '../components/GlassPanel';
import { Skeleton } from '../design-system';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import { localDateKey } from '../lib/dashboardQuickSort';
import { trackNavigation } from '../lib/trackNavigation';
import { rememberWhichBankAnswered } from '../lib/whichBankPrompt';
import type { Account } from '../types';
import { AccountList } from './accounts/AccountList';
import { FirstAccount } from './accounts/FirstAccount';
import { NetWorthPanel } from './accounts/NetWorthPanel';
import { useAccountsPage } from './accounts/useAccountsPage';

/** Every account with its balance and the date that balance is from, and the net worth they make. */
export default function Accounts() {
  const navigate = useNavigate();
  const page = useAccountsPage();
  const showSkeleton = useDelayedLoading(page.status === 'loading');
  /** The account whose "Which bank is this?" window is open. */
  const [choosingBank, setChoosingBank] = useState<Account | null>(null);

  const today = localDateKey(new Date());
  const { accounts } = page;
  const shownId = page.wide ? page.chosen?.id ?? null : null;
  const toImport = () => { trackNavigation('import-statement', 'contextual'); void navigate('/app/import'); };

  function bankChosen(account: Account) {
    // Saving "Other bank" again is an answer too, so it is not asked a second time.
    rememberWhichBankAnswered(account.id);
    setChoosingBank(null);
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
            <AccountList accounts={accounts} statementsFor={page.statementsFor} today={today} chosenId={shownId} onChoose={page.choose} onChooseBank={setChoosingBank} />
          </>
        )}
      </div>

      {choosingBank && <EditAccountDialog account={choosingBank} answeringWhichBank onClose={() => setChoosingBank(null)} onSaved={bankChosen} />}
    </div>
  );
}
