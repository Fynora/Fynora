import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TeamAndVoice } from './TeamAndVoice';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { mockAdminAuthState } from '../../test/mockAdminAuth';
import { adminAuditApi, adminFeedbackApi } from '../../api/endpoints';
import { istStartOfDayIso } from '../../lib/istTime';
import type { RecentAdminAction } from '../../types';

vi.mock('../../context/AdminAuthContext', () => ({ useAdminAuth: vi.fn() }));
vi.mock('../../api/endpoints', () => ({
  adminFeedbackApi: { breakdown: vi.fn() },
  adminAuditApi: { recentStaffActions: vi.fn() },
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
      <MemoryRouter><TeamAndVoice /></MemoryRouter>
    </QueryClientProvider>
  );
}

const action = (n: number, actorName: string, act: string): RecentAdminAction =>
  ({ id: `a${n}`, actorName, action: act, entityType: 'User', at: '2026-11-22T05:00:00Z', count: 1 });

describe('TeamAndVoice', () => {
  beforeEach(() => {
    vi.mocked(adminFeedbackApi.breakdown).mockReset().mockResolvedValue({
      total: 6,
      byType: [{ label: 'GENERAL', total: 2 }, { label: 'BUG', total: 3 }, { label: 'FEATURE_REQUEST', total: 1 }, { label: 'IMPROVEMENT', total: 0 }],
      byContext: [], bySource: [],
    });
    vi.mocked(adminAuditApi.recentStaffActions).mockReset().mockResolvedValue([
      action(1, 'Ops Admin', 'USER_INTERNAL_ACCOUNT_SET'), action(2, 'Support Lead', 'BANK_UPDATED'),
    ]);
  });

  it("counts this week's feedback by type in a fixed order, from IST midnight six days ago", async () => {
    mockAuth(['SUPPORT_MANAGE']);
    renderPanel();

    expect(await screen.findByText('Bug 3 · Feature request 1 · General 2')).toBeInTheDocument();
    expect(adminFeedbackApi.breakdown).toHaveBeenCalledWith(istStartOfDayIso(6));
    expect(screen.getByRole('link', { name: /Feedback/ })).toHaveAttribute('href', '/feedback');
    expect(adminAuditApi.recentStaffActions).not.toHaveBeenCalled();
  });

  it('says so when no feedback came this week', async () => {
    vi.mocked(adminFeedbackApi.breakdown).mockResolvedValue({ total: 0, byType: [], byContext: [], bySource: [] });
    mockAuth(['SUPPORT_MANAGE']);
    renderPanel();

    expect(await screen.findByText('No feedback this week.')).toBeInTheDocument();
  });

  it('lists recent admin actions with the staff name and the action in words', async () => {
    mockAuth(['AUDIT_VIEW']);
    renderPanel();

    expect(await screen.findByText('Ops Admin')).toBeInTheDocument();
    expect(screen.getByText('User internal account set')).toBeInTheDocument();
    expect(screen.getByText('Bank updated')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Audit Log/ })).toHaveAttribute('href', '/audit');
    expect(adminFeedbackApi.breakdown).not.toHaveBeenCalled();
  });

  it('shows how many times in a row an action was repeated', async () => {
    vi.mocked(adminAuditApi.recentStaffActions).mockResolvedValue([
      { ...action(1, 'Ops Admin', 'USER_INTERNAL_ACCOUNT_SET'), count: 8 }, action(2, 'Support Lead', 'BANK_UPDATED'),
    ]);
    mockAuth(['AUDIT_VIEW']);
    renderPanel();

    expect(await screen.findByText('×8')).toBeInTheDocument();
    expect(screen.getAllByText(/^×/)).toHaveLength(1);
  });

  it('shows at most eight actions', async () => {
    vi.mocked(adminAuditApi.recentStaffActions).mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => action(i, `Admin ${i}`, 'BANK_UPDATED')));
    mockAuth(['AUDIT_VIEW']);
    renderPanel();

    expect(await screen.findByText('Admin 7')).toBeInTheDocument();
    expect(screen.queryByText('Admin 8')).not.toBeInTheDocument();
  });

  it('says so when no admin has acted yet, and when either source fails', async () => {
    vi.mocked(adminAuditApi.recentStaffActions).mockResolvedValue([]);
    vi.mocked(adminFeedbackApi.breakdown).mockRejectedValue(new Error('down'));
    mockAuth(['AUDIT_VIEW', 'SUPPORT_MANAGE']);
    renderPanel();

    expect(await screen.findByText('No admin actions yet.')).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load feedback.")).toBeInTheDocument();
  });

  it('names the action source that failed', async () => {
    vi.mocked(adminAuditApi.recentStaffActions).mockRejectedValue(new Error('down'));
    mockAuth(['AUDIT_VIEW']);
    renderPanel();

    expect(await screen.findByText("Couldn't load admin actions.")).toBeInTheDocument();
  });

  it('shows nothing without either permission', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    const { container } = renderPanel();

    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(adminFeedbackApi.breakdown).not.toHaveBeenCalled();
    expect(adminAuditApi.recentStaffActions).not.toHaveBeenCalled();
  });
});
