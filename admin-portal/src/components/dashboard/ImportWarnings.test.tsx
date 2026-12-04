import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportWarnings } from './ImportWarnings';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { mockAdminAuthState } from '../../test/mockAdminAuth';
import { adminImportHealthApi, adminLayoutsApi } from '../../api/endpoints';
import { istStartOfDayIso } from '../../lib/istTime';

vi.mock('../../context/AdminAuthContext', () => ({ useAdminAuth: vi.fn() }));
vi.mock('../../api/endpoints', () => ({
  adminImportHealthApi: { failures: vi.fn() },
  adminLayoutsApi: { drifting: vi.fn(), unknownHeaders: vi.fn() },
}));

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
      <MemoryRouter><ImportWarnings /></MemoryRouter>
    </QueryClientProvider>
  );
}

const failure = (failureCode: string, count: number, bank: string | null) =>
  ({ failureCode, count, bank, lastSeen: '2026-11-22T05:00:00Z' });
const header = (name: string, layoutCount: number) =>
  ({ header: name, importCount: 3, layoutCount, fingerprints: [], firstSeen: '', lastSeen: '' });

describe('ImportWarnings', () => {
  beforeEach(() => {
    vi.mocked(adminImportHealthApi.failures).mockReset().mockResolvedValue([
      failure('IMPORT_005', 9, 'HDFC'), failure('IMPORT_011', 4, null), failure('IMPORT_013', 2, 'SBI'), failure('IMPORT_020', 1, 'ICICI'),
    ]);
    vi.mocked(adminLayoutsApi.drifting).mockReset().mockResolvedValue([{}, {}] as never);
    vi.mocked(adminLayoutsApi.unknownHeaders).mockReset().mockResolvedValue([header('Narr', 2), header('Chq', 1)] as never);
  });

  it("asks for this week's failures, from IST midnight six days ago", async () => {
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    await waitFor(() => expect(adminImportHealthApi.failures).toHaveBeenCalled());
    const since = vi.mocked(adminImportHealthApi.failures).mock.calls[0][0];
    expect(since).toBe(istStartOfDayIso(6));
  });

  it('shows the top three failure reasons with bank and count, linked to Import Health', async () => {
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText('HDFC')).toBeInTheDocument();
    expect(screen.getByText('Unknown bank')).toBeInTheDocument();
    expect(screen.getByText('SBI')).toBeInTheDocument();
    expect(screen.queryByText('ICICI')).not.toBeInTheDocument();
    expect(screen.getByText('9')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Import Health/ })).toHaveAttribute('href', '/import-health');
  });

  it('says so when no import failed this week', async () => {
    vi.mocked(adminImportHealthApi.failures).mockResolvedValue([]);
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText('No failed imports this week.')).toBeInTheDocument();
  });

  it('counts drifting layouts and headers seen in more than one layout, linked to Layout Intelligence', async () => {
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText('2 layouts drifting · 1 unknown header in several layouts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Layout Intelligence/ })).toHaveAttribute('href', '/layout-intelligence?tab=drifting');
  });

  it('links to the unknown headers tab when nothing is drifting', async () => {
    vi.mocked(adminLayoutsApi.drifting).mockResolvedValue([]);
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText('0 layouts drifting · 1 unknown header in several layouts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Layout Intelligence/ })).toHaveAttribute('href', '/layout-intelligence?tab=headers');
  });

  it('hides the changed-format line when nothing drifts', async () => {
    vi.mocked(adminLayoutsApi.drifting).mockResolvedValue([]);
    vi.mocked(adminLayoutsApi.unknownHeaders).mockResolvedValue([header('Chq', 1)] as never);
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    await screen.findByText('HDFC');
    await waitFor(() => expect(adminLayoutsApi.unknownHeaders).toHaveBeenCalled());
    expect(screen.queryByText(/drifting/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Layout Intelligence/ })).not.toBeInTheDocument();
  });

  it('renders and asks nothing without diagnostics', () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    const { container } = renderPanel();

    expect(container).toBeEmptyDOMElement();
    expect(adminImportHealthApi.failures).not.toHaveBeenCalled();
    expect(adminLayoutsApi.drifting).not.toHaveBeenCalled();
  });

  it('says what could not load', async () => {
    vi.mocked(adminImportHealthApi.failures).mockRejectedValue(new Error('500'));
    vi.mocked(adminLayoutsApi.drifting).mockRejectedValue(new Error('500'));
    mockAuth(['PLATFORM_DIAGNOSTICS_VIEW']);
    renderPanel();

    expect(await screen.findByText("Couldn't load import failure reasons.")).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load layout changes.")).toBeInTheDocument();
  });
});
