import { useQuery } from '@tanstack/react-query';
import { adminReferralsApi } from '../api/endpoints';
import { percent } from '../lib/activationFunnel';
import { formatIsoDate } from '../lib/activationLabels';
import type { SealedPassTotalsDto } from '../types';
import { LoadError } from './LoadError';

/** The design's rule: with 20 people joined, fewer than 3 saved statements means switch it off. */
const REVIEW_PEOPLE = 20;
const ENOUGH_SAVED = 3;

interface Step { label: string; count: number; outOf?: number; group?: string }

function stepsOf(t: SealedPassTotalsDto): Step[] {
  return [
    { label: 'Links made', count: t.made },
    { label: 'Opened', count: t.opened, outOf: t.made, group: 'links' },
    { label: 'Said "I don\'t have it yet"', count: t.notReady, outOf: t.opened, group: 'opened' },
    // Out of links made: a code can be typed in without opening its link.
    { label: 'Joined with the pass', count: t.claimed, outOf: t.made, group: 'links' },
    { label: 'Saved a statement within 7 days', count: t.savedWithinAWeek, outOf: t.claimedAWeekAgo, group: 'who joined at least 7 days ago' },
    { label: 'Saved a statement so far', count: t.saved, outOf: t.claimed, group: 'who joined' },
    { label: 'Saved another within 30 days', count: t.savedAgain, outOf: t.savedAMonthAgo, group: 'whose first was at least 30 days ago' },
    { label: 'Bought Plus', count: t.bought, outOf: t.claimed, group: 'who joined' },
  ];
}

function review(t: SealedPassTotalsDto): string {
  if (t.claimed < REVIEW_PEOPLE) {
    return `Review when ${REVIEW_PEOPLE} people have joined (${t.claimed} so far)`
      + `${t.reviewBy ? ` or on ${formatIsoDate(t.reviewBy)}, whichever is first` : ''}.`;
  }
  return t.firstSaved < ENOUGH_SAVED
    ? `Only ${t.firstSaved} of the first ${REVIEW_PEOPLE} people saved a statement. The plan says to switch the pass off and rethink.`
    : `${t.firstSaved} of the first ${REVIEW_PEOPLE} people saved a statement. The plan needs at least ${ENOUGH_SAVED}.`;
}

/** Totals only: who sent or opened a pass, and which question, is never shown. */
export function SealedPassTotals() {
  const { data, error } = useQuery({ queryKey: ['admin-sealed-pass-totals'], queryFn: adminReferralsApi.sealedPassTotals });
  return (
    <section aria-labelledby="sealed-pass-totals" className="space-y-3">
      <div className="flex items-baseline gap-3">
        <h2 id="sealed-pass-totals" className="text-sm font-semibold text-muted uppercase tracking-wide">Sealed pass</h2>
        {data && <span className="text-xs text-muted">{data.enabled ? 'Switched on' : 'Switched off'}</span>}
      </div>
      <LoadError error={error} what="the sealed pass numbers" />
      {data && data.made === 0 && <p className="text-sm text-muted">No passes made yet.</p>}
      {data && data.made > 0 && (
        <>
          <div className="bg-card border border-border rounded-xl2 shadow-card overflow-x-auto">
            <table aria-labelledby="sealed-pass-totals" className="w-full">
              <tbody>
                {stepsOf(data).map(({ label, count, outOf, group }) => (
                  <tr key={label} className="border-b border-border last:border-b-0">
                    <th scope="row" className="px-3 py-2 text-left text-sm font-normal text-ink">{label}</th>
                    <td className="px-3 py-2 text-sm font-semibold text-ink tabular-nums text-right">{count}</td>
                    <td className="px-3 py-2 text-xs text-muted tabular-nums">
                      {outOf === undefined ? '' : outOf === 0 ? 'Nobody to count yet' : `${percent(count, outOf)} of ${outOf} ${group}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-sm text-muted max-w-2xl space-y-1">
            {data.othersJoined > 0 && (
              <p>
                Other customers who signed up in the same weeks: {data.othersSavedWithinAWeek} of {data.othersJoined} ({percent(data.othersSavedWithinAWeek, data.othersJoined)})
                {' '}saved a statement within 7 days.
              </p>
            )}
            <p>{review(data)}</p>
            <p>Our own test accounts are left out. Links nobody joined with are removed when their sender deletes their account.</p>
          </div>
        </>
      )}
    </section>
  );
}
