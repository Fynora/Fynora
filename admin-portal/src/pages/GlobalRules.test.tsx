import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GlobalRules from './GlobalRules';
import { useAdminAuth } from '../context/AdminAuthContext';
import { mockAdminAuthState } from '../test/mockAdminAuth';
import { adminMerchantsApi, adminRulesApi } from '../api/endpoints';
import type { RuleDto, RuleOverviewDto, RuleOverviewRowDto } from '../types';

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
// GlobalRules.tsx now calls useNotify() (Admin Portal Phase 6) -- without this mock, rendering
// outside a real NotificationProvider throws before any assertion runs (see Users.test.tsx's
// identical fix note for the same class of bug).
const notifySuccess = vi.fn();
const notifyError = vi.fn();
vi.mock('../context/NotificationContext', () => ({
  useNotify: () => ({ success: notifySuccess, error: notifyError }),
}));
vi.mock('../api/endpoints', () => ({
  adminRulesApi: {
    list: vi.fn(), overview: vi.fn(), preview: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), test: vi.fn(),
  },
  adminMerchantsApi: { catalog: vi.fn() },
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <GlobalRules />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// See LearningEngine.test.tsx's mockAuth comment -- AdminLayout always renders Sidebar, which
// reads `permissions` off this same hook, so every mock here must supply it.
function mockAuth(permissions: string[]) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    hasPermission: (p: string) => permissions.includes(p),
    permissions,
    fullName: 'Support Admin',
    logout: vi.fn(),
  }));
}

function rule(over: Partial<RuleDto> = {}): RuleDto {
  return {
    id: 'rule-1', scope: 'GLOBAL', field: 'DESCRIPTION', operator: 'CONTAINS', comparisonValue: 'Netflix',
    actionType: 'MARK_SUBSCRIPTION', actionValue: null, priority: 100, enabled: true, matchCount: 3, lastMatchedAt: null,
    ...over,
  };
}

function row(r: RuleDto, over: Partial<RuleOverviewRowDto> = {}): RuleOverviewRowDto {
  const tracked = r.actionType === 'ASSIGN_CATEGORY' || r.actionType === 'MARK_INVESTMENT';
  return {
    rule: r, tracked, transactions: tracked ? 0 : null, customers: tracked ? 0 : null, fewCustomers: false,
    last30: tracked ? 0 : null, overrides: tracked ? 0 : null, clashes: [], ...over,
  };
}

function overviewOf(rows: RuleOverviewRowDto[] = [], over: Partial<RuleOverviewDto> = {},
                    paging: { page?: number; totalElements?: number; totalPages?: number } = {}): RuleOverviewDto {
  return {
    summary: { on: 40, off: 2, setByRulesLast30: 199, allLast30: 1000, setsNothing: 5, clashing: 0 },
    rows: { content: rows, page: paging.page ?? 0, size: 20, totalElements: paging.totalElements ?? rows.length,
      totalPages: paging.totalPages ?? (rows.length ? 1 : 0) },
    categoryRuleTexts: [],
    minCustomers: 3,
    overridesCountedSince: '2026-11-26',
    ...over,
  };
}

function catalogOf(...names: string[]) {
  return {
    summary: { namesInUse: 9, newThisMonth: 0, unconfirmedInUse: 0, merchantsInUse: 9, starterUnused: 0, starterTotal: 34 },
    rows: {
      content: names.map((name) => ({ name, customers: 12, purchases: 50, toSortPurchases: 30, lastSeen: null, spellings: 1, starter: false })),
      page: 0, size: 10, totalElements: names.length, totalPages: 1,
    },
    minCustomers: 3, hiddenNames: 0, needsSortingPct: 20,
  };
}

