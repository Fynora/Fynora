import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Dashboard from './Dashboard';
import { useAdminAuth } from '../context/AdminAuthContext';
import { mockAdminAuthState } from '../test/mockAdminAuth';
import {
  adminActivationApi, adminDashboardApi, adminStatsApi, adminSystemApi, adminSupportTicketApi, adminSubscriptionsApi,
  adminImportHealthApi, adminLayoutRegistryApi, adminLayoutsApi, adminStuckCustomerApi,
} from '../api/endpoints';
import type { OperationalDashboardDto } from '../types';

/**
 * D-27 PR3-D. Dashboard.tsx had no prior test file -- this covers only what this change added
 * (the Activation Funnel section), not the whole existing page (health banner, needs attention,
 * system status), matching frontend's own Dashboard.test.tsx's stated scoping discipline.
 */
// AdminLayout now renders ThemeToggle (dark-mode support), which calls useTheme() --
// same reason adminSearchApi is stubbed below for GlobalSearch: a real ThemeProvider isn't
// mounted in these tests, so without this mock every AdminLayout-wrapped page throws before
// any assertion runs.
vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'system', resolvedTheme: 'light', setTheme: vi.fn() }),
}));
vi.mock('../context/AdminAuthContext', () => ({
  useAdminAuth: vi.fn(),
}));
vi.mock('../api/endpoints', () => ({
  adminDashboardApi: {
    overview: vi.fn(), activationFunnel: vi.fn(), activityTrend: vi.fn(),
    growth: vi.fn(async () => ({ days: 7, current: { from: '2026-11-16', to: '2026-11-22', signups: 0, firstImports: 0, imports: 0 }, previous: { from: '2026-11-09', to: '2026-11-15', signups: 0, firstImports: 0, imports: 0 } })),
  },
  adminActivationApi: { markers: vi.fn(async () => []) },
  adminPlatformAnalyticsApi: { get: vi.fn(async () => ({ from: null, to: null, previousFrom: null, previousTo: null, minCustomers: 3, summary: {}, previousSummary: null, topCategories: [{ name: 'Food', customers: 9, totalSpend: 0, medianSpendPerCustomer: 0, transactionCount: 0, previousMedianSpendPerCustomer: null }], topMerchants: [] })) },
  adminFeedbackApi: { breakdown: vi.fn(async () => ({ total: 0, byType: [], byContext: [], bySource: [] })) },
  adminAuditApi: { recentStaffActions: vi.fn(async () => []) },
  adminStatsApi: { overview: vi.fn(), signupSources: vi.fn() },
  adminSystemApi: { health: vi.fn(), recentImports: vi.fn() },
  // Waiting-on-us sources beyond the overview; each test that holds their permission sets them.
  adminSupportTicketApi: { list: vi.fn(async () => ({ content: [], page: 0, size: 1, totalElements: 0, totalPages: 0 })) },
  adminSubscriptionsApi: { health: vi.fn(async () => ({ activeCount: 0, pastDueCount: 0, paymentFailedCount: 0, cancelledCount: 0, pendingOrderCount: 0, pausedCount: 0 })) },
  adminDecisionQueueApi: { list: vi.fn(async () => []) },
  adminMerchantReviewApi: { count: vi.fn(async () => ({ outstanding: 0 })) },
  adminLearningQueueApi: { summary: vi.fn(async () => ({ pending: 0, processing: 0, failed: 0, completed: 0, resolved: 0 })) },
  adminLayoutRegistryApi: { reviewQueue: vi.fn(async () => []) },
  adminHeldImportApi: { summary: vi.fn(async () => ({ held: 0, reprocessing: 0 })) },
  adminImportHealthApi: { refresh: vi.fn(async () => ({ parserVersion: null, statementsAwaitingCheck: 0, byStatus: [] })), failures: vi.fn(async () => []) },
  adminLayoutsApi: { drifting: vi.fn(async () => []), unknownHeaders: vi.fn(async () => []) },
  adminStuckCustomerApi: { list: vi.fn(async () => []) },
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function mockAuth(permissions: string[]) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    hasPermission: (p: string) => permissions.includes(p),
    permissions,
    fullName: 'Ops Admin',
    logout: vi.fn(),
  }));
}

