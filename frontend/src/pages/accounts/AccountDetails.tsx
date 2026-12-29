import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, FileText, Pencil, RefreshCw, Trash2, UploadCloud, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { accountsApi } from '../../api/endpoints';
import { BankLogo } from '../../components/BankLogo';
import { CopyButton } from '../../components/CopyButton';
import { monthBars } from '../../lib/accountMonths';
import { amountText, bankLine, isOld, lastFour, limitUsed, sourceLine, unknownHelp } from '../../lib/accountWords';
import { isBalanceUnknown } from '../../lib/amountOwed';
import { longMonth } from '../../lib/statementMonths';
import { datesOf, isLive } from '../../lib/statementTimeline';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Account, StatementSummary } from '../../types';
import { formatDate } from '../../utils/date';
import { BalanceChart } from './BalanceChart';

const TYPES: Record<Account['accountType'], string> = { SAVINGS: 'Bank account', CREDIT_CARD: 'Credit card', WALLET: 'Wallet', INVESTMENT: 'Investment' };
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The chart, once every statement can be placed in its month; a line instead when one can't be loaded. */
function Months({ account, statements, failed, onRetry, today, canImport }: {
  account: Account; statements: StatementSummary[] | null; failed: boolean; onRetry: () => void; today: string; canImport: boolean;
}) {
  // A statement that printed no dates is placed by its transactions, which only the coverage report knows.
  const undated = (statements ?? []).some((s) => isLive(s) && !datesOf(s, undefined));
  const coverage = useQuery({ queryKey: ['account-coverage', account.id], queryFn: () => accountsApi.coverage(account.id), enabled: undated });
  if (account.statementsCount === 0) return null;
  const undatedFailed = undated && coverage.isError && !coverage.data;
  if (failed || undatedFailed) {
    return (
      <p className="mt-5 text-sm text-muted">
        We couldn't load your statements, so there's no chart.{' '}
        <button type="button" onClick={() => { if (failed) onRetry(); else void coverage.refetch(); }} className="dash-link">Try again</button>
      </p>
    );
  }
  if (!statements || (undated && !coverage.data)) return null;
  return <BalanceChart bars={monthBars(statements, account.accountType, today, coverage.data)} card={account.accountType === 'CREDIT_CARD'} canImport={canImport} />;
}

function Go({ to, onOpen, icon, main = false, count, children }: {
  to: string; onOpen: () => void; icon: ReactNode; main?: boolean; count?: number; children: ReactNode;
}) {
  return (
    <Link to={to} onClick={onOpen} className={`cover-action${main ? ' is-main' : ''}`}>
      {icon}{children}{count !== undefined && <> <small className="tabular-nums">{count.toLocaleString('en-IN')}</small></>}
    </Link>
  );
}

