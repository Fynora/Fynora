import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MerchantIntelligence from './MerchantIntelligence';
import { useAdminAuth } from '../context/AdminAuthContext';
import { mockAdminAuthState } from '../test/mockAdminAuth';
import { adminMerchantsApi } from '../api/endpoints';
import type { MerchantCatalogDto, MerchantCatalogRowDto } from '../types';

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
  adminMerchantsApi: { catalog: vi.fn(), gmailParserStats: vi.fn() },
}));

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function merchantRow(over: Partial<MerchantCatalogRowDto> = {}): MerchantCatalogRowDto {
  return { name: 'Swiggy', customers: 38, purchases: 1204, toSortPurchases: 24, lastSeen: isoDay(new Date()), spellings: 1, starter: true, ...over };
}

function catalog(over: Partial<MerchantCatalogDto> = {}, rows: MerchantCatalogRowDto[] = [], totalElements = rows.length): MerchantCatalogDto {
  return {
    summary: { namesInUse: 412, newThisMonth: 57, unconfirmedInUse: 23, merchantsInUse: 100, starterUnused: 9, starterTotal: 34 },
    rows: { content: rows, page: 0, size: 25, totalElements, totalPages: Math.ceil(totalElements / 25) },
    minCustomers: 3,
    hiddenNames: 1930,
    needsSortingPct: 20,
    ...over,
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MerchantIntelligence />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('MerchantIntelligence', () => {
  beforeEach(() => {
    vi.mocked(useAdminAuth).mockReset();
    vi.mocked(adminMerchantsApi.catalog).mockReset().mockResolvedValue(catalog());
    vi.mocked(adminMerchantsApi.gmailParserStats).mockReset().mockResolvedValue([]);
  });

  function grantMerchantManage() {
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
      hasPermission: (p: string) => p === 'MERCHANT_MANAGE',
      permissions: ['MERCHANT_MANAGE'],
      fullName: 'Support Admin',
      logout: vi.fn(),
    }));
  }

  it('shows an access-denied message when the account lacks MERCHANT_MANAGE', () => {
    vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
      hasPermission: () => false,
      // Bug fix: AdminLayout always renders Sidebar regardless of this page's own permission
      // gate, and Sidebar destructures `permissions` off this same hook and calls
      // permissions.includes(...) while building its nav -- a mock that only stubs
      // hasPermission (as this one used to) leaves `permissions` undefined and throws
      // "Cannot read properties of undefined (reading 'includes')" before any assertion runs.
      permissions: [],
      fullName: 'Support Admin',
      logout: vi.fn(),
    }));

    renderPage();

    expect(screen.getByText("You don't have access to this section")).toBeInTheDocument();
  });

  it('asks for the first page of merchants in use, most customers first', async () => {
    grantMerchantManage();
    renderPage();

    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenCalledWith(
      { filter: 'IN_USE', sort: 'CUSTOMERS', q: undefined, page: 0, size: 25 }));
  });

  it('shows the summary, with unconfirmed guesses as a share and a link to review them', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog());
    renderPage();

    await screen.findByText('412');
    expect(screen.getByText('57')).toBeInTheDocument();
    expect(screen.getByText('23%')).toBeInTheDocument();
    expect(screen.getByText('9 of 34')).toBeInTheDocument();
    expect(screen.getByText(/\(23 of 100\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'review them' })).toHaveAttribute('href', '/merchant-review');
    expect(screen.getByText(/1,930 names bought from by fewer than 3 customers are not listed/)).toBeInTheDocument();
  });

  it('lists each merchant with customers, purchases, the share still to sort, last seen and its tags', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog({}, [
      merchantRow(),
      merchantRow({ name: 'Jio Recharge', customers: 21, purchases: 88, toSortPurchases: 56, starter: false, lastSeen: '2025-03-04' }),
      merchantRow({ name: 'Swiggy Instamart', customers: 14, purchases: 200, toSortPurchases: 40, starter: false, spellings: 3 }),
    ]));
    renderPage();

    const swiggy = (await screen.findByText('Swiggy')).closest('tr') as HTMLTableRowElement;
    // 24 of 1,204 is 1.99%: shown rounded down, so a share never reads higher than it is.
    expect(within(swiggy).getAllByRole('cell').slice(1).map((c) => c.textContent)).toEqual(['38', '1,204', '1%', 'today']);
    expect(within(swiggy).getByText('starter')).toBeInTheDocument();
    expect(within(swiggy).queryByText('needs a rule')).not.toBeInTheDocument();

    const jio = screen.getByText('Jio Recharge').closest('tr') as HTMLTableRowElement;
    expect(within(jio).getByText('needs a rule')).toBeInTheDocument();
    expect(within(jio).getByText('63%')).toBeInTheDocument(); // 56 of 88 is 63.6%
    expect(within(jio).getByText('4 Mar 2025')).toBeInTheDocument();

    // Exactly 20% still to sort is on the line, as the server's Needs sorting filter counts it.
    const instamart = screen.getByText('Swiggy Instamart').closest('tr') as HTMLTableRowElement;
    expect(within(instamart).getByText('3 spellings')).toBeInTheDocument();
    expect(within(instamart).getByText('needs a rule')).toBeInTheDocument();
  });

  it('asks again from the first page when the filter or sort changes', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog({}, [merchantRow()], 30));
    renderPage();
    await screen.findByText('Swiggy');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })));

    fireEvent.click(screen.getByRole('button', { name: 'Needs sorting' }));
    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(
      { filter: 'NEEDS_SORTING', sort: 'CUSTOMERS', q: undefined, page: 0, size: 25 }));
    expect(screen.getByRole('button', { name: 'Needs sorting' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'LAST_SEEN' } });
    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(
      { filter: 'NEEDS_SORTING', sort: 'LAST_SEEN', q: undefined, page: 0, size: 25 }));
  });

  it('searches after a pause in typing, from the first page', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog({}, [merchantRow()], 30));
    renderPage();
    await screen.findByText('Swiggy');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })));

    fireEvent.change(screen.getByLabelText('Search'), { target: { value: '  swig ' } });

    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(
      { filter: 'IN_USE', sort: 'CUSTOMERS', q: 'swig', page: 0, size: 25 }));
  });

  it('hides the pager on a single page and says what an empty list means', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog({ hiddenNames: 0 }));
    renderPage();

    await screen.findByText('No merchant has purchases from 3 or more customers here yet.');
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
    expect(screen.queryByText(/are not listed/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Starter, never used' }));
    await screen.findByText('Every starter merchant has a purchase.');
  });

  it('says one hidden name in the singular', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog({ hiddenNames: 1 }));
    renderPage();

    expect(await screen.findByText(/1 name bought from by fewer than 3 customers is not listed/)).toBeInTheDocument();
  });

  it('hides the sort menu on the starter list, which is always A to Z', async () => {
    grantMerchantManage();
    renderPage();
    await screen.findByLabelText('Sort by');

    fireEvent.click(screen.getByRole('button', { name: 'Starter, never used' }));

    await waitFor(() => expect(screen.queryByLabelText('Sort by')).not.toBeInTheDocument());
  });

  it('does not send the admin back to the first page when the page opens', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValue(catalog({}, [merchantRow()], 30));
    renderPage();
    await screen.findByText('Swiggy');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await new Promise((r) => setTimeout(r, 500));

    expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
  });

  it('moves a page past the end of a list that shrank to its last page', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog)
      .mockResolvedValueOnce(catalog({}, [merchantRow()], 30))
      .mockResolvedValueOnce(catalog({}, [], 20))
      .mockResolvedValue(catalog({}, [merchantRow({ name: 'Back on page one' })], 20));
    renderPage();
    await screen.findByText('Swiggy');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    await screen.findByText('Back on page one');
    expect(adminMerchantsApi.catalog).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0 }));
  });

  it('keeps the list on screen when a later refresh fails', async () => {
    grantMerchantManage();
    vi.mocked(adminMerchantsApi.catalog).mockResolvedValueOnce(catalog({}, [merchantRow()], 30)).mockRejectedValue(new Error('offline'));
    renderPage();
    await screen.findByText('Swiggy');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    await waitFor(() => expect(adminMerchantsApi.catalog).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Swiggy')).toBeInTheDocument();
  });

  describe('Gmail parser health', () => {
    it('renders a row with success rate and every outcome count', async () => {
      grantMerchantManage();
      vi.mocked(adminMerchantsApi.gmailParserStats).mockResolvedValue([
        {
          domain: 'amazon.in', merchant: 'Amazon', parsed: 8, parseFailed: 2,
          skippedNotReceipt: 1, noParserYet: 0, successRate: 0.8,
          lastSeen: '2026-08-14T10:00:00Z',
        },
      ]);

      renderPage();

      await waitFor(() => expect(screen.getByText('Amazon')).toBeInTheDocument());
      expect(screen.getByText('amazon.in')).toBeInTheDocument();
      expect(screen.getByText('80%')).toBeInTheDocument();
      expect(screen.getByText('8')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
    });

    it('shows "No parser yet" instead of 0% for a domain with only coverage-gap traffic', async () => {
      grantMerchantManage();
      vi.mocked(adminMerchantsApi.gmailParserStats).mockResolvedValue([
        {
          domain: 'newmerchant.example', merchant: 'New Merchant', parsed: 0,
          parseFailed: 0, skippedNotReceipt: 0, noParserYet: 6, successRate: null,
          lastSeen: '2026-08-14T10:00:00Z',
        },
      ]);

      renderPage();

      await waitFor(() => expect(screen.getByText('New Merchant')).toBeInTheDocument());
      expect(screen.getByText('No parser yet')).toBeInTheDocument();
      expect(screen.queryByText('0%')).not.toBeInTheDocument();
    });

    it('shows the empty message when nothing has been processed in the window', async () => {
      grantMerchantManage();

      renderPage();

      await waitFor(() => expect(
        screen.getByText(/No Gmail receipts processed in the last \d+ days\./)
      ).toBeInTheDocument());
    });
  });
});