function overview(overrides: Partial<OperationalDashboardDto> = {}): OperationalDashboardDto {
  return {
    totalUsers: 1240,
    activeUsersToday: 80,
    transactionsToday: 300,
    importsToday: 12,
    importsWithSkippedRowsToday: 0,
    inactiveUsersLast7Days: 0,
    previousDay: { activeUsers: 80, transactions: 300, imports: 12, importsWithSkippedRows: 0 },
    needsAttention: { importsWithSkippedRowsToday: 0, lockedAccounts: 0, transactionsNeedingCategoryReview: 0, transactionsFlaggedAsDuplicates: 0, statementsHeldForTrustReview: 0, importsHeldForReview: 0 },
    health: { overallStatus: 'UP', providers: [] },
    alerts: [],
    ...overrides,
  };
}

describe('Dashboard — Activation Funnel', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    vi.mocked(adminDashboardApi.activationFunnel).mockReset();
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    mockAuth(['PLATFORM_STATS_VIEW']);
  });

  // V286: the read-only "sign-ups by source" list next to the lifetime totals.
  it('lists sign-ups by source once that query resolves, and nothing when there are none', async () => {
    vi.mocked(adminStatsApi.signupSources).mockResolvedValue([
      { source: 'instagram', users: 7 },
      { source: 'news.example.org', users: 3 },
      { source: 'direct', users: 2 },
    ]);
    renderPage();

    expect(await screen.findByText('Sign-ups by source')).toBeInTheDocument();
    expect(screen.getByText('instagram')).toBeInTheDocument();
    expect(screen.getByText('news.example.org')).toBeInTheDocument();
    expect(screen.getByText('direct')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('shows no sign-ups-by-source section on a platform with no accounts yet', async () => {
    vi.mocked(adminStatsApi.signupSources).mockResolvedValue([]);
    renderPage();

    await waitFor(() => expect(adminStatsApi.signupSources).toHaveBeenCalled());
    expect(screen.queryByText('Sign-ups by source')).not.toBeInTheDocument();
  });

  it('renders each stage with its own count and percentage of signups', async () => {
    vi.mocked(adminDashboardApi.activationFunnel).mockResolvedValue({
      signedUp: 1240, firstImport: 890, firstBudget: 410, firstGoal: 260,
    });

    renderPage();

    expect(await screen.findByText('Activation funnel')).toBeInTheDocument();
    expect(screen.getByText('Signed up')).toBeInTheDocument();
    expect(screen.getByText('First import')).toBeInTheDocument();
    expect(screen.getByText('First budget')).toBeInTheDocument();
    expect(screen.getByText('First goal')).toBeInTheDocument();

    // 890 / 1240 = 71.77% -> rounds to 72%, matching the owner's own approved mockup.
    expect(screen.getByText('890')).toBeInTheDocument();
    expect(screen.getByText('(72%)')).toBeInTheDocument();
    expect(screen.getByText('(100%)')).toBeInTheDocument(); // Signed up is always the 100% base
    expect(screen.getByText('(33%)')).toBeInTheDocument(); // 410/1240
    expect(screen.getByText('(21%)')).toBeInTheDocument(); // 260/1240
  });

  it('does not render the section at all until the funnel query resolves', async () => {
    vi.mocked(adminDashboardApi.activationFunnel).mockReturnValue(new Promise(() => {})); // never resolves

    renderPage();

    await waitFor(() => expect(screen.getByText('Operational Dashboard')).toBeInTheDocument());
    expect(screen.queryByText('Activation funnel')).not.toBeInTheDocument();
  });

  it('shows a 0% bar rather than dividing by zero on a platform with no signups yet', async () => {
    vi.mocked(adminDashboardApi.activationFunnel).mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });

    renderPage();

    expect(await screen.findByText('Activation funnel')).toBeInTheDocument();
    // Every stage shows 0 (0%), never NaN% -- the section's own divide-by-zero guard.
    expect(screen.getAllByText('(0%)').length).toBe(4);
  });
});

