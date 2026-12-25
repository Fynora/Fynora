import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { insightsApi, peopleApi, type UploadNews } from '../../api/endpoints';
import { UploadNewsCard } from './UploadNewsCard';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  peopleApi: { uploadNews: vi.fn() },
  insightsApi: { acknowledge: vi.fn() },
}));

const NEWS: UploadNews = {
  uploadKey: 'upload-1',
  uploadedAt: '2026-11-02T10:00:00Z',
  from: '2026-10-01',
  to: '2026-10-31',
  linked: [{ billId: 'b1', billLabel: 'Rent', billDate: '2026-10-01', shares: 2, amount: 15000 }],
  toAnswer: 2,
  missing: [
    { kind: 'SHARE', personKey: 'vpa:flatmate.a', label: 'Flatmate A', forLabel: 'Rent', due: '2026-10-04', billDate: '2026-10-01', amount: 7500 },
    { kind: 'PART', personKey: 'vpa:friend.k', label: 'Friend K', forLabel: 'Food', due: '2026-10-12', billDate: '2026-10-12', amount: 1000 },
    { kind: 'PART', personKey: 'vpa:friend.m', label: 'Friend M', forLabel: 'Rent', due: '2026-10-20', billDate: '2026-09-28', amount: 2000 },
  ],
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <UploadNewsCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(peopleApi.uploadNews).mockReset().mockResolvedValue(NEWS);
  vi.mocked(insightsApi.acknowledge).mockReset().mockResolvedValue(undefined);
});

describe('UploadNewsCard', () => {
  it('says what the latest upload linked, how many to answer, and what has not come', async () => {
    show();
    const card = await screen.findByRole('region', { name: 'From your latest upload' });
    expect(within(card).getByText('Matched 2 shares of Rent (Oct) to payments received')).toBeInTheDocument();
    expect(within(card).getByText('+₹15,000')).toBeInTheDocument();
    expect(within(card).getByText('2 payments with people to review in Worth a look.')).toBeInTheDocument();
    expect(within(card).getByText("No payment from Flatmate A for their share of Rent has shown up in your statements yet.")).toBeInTheDocument();
    expect(within(card).getByText('Usually comes on 4 Oct')).toBeInTheDocument();
    expect(within(card).getByText("No payment from Friend K for their part of Food has shown up in your statements yet.")).toBeInTheDocument();
    expect(within(card).getByText('Bill on 12 Oct')).toBeInTheDocument();
    // A repeated split's part with its own due date says when it was due, not the bill's day.
    expect(within(card).getByText("No payment from Friend M for their part of Rent has shown up in your statements yet.")).toBeInTheDocument();
    expect(within(card).getByText('Due on 20 Oct')).toBeInTheDocument();
  });

  it('says one share and one payment in the singular', async () => {
    vi.mocked(peopleApi.uploadNews).mockResolvedValue({
      ...NEWS, linked: [{ ...NEWS.linked[0], shares: 1, amount: 7500 }], toAnswer: 1, missing: [],
    });
    show();
    expect(await screen.findByText('Matched 1 share of Rent (Oct) to payments received')).toBeInTheDocument();
    expect(screen.getByText('1 payment with people to review in Worth a look.')).toBeInTheDocument();
  });

  it('shows nothing with nothing to say, or on a server without it', async () => {
    vi.mocked(peopleApi.uploadNews).mockResolvedValue(null);
    show();
    await waitFor(() => expect(peopleApi.uploadNews).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'From your latest upload' })).toBeNull();
  });

  it('shows nothing when the server has no such endpoint', async () => {
    vi.mocked(peopleApi.uploadNews).mockRejectedValue(Object.assign(new Error('Not found'), { response: { status: 404 } }));
    show();
    await waitFor(() => expect(peopleApi.uploadNews).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'From your latest upload' })).toBeNull();
  });

  it('hides it at once on Got it, saved under the upload', async () => {
    show();
    const card = await screen.findByRole('region', { name: 'From your latest upload' });
    await userEvent.click(within(card).getByRole('button', { name: 'Got it: From your latest upload' }));
    expect(insightsApi.acknowledge).toHaveBeenCalledWith('UPLOAD_NEWS', 'upload-1');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'From your latest upload' })).toBeNull());
  });

  it('keeps it and says so when Got it fails', async () => {
    vi.mocked(insightsApi.acknowledge).mockRejectedValue(new Error('offline'));
    show();
    const card = await screen.findByRole('region', { name: 'From your latest upload' });
    await userEvent.click(within(card).getByRole('button', { name: 'Got it: From your latest upload' }));
    expect(await within(card).findByText("We couldn't hide this update. Please try again.")).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'From your latest upload' })).toBeInTheDocument();
  });
});
