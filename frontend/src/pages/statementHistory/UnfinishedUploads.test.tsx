import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { importJobsApi, statementImportsApi, type ImportJobProgress } from '../../api/endpoints';
import { ThemeProvider } from '../../context/ThemeContext';
import { aGroup, aStatement } from '../../test/statementData';
import StatementHistory from '../StatementHistory';

// Drawn inside the whole page: when the list is asked for again, and that a broken one never
// blocks the statements, belong to the page.
vi.mock('../../api/endpoints', () => ({
  statementImportsApi: { listGroupedByAccount: vi.fn(), transactions: vi.fn().mockResolvedValue([]) },
  accountsApi: { coverage: vi.fn().mockRejectedValue(new Error('not needed here')) },
  categoriesApi: { list: vi.fn().mockResolvedValue([]) },
  entitlementsApi: { mine: vi.fn().mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: {} }) },
  importJobsApi: { recent: vi.fn(), dismiss: vi.fn() },
  statementRefreshApi: { overview: vi.fn().mockResolvedValue({ enabled: false, savePasswordAvailable: false, updatable: [], needsPassword: [] }) },
}));

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

function renderPage(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <ThemeProvider><QueryClientProvider client={queryClient}>
      <MemoryRouter><StatementHistory /></MemoryRouter>
    </QueryClientProvider></ThemeProvider>
  );
}

