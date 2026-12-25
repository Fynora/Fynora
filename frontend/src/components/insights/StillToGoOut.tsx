import { useId, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { RecurringItem } from '../../api/endpoints';
import type { comingUp, paidRegularly } from '../../lib/insightsFeed';
import { monthName } from '../../lib/insightsPage';
import { dayMonth, rupees } from '../../lib/people';
import { SectionCard, SectionFailed } from '../../pages/dashboard/SectionCard';

const SHOWN = 5;

interface Props {
  status: 'loading' | 'error' | 'ready';
  upcoming: ReturnType<typeof comingUp>;
  regular: ReturnType<typeof paidRegularly>;
  /** Today, YYYY-MM-DD. */
  today: string;
  /** The newest statement period end across the customer's accounts (YYYY-MM-DD), or null. */
  latestStatementEnd: string | null;
  /** Payees confirmed on this visit. */
  confirmed: Set<string>;
  onConfirm: (merchant: string) => void;
  onDismiss: (merchant: string) => void;
  onRetry: () => void;
  /** Opened from a link to the regular payments. */
  startOpen?: boolean;
}

function Regular({ item, rising, confirmed, onConfirm, onDismiss }: {
  item: RecurringItem; rising: boolean; confirmed: boolean; onConfirm: () => void; onDismiss: () => void;
}) {
  const shared = item.yourShare != null && item.sharedWith != null;
  const notes = [
    item.label,
    shared ? `your share of ${rupees(item.averageAmount)}, split with ${item.sharedWith}` : `seen ${item.occurrences} times`,
    ...(rising ? ['latest payment went up'] : []),
  ];
  return (
    <li className="dash-row !gap-1.5">
      <span className="min-w-0 flex-1">
        <span className="block capitalize text-[15px] text-ink [overflow-wrap:anywhere]">{item.merchant}</span>
        <span className="block text-sm text-muted">{notes.join(', ')}</span>
      </span>
      <span className="flex-none font-semibold tabular-nums text-danger">{rupees(shared ? (item.yourShare as number) : item.averageAmount)}</span>
      <button
        type="button" onClick={onConfirm} disabled={confirmed} title={confirmed ? 'Confirmed' : 'Yes, keep tracking this'}
        aria-label={confirmed ? `${item.merchant} confirmed as recurring` : `Confirm ${item.merchant} as recurring`}
        className="flex h-11 w-9 flex-none items-center justify-center rounded text-muted hover:text-success"
      >
        <Check size={16} aria-hidden="true" className={confirmed ? 'text-success' : undefined} />
      </button>
      <button
        type="button" onClick={onDismiss} title="Not recurring" aria-label={`Not recurring: dismiss ${item.merchant}`}
        className="flex h-11 w-9 flex-none items-center justify-center rounded text-muted hover:text-ink"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

/**
 * Repeating payments by their next expected date, and behind "See all" every one with its answers. The
 * statements stop somewhere, so a date already past may have been paid: it is greyed, says so, comes last and
 * is left out of the sum. The whole bill is shown, since that is what leaves the account.
 */
export function StillToGoOut(props: Props) {
  const { status, upcoming, regular, today, latestStatementEnd, confirmed, onConfirm, onDismiss, onRetry, startOpen = false } = props;
  const [all, setAll] = useState(startOpen);
  const listId = useId();
  if (status === 'loading') return null;
  if (status === 'error') {
    return (
      <SectionCard id="coming-up" title="Still to go out">
        <SectionFailed text="We couldn't load your repeating payments." onRetry={onRetry} />
      </SectionCard>
    );
  }
  if (upcoming.rows.length === 0) return null;
  const rows = [...upcoming.rows.filter((r) => !r.past), ...upcoming.rows.filter((r) => r.past)].slice(0, SHOWN);
  const count = regular.rows.length;
  return (
    <SectionCard id="coming-up" title="Still to go out">
      {upcoming.stillToGoOut > 0 && (
        <p className="pt-2.5 text-[15px] leading-normal text-muted">
          {`Going by past payments, about ${rupees(upcoming.stillToGoOut)} before the end of ${monthName(today.slice(0, 7))}.`}
        </p>
      )}
      <ul>
        {rows.map(({ item, past }) => (
          <li key={item.merchant} className="dash-row">
            <span className="min-w-0 flex-1">
              <span className={`block capitalize text-[15px] [overflow-wrap:anywhere] ${past ? 'text-muted' : 'text-ink'}`}>{item.merchant}</span>
              <span className="block text-sm text-muted">
                {past ? `Expected around ${dayMonth(item.nextEstimate)}, may already be paid` : `Around ${dayMonth(item.nextEstimate)}`}
              </span>
            </span>
            <span className={`flex-none font-semibold tabular-nums ${past ? 'text-muted' : 'text-danger'}`}>{rupees(item.averageAmount)}</span>
          </li>
        ))}
      </ul>
      {rows.some((r) => r.past) && (
        <p className="pt-3 text-sm text-muted">
          {latestStatementEnd
            ? `Your latest statement ends ${dayMonth(latestStatementEnd)}. Add a newer one to see which were paid.`
            : 'Add your latest statements to see which were paid.'}
        </p>
      )}
      <div id="paid-regularly" className="flex flex-wrap items-center justify-between gap-x-4 pt-1.5 text-[15px] text-ink">
        <p>{`${count} regular payment${count === 1 ? '' : 's'}, ${rupees(regular.monthlyTotal)} a month`}</p>
        <button
          type="button" aria-expanded={all} aria-controls={all ? listId : undefined} className="dash-link tap"
          aria-label={`${all ? 'Hide' : 'See all'} regular payments`} onClick={() => setAll(!all)}
        >
          {all ? 'Hide' : 'See all'}
        </button>
      </div>
      {all && (
        <ul id={listId} aria-label="Regular payments">
          {regular.rows.map(({ item, rising }) => (
            <Regular
              key={item.merchant} item={item} rising={rising} confirmed={confirmed.has(item.merchant)}
              onConfirm={() => onConfirm(item.merchant)} onDismiss={() => onDismiss(item.merchant)}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
