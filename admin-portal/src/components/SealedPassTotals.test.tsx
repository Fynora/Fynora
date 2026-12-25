import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SealedPassTotals } from './SealedPassTotals';
import { adminReferralsApi } from '../api/endpoints';
import type { SealedPassTotalsDto } from '../types';

vi.mock('../api/endpoints', () => ({ adminReferralsApi: { sealedPassTotals: vi.fn() } }));

const none: SealedPassTotalsDto = {
  enabled: false, made: 0, opened: 0, notReady: 0, claimed: 0, claimedAWeekAgo: 0, savedWithinAWeek: 0, saved: 0,
  savedAMonthAgo: 0, savedAgain: 0, bought: 0, othersJoined: 0, othersSavedWithinAWeek: 0, firstSaved: 0, reviewBy: null,
};

const running: SealedPassTotalsDto = {
  enabled: true, made: 40, opened: 25, notReady: 9, claimed: 12, claimedAWeekAgo: 10, savedWithinAWeek: 4, saved: 5,
  savedAMonthAgo: 3, savedAgain: 1, bought: 2, othersJoined: 50, othersSavedWithinAWeek: 6, firstSaved: 5, reviewBy: '2027-03-01',
};

function show(totals: Partial<SealedPassTotalsDto> = {}, base = running) {
  vi.mocked(adminReferralsApi.sealedPassTotals).mockResolvedValue({ ...base, ...totals });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SealedPassTotals />
    </QueryClientProvider>,
  );
}

const row = async (name: string) => within((await screen.findByRole('rowheader', { name })).closest('tr')!);

describe('SealedPassTotals', () => {
  beforeEach(() => { vi.mocked(adminReferralsApi.sealedPassTotals).mockReset(); });

  it('says the pass is off and nothing was made yet, with no row of zeros', async () => {
    show({}, none);
    expect(await screen.findByText('Switched off')).toBeInTheDocument();
    expect(screen.getByText('No passes made yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows each step with the group its share is out of', async () => {
    show();
    expect(await screen.findByText('Switched on')).toBeInTheDocument();
    expect((await row('Links made')).getByText('40')).toBeInTheDocument();
    expect((await row('Opened')).getByText('63% of 40 links')).toBeInTheDocument();
    expect((await row('Said "I don\'t have it yet"')).getByText('36% of 25 opened')).toBeInTheDocument();
    expect((await row('Joined with the pass')).getByText('30% of 40 links')).toBeInTheDocument();
    expect((await row('Saved a statement within 7 days')).getByText('40% of 10 who joined at least 7 days ago')).toBeInTheDocument();
    expect((await row('Saved a statement so far')).getByText('42% of 12 who joined')).toBeInTheDocument();
    expect((await row('Saved another within 30 days')).getByText('33% of 3 whose first was at least 30 days ago')).toBeInTheDocument();
    expect((await row('Bought Plus')).getByText('17% of 12 who joined')).toBeInTheDocument();
  });

  it('compares with other sign-ups of the same weeks', async () => {
    show();
    expect(await screen.findByText(/Other customers who signed up in the same weeks: 6 of 50 \(12%\)/)).toBeInTheDocument();
  });

  it('shows no share of nobody', async () => {
    show({ claimed: 0, claimedAWeekAgo: 0, savedWithinAWeek: 0, saved: 0, savedAMonthAgo: 0, savedAgain: 0, bought: 0, othersJoined: 0 });
    expect((await row('Bought Plus')).getByText('Nobody to count yet')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
    expect(screen.queryByText(/Other customers who signed up/)).not.toBeInTheDocument();
  });

  it('says when to review, and what decides it', async () => {
    show();
    expect(await screen.findByText(/Review when 20 people have joined \(12 so far\) or on 1 Mar 2027/)).toBeInTheDocument();
  });

  it.each([[2, /Only 2 of the first 20 people saved a statement\. The plan says to switch the pass off/],
    [3, /3 of the first 20 people saved a statement\. The plan needs at least 3/]])(
    'gives the verdict at 20 people: %s saved', async (firstSaved, text) => {
      show({ claimed: 20, firstSaved });
      expect(await screen.findByText(text)).toBeInTheDocument();
    });

  it('says so when the numbers cannot be loaded', async () => {
    vi.mocked(adminReferralsApi.sealedPassTotals).mockRejectedValue(new Error('down'));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SealedPassTotals /></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
