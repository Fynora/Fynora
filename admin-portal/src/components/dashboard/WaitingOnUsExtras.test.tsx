import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OnYouLine, WorkQueuesStrip, useWaitingRowExtras } from './WaitingOnUsExtras';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { mockAdminAuthState } from '../../test/mockAdminAuth';
import {
  adminDecisionQueueApi, adminHeldImportApi, adminImportHealthApi, adminLayoutRegistryApi,
  adminLearningQueueApi, adminMerchantReviewApi, adminStuckCustomerApi, adminSubscriptionsApi, adminSupportTicketApi,
} from '../../api/endpoints';

vi.mock('../../context/AdminAuthContext', () => ({ useAdminAuth: vi.fn() }));
vi.mock('../../api/endpoints', () => ({
  adminSupportTicketApi: { list: vi.fn() },
  adminSubscriptionsApi: { health: vi.fn() },
  adminDecisionQueueApi: { list: vi.fn() },
  adminMerchantReviewApi: { count: vi.fn() },
  adminLearningQueueApi: { summary: vi.fn() },
  adminLayoutRegistryApi: { reviewQueue: vi.fn() },
  adminHeldImportApi: { summary: vi.fn() },
  adminImportHealthApi: { refresh: vi.fn() },
  adminStuckCustomerApi: { list: vi.fn() },
}));

function mockAuth(permissions: string[]) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    hasPermission: (p: string) => permissions.includes(p),
    permissions,
  }));
}

function wrap(ui: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

const paged = (totalElements: number) => ({ content: [], page: 0, size: 1, totalElements, totalPages: 1 });

function ExtrasProbe() {
  const { extras, failures } = useWaitingRowExtras();
  return <p>{`tickets=${extras.openTickets ?? '-'} payments=${extras.paymentsFailing ?? '-'} stuck=${extras.stuckCustomers ?? '-'}${extras.stuckCustomersMore ? '+' : ''} failures=${failures.join('|')}`}</p>;
}

describe('useWaitingRowExtras', () => {
  beforeEach(() => {
    vi.mocked(adminSupportTicketApi.list).mockReset().mockResolvedValue(paged(2) as never);
    vi.mocked(adminSubscriptionsApi.health).mockReset().mockResolvedValue({
      activeCount: 9, pastDueCount: 2, paymentFailedCount: 1, cancelledCount: 0, pendingOrderCount: 0, pausedCount: 0,
    });
    vi.mocked(adminStuckCustomerApi.list).mockReset().mockResolvedValue([{ id: 'a' }, { id: 'b' }] as never);
  });

  it('counts open tickets and failing payments for an admin who may see them', async () => {
    mockAuth(['SUPPORT_MANAGE', 'SUBSCRIPTION_MANAGEMENT_VIEW']);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=2 payments=3 stuck=- failures=')).toBeInTheDocument();
    expect(adminSupportTicketApi.list).toHaveBeenCalledWith({ status: 'OPEN', size: 1 });
  });

  it('asks nothing it may not see', async () => {
    mockAuth([]);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=- payments=- stuck=- failures=')).toBeInTheDocument();
    expect(adminSupportTicketApi.list).not.toHaveBeenCalled();
    expect(adminSubscriptionsApi.health).not.toHaveBeenCalled();
    expect(adminStuckCustomerApi.list).not.toHaveBeenCalled();
  });

  it('names each source that failed', async () => {
    vi.mocked(adminSupportTicketApi.list).mockRejectedValue(new Error('500'));
    mockAuth(['SUPPORT_MANAGE', 'SUBSCRIPTION_MANAGEMENT_VIEW']);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=- payments=3 stuck=- failures=support tickets')).toBeInTheDocument();
  });
});

describe('useWaitingRowExtras: customers stuck on an upload', () => {
  beforeEach(() => {
    vi.mocked(adminStuckCustomerApi.list).mockReset().mockResolvedValue([{ id: 'a' }, { id: 'b' }] as never);
  });

  it('counts them for an admin who decides held imports, and only for one', async () => {
    mockAuth(['IMPORT_TRIAGE_MANAGE']);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=- payments=- stuck=2 failures=')).toBeInTheDocument();
  });

  it('asks again every minute, so a customer stuck while home is open shows up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockAuth(['IMPORT_TRIAGE_MANAGE']);
      wrap(<ExtrasProbe />);
      expect(await screen.findByText('tickets=- payments=- stuck=2 failures=')).toBeInTheDocument();
      expect(adminStuckCustomerApi.list).toHaveBeenCalledTimes(1);

      vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });

      expect(await screen.findByText('tickets=- payments=- stuck=3 failures=')).toBeInTheDocument();
      expect(adminStuckCustomerApi.list).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flags a list that came back at its limit', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue(Array.from({ length: 200 }, (_, i) => ({ id: String(i) })) as never);
    mockAuth(['IMPORT_TRIAGE_MANAGE']);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=- payments=- stuck=200+ failures=')).toBeInTheDocument();
  });

  it('asks nothing of an admin who decides only trust holds', async () => {
    mockAuth(['TRUST_REVIEW_MANAGE']);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=- payments=- stuck=- failures=')).toBeInTheDocument();
    expect(adminStuckCustomerApi.list).not.toHaveBeenCalled();
  });

  it('names the list when it fails, never reading it as nobody stuck', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockRejectedValue(new Error('500'));
    mockAuth(['IMPORT_TRIAGE_MANAGE']);
    wrap(<ExtrasProbe />);

    expect(await screen.findByText('tickets=- payments=- stuck=- failures=customers stuck on an upload')).toBeInTheDocument();
  });
});

