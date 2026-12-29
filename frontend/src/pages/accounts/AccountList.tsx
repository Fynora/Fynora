import { useState } from 'react';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import { monthBars } from '../../lib/accountMonths';
import { bankLine, rowLine } from '../../lib/accountWords';
import { isBalanceUnknown } from '../../lib/amountOwed';
import { money } from '../../lib/statementRows';
import { rememberWhichBankAnswered, shouldAskWhichBank } from '../../lib/whichBankPrompt';
import type { Account, StatementSummary } from '../../types';

const isCard = (a: Account) => a.accountType === 'CREDIT_CARD';
/** Fewer known months than this say nothing about how a balance moves. */
const LEAST_MONTHS = 3;

/** Closing balances, drawn small. The details have the figures, so a screen reader is not told about these. */
function MonthBars({ account, statements, today }: { account: Account; statements: StatementSummary[]; today: string }) {
  const bars = monthBars(statements, account.accountType, today);
  const known = bars.filter((b) => b.value !== null);
  const highest = Math.max(0, ...known.map((b) => b.value!));
  if (known.length < LEAST_MONTHS || highest === 0) return null;
  const newest = known[known.length - 1];
  return (
    <span aria-hidden="true" data-testid="month-bars" className="acct-months">
      {bars.map((b) => (b.value === null
        ? <i key={b.month} className="is-missing" />
        : <i key={b.month} className={b === newest ? 'is-newest' : undefined} style={{ height: `${(Math.max(0, b.value) / highest) * 100}%` }} />))}
    </span>
  );
}

function LimitUsed({ account }: { account: Account }) {
  const { balance, creditLimit } = account;
  if (isBalanceUnknown(account) || !creditLimit || creditLimit <= 0 || balance < 0) return null;
  const used = (balance / creditLimit) * 100;
  return (
    <span className="block">
      <span className="block text-[13px] text-muted">{Math.round(used)}% of limit</span>
      <span aria-hidden="true" className="acct-limit"><i style={{ width: `${Math.min(100, used)}%` }} /></span>
    </span>
  );
}

function Figure({ account, today }: { account: Account; today: string }) {
  const { text, old } = rowLine(account, today);
  if (isBalanceUnknown(account)) return <span className="acct-figure max-w-[7.5rem] text-balance text-sm text-muted">{text}</span>;
  const inCredit = isCard(account) && account.balance < 0;
  return (
    <span className="acct-figure">
      <b>{inCredit ? `${money(-account.balance)} in credit` : money(account.balance)}</b>
      {text && <span className={`block text-[13px] ${old ? 'font-medium text-warning' : 'text-muted'}`}>{text}</span>}
    </span>
  );
}

/** Every account, in two groups. Choosing one opens its details. */
export function AccountList({ accounts, statementsFor, today, chosenId, onChoose, onChooseBank }: {
  accounts: Account[]; statementsFor: (id: string) => StatementSummary[] | null; today: string;
  /** The account whose details are beside the list. */
  chosenId: string | null; onChoose: (id: string) => void; onChooseBank: (account: Account) => void;
}) {
  // The answer is kept in the browser, not in React: this only has the rows read it again.
  const [, setDismissed] = useState(0);
  const groups = [
    { title: 'Bank accounts and wallets', of: accounts.filter((a) => !isCard(a)) },
    { title: 'Credit cards', of: accounts.filter(isCard) },
  ].filter((g) => g.of.length > 0);

  function stopAsking(button: HTMLElement, id: string) {
    // The question goes away with the button pressed, so focus moves to its account first.
    button.closest('li')?.querySelector('button')?.focus();
    rememberWhichBankAnswered(id);
    setDismissed((n) => n + 1);
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-[18px]">
      {groups.map((group) => (
        <GlassPanel key={group.title} aria-label={group.title} className="acct-group">
          <h2>{group.title}<span>{group.of.length}</span></h2>
          <ul>
            {group.of.map((a) => {
              const asked = shouldAskWhichBank(a);
              return (
                <li key={a.id}>
                  <button type="button" aria-current={a.id === chosenId || undefined} onClick={() => onChoose(a.id)} className="acct-row">
                    <span aria-hidden="true"><BankLogo bank={a.bank} size={38} /></span>
                    <span className="min-w-0">
                      <strong>{a.name}</strong>
                      <span className="block text-[13px] text-muted">{bankLine(a, asked)}</span>
                    </span>
                    <span className="acct-middle">
                      {isCard(a) ? <LimitUsed account={a} /> : <MonthBars account={a} statements={statementsFor(a.id) ?? []} today={today} />}
                    </span>
                    <Figure account={a} today={today} />
                  </button>
                  {asked && (
                    <div role="note" aria-label={`Which bank is ${a.name} from?`} className="acct-ask">
                      <p>Which bank is {a.name} from? The statement didn't say.</p>
                      <button type="button" aria-label={`Choose bank for ${a.name}`} onClick={() => onChooseBank(a)} className="dash-link">Choose bank</button>
                      <button type="button" aria-label={`Don't ask again about ${a.name}`} onClick={(e) => stopAsking(e.currentTarget, a.id)} className="dash-link">Don't ask again</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </GlassPanel>
      ))}
    </div>
  );
}
