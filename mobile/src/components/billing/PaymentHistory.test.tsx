import { act, render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { PaymentHistory } from './PaymentHistory';
import { billingApi, type MySubscription } from '../../api/endpoints';

jest.mock('../../api/endpoints', () => ({
  billingApi: { history: jest.fn(), downloadInvoice: jest.fn() },
}));

const mockedBillingApi = billingApi as jest.Mocked<typeof billingApi>;

function entry(overrides: Record<string, unknown> = {}) {
  return {
    id: 'abcdef12-0000-0000-0000-000000000000', amount: 399, currency: 'INR', provider: 'razorpay',
    status: 'SUCCESS', createdAt: '2026-09-01T10:00:00Z', ...overrides,
  };
}

const plus = { planCode: 'PLUS', status: 'ACTIVE' } as MySubscription;

function renderSection(expected = true, subscription = plus) {
  // gcTime: 0 -- see SubscriptionScreen.test.tsx's own comment on this exact line.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PaymentHistory subscription={subscription} expected={expected} />
    </QueryClientProvider>
  );
}

describe('PaymentHistory', () => {
  beforeEach(() => {
    mockedBillingApi.history.mockReset();
    mockedBillingApi.downloadInvoice.mockReset();
  });

  it('renders nothing while the history is loading', () => {
    mockedBillingApi.history.mockReturnValue(new Promise(() => {}));
    renderSection();
    expect(screen.queryByText('Payment history')).toBeNull();
    expect(screen.queryByText(/Payments show here once/)).toBeNull();
  });

  it('lists each payment with its date, amount and status, and no amount for one that was not charged', async () => {
    mockedBillingApi.history.mockResolvedValue([
      entry(),
      entry({ id: '11111111-0000-0000-0000-000000000000', amount: 0, status: 'FAILED' }),
      entry({ id: '22222222-0000-0000-0000-000000000000', amount: 100, status: 'REFUNDED' }),
    ]);
    renderSection();

    expect(await screen.findByText('₹399')).toBeTruthy();
    expect(screen.getByLabelText('1 Sep 2026, ₹399, Paid')).toBeTruthy();
    expect(screen.getByLabelText('1 Sep 2026, not charged, Failed')).toBeTruthy();
    expect(screen.getByLabelText('1 Sep 2026, ₹100, Refunded')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByText('₹0')).toBeNull();
  });

  it('says a failed renewal will be tried again only while it will be', async () => {
    mockedBillingApi.history.mockResolvedValue([entry({ amount: 0, status: 'PENDING' })]);
    const { unmount } = renderSection(true, { ...plus, status: 'PAST_DUE' });
    expect(await screen.findByText('Failed, will be tried again')).toBeTruthy();
    unmount();
    renderSection();
    expect(await screen.findByText('Failed')).toBeTruthy();
  });

  it('offers an invoice for a charge that happened (paid or since refunded), not failed or pending', async () => {
    mockedBillingApi.history.mockResolvedValue([
      entry(),
      entry({ id: '11111111-0000-0000-0000-000000000000', status: 'FAILED' }),
      entry({ id: '22222222-0000-0000-0000-000000000000', status: 'REFUNDED', createdAt: '2026-08-01T10:00:00Z' }),
      entry({ id: '33333333-0000-0000-0000-000000000000', status: 'PENDING' }),
    ]);
    renderSection();

    await screen.findByText('Paid');
    expect(screen.getAllByText('Invoice')).toHaveLength(2);
    expect(screen.getByLabelText('Invoice, 1 Aug 2026')).toBeTruthy();
  });

  it('downloads the invoice with a reference-based file name when tapped', async () => {
    mockedBillingApi.history.mockResolvedValue([entry()]);
    mockedBillingApi.downloadInvoice.mockResolvedValue(undefined);
    renderSection();

    fireEvent.press(await screen.findByText('Invoice'));
    await act(async () => {});

    expect(mockedBillingApi.downloadInvoice).toHaveBeenCalledWith(
      'abcdef12-0000-0000-0000-000000000000', 'Fynora-invoice-ABCDEF12.pdf'
    );
    // Back to a tappable Invoice link once the share sheet call settles.
    expect(screen.getByText('Invoice')).toBeTruthy();
  });

  it('shows the failure inline and stays usable when the invoice cannot be fetched', async () => {
    mockedBillingApi.history.mockResolvedValue([entry()]);
    mockedBillingApi.downloadInvoice.mockRejectedValue(new Error('boom'));
    renderSection();

    fireEvent.press(await screen.findByText('Invoice'));
    await act(async () => {});

    expect(screen.getByText(/couldn’t open this invoice/i)).toBeTruthy();
    expect(screen.getByText('Invoice')).toBeTruthy();
  });

  it('ignores a second tap while an invoice is already opening', async () => {
    mockedBillingApi.history.mockResolvedValue([
      entry(),
      entry({ id: '11111111-0000-0000-0000-000000000000' }),
    ]);
    let release: () => void = () => {};
    mockedBillingApi.downloadInvoice.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    renderSection();

    const links = await screen.findAllByText('Invoice');
    fireEvent.press(links[0]);
    await screen.findByText('Opening…');
    fireEvent.press(screen.getAllByText('Invoice')[0]);

    expect(mockedBillingApi.downloadInvoice).toHaveBeenCalledTimes(1);
    // Inside act, so the state update that clears the busy label is flushed before the assertion
    // rather than left to a polling waitFor -- it timed out on a loaded CI runner.
    await act(async () => { release(); });
    expect(screen.queryByText('Opening…')).toBeNull();
  });

  it('says there is no history yet for a Razorpay-owned subscription with no payments', async () => {
    mockedBillingApi.history.mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText(/Payments show here once/)).toBeTruthy();
  });

  describe('someone who may never have paid', () => {
    it('renders nothing for someone who never paid', async () => {
      mockedBillingApi.history.mockResolvedValue([]);
      renderSection(false);

      await waitFor(() => expect(mockedBillingApi.history).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByText('Payment history')).toBeNull();
      expect(screen.queryByText(/Payments show here once/)).toBeNull();
    });

    it('renders nothing, not a failure note, when the history cannot be loaded', async () => {
      mockedBillingApi.history.mockRejectedValue(new Error('network'));
      renderSection(false);

      await waitFor(() => expect(mockedBillingApi.history).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByText(/couldn’t load your payments/)).toBeNull();
    });

    it('still lists past payments and their invoices for a lapsed payer', async () => {
      mockedBillingApi.history.mockResolvedValue([entry()]);
      renderSection(false);

      expect(await screen.findByText('Payment history')).toBeTruthy();
      expect(screen.getByText('₹399')).toBeTruthy();
      expect(screen.getByText('Invoice')).toBeTruthy();
    });
  });

  // Offline, React Query pauses a cold query: not loading, not an error, no data. Reading that as
  // "no payments" would tell someone with real invoices that they have none.
  it('does not claim there is no history while offline with nothing loaded', async () => {
    onlineManager.setOnline(false);
    try {
      mockedBillingApi.history.mockResolvedValue([]);
      renderSection();
      await act(async () => {});

      expect(screen.queryByText(/Payments show here once/)).toBeNull();
      expect(screen.getByText(/couldn’t load your payments/)).toBeTruthy();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('renders nothing for them while offline with nothing loaded', async () => {
    onlineManager.setOnline(false);
    try {
      mockedBillingApi.history.mockResolvedValue([]);
      renderSection(false);
      await act(async () => {});

      expect(screen.queryByText('Payment history')).toBeNull();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  // React Query keeps the previous data when a background refetch fails, so isError is true while
  // the invoices are still perfectly good. A failed refetch must not hide them.
  it('keeps listing payments and invoices, with a note, when a refetch fails', async () => {
    mockedBillingApi.history.mockResolvedValueOnce([entry()]).mockRejectedValueOnce(new Error('boom'));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={queryClient}>
        <PaymentHistory subscription={plus} expected />
      </QueryClientProvider>
    );
    await screen.findByText('₹399');

    await act(async () => { await queryClient.refetchQueries({ queryKey: ['billing-history'] }); });
    // React Query notifies observers a tick after the refetch settles; without this flush the
    // assertions below would run before the error state reaches the screen and pass vacuously.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(queryClient.getQueryState(['billing-history'])?.status).toBe('error');
    expect(screen.getByText('₹399')).toBeTruthy();
    expect(screen.getByText('Invoice')).toBeTruthy();
    expect(screen.getByText(/couldn’t refresh your payments/)).toBeTruthy();
    expect(screen.queryByText(/couldn’t load your payments/)).toBeNull();
  });

  it('keeps their list of past payments when a refetch fails', async () => {
    mockedBillingApi.history.mockResolvedValueOnce([entry()]).mockRejectedValueOnce(new Error('boom'));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={queryClient}>
        <PaymentHistory subscription={plus} expected={false} />
      </QueryClientProvider>
    );
    await screen.findByText('₹399');

    await act(async () => { await queryClient.refetchQueries({ queryKey: ['billing-history'] }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(queryClient.getQueryState(['billing-history'])?.status).toBe('error');
    expect(screen.getByText('₹399')).toBeTruthy();
    expect(screen.getByText('Invoice')).toBeTruthy();
  });

  it('shows a load failure rather than a false empty state', async () => {
    mockedBillingApi.history.mockRejectedValue(new Error('network'));
    renderSection();
    expect(await screen.findByText(/couldn’t load your payments/)).toBeTruthy();
    expect(screen.queryByText(/Payments show here once/)).toBeNull();

    mockedBillingApi.history.mockResolvedValue([entry()]);
    fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('₹399')).toBeTruthy();
  });
});