/** One account in full: its balance and where that comes from, its months, and what it leads to. */
export function AccountDetails({ account, asked, today, statements, statementsFailed, onRetryStatements, onEnterBalance, onEdit, onDelete, onClose }: {
  account: Account;
  /** The page is asking which bank it is from. */
  asked: boolean; today: string;
  /** Null until they have loaded, and when they could not be. */
  statements: StatementSummary[] | null; statementsFailed: boolean; onRetryStatements: () => void;
  onEnterBalance: () => void; onEdit: () => void; onDelete: () => void;
  /** Left out beside the list, where there is nothing to close. */
  onClose?: () => void;
}) {
  const card = account.accountType === 'CREDIT_CARD';
  const unknown = isBalanceUnknown(account);
  const old = isOld(account, today);
  const used = limitUsed(account);
  const source = sourceLine(account);
  // Bank Sync keeps its own accounts up to date and the import refuses them, unless it has stopped working.
  const canImport = account.primarySource !== 'ACCOUNT_AGGREGATOR' || account.aaSyncStale;

  const facts: [string, ReactNode][] = [
    ['Account holder', account.accountHolderName],
    ['Number ends in', lastFour(account)],
    ['Type', TYPES[account.accountType]],
    ['Credit limit', card && (account.creditLimit
      ? rupees(account.creditLimit)
      : <button type="button" aria-label="Add the credit limit" onClick={onEdit} className="dash-link">Add it</button>)],
    [account.dueDate && account.dueDate < today ? 'Payment was due' : 'Pay by', card && account.dueDate ? formatDate(account.dueDate) : null],
    ['IFSC', account.ifscCode && <>{account.ifscCode}<CopyButton key={account.id} text={account.ifscCode} what="IFSC" /></>],
    ['Branch', account.branchName],
  ];

  return (
    <>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex-none"><BankLogo bank={account.bank} size={42} /></span>
        <div className="min-w-0 flex-1" aria-live="polite">
          <h2 className="font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-ink [overflow-wrap:anywhere]">{account.name}</h2>
          <p className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">{bankLine(account, asked)}</p>
        </div>
        {onClose && <button type="button" aria-label="Close" onClick={onClose} className="cover-icon"><X size={18} aria-hidden="true" /></button>}
      </div>

      {unknown ? (
        <>
          <p className="acct-amount is-unknown">{source}</p>
          <p className="mt-1.5 text-sm text-muted">{unknownHelp(account)}</p>
          <button type="button" onClick={onEnterBalance} className="cover-action is-main mt-3 !w-auto">{card ? 'Enter the amount' : 'Enter the balance'}</button>
        </>
      ) : (
        <>
          <p className="acct-amount">{amountText(account)}{card && account.balance >= 0 && <span> owed</span>}</p>
          {source && <p className="mt-0.5 text-sm text-muted">{source}</p>}
        </>
      )}
      {used !== null && (
        <>
          <span aria-hidden="true" className="acct-limit !mt-3"><i style={{ width: `${Math.min(100, used)}%` }} /></span>
          <p className="mt-1.5 text-[13px] text-muted">{Math.round(used)}% of the {rupees(account.creditLimit!)} limit</p>
        </>
      )}
      {old && (
        <p role="note" className="mt-4 rounded-xl bg-warning-bg px-3.5 py-3 text-sm text-ink">
          <b className="font-semibold">This balance is from {Number(account.balanceAsOf!.slice(8))} {longMonth(account.balanceAsOf!.slice(0, 7), true)}.</b> It may have changed since.
          {canImport && ' Import newer statements to bring it up to date.'}
        </p>
      )}

      <Months key={account.id} account={account} statements={statements} failed={statementsFailed} onRetry={onRetryStatements} today={today} canImport={canImport} />

      <div className="mt-5 grid gap-2">
        {canImport && <Go to="/app/import" onOpen={() => trackNavigation('import-statement', 'contextual')} icon={<UploadCloud size={18} aria-hidden="true" />} main={old}>Import a statement</Go>}
        {account.transactionsCount > 0 && <Go to={`/app/transactions?account=${account.id}`} onOpen={() => trackNavigation('transactions', 'contextual')} icon={<ArrowLeftRight size={18} aria-hidden="true" />} count={account.transactionsCount}>Transactions</Go>}
        {account.statementsCount > 0 && <Go to={`/app/statements?account=${account.id}`} onOpen={() => trackNavigation('statement-history', 'contextual')} icon={<FileText size={18} aria-hidden="true" />} count={account.statementsCount}>Statements</Go>}
      </div>

      <dl className="acct-facts">
        {facts.filter(([, value]) => value != null && value !== '' && value !== false).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>

      <div className="mt-3 border-t border-ink/10 pt-2">
        <button type="button" onClick={onEdit} className="cover-quiet"><Pencil size={17} aria-hidden="true" />Edit details</button>
        {!unknown && <button type="button" onClick={onEnterBalance} className="cover-quiet"><RefreshCw size={17} aria-hidden="true" />{card ? 'Correct the amount owed' : 'Correct the balance'}</button>}
        <button type="button" onClick={onDelete} className="cover-quiet text-danger"><Trash2 size={17} aria-hidden="true" />Delete account</button>
      </div>
    </>
  );
}