describe('GlobalRules', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminRulesApi.overview).mockReset();
    vi.mocked(adminRulesApi.test).mockReset();
    vi.mocked(adminRulesApi.create).mockReset();
    vi.mocked(adminRulesApi.preview).mockReset();
    vi.mocked(adminMerchantsApi.catalog).mockReset();
    notifySuccess.mockReset();
    notifyError.mockReset();
  });

  it('shows an access-denied message when the account lacks RULE_MANAGE', () => {
    mockAuth([]);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());

    renderPage();

    expect(screen.getByText("You don't have access to this section")).toBeInTheDocument();
  });

  it("explains, behind a toggle, that a user's own rules run before global rules", async () => {
    // RuleEngineService evaluates USER rules, then GLOBAL ones. This copy once said the
    // opposite ("before each account's own personal rules"), which told admins a global rule
    // would override a user's own -- pin the real order so it cannot drift back.
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());
    const user = userEvent.setup();

    renderPage();

    const toggle = await screen.findByRole('button', { name: /How rules work/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/after that user's own personal rules/)).not.toBeInTheDocument();
    await user.click(toggle);
    const copy = screen.getByText(/after that user's own personal rules/);
    expect(copy).toHaveTextContent(/a user's own matching rule wins/);
    expect(copy).toHaveTextContent(/only when none of theirs match/);
    // CategorizationService.investmentRuleToApply -- see InvestmentRulePrecedenceIT.
    expect(copy).toHaveTextContent(/MARK_INVESTMENT rule never replaces a category the user chose/);
    expect(copy).not.toHaveTextContent(/before each account's own personal rules/);
  });

  it('summarises rules on, the share set by rules (rounded down) and rules that set nothing', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());

    renderPage();

    expect(await screen.findByText('2 switched off')).toBeInTheDocument();
    expect(screen.getByText('199')).toBeInTheDocument();
    // 199 of 1,000 is 19.9%: never shown as 20%.
    expect(screen.getByText('19% of 1,000 customer transactions')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  it("shows each rule's live numbers, the customer floor, and a dash for kinds that record none", async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([
      row(rule({ id: 'a', comparisonValue: 'amazon', actionType: 'ASSIGN_CATEGORY', actionValue: 'Shopping', matchCount: 4321 }),
        { transactions: 1234, customers: 56, last30: 78 }),
      row(rule({ id: 'b', comparisonValue: 'ajio', actionType: 'ASSIGN_CATEGORY', actionValue: 'Shopping' }),
        { transactions: 4, customers: null, fewCustomers: true, last30: 1 }),
      row(rule({ id: 'c', comparisonValue: 'Netflix' })),
    ]));

    renderPage();

    const amazon = (await screen.findByText(/"amazon"/)).closest('tr')!;
    expect(within(amazon).getByText('1,234')).toBeInTheDocument();
    expect(within(amazon).getByText('56')).toBeInTheDocument();
    expect(within(amazon).getByText('78')).toBeInTheDocument();
    expect(within(amazon).getByText('4,321')).toBeInTheDocument();
    expect(within(screen.getByText(/"ajio"/).closest('tr')!).getByText('fewer than 3')).toBeInTheDocument();
    const netflix = screen.getByText(/"Netflix"/).closest('tr')!;
    expect(within(netflix).getAllByLabelText("This kind of rule doesn't record which transactions it changed.")).toHaveLength(4);
    expect(within(netflix).getByText('never')).toBeInTheDocument();
  });

  it('asks for the chosen filter and sort, and searches after a pause from the first page', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(rule())], {}, { totalElements: 25, totalPages: 2 }));
    const user = userEvent.setup();

    renderPage();
    await screen.findByText(/"Netflix"/);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })));

    await user.click(screen.getByRole('button', { name: 'Sets nothing' }));
    expect(screen.getByRole('button', { name: 'Sets nothing' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ filter: 'SETS_NOTHING', page: 0 })));

    await user.selectOptions(screen.getByLabelText('Sort by'), 'TRANSACTIONS');
    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'TRANSACTIONS' })));

    await user.type(screen.getByLabelText('Search'), ' amaz ');
    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'amaz', page: 0, filter: 'SETS_NOTHING', sort: 'TRANSACTIONS' })));
  });

  it('does not undo a page the admin moved to right after the page opened', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(rule())], {}, { totalElements: 25, totalPages: 2 }));
    const user = userEvent.setup();

    renderPage();
    await screen.findByText(/"Netflix"/);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await new Promise((r) => setTimeout(r, 400));

    expect(adminRulesApi.overview).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
  });

  it('moves to the last page when the list shrinks below the page shown', async () => {
    mockAuth(['RULE_MANAGE']);
    const netflix = rule();
    vi.mocked(adminRulesApi.overview).mockResolvedValueOnce(overviewOf([row(netflix)], {}, { totalElements: 21, totalPages: 2 }));
    const user = userEvent.setup();

    renderPage();
    await screen.findByText(/"Netflix"/);
    vi.mocked(adminRulesApi.overview).mockResolvedValueOnce(
      overviewOf([row(rule({ id: 'rule-2', comparisonValue: 'Spotify' }))], {}, { page: 1, totalElements: 21, totalPages: 2 }));
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText(/"Spotify"/);

    vi.mocked(adminRulesApi.delete).mockResolvedValue(undefined as any);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(netflix)], {}, { page: 1, totalElements: 20, totalPages: 1 }));
    await user.click(screen.getByTitle('Delete'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0 })));
  });

  it('keeps the list on screen when a refresh fails', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValueOnce(overviewOf([row(rule())]));
    vi.mocked(adminRulesApi.update).mockResolvedValue(rule({ enabled: false }));
    const user = userEvent.setup();

    renderPage();
    await screen.findByText(/"Netflix"/);
    // Switching a rule off refreshes the same list; that refresh fails.
    vi.mocked(adminRulesApi.overview).mockRejectedValue(new Error('down'));
    await user.click(screen.getByRole('button', { name: 'Enabled' }));
    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenCalledTimes(2));

    expect(screen.getByText(/"Netflix"/)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to load|Couldn/)).not.toBeInTheDocument();
  });

  it('lists the merchants that need a rule, notes ones a rule mentions, and prefills a new rule', async () => {
    mockAuth(['RULE_MANAGE', 'MERCHANT_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([], {
      categoryRuleTexts: [{ field: 'DESCRIPTION', operator: 'CONTAINS', value: 'swiggy' }],
    }));
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalogOf('Swiggy Instamart', 'Blue Tokai') as any);
    const user = userEvent.setup();

    renderPage();

    const panel = (await screen.findByRole('heading', { name: 'Needs a rule' })).closest('section')!;
    await within(panel).findByText('Blue Tokai');
    expect(adminMerchantsApi.catalog).toHaveBeenCalledWith({ filter: 'NEEDS_SORTING', sort: 'CUSTOMERS', page: 0, size: 10 });
    const swiggy = within(panel).getByText('Swiggy Instamart').closest('li')!;
    expect(within(swiggy).getByText('a rule mentions this name')).toBeInTheDocument();
    expect(within(swiggy).getByText('12 customers · 60% still to sort')).toBeInTheDocument();
    const tokai = within(panel).getByText('Blue Tokai').closest('li')!;
    expect(within(tokai).queryByText('a rule mentions this name')).not.toBeInTheDocument();

    await user.click(within(tokai).getByRole('button', { name: 'Create rule' }));
    expect(screen.getByPlaceholderText('e.g. Swiggy')).toHaveValue('Blue Tokai');
    expect(screen.getByText('New global rule')).toBeInTheDocument();
  });

  it('hides the needs-a-rule panel from an admin without MERCHANT_MANAGE', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(rule())]));

    renderPage();
    await screen.findByText(/"Netflix"/);

    expect(screen.queryByRole('heading', { name: 'Needs a rule' })).not.toBeInTheDocument();
    expect(adminMerchantsApi.catalog).not.toHaveBeenCalled();
  });

  // Audit 2026-11-10: the Enabled/Disabled switch used to fail with no message.
  it('reports a refused enable/disable', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(rule())]));
    vi.mocked(adminRulesApi.update).mockRejectedValue({ response: { data: { message: 'Rule was changed by someone else' } } });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Enabled' }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Rule was changed by someone else'));
  });

  it("shows a rule's amount range in the list", async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(rule({
      id: 'rule-2', comparisonValue: 'Sample Rent', actionType: 'ASSIGN_CATEGORY', actionValue: 'Rent', matchCount: 0,
      amountMin: 8000, amountMax: 12000,
    }))]));

    renderPage();

    await waitFor(() => expect(screen.getByText(/₹8,000 – ₹12,000/)).toBeInTheDocument());
  });

  it('shows the empty message when there are no global rules yet', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());

    renderPage();

    await waitFor(() => expect(screen.getByText('No global rules yet.')).toBeInTheDocument());
  });

  it('the test-match panel reports a match without creating or persisting a rule', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());
    vi.mocked(adminRulesApi.test).mockResolvedValue({ matches: true });
    const user = userEvent.setup();

    renderPage();

    await user.click(await screen.findByText('New rule'));
    await user.type(screen.getByPlaceholderText('e.g. Swiggy'), 'Netflix');
    await user.click(screen.getByText('Test match'));

    await waitFor(() => expect(screen.getByText('Matches', { selector: 'span' })).toBeInTheDocument());
    expect(adminRulesApi.test).toHaveBeenCalledWith(expect.objectContaining({
      field: 'DESCRIPTION', operator: 'CONTAINS', comparisonValue: 'Netflix',
    }));
    // Dry-run only -- create() must never be called by the test panel itself.
    expect(adminRulesApi.create).not.toHaveBeenCalled();
  });

  it('shows a success notification after creating a rule', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());
    vi.mocked(adminRulesApi.create).mockResolvedValue(rule({ id: 'rule-new', actionType: 'ASSIGN_CATEGORY', actionValue: 'Entertainment' }));
    const user = userEvent.setup();

    renderPage();

    await user.click(await screen.findByText('New rule'));
    await user.type(screen.getByPlaceholderText('e.g. Swiggy'), 'Netflix');
    await user.type(screen.getByPlaceholderText('e.g. Dining'), 'Entertainment');
    await user.click(screen.getByRole('button', { name: 'Create rule' }));

    await waitFor(() => expect(notifySuccess).toHaveBeenCalledWith('Rule created.'));
  });

  it('shows an error notification when creating a rule fails', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());
    vi.mocked(adminRulesApi.create).mockRejectedValue({ response: { data: { message: 'Duplicate rule.' } } });
    const user = userEvent.setup();

    renderPage();

    await user.click(await screen.findByText('New rule'));
    await user.type(screen.getByPlaceholderText('e.g. Swiggy'), 'Netflix');
    await user.type(screen.getByPlaceholderText('e.g. Dining'), 'Entertainment');
    await user.click(screen.getByRole('button', { name: 'Create rule' }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Duplicate rule.'));
  });

  it('shows clashes on both rules with who wins, filters them, and counts them in the summary', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([
      row(rule({ id: 'a', comparisonValue: 'amazon', actionType: 'ASSIGN_CATEGORY', actionValue: 'Shopping' }), {
        clashes: [{ otherRule: 'DESCRIPTION contains "amazon prime"', otherCategory: 'Entertainment', wins: true }],
      }),
      row(rule({ id: 'b', comparisonValue: 'amazon prime', actionType: 'ASSIGN_CATEGORY', actionValue: 'Entertainment' }), {
        clashes: [{ otherRule: 'DESCRIPTION contains "amazon"', otherCategory: 'Shopping', wins: false }],
      }),
    ], { summary: { on: 2, off: 0, setByRulesLast30: 0, allLast30: 0, setsNothing: 0, clashing: 2 } }));
    const user = userEvent.setup();

    renderPage();

    const first = (await screen.findByText(/"amazon"$/)).closest('tr')!;
    expect(within(first).getByText(/Clashes with DESCRIPTION contains "amazon prime" → Entertainment\. This one wins\./))
      .toBeInTheDocument();
    const second = screen.getByText(/"amazon prime"$/).closest('tr')!;
    expect(within(second).getByText(/Clashes with DESCRIPTION contains "amazon" → Shopping\. That one wins\./)).toBeInTheDocument();
    expect(screen.getByText('Clashing rules').closest('div')!.parentElement).toHaveTextContent('2');

    await user.click(screen.getByRole('button', { name: 'Clashes' }));
    await waitFor(() => expect(adminRulesApi.overview).toHaveBeenLastCalledWith(expect.objectContaining({ filter: 'CLASHES' })));
  });

  it('shows how often customers changed a rule\'s category and since when', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([
      row(rule({ comparisonValue: 'amazon', actionType: 'ASSIGN_CATEGORY', actionValue: 'Shopping' }), { overrides: 1234 }),
    ]));

    renderPage();

    const amazon = (await screen.findByText(/"amazon"/)).closest('tr')!;
    expect(within(amazon).getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText(/counted since 26 Nov 2026; earlier changes were not recorded/)).toBeInTheDocument();
  });

  it('previews a typed rule on real transactions, saying lower bounds and the floor, and clears when the text changes', async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf());
    vi.mocked(adminRulesApi.preview).mockResolvedValueOnce({
      transactions: 214, customers: 31, fewCustomers: false, toSort: 40, chosenByCustomers: 12, capped: false,
    });
    const user = userEvent.setup();

    renderPage();
    await user.click(await screen.findByText('New rule'));
    await user.type(screen.getByPlaceholderText('e.g. Swiggy'), 'Netflix');
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    expect(await screen.findByText(
      'Would have matched 214 transactions from 31 customers: 40 still to sort, 12 with a category the customer chose.'))
      .toBeInTheDocument();
    expect(adminRulesApi.preview).toHaveBeenCalledWith({ field: 'DESCRIPTION', operator: 'CONTAINS', comparisonValue: 'Netflix' });
    expect(adminRulesApi.create).not.toHaveBeenCalled();

    // A different rule text: the old answer no longer describes it.
    await user.type(screen.getByPlaceholderText('e.g. Swiggy'), ' India');
    expect(screen.queryByText(/Would have matched 214/)).not.toBeInTheDocument();

    vi.mocked(adminRulesApi.preview).mockResolvedValueOnce({
      transactions: 100000, customers: 900, fewCustomers: false, toSort: 5, chosenByCustomers: 0, capped: true,
    });
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/Would have matched at least 1,00,000 transactions from at least 900 customers/)).toBeInTheDocument();

    vi.mocked(adminRulesApi.preview).mockResolvedValueOnce({
      transactions: 3, customers: null, fewCustomers: true, toSort: 3, chosenByCustomers: 0, capped: false,
    });
    await user.type(screen.getByPlaceholderText('e.g. Swiggy'), 'x');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/Would have matched 3 transactions from fewer than 3 customers/)).toBeInTheDocument();
  });

  it("previews an existing rule with its amount range", async () => {
    mockAuth(['RULE_MANAGE']);
    vi.mocked(adminRulesApi.overview).mockResolvedValue(overviewOf([row(rule({
      comparisonValue: 'Sample Rent', actionType: 'ASSIGN_CATEGORY', actionValue: 'Rent', amountMin: 8000, amountMax: 12000,
    }))]));
    vi.mocked(adminRulesApi.preview).mockResolvedValue({
      transactions: 0, customers: 0, fewCustomers: false, toSort: 0, chosenByCustomers: 0, capped: false,
    });
    const user = userEvent.setup();

    renderPage();
    await user.click(await screen.findByTitle('Edit'));
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    await waitFor(() => expect(adminRulesApi.preview).toHaveBeenCalledWith({
      field: 'DESCRIPTION', operator: 'CONTAINS', comparisonValue: 'Sample Rent', amountMin: 8000, amountMax: 12000,
    }));
    expect(await screen.findByText('Would have matched no customer transaction.')).toBeInTheDocument();
  });
});
