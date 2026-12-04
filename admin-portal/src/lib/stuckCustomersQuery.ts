import { adminStuckCustomerApi } from '../api/endpoints';

/**
 * The customers stuck on an upload, as both "Needs a decision" and the admin home's "Waiting on us"
 * row ask for them: one key and one call, so marking one handled on the page updates the count on
 * home, and the two never disagree. Polled every minute on both: the point is to reach an admin
 * while the customer may still be in the app.
 */
export const STUCK_CUSTOMERS_KEY = ['admin-stuck-customers'] as const;

export const stuckCustomersQuery = {
  queryKey: STUCK_CUSTOMERS_KEY,
  queryFn: () => adminStuckCustomerApi.list(),
  refetchInterval: 60_000,
};

/** The most the list returns (StuckCustomerService.LIST_LIMIT). At this many there may be more, so
 *  a count says "200+" rather than a number it cannot know. */
export const STUCK_LIST_LIMIT = 200;
