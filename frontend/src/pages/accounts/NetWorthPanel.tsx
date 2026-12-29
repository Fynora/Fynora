import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { datesLine, incompleteLabel } from '../../lib/accountWords';
import { isBalanceUnknown } from '../../lib/amountOwed';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Account, DashboardSummary } from '../../types';
import { rupees, signedRupees } from '../dashboard/rupees';

/** From here up a bar is tall enough to press. Below, the bars are only a picture. */
export const ROOM_FOR_BARS = '(min-width: 768px)';
/** A bar with less of the lane than this, in percent, has no room for its name. */
const ROOM_FOR_NAME = 11;

const isCard = (a: Account) => a.accountType === 'CREDIT_CARD';
const total = (accounts: Account[]) => accounts.reduce((sum, a) => sum + a.balance, 0);

function Lane({ name, left, bars, children }: { name: string; left: number; bars: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={name} className="worth-lane">
      <p>{name}{left > 0 && <span className="worth-left">{left} not known</span>}</p>
      <div className="worth-bars">{bars}</div>
      <b>{children}</b>
    </div>
  );
}

/**
 * All accounts together. Every figure is the Dashboard's own (`summary`) and none is added up here, so the two
 * pages can't disagree. The bars only show how the balances listed compare.
 */
export function NetWorthPanel({ accounts, summary, holdings, failed, today, chosenId, onChoose, onRetry }: {
  accounts: Account[]; summary: DashboardSummary | undefined;
  /** How many investments there are. */
  holdings: number;
  failed: boolean; today: string; chosenId: string | null; onChoose: (id: string) => void; onRetry: () => void;
}) {
  const pressable = useMediaQuery(ROOM_FOR_BARS);
  if (!summary) {
    return (
      <section aria-label="Net worth" className="flow-hero worth">
        <h2>Net worth</h2>
        {failed ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 text-sm">
            <p>We couldn't load your net worth.</p>
            <button type="button" onClick={onRetry} className="flow-link">Try again</button>
          </div>
        ) : <span aria-hidden="true" className="flow-wait mt-2 h-32" />}
      </section>
    );
  }

  const known = accounts.filter((a) => !isBalanceUnknown(a));
  const firstUnknown = accounts.find(isBalanceUnknown);
  const [money, cards] = [accounts.filter((a) => !isCard(a)), accounts.filter(isCard)];
  const drawn = known.filter((a) => a.balance > 0);
  const [moneyBars, cardBars] = [drawn.filter((a) => !isCard(a)), drawn.filter(isCard)];
  const investments = summary.totalAssets - summary.currentBalance;
  const scale = Math.max(total(moneyBars), total(cardBars), investments, 1);
  const width = (amount: number) => ({ width: `calc(${(amount / scale) * 100}% - 3px)` });

  const leftMoney = summary.accountsWithUnknownBalance ?? 0;
  const leftCards = summary.cardsWithUnknownAmountOwed ?? 0;
  const incomplete = incompleteLabel(leftMoney, leftCards);
  const dates = datesLine(accounts, today);
  const holdingsText = `${holdings} holding${holdings === 1 ? '' : 's'}`;
  const nothingKnown = (list: Account[]) => list.length > 0 && list.every(isBalanceUnknown);

  const bar = (a: Account) => {
    const label = `${a.name}, ${rupees(a.balance)}`;
    const look = `worth-bar${isCard(a) ? ' is-owed' : ''}`;
    if (!pressable) return <span key={a.id} aria-hidden="true" className={look} style={width(a.balance)} />;
    return (
      <button key={a.id} type="button" className={look} style={width(a.balance)} title={label} aria-label={label} aria-pressed={a.id === chosenId} onClick={() => onChoose(a.id)}>
        {(a.balance / scale) * 100 >= ROOM_FOR_NAME && a.name}
      </button>
    );
  };

  return (
    <section aria-label="Net worth" className="flow-hero worth">
      <header>
        <div>
          <h2>Net worth</h2>
          <div className="worth-figure">
            {/* With no balance known at all, the server's 0 would read as an empty account. */}
            <p>{known.length === 0 && holdings === 0 ? 'Not known' : signedRupees(summary.netWorth)}</p>
            {incomplete && (firstUnknown
              ? <button type="button" onClick={() => onChoose(firstUnknown.id)} className="worth-incomplete">{incomplete}</button>
              : <span className="worth-incomplete">{incomplete}</span>)}
          </div>
        </div>
        {dates && (
          <p className="worth-dates">
            {dates.recorded}{' '}
            {dates.oldest && <><button type="button" onClick={() => onChoose(dates.oldest!.id)}>{dates.oldest.name}</button>{' '}</>}
            {dates.ending}
          </p>
        )}
      </header>

      {money.length > 0 && (
        <Lane name="In your accounts" left={nothingKnown(money) ? 0 : leftMoney} bars={moneyBars.map(bar)}>
          {nothingKnown(money) ? 'Not known' : signedRupees(summary.currentBalance)}
        </Lane>
      )}
      {holdings > 0 && (
        <Lane name="Investments" left={0} bars={investments > 0 && (pressable
          ? <Link to="/app/investments" onClick={() => trackNavigation('investments', 'contextual')} className="worth-bar is-invested" style={width(investments)} aria-label={`Open Investments, ${holdingsText}`}>{(investments / scale) * 100 >= ROOM_FOR_NAME && holdingsText}</Link>
          : <span aria-hidden="true" className="worth-bar is-invested" style={width(investments)} />)}
        >
          {signedRupees(investments)}
        </Lane>
      )}
      {cards.length > 0 && (
        <Lane name="Owed on cards" left={nothingKnown(cards) ? 0 : leftCards} bars={cardBars.map(bar)}>
          {nothingKnown(cards) ? 'Not known'
            : summary.totalLiabilities < 0 ? `${rupees(summary.totalLiabilities)} in credit`
              : <span className={summary.totalLiabilities > 0 ? 'worth-owed' : undefined}>{signedRupees(-summary.totalLiabilities)}</span>}
        </Lane>
      )}
    </section>
  );
}