describe('Dashboard — stat tile deltas', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    mockAuth(['PLATFORM_STATS_VIEW']);
  });

  it('colors an up-is-good tile green when its count rose', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      transactionsToday: 100,
      previousDay: { activeUsers: 80, transactions: 80, imports: 12, importsWithSkippedRows: 0 },
    }));

    renderPage();

    const delta = await screen.findByText('+25% vs yesterday');
    expect(delta).toHaveClass('text-success');
  });

  it('colors "Imports w/ skipped rows" red when it rises -- the same direction that is green on every other tile', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      importsWithSkippedRowsToday: 8,
      previousDay: { activeUsers: 80, transactions: 300, imports: 12, importsWithSkippedRows: 4 },
    }));

    renderPage();

    const delta = await screen.findByText('+100% vs yesterday');
    expect(delta).toHaveClass('text-danger');
  });

  it('colors "Imports w/ skipped rows" green when it falls -- proving polarity is per-metric, not sign-based', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      importsWithSkippedRowsToday: 2,
      previousDay: { activeUsers: 80, transactions: 300, imports: 12, importsWithSkippedRows: 4 },
    }));

    renderPage();

    const delta = await screen.findByText('-50% vs yesterday');
    expect(delta).toHaveClass('text-success');
  });

  it('shows "No change" rather than 0% when both days are identical', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      transactionsToday: 300,
      previousDay: { activeUsers: 80, transactions: 300, imports: 12, importsWithSkippedRows: 0 },
    }));

    renderPage();

    expect((await screen.findAllByText('No change')).length).toBeGreaterThan(0);
  });

  it('shows "New today" rather than a divide-by-zero when yesterday had none at all', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      importsToday: 3,
      previousDay: { activeUsers: 80, transactions: 300, imports: 0, importsWithSkippedRows: 0 },
    }));

    renderPage();

    expect(await screen.findByText('New today')).toBeInTheDocument();
  });
});

describe('Dashboard — Platform Activity chart + Insights row', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    mockAuth(['PLATFORM_STATS_VIEW']);
  });

  it('renders the Platform Activity chart once the trend query resolves with data', async () => {
    vi.mocked(adminDashboardApi.activityTrend).mockResolvedValue([
      { date: '2026-08-22', signups: 4, imports: 5, transactions: 20 },
    ]);

    renderPage();

    expect(await screen.findByText('Platform activity')).toBeInTheDocument();
  });

  it('changes the chart and the growth figures together when the range switches to 30 days', async () => {
    vi.mocked(adminDashboardApi.activityTrend).mockResolvedValue([
      { date: '2026-08-22', signups: 4, imports: 5, transactions: 20 },
    ]);
    renderPage();
    await screen.findByText('Platform activity');
    expect(adminDashboardApi.activityTrend).toHaveBeenLastCalledWith(7);
    expect(adminDashboardApi.growth).toHaveBeenLastCalledWith(7);

    fireEvent.click(screen.getByRole('button', { name: '30 days' }));

    await waitFor(() => expect(adminDashboardApi.activityTrend).toHaveBeenLastCalledWith(30));
    expect(adminDashboardApi.growth).toHaveBeenLastCalledWith(30);
  });

  it("asks for release markers between the chart's first and last day, only with the analytics view", async () => {
    const trend = [
      { date: '2026-08-16', signups: 1, imports: 2, transactions: 10 },
      { date: '2026-08-22', signups: 4, imports: 5, transactions: 20 },
    ];
    vi.mocked(adminDashboardApi.activityTrend).mockResolvedValue(trend);
    vi.mocked(adminActivationApi.markers).mockReset().mockResolvedValue([{ id: 1, date: '2026-08-22', label: 'Gate 2b live' }]);
    mockAuth(['PLATFORM_STATS_VIEW', 'PLATFORM_ANALYTICS_VIEW']);
    renderPage();

    expect(await screen.findByText('Gate 2b live')).toBeInTheDocument();
    expect(adminActivationApi.markers).toHaveBeenCalledWith('2026-08-16', '2026-08-22');
  });

  it('asks for no markers without the analytics view, and draws the chart when markers fail', async () => {
    vi.mocked(adminDashboardApi.activityTrend).mockResolvedValue([
      { date: '2026-08-22', signups: 4, imports: 5, transactions: 20 },
    ]);
    vi.mocked(adminActivationApi.markers).mockReset().mockResolvedValue([]);
    const first = renderPage();
    await screen.findByText('Platform activity');
    expect(adminActivationApi.markers).not.toHaveBeenCalled();
    first.unmount();

    vi.mocked(adminActivationApi.markers).mockRejectedValue(new Error('down'));
    mockAuth(['PLATFORM_STATS_VIEW', 'PLATFORM_ANALYTICS_VIEW']);
    const { container } = renderPage();
    await waitFor(() => expect(adminActivationApi.markers).toHaveBeenCalled());
    expect(await screen.findByText('Platform activity')).toBeInTheDocument();
    expect(container.querySelectorAll('.recharts-reference-line')).toHaveLength(0);
    expect(screen.queryByText("Couldn't load platform activity.")).not.toBeInTheDocument();
  });

  it('reads top to bottom as its bands, spending after growth and team and voice after imports', async () => {
    mockAuth(['PLATFORM_STATS_VIEW', 'PLATFORM_ANALYTICS_VIEW', 'SUPPORT_MANAGE', 'AUDIT_VIEW']);
    renderPage();
    await screen.findByText('Team and voice');
    await screen.findByText('Food');

    const bands = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent?.replace(/\s+/g, ' ').trim());
    const order = ['Waiting on us', 'Today vs yesterday', 'Growth', 'What customers spend on', 'Imports and system',
      'Team and voice', 'Lifetime totals', 'Quick actions'];
    const positions = order.map((title) => bands.findIndex((b) => b?.startsWith(title)));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('does not render the Platform Activity section while the trend query is empty or unresolved', async () => {
    vi.mocked(adminDashboardApi.activityTrend).mockReturnValue(new Promise(() => {})); // never resolves

    renderPage();

    await waitFor(() => expect(screen.getByText('Operational Dashboard')).toBeInTheDocument());
    expect(screen.queryByText('Platform activity')).not.toBeInTheDocument();
  });

  it('shows the clean-import rate as a fraction, not a fabricated failure signal', async () => {
    vi.mocked(adminDashboardApi.overview).mockResolvedValue(overview({
      importsToday: 12,
      importsWithSkippedRowsToday: 2,
    }));

    renderPage();

    // 10 clean out of 12 = 83%.
    expect(await screen.findByText('83% clean (10/12)')).toBeInTheDocument();
  });

  it('shows "No imports yet today" rather than a 0% or 100% rate when there have been none', async () => {
    vi.mocked(adminDashboardApi.overview).mockResolvedValue(overview({
      importsToday: 0,
      importsWithSkippedRowsToday: 0,
    }));

    renderPage();

    expect(await screen.findByText('No imports yet today')).toBeInTheDocument();
  });

  it('clamps the clean-import rate at 0 rather than showing a negative count', async () => {
    // Regression guard: the two backend counts this subtracts use slightly different boundary
    // comparisons at the exact-instant edge, so importsWithSkippedRowsToday could in theory
    // exceed importsToday -- the card must never show a negative "clean" count.
    vi.mocked(adminDashboardApi.overview).mockResolvedValue(overview({
      importsToday: 5,
      importsWithSkippedRowsToday: 7,
    }));

    renderPage();

    expect(await screen.findByText('0% clean (0/5)')).toBeInTheDocument();
  });

  it('renders the inactive-7+-days count from the overview response', async () => {
    vi.mocked(adminDashboardApi.overview).mockResolvedValue(overview({
      inactiveUsersLast7Days: 17,
    }));

    renderPage();

    expect(await screen.findByText('17 users')).toBeInTheDocument();
    expect(screen.getByText('Inactive 7+ days')).toBeInTheDocument();
  });

  it('says "1 user", not "1 users"', async () => {
    vi.mocked(adminDashboardApi.overview).mockResolvedValue(overview({ inactiveUsersLast7Days: 1 }));

    renderPage();

    expect(await screen.findByText('1 user')).toBeInTheDocument();
  });
});

