import { describe, it, expect } from 'vitest';
import { canOpenLink, needsAttentionItems } from './needsAttentionItems';
import type { NeedsAttentionDto } from '../types';

function data(overrides: Partial<NeedsAttentionDto> = {}): NeedsAttentionDto {
  return {
    importsWithSkippedRowsToday: 0,
    lockedAccounts: 0,
    transactionsNeedingCategoryReview: 0,
    transactionsFlaggedAsDuplicates: 0,
    statementsHeldForTrustReview: 0,
    importsHeldForReview: 0,
    ...overrides,
  };
}

describe('needsAttentionItems', () => {
  it('returns nothing when every field is zero', () => {
    expect(needsAttentionItems(data())).toEqual([]);
  });

  it('includes only the fields that are non-zero', () => {
    const items = needsAttentionItems(data({ lockedAccounts: 2, transactionsFlaggedAsDuplicates: 5 }));

    expect(items.map((i) => i.label)).toEqual([
      'accounts are currently locked out',
      'transactions are flagged as potential duplicates',
    ]);
    expect(items.map((i) => i.count)).toEqual([2, 5]);
  });

  it('carries the real count and a navigable link for the two fields that have one', () => {
    const items = needsAttentionItems(data({ importsWithSkippedRowsToday: 3 }));

    expect(items).toEqual([
      expect.objectContaining({ count: 3, to: '/diagnostics', linkLabel: 'View in Diagnostics' }),
    ]);
  });

  it('leaves to/linkLabel null for the two fields with nowhere to link', () => {
    const items = needsAttentionItems(data({ transactionsNeedingCategoryReview: 14 }));

    expect(items).toEqual([expect.objectContaining({ count: 14, to: null, linkLabel: null })]);
  });

  it('includes every non-zero field at once, in a stable order, holds first', () => {
    const items = needsAttentionItems(data({
      importsWithSkippedRowsToday: 1,
      lockedAccounts: 2,
      transactionsNeedingCategoryReview: 3,
      transactionsFlaggedAsDuplicates: 4,
      statementsHeldForTrustReview: 5,
      importsHeldForReview: 6,
    }));

    expect(items.map((i) => i.count)).toEqual([5, 6, 1, 2, 3, 4]);
  });

  // Gate 1 spec §4: a hold past the 48-hour promise outranks everything else here -- the user was
  // told a time and it has passed. Each kind links to its own queue and says how late the oldest is.
  describe('holds past the 48-hour promise', () => {
    const NOW = Date.parse('2026-10-09T12:00:00Z');

    it('leads the list, one row per kind, each linked to Needs a decision with the oldest age', () => {
      const items = needsAttentionItems(data({
        statementsHeldForTrustReview: 3,
        importsHeldForReview: 1,
        lockedAccounts: 2,
        trustHoldsOverdue: { count: 2, oldestHeldSince: '2026-10-06T09:00:00Z' },
        importHoldsOverdue: { count: 1, oldestHeldSince: '2026-10-07T10:00:00Z' },
      }), NOW);

      expect(items.slice(0, 2)).toEqual([
        expect.objectContaining({
          count: 2,
          label: 'held statements are past the 48-hour promise — oldest waiting 3 days',
          to: '/needs-a-decision', linkLabel: 'Open Needs a decision',
        }),
        expect.objectContaining({
          count: 1,
          label: 'held import is past the 48-hour promise — oldest waiting 2 days',
          to: '/needs-a-decision', linkLabel: 'Open Needs a decision',
        }),
      ]);
      expect(items.map((i) => i.count)).toEqual([2, 1, 3, 1, 2]);
      expect(items.map((i) => Boolean(i.overdue))).toEqual([true, true, false, false, false]);
    });

    it('shows no overdue row when nothing is overdue', () => {
      const items = needsAttentionItems(data({
        statementsHeldForTrustReview: 1,
        trustHoldsOverdue: { count: 0, oldestHeldSince: null },
        importHoldsOverdue: { count: 0, oldestHeldSince: null },
      }), NOW);

      expect(items.map((i) => i.label)).toEqual(['statement is waiting for trust review']);
    });

    it('treats a server that predates the overdue counts as having none', () => {
      expect(needsAttentionItems(data({ importsHeldForReview: 2 }), NOW).map((i) => i.count)).toEqual([2]);
    });

    it('still shows the row, without an age, if the oldest time is missing', () => {
      const items = needsAttentionItems(data({
        trustHoldsOverdue: { count: 1, oldestHeldSince: null },
      }), NOW);

      expect(items[0].label).toBe('held statement is past the 48-hour promise');
    });
  });

  it('points each hold count at the Needs a decision list', () => {
    const items = needsAttentionItems(data({ statementsHeldForTrustReview: 3, importsHeldForReview: 2 }));

    expect(items).toEqual([
      expect.objectContaining({
        count: 3, label: 'statements are waiting for trust review',
        to: '/needs-a-decision', linkLabel: 'Open Needs a decision',
      }),
      expect.objectContaining({
        count: 2, label: 'imports are held for review', to: '/needs-a-decision', linkLabel: 'Open Needs a decision',
      }),
    ]);
  });

  it('reads correctly for a single hold of each kind', () => {
    const items = needsAttentionItems(data({ statementsHeldForTrustReview: 1, importsHeldForReview: 1 }));

    expect(items.map((i) => i.label)).toEqual([
      'statement is waiting for trust review',
      'import is held for review',
    ]);
  });
  it('backgroundJobsRowLinksToThePage_onlyWhenNonZero', () => {
    expect(needsAttentionItems(data({ backgroundJobsNeedingAttention: 0 }))).toEqual([]);
    expect(needsAttentionItems(data())).toEqual([]);

    const one = needsAttentionItems(data({ backgroundJobsNeedingAttention: 1 }));
    expect(one).toEqual([
      expect.objectContaining({
        count: 1, label: 'background job needs attention', to: '/background-jobs',
        linkLabel: 'Open Background jobs', overdue: true,
      }),
    ]);
    expect(needsAttentionItems(data({ backgroundJobsNeedingAttention: 3 }))[0].label)
      .toBe('background jobs need attention');
  });

  it('adds a store-review robots row last, linking to Users filtered to them', () => {
    const items = needsAttentionItems(data({ lockedAccounts: 1, suspectedStoreReviewRobots: 3 }));

    expect(items[items.length - 1]).toEqual(expect.objectContaining({
      count: 3,
      label: 'new accounts look like store-review robots',
      to: '/users?storeReviewRobots=true',
      linkLabel: 'Review on Users',
      linkPermission: 'USER_VIEW',
    }));
    expect(needsAttentionItems(data({ suspectedStoreReviewRobots: 1 }))[0].label)
      .toBe('new account looks like a store-review robot');
  });

  it('names the permission each link needs, matching the page it opens', () => {
    const items = needsAttentionItems(data({
      statementsHeldForTrustReview: 1, backgroundJobsNeedingAttention: 1, importsWithSkippedRowsToday: 1, lockedAccounts: 1,
    }));
    const byTo = Object.fromEntries(items.map((i) => [i.to, i.linkPermission]));

    expect(byTo['/needs-a-decision']).toEqual(['IMPORT_TRIAGE_MANAGE', 'TRUST_REVIEW_MANAGE']);
    expect(byTo['/background-jobs']).toBe('PLATFORM_DIAGNOSTICS_VIEW');
    expect(byTo['/diagnostics']).toBe('PLATFORM_DIAGNOSTICS_VIEW');
    expect(byTo['/users']).toBe('USER_VIEW');
  });

  it('canOpenLink: a single permission must be held; any one of several is enough; no link, no', () => {
    const [held] = needsAttentionItems(data({ statementsHeldForTrustReview: 1 }));
    const [locked] = needsAttentionItems(data({ lockedAccounts: 1 }));
    const [review] = needsAttentionItems(data({ transactionsNeedingCategoryReview: 1 }));
    const holds = (...ps: string[]) => (p: string) => ps.includes(p);

    expect(canOpenLink(held, holds('TRUST_REVIEW_MANAGE'))).toBe(true);
    expect(canOpenLink(held, holds('PLATFORM_STATS_VIEW'))).toBe(false);
    expect(canOpenLink(locked, holds('USER_VIEW'))).toBe(true);
    expect(canOpenLink(locked, holds())).toBe(false);
    expect(canOpenLink(review, holds('USER_VIEW'))).toBe(false);
  });

  it('puts tickets then payments right after background jobs; held rows stay first', () => {
    const items = needsAttentionItems(
      data({ backgroundJobsNeedingAttention: 1, statementsHeldForTrustReview: 1, lockedAccounts: 1 }),
      Date.now(),
      { openTickets: 2, paymentsFailing: 3 },
    );

    expect(items.map((i) => i.label)).toEqual([
      'statement is waiting for trust review',
      'background job needs attention',
      'support tickets not picked up yet',
      'payments failed or past due',
      'accounts are currently locked out',
    ]);
    expect(items[2]).toEqual(expect.objectContaining({ to: '/support-tickets?status=OPEN', linkPermission: 'SUPPORT_MANAGE' }));
    expect(items[3]).toEqual(expect.objectContaining({ to: '/subscriptions', linkPermission: 'SUBSCRIPTION_MANAGEMENT_VIEW' }));
  });

  it('puts customers stuck on an upload right after the held rows, linked for admins who decide held imports', () => {
    const items = needsAttentionItems(
      data({ backgroundJobsNeedingAttention: 1, importsHeldForReview: 1 }),
      Date.now(),
      { stuckCustomers: 2, openTickets: 1 },
    );

    expect(items.map((i) => i.label)).toEqual([
      'import is held for review',
      'customers are stuck on an upload',
      'background job needs attention',
      'support ticket not picked up yet',
    ]);
    expect(items[1]).toEqual(expect.objectContaining({
      count: 2, to: '/needs-a-decision', linkPermission: 'IMPORT_TRIAGE_MANAGE',
    }));
    // Not a hold: no 48-hour promise to be past.
    expect(items[1].overdue).toBeUndefined();
    const holds = (...p: string[]) => (x: string) => p.includes(x);
    expect(canOpenLink(items[1], holds('IMPORT_TRIAGE_MANAGE'))).toBe(true);
    expect(canOpenLink(items[1], holds('TRUST_REVIEW_MANAGE'))).toBe(false);
  });

  it('marks the stuck count as "more" only when the list came back at its limit', () => {
    expect(needsAttentionItems(data(), Date.now(), { stuckCustomers: 200, stuckCustomersMore: true })[0].more).toBe(true);
    expect(needsAttentionItems(data(), Date.now(), { stuckCustomers: 199, stuckCustomersMore: false })[0].more).toBe(false);
  });

  it('says one customer, not one customers', () => {
    expect(needsAttentionItems(data(), Date.now(), { stuckCustomers: 1 }).map((i) => i.label))
      .toEqual(['customer is stuck on an upload']);
  });

  it('adds no extra rows when none are given (the bell)', () => {
    expect(needsAttentionItems(data())).toEqual([]);
    expect(needsAttentionItems(data(), Date.now(), { openTickets: 0, paymentsFailing: undefined, stuckCustomers: 0 })).toEqual([]);
  });
});
