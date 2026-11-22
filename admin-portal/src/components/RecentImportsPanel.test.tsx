import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RecentImportsPanel } from './RecentImportsPanel';
import { adminSystemApi } from '../api/endpoints';

// Row rendering itself (filename, user, skipped-count, empty state) is already covered by
// SystemHealth.test.tsx, which exercises this same component with no limit/viewAllTo. This file
// covers only what's new here: the `limit` truncation and the `viewAllTo` link, since Dashboard
// is the first caller to use either.
vi.mock('../api/endpoints', () => ({
  adminSystemApi: { recentImports: vi.fn() },
}));

function renderPanel(props: Parameters<typeof RecentImportsPanel>[0] = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <RecentImportsPanel {...props} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function importRow(id: string, fileName: string) {
  return {
    id, userId: `user-${id}`, userEmail: `${id}@example.com`, fileName,
    bankId: 'HDFC' as string | null, sourceFormat: 'PDF',
    transactionsImported: 5, transactionsSkipped: 0, hadSkippedRows: false,
    importedAt: new Date().toISOString(),
  };
}

describe('RecentImportsPanel', () => {
  beforeEach(() => {
    vi.mocked(adminSystemApi.recentImports).mockReset();
  });

  it('renders every row when no limit is given', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([
      importRow('1', 'a.csv'), importRow('2', 'b.csv'), importRow('3', 'c.csv'),
    ]);

    renderPanel();

    await waitFor(() => expect(screen.getByText('a.csv')).toBeInTheDocument());
    expect(screen.getByText('b.csv')).toBeInTheDocument();
    expect(screen.getByText('c.csv')).toBeInTheDocument();
  });

  it('truncates to the given limit, client-side', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([
      importRow('1', 'a.csv'), importRow('2', 'b.csv'), importRow('3', 'c.csv'),
    ]);

    renderPanel({ limit: 2 });

    await waitFor(() => expect(screen.getByText('a.csv')).toBeInTheDocument());
    expect(screen.getByText('b.csv')).toBeInTheDocument();
    expect(screen.queryByText('c.csv')).not.toBeInTheDocument();
  });

  it('shows a "View all" link only when viewAllTo is given', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([]);

    renderPanel({ viewAllTo: '/health' });
    await waitFor(() => expect(screen.getByText('No statement imports recorded yet.')).toBeInTheDocument());
    expect(screen.getByRole('link', { name: /view all/i })).toHaveAttribute('href', '/health');
  });

  it('renders no "View all" link when viewAllTo is omitted', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([]);

    renderPanel();
    await waitFor(() => expect(screen.getByText('No statement imports recorded yet.')).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: /view all/i })).not.toBeInTheDocument();
  });

  it('hideCustomer shows bank and format and never the email or file name', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([
      { ...importRow('1', 'Statement of Someone.pdf'), userEmail: 'someone.private@example.com' },
      { ...importRow('2', 'b.csv'), bankId: null, sourceFormat: 'CSV' },
    ]);

    renderPanel({ hideCustomer: true });

    await waitFor(() => expect(screen.getByText('HDFC')).toBeInTheDocument());
    expect(screen.getByText('Unknown bank')).toBeInTheDocument();
    expect(screen.queryByText('Statement of Someone.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText(/someone\.private@example\.com/)).not.toBeInTheDocument();
    expect(screen.getByText(/^PDF ·/)).toBeInTheDocument();
    expect(screen.getByText(/^CSV ·/)).toBeInTheDocument();
  });

  it("says it couldn't load, not that there are no imports, when the request fails", async () => {
    vi.mocked(adminSystemApi.recentImports).mockRejectedValue(new Error('403'));

    renderPanel();

    await waitFor(() => expect(screen.getByText("Couldn't load recent imports.")).toBeInTheDocument());
    expect(screen.queryByText('No statement imports recorded yet.')).not.toBeInTheDocument();
  });

  it('labels the link with viewAllLabel when given', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([]);

    renderPanel({ viewAllTo: '/import-health', viewAllLabel: 'Import Health' });

    await waitFor(() => expect(screen.getByRole('link', { name: /import health/i })).toHaveAttribute('href', '/import-health'));
  });

  it('asks the backend for customers only when customersOnly is set, and for everything otherwise', async () => {
    vi.mocked(adminSystemApi.recentImports).mockResolvedValue([]);

    const { unmount } = renderPanel({ customersOnly: true });
    await waitFor(() => expect(adminSystemApi.recentImports).toHaveBeenCalledWith(true));
    unmount();

    vi.mocked(adminSystemApi.recentImports).mockClear();
    renderPanel();
    await waitFor(() => expect(adminSystemApi.recentImports).toHaveBeenCalledWith(false));
  });
});