describe('Dashboard — needs attention: open holds', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    // The two hold permissions open Needs a decision; a link shows only to an admin who can open it.
    mockAuth(['PLATFORM_STATS_VIEW', 'IMPORT_TRIAGE_MANAGE', 'TRUST_REVIEW_MANAGE']);
  });

  it('shows a hold count without its link to an admin who cannot open Needs a decision', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      needsAttention: {
        importsWithSkippedRowsToday: 0, lockedAccounts: 0, transactionsNeedingCategoryReview: 0,
        transactionsFlaggedAsDuplicates: 0, statementsHeldForTrustReview: 2, importsHeldForReview: 0,
        suspectedStoreReviewRobots: 3,
      },
    }));

    renderPage();

    expect(await screen.findByText(/statements are waiting for trust review/)).toBeInTheDocument();
    expect(screen.getByText('new accounts look like store-review robots')).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('link', { name: /Open Needs a decision/i })).not.toBeInTheDocument();
    expect(main.queryByRole('link', { name: /Review on Users/i })).not.toBeInTheDocument();
  });

  // Each of these is a user who was told they would hear back within 48 hours. The home screen is
  // where an admin who missed the alert email still sees them.
  it('shows each open hold count with a link to Needs a decision', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      needsAttention: {
        importsWithSkippedRowsToday: 0, lockedAccounts: 0, transactionsNeedingCategoryReview: 0,
        transactionsFlaggedAsDuplicates: 0, statementsHeldForTrustReview: 4, importsHeldForReview: 1,
      },
    }));

    renderPage();

    expect(await screen.findByText(/statements are waiting for trust review/)).toBeInTheDocument();
    expect(screen.getByText(/import is held for review/)).toBeInTheDocument();
    // Both kinds open the one list of every hold, in promise order.
    const links = screen.getAllByRole('link', { name: /Open Needs a decision/i });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', '/needs-a-decision');
    expect(screen.queryByText('Nothing needs attention right now.')).not.toBeInTheDocument();
  });

  // Gate 1 spec §4: a hold past its 48-hour promise is shown first and distinctly, with its age.
  it('leads with an overdue hold, in the danger style, ahead of the ordinary hold rows', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      needsAttention: {
        importsWithSkippedRowsToday: 0, lockedAccounts: 0, transactionsNeedingCategoryReview: 0,
        transactionsFlaggedAsDuplicates: 0, statementsHeldForTrustReview: 0, importsHeldForReview: 2,
        trustHoldsOverdue: { count: 0, oldestHeldSince: null },
        importHoldsOverdue: { count: 1, oldestHeldSince: new Date(Date.now() - 4 * 86_400_000).toISOString() },
      },
    }));

    renderPage();

    const overdue = await screen.findByText(/held import is past the 48-hour promise — oldest waiting 4 days/);
    const held = screen.getByText(/imports are held for review/);
    expect(overdue.compareDocumentPosition(held) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(overdue.closest('[data-overdue]')).toHaveClass('bg-danger-bg');
    expect(held.closest('[data-overdue]')).toBeNull();
  });
});