describe('OnYouLine', () => {
  beforeEach(() => {
    vi.mocked(adminDecisionQueueApi.list).mockReset().mockResolvedValue([
      { mine: true }, { mine: true }, { mine: false },
    ] as never);
    vi.mocked(adminSupportTicketApi.list).mockReset().mockImplementation(async (params) =>
      paged(params.status === 'OPEN' ? 1 : params.status === 'IN_PROGRESS' ? 1 : 99) as never);
  });

  it('says what is on me, each part a link, counting only unfinished tickets', async () => {
    mockAuth(['TRUST_REVIEW_MANAGE', 'SUPPORT_MANAGE']);
    wrap(<OnYouLine />);

    expect(await screen.findByRole('link', { name: '2 holds' })).toHaveAttribute('href', '/needs-a-decision');
    expect(screen.getByRole('link', { name: '2 tickets' })).toHaveAttribute('href', '/support-tickets?claim=MINE');
    expect(adminSupportTicketApi.list).toHaveBeenCalledWith({ claim: 'MINE', status: 'OPEN', size: 1 });
    expect(adminSupportTicketApi.list).toHaveBeenCalledWith({ claim: 'MINE', status: 'IN_PROGRESS', size: 1 });
    expect(adminSupportTicketApi.list).toHaveBeenCalledTimes(2);
  });

  it('shows only the parts this admin may see', async () => {
    mockAuth(['IMPORT_TRIAGE_MANAGE']);
    wrap(<OnYouLine />);

    expect(await screen.findByRole('link', { name: '2 holds' })).toBeInTheDocument();
    expect(screen.queryByText(/ticket/)).not.toBeInTheDocument();
    expect(adminSupportTicketApi.list).not.toHaveBeenCalled();
  });

  it('is hidden when nothing is on me', async () => {
    vi.mocked(adminDecisionQueueApi.list).mockResolvedValue([{ mine: false }] as never);
    vi.mocked(adminSupportTicketApi.list).mockResolvedValue(paged(0) as never);
    mockAuth(['TRUST_REVIEW_MANAGE', 'SUPPORT_MANAGE']);
    const { container } = wrap(<OnYouLine />);

    await waitFor(() => expect(adminSupportTicketApi.list).toHaveBeenCalledTimes(2));
    expect(container).toHaveTextContent('');
    expect(screen.queryByText(/On you/)).not.toBeInTheDocument();
  });

  it("says it couldn't load instead of vanishing when a source fails", async () => {
    vi.mocked(adminDecisionQueueApi.list).mockRejectedValue(new Error('500'));
    vi.mocked(adminSupportTicketApi.list).mockResolvedValue(paged(0) as never);
    mockAuth(['TRUST_REVIEW_MANAGE', 'SUPPORT_MANAGE']);
    wrap(<OnYouLine />);

    expect(await screen.findByText("Couldn't load what's on you.")).toBeInTheDocument();
  });

  it('says 1 hold and 1 ticket in the singular', async () => {
    vi.mocked(adminDecisionQueueApi.list).mockResolvedValue([{ mine: true }] as never);
    vi.mocked(adminSupportTicketApi.list).mockImplementation(async (params) =>
      paged(params.status === 'OPEN' ? 1 : 0) as never);
    mockAuth(['TRUST_REVIEW_MANAGE', 'SUPPORT_MANAGE']);
    wrap(<OnYouLine />);

    expect(await screen.findByRole('link', { name: '1 hold' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: '1 ticket' })).toBeInTheDocument();
  });
});

