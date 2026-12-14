import { Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { reportsApi } from '../../api/endpoints';
import { monthDateRange } from '../../lib/format';
import { exactRupees } from '../../lib/shareAmount';
import { spacing, typography, useTheme } from '../../theme';

/** The month a range covers when it runs from a month's first day to its last (what Reports opens), else null. */
export function wholeMonth(from: string | undefined, to: string | undefined): string | null {
  if (!from || !to || !from.endsWith('-01')) return null;
  const month = from.slice(0, 7);
  return to === monthDateRange(month).dateTo ? month : null;
}

/**
 * Part 16 PR 3: a category's total in Reports counts the user's part of bills friends paid, which has no bank
 * payment behind it, so the payments a category opens can add up to less. When the list is one category over
 * one whole month, this says by how much, so the two never silently disagree. Says nothing otherwise, or when
 * the month's report can't be read. Shares the Reports screen's cache key, so arriving from Reports asks again
 * for nothing. Mirrors the web's FriendBillsNote.
 */
export function FriendBillsNote({ categoryId, from, to }: { categoryId: string | undefined; from: string | undefined; to: string | undefined }) {
  const c = useTheme();
  const month = categoryId ? wholeMonth(from, to) : null;
  const reportQ = useQuery({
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
    <Text style={[typography.caption, { color: c.mutedInk, marginTop: spacing.xs }]}>
      {`Also counts ${exactRupees(paise / 100)}, your part of bills friends paid.`}
    </Text>
  );
}