// Audit 2026-11-10: with the overview request failed, overallStatus was undefined, so the banner
// stayed green (the default tone) while its text fell through to "A monitored system is down".
describe('Dashboard — overview request fails', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockRejectedValue({ response: { data: { message: 'Service unavailable' } } });
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    mockAuth(['PLATFORM_STATS_VIEW']);
  });

  it('says the status could not be checked instead of claiming a system is down', async () => {
    renderPage();

    expect(await screen.findByText(/Couldn't check system status/)).toBeInTheDocument();
    expect(screen.queryByText('A monitored system is down')).not.toBeInTheDocument();
    // Review 2026-11-11: the tiles read "0" users, transactions and imports, as if that were real.
    expect(screen.getByText('Total users').closest('div')?.parentElement).toHaveTextContent('—');
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(5);
  });
});

// Admin home redesign PR 1 (docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md).
describe('Dashboard — bands, gates and customer data', () => {
  const ALL = ['PLATFORM_STATS_VIEW', 'PLATFORM_DIAGNOSTICS_VIEW', 'PLATFORM_ANALYTICS_VIEW'];

  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 10, firstImport: 5, firstBudget: 2, firstGoal: 1,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([
      { date: '2026-11-22', signups: 1, imports: 2, transactions: 3 },
    ]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([{ source: 'direct', users: 2 }]);
    vi.mocked(adminSystemApi.health).mockReset().mockResolvedValue({
      status: 'UP', components: {}, uptimeSeconds: 60, checkedAt: '2026-11-22T00:00:00Z',
    });
    vi.mocked(adminSystemApi.recentImports).mockReset().mockResolvedValue([{
      id: 'i1', userId: 'u1', userEmail: 'customer.private@example.com', fileName: 'Statement of A Customer.pdf',
      bankId: 'HDFC', sourceFormat: 'PDF', transactionsImported: 4, transactionsSkipped: 0,
      hadSkippedRows: false, importedAt: '2026-11-22T05:00:00Z',
    }]);
  });

  it('lays the bands out in order', async () => {
    mockAuth(ALL);
    renderPage();

    const headings = await Promise.all(
      ['Waiting on us', 'Today vs yesterday', 'Growth', 'Imports and system'].map((t) => screen.findByText(t)),
    );
    for (let i = 0; i < headings.length - 1; i++) {
      expect(headings[i].compareDocumentPosition(headings[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('shows no customer email or file name anywhere on home', async () => {
    mockAuth(ALL);
    renderPage();

    expect(await screen.findByText('HDFC')).toBeInTheDocument();
    // Customers only, like every count on home.
    expect(adminSystemApi.recentImports).toHaveBeenCalledWith(true);
    expect(screen.queryByText(/customer\.private@example\.com/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Statement of A Customer/)).not.toBeInTheDocument();
    // The recent-imports panel and the import-failures panel both lead to Import Health.
    const importHealthLinks = within(screen.getByRole('main')).getAllByRole('link', { name: /import health/i });
    expect(importHealthLinks.length).toBeGreaterThan(0);
    for (const link of importHealthLinks) expect(link).toHaveAttribute('href', '/import-health');
  });

  it('hides the recent imports panel and the System Health link without PLATFORM_DIAGNOSTICS_VIEW', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderPage();

    expect(await screen.findByText('Waiting on us')).toBeInTheDocument();
    expect(screen.queryByText('Recent imports')).not.toBeInTheDocument();
    // Scoped to <main>: the sidebar has its own link to the same page.
    expect(within(screen.getByRole('main')).queryByRole('link', { name: /system health/i })).not.toBeInTheDocument();
    expect(adminSystemApi.recentImports).not.toHaveBeenCalled();
  });

  it('links the banner to System Health with PLATFORM_DIAGNOSTICS_VIEW', async () => {
    mockAuth(['PLATFORM_STATS_VIEW', 'PLATFORM_DIAGNOSTICS_VIEW']);
    renderPage();

    expect(await within(screen.getByRole('main')).findByRole('link', { name: /^system health/i }))
      .toHaveAttribute('href', '/health');
  });

  it('shows Activation and Platform Analytics links only with PLATFORM_ANALYTICS_VIEW', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    const { unmount } = renderPage();
    expect(await screen.findByText('Activation funnel')).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('link', { name: /^activation/i })).not.toBeInTheDocument();
    expect(main.queryByRole('link', { name: /platform analytics/i })).not.toBeInTheDocument();
    unmount();

    mockAuth(['PLATFORM_STATS_VIEW', 'PLATFORM_ANALYTICS_VIEW']);
    renderPage();
    expect(await screen.findByText('Activation funnel')).toBeInTheDocument();
    const mainWithAnalytics = within(screen.getByRole('main'));
    // One beside the funnel, one beside sign-ups by source.
    await waitFor(() => expect(mainWithAnalytics.getAllByRole('link', { name: /^activation/i })).toHaveLength(2));
    const activationLinks = mainWithAnalytics.getAllByRole('link', { name: /^activation/i });
    for (const link of activationLinks) expect(link).toHaveAttribute('href', '/analytics/activation');
    // One beside the activity chart, one beside what customers spend on.
    await waitFor(() => expect(mainWithAnalytics.getAllByRole('link', { name: /platform analytics/i })).toHaveLength(2));
    for (const link of mainWithAnalytics.getAllByRole('link', { name: /platform analytics/i })) {
      expect(link).toHaveAttribute('href', '/analytics');
    }
  });

  it("says the funnel couldn't load instead of hiding it when its request fails", async () => {
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockRejectedValue(new Error('500'));
    mockAuth(ALL);
    renderPage();

    expect(await screen.findByText("Couldn't load the activation funnel.")).toBeInTheDocument();
  });

  it("says lifetime totals and sign-ups by source couldn't load when their requests fail", async () => {
    vi.mocked(adminStatsApi.overview).mockReset().mockRejectedValue(new Error('500'));
    vi.mocked(adminStatsApi.signupSources).mockReset().mockRejectedValue(new Error('500'));
    mockAuth(ALL);
    renderPage();

    expect(await screen.findByText("Couldn't load lifetime totals.")).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load sign-ups by source.")).toBeInTheDocument();
  });
});

describe('Dashboard — a failed request never makes a panel vanish', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 10, firstImport: 5, firstBudget: 2, firstGoal: 1,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    vi.mocked(adminSystemApi.recentImports).mockReset().mockResolvedValue([]);
  });

  it('keeps "Waiting on us" and says it could not load when the overview fails', async () => {
    vi.mocked(adminDashboardApi.overview).mockRejectedValue(new Error('500'));
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderPage();

    expect(await screen.findByText("Couldn't load what's waiting on us.")).toBeInTheDocument();
    expect(screen.getByText('Waiting on us')).toBeInTheDocument();
    // Never the calm all-clear line: a failure is not "nothing needs attention".
    expect(screen.queryByText('Nothing needs attention right now.')).not.toBeInTheDocument();
  });

  it('says system status could not load when the overview fails', async () => {
    vi.mocked(adminDashboardApi.overview).mockRejectedValue(new Error('500'));
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderPage();

    expect(await screen.findByText("Couldn't load system status.")).toBeInTheDocument();
  });

  it('keeps the Platform activity heading and says it could not load when the trend fails', async () => {
    vi.mocked(adminDashboardApi.activityTrend).mockRejectedValue(new Error('500'));
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderPage();

    expect(await screen.findByText("Couldn't load platform activity.")).toBeInTheDocument();
    expect(screen.getByText('Platform activity')).toBeInTheDocument();
  });

  it('shows no error line while every request succeeds', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderPage();

    expect(await screen.findByText('Nothing needs attention right now.')).toBeInTheDocument();
    expect(screen.queryByText(/^Couldn't load/)).not.toBeInTheDocument();
  });
});

