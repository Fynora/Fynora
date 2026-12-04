import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StuckCustomersSection, stuckHeadline } from './StuckCustomers';
import { useAdminAuth } from '../context/AdminAuthContext';
import { mockAdminAuthState } from '../test/mockAdminAuth';
import { adminStuckCustomerApi } from '../api/endpoints';
import type { StuckCustomer } from '../types';

vi.mock('../context/AdminAuthContext', () => ({
  useAdminAuth: vi.fn(),
}));
vi.mock('../api/endpoints', () => ({
  adminStuckCustomerApi: { list: vi.fn(), markHandled: vi.fn(), resendPreview: vi.fn(), requestResend: vi.fn() },
}));

function mockAuth(permissions: string[]) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    hasPermission: (p: string) => permissions.includes(p),
    permissions,
  }));
}

function renderSection() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <StuckCustomersSection />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function stuck(overrides: Partial<StuckCustomer> = {}): StuckCustomer {
  return {
    id: crypto.randomUUID(),
    firstFailedAt: '2026-12-03T10:00:00Z',
    lastFailedAt: '2026-12-03T10:00:47Z',
    attempts: 4,
    lastReference: 'SA-20261203-0004',
    lastFailureCode: 'IMPORT_007',
    layout: 'FP-1-ABCDEF12',
    newAccount: true,
    detectedAt: '2026-12-03T10:00:30Z',
    ...overrides,
  };
}

describe('stuckHeadline', () => {
  it('counts the failed reads and says how long they went on', () => {
    expect(stuckHeadline(stuck())).toBe('4 failed reads of one file, over 47 s');
    expect(stuckHeadline(stuck({ attempts: 3, lastFailedAt: '2026-12-03T10:06:00Z' }))).toBe('3 failed reads of one file, over 6 min');
  });

  it('leaves the span out when a time is unreadable', () => {
    expect(stuckHeadline(stuck({ lastFailedAt: 'not a time' }))).toBe('4 failed reads of one file');
  });
});

