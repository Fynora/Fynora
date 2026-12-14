import { useQuery } from '@tanstack/react-query';
import { reportsApi } from '../../api/endpoints';
import { exactRupees } from '../../lib/shareAmount';
import { lastDayOf } from '../../pages/reportSections/reportFormat';

/** The month a range covers when it runs from a month's first day to its last (what Reports opens), else null. */
export function wholeMonth(from: string | undefined, to: string | undefined): string | null {
  if (!from || !to || !from.endsWith('-01')) return null;
  const month = from.slice(0, 7);
  return to === lastDayOf(month) ? month : null;
}

/**
 * Part 16 PR 3: a category's total in Reports counts the user's part of bills friends paid, which has no bank
 * payment behind it, so the payments a category opens can add up to less. When the list is one category over
 * one whole month, this says by how much, so the two never silently disagree. Says nothing otherwise, or when
 * the month's report can't be read.
 */
export function FriendBillsNote({ categoryId, from, to }: { categoryId: string | undefined; from: string | undefined; to: string | undefined }) {
  const month = categoryId ? wholeMonth(from, to) : null;
  const reportQ = useQuery({
    // The key the Dashboard reads the same report under, so a money change (a friend bill saved) refreshes it.
    queryKey: ['report', month],
    queryFn: () => reportsApi.forMonth(month as string),
    enabled: month != null,
    retry: false,
  });
  if (!month || !reportQ.data) return null;
  const paise = (reportQ.data.withPeople?.friendBills?.items ?? [])
    .filter((i) => i.categoryId === categoryId)
    .reduce((sum, i) => sum + Math.round(i.amount * 100), 0);
  if (paise <= 0) return null;
  return (
    <p className="text-xs text-muted">{`Also counts ${exactRupees(paise / 100)}, your part of bills friends paid.`}</p>
  );
}