describe('Dashboard — waiting rows beyond the overview', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSupportTicketApi.list).mockReset().mockResolvedValue({
      content: [], page: 0, size: 1, totalElements: 0, totalPages: 0,
    } as never);
    vi.mocked(adminSubscriptionsApi.health).mockReset().mockResolvedValue({
      activeCount: 0, pastDueCount: 0, paymentFailedCount: 0, cancelledCount: 0, pendingOrderCount: 0, pausedCount: 0,
    });
  });

  it('shows open tickets among the waiting rows, linked for a support admin', async () => {
    vi.mocked(adminSupportTicketApi.list).mockImplementation(async (params) => ({
      content: [], page: 0, size: 1, totalElements: params.status === 'OPEN' && !params.claim ? 2 : 0, totalPages: 1,
    }) as never);
    mockAuth(['PLATFORM_STATS_VIEW', 'SUPPORT_MANAGE']);
    renderPage();

    expect(await screen.findByText('support tickets not picked up yet')).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('link', { name: /Open Support Tickets/i }))
      .toHaveAttribute('href', '/support-tickets?status=OPEN');
    expect(screen.queryByText('Nothing needs attention right now.')).not.toBeInTheDocument();
  });

  it('shows customers stuck on an upload among the waiting rows, linked to Needs a decision', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValueOnce([{ id: 'a' }] as never);
    mockAuth(['PLATFORM_STATS_VIEW', 'IMPORT_TRIAGE_MANAGE']);
    renderPage();

    expect(await screen.findByText('customer is stuck on an upload')).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('link', { name: /Open Needs a decision/i }))
      .toHaveAttribute('href', '/needs-a-decision');
    expect(screen.queryByText('Nothing needs attention right now.')).not.toBeInTheDocument();
  });

  it('shows "200+" when the stuck list came back at its limit', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValueOnce(Array.from({ length: 200 }, (_, i) => ({ id: String(i) })) as never);
    mockAuth(['PLATFORM_STATS_VIEW', 'IMPORT_TRIAGE_MANAGE']);
    renderPage();

    const label = await screen.findByText('customers are stuck on an upload');
    expect(label.parentElement).toHaveTextContent('200+ customers are stuck on an upload');
  });

  it('refreshes the waiting rows with the overview, asking only what this admin may see', async () => {
    mockAuth(['PLATFORM_STATS_VIEW', 'IMPORT_TRIAGE_MANAGE', 'SUPPORT_MANAGE']);
    renderPage();
    await waitFor(() => expect(adminStuckCustomerApi.list).toHaveBeenCalled());
    await waitFor(() => expect(adminSupportTicketApi.list).toHaveBeenCalled());
    vi.mocked(adminStuckCustomerApi.list).mockClear();
    vi.mocked(adminSupportTicketApi.list).mockClear();
    vi.mocked(adminSubscriptionsApi.health).mockClear();
    vi.mocked(adminDashboardApi.overview).mockClear();

    await act(async () => { screen.getByTitle('Refresh').click(); });

    expect(adminDashboardApi.overview).toHaveBeenCalledTimes(1);
    expect(adminStuckCustomerApi.list).toHaveBeenCalledTimes(1);
    expect(adminSupportTicketApi.list).toHaveBeenCalledWith({ status: 'OPEN', size: 1 });
    expect(adminSubscriptionsApi.health).not.toHaveBeenCalled();
  });

  it('never says nothing needs attention when a waiting source failed', async () => {
    vi.mocked(adminSubscriptionsApi.health).mockRejectedValue(new Error('500'));
    mockAuth(['PLATFORM_STATS_VIEW', 'SUBSCRIPTION_MANAGEMENT_VIEW']);
    renderPage();

    expect(await screen.findByText("Couldn't load payments.")).toBeInTheDocument();
    expect(screen.queryByText('Nothing needs attention right now.')).not.toBeInTheDocument();
  });

  it('still shows the calm line when every source answered with nothing', async () => {
    mockAuth(['PLATFORM_STATS_VIEW', 'SUPPORT_MANAGE', 'SUBSCRIPTION_MANAGEMENT_VIEW']);
    renderPage();

    await waitFor(() => expect(adminSubscriptionsApi.health).toHaveBeenCalled());
    expect(await screen.findByText('Nothing needs attention right now.')).toBeInTheDocument();
  });
});

