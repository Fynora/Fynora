/**
 * The cache key for GET /budgets: ['budgets', '2026-11'], the month the phone thinks it is.
 *
 * Budgets are this month's spend, and the list is kept on disk for up to a day (queryPersistence's
 * allowlist). With a plain ['budgets'] key, opening the app on 1 December, offline or before the
 * refetch landed, showed November's spend against December's first day: "Heading ₹2,69,000 over
 * by 31 Dec" from ₹9,000. Keyed by month, last month's list is never this month's. Invalidating
 * ['budgets'] still reaches every month, since query keys match by prefix.
 */
export function budgetsQueryKey(today: Date = new Date()): readonly ['budgets', string] {
  const month = String(today.getMonth() + 1).padStart(2, '0');
  return ['budgets', `${today.getFullYear()}-${month}`] as const;
}
