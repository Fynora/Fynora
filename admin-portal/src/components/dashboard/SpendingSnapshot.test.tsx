import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SpendingSnapshot } from './SpendingSnapshot';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { mockAdminAuthState } from '../../test/mockAdminAuth';
import { adminPlatformAnalyticsApi } from '../../api/endpoints';
import { periodChoices } from '../../lib/platformPeriod';
import type { PlatformAnalyticsDto, PlatformSpendRowDto } from '../../types';

vi.mock('../../context/AdminAuthContext', () => ({ useAdminAuth: vi.fn() }));
vi.mock('../../api/endpoints', () => ({ adminPlatformAnalyticsApi: { get: vi.fn() } }));

function mockAuth(permissions: string[]) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    hasPermission: (p: string) => permissions.includes(p),
    permissions,
  }));
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SpendingSnapshot /></MemoryRouter>
    </QueryClientProvider>
  );
}

const row = (name: string, customers: number): PlatformSpendRowDto =>
  ({ name, customers, totalSpend: 1000, medianSpendPerCustomer: 100, transactionCount: 10, previousMedianSpendPerCustomer: null });

function analytics(categories: PlatformSpendRowDto[], merchants: PlatformSpendRowDto[]): PlatformAnalyticsDto {
  return {
    from: '2026-10', to: '2026-10', previousFrom: null, previousTo: null, minCustomers: 3,
    summary: { customersWithSpend: 40, totalSpend: null } as never, previousSummary: null,
    topCategories: categories, topMerchants: merchants,
  };
}

describe('SpendingSnapshot', () => {
  beforeEach(() => {
    vi.mocked(adminPlatformAnalyticsApi.get).mockReset().mockResolvedValue(analytics(
      ['Food', 'Travel', 'Bills', 'Shopping', 'Fuel', 'Rent'].map((n, i) => row(n, 60 - i)),
      ['Swiggy', 'Uber', 'Amazon', 'Zomato', 'Airtel', 'Jio'].map((n, i) => row(n, 30 - i)),
    ));
  });

  it('asks for the last full month and names it', async () => {
    mockAuth(['PLATFORM_ANALYTICS_VIEW']);
    renderPanel();

    const lastMonth = periodChoices(new Date())[0];
    expect(await screen.findByText(lastMonth.label)).toBeInTheDocument();
    expect(adminPlatformAnalyticsApi.get).toHaveBeenCalledWith(lastMonth.period);
  });

  it('shows the top five categories and merchants by name with how many customers, no money', async () => {
    mockAuth(['PLATFORM_ANALYTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText('Food')).toBeInTheDocument();
    expect(screen.getByText('Fuel')).toBeInTheDocument();
    expect(screen.queryByText('Rent')).not.toBeInTheDocument();
    expect(screen.getByText('Swiggy')).toBeInTheDocument();
    expect(screen.queryByText('Jio')).not.toBeInTheDocument();
    expect(screen.getByText('60 customers')).toBeInTheDocument();
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Platform Analytics/ })).toHaveAttribute('href', '/analytics');
    expect(screen.queryByRole('link', { name: /Merchant Intelligence/ })).not.toBeInTheDocument();
  });

  it('links Merchant Intelligence only for an admin who can open it', async () => {
    mockAuth(['PLATFORM_ANALYTICS_VIEW', 'MERCHANT_MANAGE']);
    renderPanel();

    expect(await screen.findByRole('link', { name: /Merchant Intelligence/ })).toHaveAttribute('href', '/merchants');
  });

  it('says so when too few customers spent last month', async () => {
    vi.mocked(adminPlatformAnalyticsApi.get).mockResolvedValue(analytics([], []));
    mockAuth(['PLATFORM_ANALYTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText('Not enough customers spent last month to show.')).toBeInTheDocument();
  });

  it('says so when spending cannot load', async () => {
    vi.mocked(adminPlatformAnalyticsApi.get).mockRejectedValue(new Error('down'));
    mockAuth(['PLATFORM_ANALYTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText("Couldn't load spending.")).toBeInTheDocument();
  });

  it('shows nothing and asks nothing without the analytics view', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    const { container } = renderPanel();

    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(adminPlatformAnalyticsApi.get).not.toHaveBeenCalled();
  });
});
