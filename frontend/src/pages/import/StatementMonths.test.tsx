import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, type AccountCoverage } from '../../api/endpoints';
import type { Account } from '../../types';
import { StatementMonths } from './StatementMonths';

vi.mock('../../api/endpoints', async (actual) => ({
  ...(await actual<typeof import('../../api/endpoints')>()), accountsApi: { coverage: vi.fn() },
}));
const coverage = vi.mocked(accountsApi.coverage);

const bank = {
  id: 'HDFC', officialName: 'HDFC Bank', shortName: 'HDFC', colorHex: '#1d4f91', initials: 'HD',
  logoPath: '', category: null, websiteUrl: null, ifscPrefix: null, supportedAccountTypes: [],
};
const account = (id: string, over: Partial<Account> = {}) => ({
  id, name: `Account ${id}`, accountType: 'SAVINGS', balance: 0, bank, statementsCount: 2, transactionsCount: 1,
  primarySource: 'MANUAL', aaSyncStale: false, status: 'ACTIVE', accountNumberMasked: 'XXXXXX4821', ...over,
}) as Account;
const answer = (...periods: [string, string][]) => ({
  segments: periods.map(([periodStart, periodEnd]) => ({ statementImportId: 's', periodStart, periodEnd, classification: 'STANDARD', approximate: false })),
  gaps: [], overlaps: [],
}) as unknown as AccountCoverage;

function draw(accounts: Account[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><StatementMonths accounts={accounts} today="2026-12-27" /></QueryClientProvider>);
}

beforeEach(() => { coverage.mockResolvedValue(answer(['2026-09-01', '2026-09-30'], ['2026-11-01', '2026-11-15'])); });
afterEach(() => { vi.clearAllMocks(); });

describe('StatementMonths', () => {
  it('shows nothing when no account is filled from statements', () => {
    const { container } = draw([account('a', { statementsCount: 0 }), account('b', { primarySource: 'ACCOUNT_AGGREGATOR' })]);
    expect(container).toBeEmptyDOMElement();
    expect(coverage).not.toHaveBeenCalled();
  });

  it('says each month and its state in words, and one line under them', async () => {
    draw([account('a')]);
    const row = await screen.findByRole('listitem', { name: 'Account a' });
    await within(row).findByText('October not added');
    expect(within(row).getByText('September added')).toBeInTheDocument();
    expect(within(row).getByText('November partly added')).toBeInTheDocument();
    expect(within(row).getByText('December next to add')).toBeInTheDocument();
    expect(within(row).getByText("October's statement is missing. Added up to 15 November.")).toBeInTheDocument();
    expect(within(row).getByText('••••4821')).toBeInTheDocument();
  });

  it('shows four accounts, then all of them', async () => {
    const user = userEvent.setup();
    draw(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => account(id)));
    expect(screen.getAllByRole('listitem', { name: /^Account/ })).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Show all 6' }));
    expect(screen.getAllByRole('listitem', { name: /^Account/ })).toHaveLength(6);
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('writes the year on the first month and on each January when the months are not all this year', async () => {
    coverage.mockResolvedValue(answer(['2025-11-01', '2026-01-31']));
    draw([account('a')]);
    expect(await screen.findByText("Nov '25")).toBeInTheDocument();
    expect(screen.getByText('Dec')).toBeInTheDocument();
    expect(screen.getByText("Jan '26")).toBeInTheDocument();
  });

  it('waits with a skeleton, and never calls a month missing when the months cannot be loaded', async () => {
    let fail: (e: Error) => void = () => {};
    coverage.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    draw([account('a')]);
    expect(screen.getByRole('status')).toHaveTextContent('Loading months');
    fail(new Error('offline'));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(screen.getByRole('listitem', { name: 'Account a' })).toBeInTheDocument();
    expect(screen.queryByText(/missing|not added|Added up to/)).not.toBeInTheDocument();
  });
});