describe('unfinished uploads', () => {
  beforeEach(() => {
    navigate.mockReset();
    vi.mocked(statementImportsApi.listGroupedByAccount).mockReset().mockResolvedValue([aGroup('acct-1', 'HDFC Savings', [aStatement('stmt-1', null, null)])]);
  });

  // The section is closed by default. Only the tests that need a job row on screen have to open it first.
  async function openRecentImports(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: /upload/i }));
  }

  function aJob(overrides: Partial<ImportJobProgress> = {}): ImportJobProgress {
    return {
      jobId: 'job-1',
      fileName: 'still-going.csv',
      status: 'PARSING',
      userStatus: 'PROCESSING',
      rowsTotal: null,
      rowsProcessed: 0,
      createdAt: '2026-08-13T09:00:00Z',
      startedAt: '2026-08-13T09:00:01Z',
      finishedAt: null,
      importSessionId: null,
      error: null,
      correlationId: null,
      ...overrides,
    };
  }

  it('lists a job the worker is still holding, once opened', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([aJob()]);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("1 upload isn't finished.")).toBeInTheDocument();
    expect(screen.queryByText('still-going.csv')).not.toBeInTheDocument();

    await openRecentImports(user);
    expect(await screen.findByText('still-going.csv')).toBeInTheDocument();
  });

  it('says why a failed job failed, on the row itself', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([aJob({
      fileName: 'rejected.pdf',
      status: 'FAILED',
      userStatus: 'ACTION_REQUIRED',
      error: 'We checked this statement and could not read it accurately enough to import it. Nothing was added to your accounts.',
    })]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    expect(await screen.findByText('rejected.pdf')).toBeInTheDocument();
    expect(screen.getByText("Couldn't finish")).toBeInTheDocument();
    expect(screen.getByTestId('recent-import-failure-reason').textContent)
      .toContain('could not read it accurately enough to import it');
  });

  it('never leaves a failed row without a reason, even when the server sends none', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([aJob({ status: 'FAILED', userStatus: 'FAILED', error: null })]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    expect((await screen.findByTestId('recent-import-failure-reason')).textContent)
      .toBe("Fynora couldn't complete this import. Please try again.");
  });

  /** Gate 1: a completed import whose review expired unconfirmed used to vanish from every list. */
  it('lists an expired review with its reason and lets it be dismissed, but not an open or imported one', async () => {
    const completed = { status: 'COMPLETED' as const, userStatus: 'COMPLETED' as const, importSessionId: 'session-1', rowsTotal: 3 };
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([
      aJob({ jobId: 'job-expired', fileName: 'expired.csv', ...completed, reviewState: 'EXPIRED' }),
      aJob({ jobId: 'job-open', fileName: 'open.csv', ...completed, reviewState: 'OPEN' }),
      aJob({ jobId: 'job-imported', fileName: 'imported.csv', ...completed, reviewState: 'IMPORTED' }),
    ]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    expect(await screen.findByText('expired.csv')).toBeInTheDocument();
    expect(screen.getByText('Not imported')).toBeInTheDocument();
    expect(screen.getByTestId('recent-import-failure-reason').textContent).toContain('nothing was imported');
    expect(screen.getByRole('button', { name: 'Dismiss expired.csv' })).toBeInTheDocument();
    expect(screen.queryByText('open.csv')).not.toBeInTheDocument();
    expect(screen.queryByText('imported.csv')).not.toBeInTheDocument();
  });

  it('adds no reason line to a job that has not failed', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([aJob()]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    await screen.findByText('still-going.csv');
    expect(screen.queryByTestId('recent-import-failure-reason')).not.toBeInTheDocument();
  });

  // A failure stays listed until newer uploads push it out -- including after the statement was
  // uploaded again and imported -- so once read, the user can clear it.
  it('dismisses a failed import from the list', async () => {
    const failed = aJob({ jobId: 'job-failed', fileName: 'rejected.pdf', status: 'FAILED', userStatus: 'ACTION_REQUIRED' });
    const running = aJob({ jobId: 'job-running', fileName: 'still-going.csv' });
    vi.mocked(importJobsApi.recent).mockReset()
      .mockResolvedValueOnce([failed, running])
      .mockResolvedValue([running]);
    vi.mocked(importJobsApi.dismiss).mockReset().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    await user.click(await screen.findByRole('button', { name: 'Dismiss rejected.pdf' }));

    expect(importJobsApi.dismiss).toHaveBeenCalledWith('job-failed');
    await waitFor(() => expect(screen.queryByText('rejected.pdf')).not.toBeInTheDocument());
    expect(screen.getByText('still-going.csv')).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers no dismiss on an import that is not over', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([
      aJob({ jobId: 'job-running', fileName: 'still-going.csv' }),
      aJob({ jobId: 'job-held', fileName: 'held.pdf', status: 'HELD_FOR_TRUST_REVIEW', userStatus: 'HELD_FOR_REVIEW' }),
    ]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    await screen.findByText('held.pdf');
    expect(screen.queryByRole('button', { name: /^Dismiss/ })).not.toBeInTheDocument();
  });

  it('offers dismiss on a cancelled import', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([
      aJob({ jobId: 'job-cancelled', fileName: 'cancelled.csv', status: 'CANCELLED', userStatus: 'CANCELLED' }),
    ]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    expect(await screen.findByRole('button', { name: 'Dismiss cancelled.csv' })).toBeInTheDocument();
  });

  it('keeps the row and says so when dismissing fails', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([
      aJob({ jobId: 'job-failed', fileName: 'rejected.pdf', status: 'FAILED', userStatus: 'FAILED' }),
    ]);
    vi.mocked(importJobsApi.dismiss).mockReset().mockRejectedValue(new Error('network error'));
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    await user.click(await screen.findByRole('button', { name: 'Dismiss rejected.pdf' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't dismiss rejected.pdf");
    expect(screen.getByText('rejected.pdf')).toBeInTheDocument();
  });

  it('excludes a completed job -- it is already surfaced by "Continue previous import" instead', async () => {
    // A COMPLETED async job already has a real staged ImportSession, created through the same code
    // path the synchronous upload endpoints use, and Import.tsx's own unfinished-sessions list
    // already shows it. Listing it here too would show the same staged review twice, in two
    // different shapes.
    vi.mocked(importJobsApi.recent).mockReset()
      .mockResolvedValue([aJob({ jobId: 'job-done', fileName: 'done.csv', status: 'COMPLETED', importSessionId: 'session-1' })]);
    renderPage();

    await screen.findByRole('heading', { name: 'HDFC Savings' });
    expect(screen.queryByText(/finished\.$/)).not.toBeInTheDocument();
    expect(screen.queryByText('done.csv')).not.toBeInTheDocument();
  });

  it('renders no section at all when there is nothing in progress', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([]);
    renderPage();

    await screen.findByRole('heading', { name: 'HDFC Savings' });
    expect(screen.queryByText(/finished\.$/)).not.toBeInTheDocument();
  });

  it('navigates to the detail page for the job that was clicked', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([
      aJob({ jobId: 'job-abc', fileName: 'still-going.csv' }),
    ]);
    const user = userEvent.setup();
    renderPage();

    await openRecentImports(user);
    await user.click(await screen.findByText('still-going.csv'));

    expect(navigate).toHaveBeenCalledWith('/app/imports/job-abc');
  });

  it('fails closed: a broken recent-jobs query never blanks or blocks the rest of the page', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockRejectedValue(new Error('network error'));
    renderPage();

    expect(await screen.findByRole('button', { name: /^stmt-1\.pdf/ })).toBeInTheDocument();
    expect(screen.queryByText(/finished\.$/)).not.toBeInTheDocument();
  });

  it('starts collapsed, then expands and re-collapses the in-progress list on click', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([aJob()]);
    const user = userEvent.setup();
    renderPage();

    const toggle = await screen.findByRole('button', { name: /upload/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('still-going.csv')).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('still-going.csv')).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('still-going.csv')).not.toBeInTheDocument();
  });

  /**
   * Bug fix, caught by review: this query has no staleTime override of its own before this fix,
   * so it inherits the app's real global default (App.tsx: 30s, refetchOnWindowFocus off) -- a
   * job that finished or failed while the user was on a different page kept showing its
   * last-fetched in-flight status even after navigating back, for up to 30 seconds. Uses a
   * QueryClient configured with that SAME 30s default (renderPage()'s own test client doesn't set
   * one, so it's already effectively zero and wouldn't catch this) to prove the override on this
   * specific query actually beats it, not just that a from-scratch fetch happens to look fresh.
   */
  it('shows a job that just changed status even when revisited well inside the app-wide 30s staleTime', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } },
    });
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValueOnce([aJob({ status: 'PARSING' })]);

    const { unmount } = render(
      <ThemeProvider><QueryClientProvider client={queryClient}>
        <MemoryRouter><StatementHistory /></MemoryRouter>
      </QueryClientProvider></ThemeProvider>
    );
    // Confirms the first render actually mounted (and its query resolved) before unmounting --
    // doesn't need the (collapsed-by-default) panel opened, since the header renders regardless.
    await screen.findByText("1 upload isn't finished.");
    unmount();

    // The job settled while the user was away; the SAME client (same 30s-stale cache) is reused
    // for the revisit, exactly like navigating back within the app rather than a fresh page load.
    vi.mocked(importJobsApi.recent).mockResolvedValueOnce([aJob({ status: 'FAILED' })]);
    render(
      <ThemeProvider><QueryClientProvider client={queryClient}>
        <MemoryRouter><StatementHistory /></MemoryRouter>
      </QueryClientProvider></ThemeProvider>
    );

    await waitFor(() => expect(importJobsApi.recent).toHaveBeenCalledTimes(2));
  });

  it('counts what waits', async () => {
    vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([aJob(), aJob({ jobId: 'job-2', fileName: 'b.pdf' })]);
    renderPage();
    expect(await screen.findByText("2 uploads aren't finished.")).toBeInTheDocument();
  });
});