describe('Dashboard — import warnings', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 0, newUsersLast7Days: 0, totalStatementImports: 0, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset().mockResolvedValue({
      status: 'UP', components: {}, uptimeSeconds: 60, checkedAt: '2026-11-22T00:00:00Z',
    });
    vi.mocked(adminSystemApi.recentImports).mockReset().mockResolvedValue([]);
    vi.mocked(adminImportHealthApi.failures).mockResolvedValue([]);
    vi.mocked(adminLayoutsApi.drifting).mockResolvedValue([]);
    vi.mocked(adminLayoutsApi.unknownHeaders).mockResolvedValue([]);
    vi.mocked(adminLayoutRegistryApi.reviewQueue).mockResolvedValue([]);
  });

  it('shows import failures in "Imports and system" for a diagnostics admin', async () => {
    mockAuth(['PLATFORM_STATS_VIEW', 'PLATFORM_DIAGNOSTICS_VIEW']);
    renderPage();

    const heading = await screen.findByText('Import failures this week');
    expect(screen.getByText('Imports and system').compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await screen.findByText('No failed imports this week.')).toBeInTheDocument();
  });

  it('leaves them out without diagnostics', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderPage();

    await screen.findByText('Imports and system');
    expect(screen.queryByText('Import failures this week')).not.toBeInTheDocument();
  });
});