describe('StuckCustomersSection', () => {
  beforeEach(() => {
    vi.mocked(adminStuckCustomerApi.list).mockReset();
    vi.mocked(adminStuckCustomerApi.markHandled).mockReset();
    vi.mocked(adminStuckCustomerApi.resendPreview).mockReset();
    vi.mocked(adminStuckCustomerApi.requestResend).mockReset();
    mockAuth(['IMPORT_TRIAGE_MANAGE', 'PLATFORM_DIAGNOSTICS_VIEW']);
  });

  it('shows each stuck customer with the latest upload, failure and layout, linked', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([stuck()]);

    renderSection();

    const row = await screen.findByTestId('stuck-row');
    expect(within(row).getByText('4 failed reads of one file, over 47 s')).toBeInTheDocument();
    expect(within(row).getByText('New account')).toBeInTheDocument();
    expect(within(row).getByText('IMPORT_007')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'SA-20261203-0004' }))
      .toHaveAttribute('href', '/import-trace?ref=SA-20261203-0004');
    expect(within(row).getByRole('link', { name: 'FP-1-ABCDEF12' }))
      .toHaveAttribute('href', '/layout-intelligence?layout=FP-1-ABCDEF12');
  });

  it('shows the reference without a link to an admin who cannot open traces, and no layout or code when none', async () => {
    mockAuth(['IMPORT_TRIAGE_MANAGE']);
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([
      stuck({ newAccount: false, layout: null, lastFailureCode: null }),
    ]);

    renderSection();

    const row = await screen.findByTestId('stuck-row');
    expect(within(row).getByText('SA-20261203-0004')).toBeInTheDocument();
    expect(within(row).queryByRole('link', { name: 'SA-20261203-0004' })).not.toBeInTheDocument();
    expect(within(row).getByText('none located')).toBeInTheDocument();
    expect(within(row).getByText('not recorded')).toBeInTheDocument();
    expect(within(row).queryByText('New account')).not.toBeInTheDocument();
  });

  it('says when nobody is stuck', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText('No customer is stuck on an upload.')).toBeInTheDocument();
  });

  it('shows a load error instead of an empty list', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockRejectedValue(new Error('network down'));
    renderSection();
    expect(await screen.findByText(/customers stuck on an upload/i, { selector: 'p, div, span' })).toBeInTheDocument();
    expect(screen.queryByText('No customer is stuck on an upload.')).not.toBeInTheDocument();
  });

  it('keeps the list and says how old it is when a refresh fails', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValueOnce([stuck()]).mockRejectedValue(new Error('network down'));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><StuckCustomersSection /></MemoryRouter>
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('stuck-row')).toBeInTheDocument();

    await queryClient.refetchQueries({ queryKey: ['admin-stuck-customers'] });

    expect(await screen.findByText(/Could not refresh\. This list is from/)).toBeInTheDocument();
    expect(screen.getByTestId('stuck-row')).toBeInTheDocument();
  });

  it('says there may be more when the list comes back at its limit', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue(Array.from({ length: 200 }, () => stuck()));
    renderSection();
    expect(await screen.findByText('Showing the 200 most recent. There may be more.')).toBeInTheDocument();
  });

  it('says nothing of a limit below it', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue(Array.from({ length: 199 }, () => stuck()));
    renderSection();
    expect(await screen.findAllByTestId('stuck-row')).toHaveLength(199);
    expect(screen.queryByText(/There may be more/)).not.toBeInTheDocument();
  });

  it('marks one handled after confirming, then reloads the list', async () => {
    const one = stuck();
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValueOnce([one]).mockResolvedValue([]);
    vi.mocked(adminStuckCustomerApi.markHandled).mockResolvedValue(undefined);
    const user = userEvent.setup();

    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Handled' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/3 more times within 10 minutes/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Handled' }));

    await waitFor(() => expect(adminStuckCustomerApi.markHandled).toHaveBeenCalledWith(one.id));
    expect(await screen.findByText('No customer is stuck on an upload.')).toBeInTheDocument();
  });

  it('cancelling marks nothing', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([stuck()]);
    const user = userEvent.setup();

    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Handled' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /cancel/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(adminStuckCustomerApi.markHandled).not.toHaveBeenCalled();
  });

  it('says so when it was already handled or the customer imported', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([stuck()]);
    vi.mocked(adminStuckCustomerApi.markHandled).mockRejectedValue({ response: { status: 404, data: { message: 'Not found' } } });
    const user = userEvent.setup();

    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Handled' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Handled' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('It is no longer open');
  });

  it('says when the customer was asked to resend, and nothing when never', async () => {
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValue([
      stuck({ lastAskedAt: '2026-12-03T11:00:00Z' }), stuck({ lastAskedAt: null }),
    ]);
    renderSection();
    const rows = await screen.findAllByTestId('stuck-row');
    expect(within(rows[0]).getByText('Asked to resend:')).toBeInTheDocument();
    expect(within(rows[1]).queryByText('Asked to resend:')).not.toBeInTheDocument();
  });

  it('asks to resend from the row, says it was queued, and reloads the list', async () => {
    const one = stuck();
    vi.mocked(adminStuckCustomerApi.list).mockResolvedValueOnce([one]).mockResolvedValue([]);
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(resendPreview());
    vi.mocked(adminStuckCustomerApi.requestResend)
      .mockResolvedValue({ requestId: 'r1', requestedAt: '2026-12-04T08:00:00Z', markedHandled: true });
    const user = userEvent.setup();

    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Ask to resend' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(await within(dialog).findByLabelText('Reason'), 'Locked PDF, the reader could not open it');
    await user.click(within(dialog).getByRole('button', { name: 'Send email' }));

    await waitFor(() => expect(adminStuckCustomerApi.requestResend)
      .toHaveBeenCalledWith(one.id, 'Locked PDF, the reader could not open it', true));
    expect(await screen.findByRole('status')).toHaveTextContent('Email queued for the customer, and marked handled.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('No customer is stuck on an upload.')).toBeInTheDocument();
  });
});

function resendPreview() {
  return {
    email: {
      subject: "Let's get your statement into Fynora", greeting: 'Hi [first name],',
      intro: ['Intro one.'], steps: ['Step one.'], after: ['After one.'], signOff: 'Team Fynora',
    },
    blocked: null,
    lastAskedAt: null,
  };
}
