import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../api/endpoints', () => ({
  adminExitSurveyApi: { summary: vi.fn(), answers: vi.fn(), customer: vi.fn() },
}));

import { adminExitSurveyApi } from '../api/endpoints';
import type { ExitSurveyAnswerRow } from '../types';
import { SubscriptionExitFeedback } from './SubscriptionExitFeedback';

const api = vi.mocked(adminExitSurveyApi);

const row: ExitSurveyAnswerRow = {
  id: 'a1', answeredAt: '2026-12-10T08:00:00Z', paidUntil: '2026-12-01', planCode: 'PLUS', billingCycle: 'MONTHLY',
  provider: 'GOOGLE_PLAY', endedReason: 'PAYMENT_FAILED', reason: 'TOO_EXPENSIVE', comment: '<b>Costs</b> a lot', platform: 'MOBILE_ANDROID',
};

function renderTab() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><SubscriptionExitFeedback /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SubscriptionExitFeedback', () => {
  beforeEach(() => {
    api.summary.mockReset().mockResolvedValue({
      eligible: 8, seen: 5, responses: 4,
      reasons: [{ reason: 'TOO_EXPENSIVE', total: 3 }, { reason: 'OTHER', total: 1 }],
      endedReasons: [{ endedReason: 'PAYMENT_FAILED', total: 6 }, { endedReason: 'UNKNOWN', total: 2 }],
      olderYears: [],
    });
    api.answers.mockReset().mockResolvedValue({ content: [row], page: 0, size: 25, totalElements: 1, totalPages: 1 });
    api.customer.mockReset().mockResolvedValue({ userId: 'u1', name: 'Test Customer', email: 'customer@example.com' });
  });

  it('shows the counts, the response rate and each reason with its share', async () => {
    renderTab();
    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(screen.getByText('80% of those who saw it')).toBeInTheDocument();
    expect(screen.getByText('3 (75%)')).toBeInTheDocument();
    expect(screen.getByText('6 (75%)')).toBeInTheDocument();
    expect(await screen.findByText('01 Dec 2026')).toBeInTheDocument();
  });

  it('shows a dash, not a made-up zero, when nobody was eligible', async () => {
    api.summary.mockResolvedValue({ eligible: 0, seen: 0, responses: 0, reasons: [], endedReasons: [], olderYears: [] });
    renderTab();
    expect(await screen.findByText('No responses yet.')).toBeInTheDocument();
    expect(screen.getByText('— of eligible')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('shows the yearly counts kept from deleted records, and nothing when there are none', async () => {
    const { unmount } = renderTab();
    await screen.findByText('50%');
    expect(screen.queryByText('Older records')).not.toBeInTheDocument();
    unmount();

    api.summary.mockResolvedValue({
      eligible: 0, seen: 0, responses: 0, reasons: [], endedReasons: [],
      olderYears: [
        { year: 2027, eligible: 3, seen: 0, responses: 0, reasons: [] },
        { year: 2026, eligible: 10, seen: 8, responses: 5, reasons: [{ reason: 'TOO_EXPENSIVE', total: 4 }, { reason: 'OTHER', total: 1 }] },
      ],
    });
    renderTab();
    expect(await screen.findByText('Older records')).toBeInTheDocument();
    expect(screen.getByText(/10 eligible, 8 saw the question, 5 responses \(50%\)/)).toBeInTheDocument();
    expect(screen.getByText('It was too expensive: 4 · Other: 1')).toBeInTheDocument();
    expect(screen.getByText(/3 eligible, 0 saw the question, 0 responses \(0%\)/)).toBeInTheDocument();
  });

  it('says comments are deleted after 180 days, so a missing one is not read as silence', async () => {
    api.answers.mockResolvedValue({ content: [{ ...row, comment: null }], page: 0, size: 25, totalElements: 1, totalPages: 1 });
    renderTab();
    await userEvent.click(await within(await screen.findByRole('table')).findByRole('button', { name: 'It was too expensive' }));
    expect(within(await screen.findByRole('dialog')).getByText(/Comments are deleted 180 days after the answer/)).toBeInTheDocument();
  });

  it('keeps customers unnamed until asked, for one answer', async () => {
    renderTab();
    await userEvent.click(await within(await screen.findByRole('table')).findByRole('button', { name: 'It was too expensive' }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByText('<b>Costs</b> a lot')).toBeInTheDocument();
    expect(api.customer).not.toHaveBeenCalled();

    await userEvent.click(drawer.getByRole('button', { name: 'Show who sent this' }));
    expect(await drawer.findByText('Test Customer · customer@example.com')).toBeInTheDocument();
    expect(api.customer).toHaveBeenCalledWith('a1');
  });

  it('filters the figures and the list, and the reason given filters only the list', async () => {
    renderTab();
    await screen.findByText('50%');
    await userEvent.selectOptions(screen.getByLabelText('Filter by where it was bought'), 'APP_STORE');
    fireEvent.change(screen.getByLabelText('Plan ended from'), { target: { value: '2026-11-01' } });
    await waitFor(() => expect(api.summary).toHaveBeenLastCalledWith({ provider: 'APP_STORE', from: '2026-11-01' }));

    const before = api.summary.mock.calls.length;
    await userEvent.selectOptions(screen.getByLabelText('Filter answers by the reason given'), 'OTHER');
    await waitFor(() => expect(api.answers).toHaveBeenLastCalledWith(
      { provider: 'APP_STORE', from: '2026-11-01', reason: 'OTHER', page: 0, size: 25 }));
    expect(api.summary.mock.calls.length).toBe(before);
  });
});