describe('Dashboard — a lower half sized to what it holds', () => {
  const provider = (name: string, status: 'UP' | 'DEGRADED' | 'DOWN' | 'OFF') =>
    ({ name, category: 'core', status, detail: `${name} detail` });

  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminDashboardApi.activationFunnel).mockReset().mockResolvedValue({
      signedUp: 0, firstImport: 0, firstBudget: 0, firstGoal: 0,
    });
    vi.mocked(adminDashboardApi.activityTrend).mockReset().mockResolvedValue([]);
    vi.mocked(adminStatsApi.overview).mockReset().mockResolvedValue({
      totalAccounts: 8, newUsersLast7Days: 1, totalStatementImports: 12, suspendedUsers: 0,
    } as any);
    vi.mocked(adminStatsApi.signupSources).mockReset().mockResolvedValue([]);
    vi.mocked(adminSystemApi.health).mockReset();
    mockAuth(['PLATFORM_STATS_VIEW']);
  });

  it('says every system is up in one line, and lists them only when asked', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      health: { overallStatus: 'UP', providers: [provider('Database', 'UP'), provider('Redis', 'UP'), provider('Storage', 'UP')] },
    }));
    renderPage();

    expect(await screen.findByText('All 3 systems up')).toBeInTheDocument();
    expect(screen.queryByText('Redis')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 3' }));

    expect(screen.getByText('Redis')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show only problems' })).toBeInTheDocument();
  });

  it('lists a system that is not up by name and counts the rest', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      health: { overallStatus: 'DEGRADED', providers: [
        provider('Database', 'UP'), provider('SMS Provider', 'DEGRADED'), provider('Client Address Headers', 'OFF'),
      ] },
    }));
    renderPage();

    expect(await screen.findByText('SMS Provider')).toBeInTheDocument();
    expect(screen.getByText('1 up · 1 switched off')).toBeInTheDocument();
    expect(screen.queryByText('Database')).not.toBeInTheDocument();
    expect(screen.queryByText('Client Address Headers')).not.toBeInTheDocument();
  });

  it('puts the clean-import rate and inactive users on one line', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview({
      importsToday: 12, importsWithSkippedRowsToday: 2, inactiveUsersLast7Days: 18,
    }));
    renderPage();

    const line = (await screen.findByText('83% clean (10/12)')).closest('[data-health-line]');
    expect(line).not.toBeNull();
    expect(line).toHaveTextContent('Inactive 7+ days');
    expect(line).toHaveTextContent('18 users');
  });

  it('shows lifetime totals on one line without the 7-day sign-ups Growth already shows', async () => {
    vi.mocked(adminDashboardApi.overview).mockReset().mockResolvedValue(overview());
    renderPage();

    const line = (await screen.findByText('Statement imports')).closest('[data-lifetime-line]');
    expect(line).not.toBeNull();
    expect(line).toHaveTextContent('Accounts8');
    expect(line).toHaveTextContent('Statement imports12');
    expect(line).toHaveTextContent('Suspended users0');
    expect(screen.queryByText('New users (7d)')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create user/ })).toHaveAttribute('href', '/users');
  });
});