describe('WorkQueuesStrip', () => {
  const ALL = ['MERCHANT_REVIEW', 'LEARNING_QUEUE_MANAGE', 'PLATFORM_DIAGNOSTICS_VIEW', 'IMPORT_TRIAGE_MANAGE'];

  beforeEach(() => {
    vi.mocked(adminMerchantReviewApi.count).mockReset().mockResolvedValue({ outstanding: 4 });
    vi.mocked(adminLearningQueueApi.summary).mockReset().mockResolvedValue({
      pending: 3, processing: 7, failed: 1, completed: 50, resolved: 2,
    });
    vi.mocked(adminLayoutRegistryApi.reviewQueue).mockReset().mockResolvedValue([{}, {}] as never);
    vi.mocked(adminHeldImportApi.summary).mockReset().mockResolvedValue({ held: 6, reprocessing: 1 });
    vi.mocked(adminImportHealthApi.refresh).mockReset().mockResolvedValue({
      parserVersion: 'v1', statementsAwaitingCheck: 0,
      byStatus: [
        { status: 'NEEDS_REVIEW', statements: 5, users: 2, rowsChanged: 0, rowsAdded: 0, rowsRemoved: 0, rowsConflicting: 0, factsChanged: 0 },
        { status: 'CHANGES', statements: 9, users: 3, rowsChanged: 0, rowsAdded: 0, rowsRemoved: 0, rowsConflicting: 0, factsChanged: 0 },
      ],
    } as never);
  });

  it('shows every queue with its count and link', async () => {
    mockAuth(ALL);
    wrap(<WorkQueuesStrip />);

    expect(await screen.findByRole('link', { name: '4 merchant review' })).toHaveAttribute('href', '/merchant-review');
    expect(await screen.findByRole('link', { name: '4 learning queue' })).toHaveAttribute('href', '/learning-queue');
    expect(await screen.findByRole('link', { name: '2 layouts to review' })).toHaveAttribute('href', '/layout-intelligence?tab=review');
    expect(await screen.findByRole('link', { name: '1 held import reprocessing' })).toHaveAttribute('href', '/held-imports');
    expect(await screen.findByRole('link', { name: '5 statements to re-check' })).toHaveAttribute('href', '/import-health');
  });

  it('asks only for the queues this admin may open, and a layout manager sees the layout queue', async () => {
    mockAuth(['LAYOUT_REGISTRY_MANAGE']);
    wrap(<WorkQueuesStrip />);

    expect(await screen.findByRole('link', { name: '2 layouts to review' })).toBeInTheDocument();
    expect(adminMerchantReviewApi.count).not.toHaveBeenCalled();
    expect(adminLearningQueueApi.summary).not.toHaveBeenCalled();
    expect(adminHeldImportApi.summary).not.toHaveBeenCalled();
    expect(adminImportHealthApi.refresh).not.toHaveBeenCalled();
  });

  it('hides a queue at zero and the whole strip when every queue is empty', async () => {
    vi.mocked(adminMerchantReviewApi.count).mockResolvedValue({ outstanding: 0 });
    vi.mocked(adminLearningQueueApi.summary).mockResolvedValue({ pending: 0, processing: 5, failed: 0, completed: 0, resolved: 0 });
    vi.mocked(adminLayoutRegistryApi.reviewQueue).mockResolvedValue([]);
    vi.mocked(adminHeldImportApi.summary).mockResolvedValue({ held: 3, reprocessing: 0 });
    vi.mocked(adminImportHealthApi.refresh).mockResolvedValue({ parserVersion: 'v1', statementsAwaitingCheck: 0, byStatus: [] } as never);
    mockAuth(ALL);
    wrap(<WorkQueuesStrip />);

    await waitFor(() => expect(adminImportHealthApi.refresh).toHaveBeenCalled());
    await waitFor(() => expect(adminMerchantReviewApi.count).toHaveBeenCalled());
    expect(screen.queryByText(/Work queues/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says which queue could not load', async () => {
    vi.mocked(adminMerchantReviewApi.count).mockRejectedValue(new Error('500'));
    mockAuth(['MERCHANT_REVIEW']);
    wrap(<WorkQueuesStrip />);

    expect(await screen.findByText("Couldn't load merchant review.")).toBeInTheDocument();
  });
});
