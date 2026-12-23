import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { billingApi, type MySubscription, type PlusGiftLetter } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { GiftLetter, resetGiftLetterForTests } from './GiftLetter';

vi.mock('../api/endpoints', () => ({ billingApi: { mySubscription: vi.fn(), giftSeen: vi.fn() } }));
vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

const gift: PlusGiftLetter = {
  giftId: '11111111-1111-4111-8111-111111111111', months: 3, endsAt: '2099-03-05T06:30:00Z', seenOnWeb: false, seenOnPhone: false,
};

function answer(giftLetter?: PlusGiftLetter | null) {
  vi.mocked(billingApi.mySubscription).mockResolvedValue({ planCode: 'FREE', giftLetter } as MySubscription);
}

function auth(over: Partial<ReturnType<typeof useAuth>> = {}) {
  vi.mocked(useAuth).mockReturnValue({
    onboardingCompleted: true, referralPromptPending: false, fullName: 'Asha Rao', ...over,
  } as ReturnType<typeof useAuth>);
}

function renderAt(path: string, beside?: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        {beside}
        <GiftLetter />
        <Routes>
          <Route path="/app/billing" element={<p>Billing page</p>} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

/** The answer has arrived and been drawn, so "no letter" is not just "not loaded yet". */
async function settled(client: QueryClient) {
  await waitFor(() => expect(client.getQueryState(['my-subscription'])?.status).toBe('success'));
  await new Promise((r) => setTimeout(r, 0));
}

describe('GiftLetter', () => {
  beforeEach(() => {
    resetGiftLetterForTests();
    vi.mocked(billingApi.mySubscription).mockReset();
    vi.mocked(billingApi.giftSeen).mockReset().mockResolvedValue(undefined);
    answer(gift);
    auth();
  });

  it('opens on the dashboard, addressed to the customer, and is saved as seen', async () => {
    renderAt('/app');

    const letter = await screen.findByRole('dialog', { name: 'Three months of Plus, with our thanks.' });
    expect(letter).toHaveTextContent('For Asha');
    expect(letter).toHaveTextContent('It’s already on, with nothing to pay.It ends by itself on 5 Mar 2099.');
    expect(screen.getByRole('heading')).toHaveFocus();
    expect(billingApi.giftSeen).toHaveBeenCalledExactlyOnceWith(gift.giftId);
  });

  it('stays open once saved, closes on the button, and does not come back on the next page', async () => {
    const user = userEvent.setup();
    const first = renderAt('/app');
    await screen.findByRole('dialog');
    await waitFor(() =>
      expect(first.client.getQueryData<MySubscription>(['my-subscription'])?.giftLetter?.seenOnWeb).toBe(true));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open Fynora' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe('');
    first.unmount();

    // Even if the server has not caught up.
    const second = renderAt('/app');
    await settled(second.client);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    renderAt('/app');
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the keyboard inside the letter, from its first key', async () => {
    const user = userEvent.setup();
    renderAt('/app', <button type="button">Behind</button>);
    await screen.findByRole('dialog');
    await user.tab({ shift: true });
    expect(screen.getByRole('heading')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Open Fynora' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'See what’s included' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Open Fynora' })).toHaveFocus();
  });

  it('goes to Subscription from "See what’s included"', async () => {
    const user = userEvent.setup();
    renderAt('/app');
    await user.click(await screen.findByRole('button', { name: 'See what’s included' }));
    expect(screen.getByText('Billing page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a save that failed is tried again on the next answer, without opening the letter again', async () => {
    const user = userEvent.setup();
    vi.mocked(billingApi.giftSeen).mockRejectedValueOnce(new Error('offline'));
    const { client } = renderAt('/app');
    await user.click(await screen.findByRole('button', { name: 'Open Fynora' }));

    answer({ ...gift, endsAt: '2099-03-05T06:30:01Z' });
    await client.invalidateQueries({ queryKey: ['my-subscription'] });
    await waitFor(() => expect(billingApi.giftSeen).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('greets nobody by name when the account has none', async () => {
    auth({ fullName: null });
    renderAt('/app');
    expect(await screen.findByRole('dialog')).not.toHaveTextContent('For');
  });

  it.each([
    ['already seen on the web', { ...gift, seenOnWeb: true }, '/app', {}],
    ['no gift', null, '/app', {}],
    ['an older server', undefined, '/app', {}],
    ['a gift that has ended', { ...gift, endsAt: '2020-01-01T00:00:00Z' }, '/app', {}],
    ['another page', gift, '/app/import', {}],
    ['setup not finished', gift, '/app', { onboardingCompleted: false }],
    ['the referral-code question', gift, '/app', { referralPromptPending: true }],
  ])('stays away: %s', async (_name, letter, path, over) => {
    answer(letter);
    auth(over);
    const { client } = renderAt(path);
    await settled(client);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(billingApi.giftSeen).not.toHaveBeenCalled();
  });

  it('still opens on the web after the phone has shown it', async () => {
    answer({ ...gift, seenOnPhone: true });
    renderAt('/app');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('never opens over another dialog, and is not used up', async () => {
    const { client } = renderAt('/app', <div role="dialog" aria-modal="true" aria-label="Add transaction" />);
    await settled(client);
    expect(screen.queryByTestId('gift-letter')).not.toBeInTheDocument();
    expect(billingApi.giftSeen).not.toHaveBeenCalled();
  });
});
