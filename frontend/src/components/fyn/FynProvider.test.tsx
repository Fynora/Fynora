import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { aiInsightsApi, entitlementsApi, fynApi, fynChatApi, insightsApi } from '../../api/endpoints';
import Fyn from '../../pages/Fyn';
import { asked, home, NOVEMBER, RENT } from '../../test/fynData';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import { FynWidget } from '../FynWidget';
import { FynPanel } from './FynPanel';
import { FynProvider } from './FynProvider';
import { useFyn } from './useFyn';

// A plain function, not a spy: Vitest reports a spy's rejected promise as the test's own failure when an
// infinite query is what called it.
const past = vi.hoisted(() => ({ chats: (_page: number): Promise<unknown> => Promise.resolve({ chats: [], more: false }) }));
vi.mock('../../api/endpoints', () => ({
  fynApi: { home: vi.fn(), ask: vi.fn(), chats: (page: number) => past.chats(page), chat: vi.fn() },
  fynChatApi: { send: vi.fn(), sendScreenshot: vi.fn(), setFeedback: vi.fn(), history: vi.fn() },
  entitlementsApi: { mine: vi.fn() },
  aiInsightsApi: { lookAt: vi.fn() },
  insightsApi: { acknowledgements: vi.fn() },
  inflowApi: { kinds: vi.fn().mockResolvedValue([]) },
  recurringApi: {}, categoriesApi: {}, peopleApi: {}, transactionsApi: {}, userApi: {},
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User', email: 'sample@example.com' }) }));
vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));
vi.mock('../../lib/trackFunnel', () => ({ trackFunnel: vi.fn() }));

const plan = (features: Record<string, boolean>) =>
  vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'FREE', planName: 'Free', features });
const on = () => plan({ FYN_CHAT: true, FYN_ANSWERS: true });

function Asks() {
  const fyn = useFyn();
  return <button onClick={() => fyn.ask(RENT)}>{fyn.on ? 'Ask about rent' : 'Fyn is off'}</button>;
}
const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
function show(at = '/app') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={client}>
        <FynProvider>
          <FynWidget /><Asks /><Where />
          <Routes><Route path="/app/fyn" element={<Fyn />} /><Route path="*" element={<p>A page</p>} /></Routes>
          <FynPanel />
        </FynProvider>
      </QueryClientProvider>
    </MemoryRouter>);
}
const openIt = async () => {
  await screen.findByRole('button', { name: 'Ask about rent' });
  await userEvent.click(screen.getByRole('button', { name: 'Ask Fyn' }));
};
const WIDE = '(min-width: 1680px)';
const wide = () => mockMatchMedia({ [WIDE]: true });

beforeEach(() => {
  vi.clearAllMocks();
  on();
  vi.mocked(fynApi.home).mockResolvedValue(home());
  vi.mocked(fynApi.ask).mockResolvedValue(asked());
  past.chats = () => Promise.resolve({ chats: [], more: false });
  vi.mocked(fynChatApi.history).mockResolvedValue({ conversationId: null, turns: [] });
  vi.mocked(aiInsightsApi.lookAt).mockResolvedValue({ rows: [], orderedByAi: false });
  vi.mocked(insightsApi.acknowledgements).mockResolvedValue([]);
});

describe('while the switch is off', () => {
  it.each([[{ FYN_CHAT: true }], [{ FYN_CHAT: true, FYN_ANSWERS: false }], [{ FYN_ANSWERS: true }]])('Fyn is as it was: %o', async (features) => {
    plan(features as Record<string, boolean>);
    show();
    await waitFor(() => expect(entitlementsApi.mine).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: 'Ask Fyn' }));
    if ('FYN_CHAT' in features) expect(await screen.findByText("What's my balance?")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fyn is off' })).toBeInTheDocument();
    expect(fynApi.home).not.toHaveBeenCalled();
  });
  it('the page goes back to the dashboard', async () => {
    plan({ FYN_CHAT: true });
    show('/app/fyn');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/app$/));
  });
});

describe('the panel', () => {
  it('sits beside the page where there is room, and gives focus back when closed', async () => {
    const restore = wide();
    show();
    await openIt();
    const panel = await screen.findByRole('complementary', { name: 'Ask Fyn' });
    expect(within(panel).getByRole('heading', { name: 'Ask Fyn' })).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Ask Fyn' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask Fyn' })).toHaveFocus();
    restore();
  });

  it('closes when its button is pressed again, instead of starting over', async () => {
    const restore = wide();
    show();
    await openIt();
    await screen.findByRole('complementary', { name: 'Ask Fyn' });
    await userEvent.click(screen.getByRole('button', { name: 'Ask Fyn' }));
    expect(screen.queryByRole('complementary', { name: 'Ask Fyn' })).toBeNull();
    restore();
  });

  it('is a dialog over the page where there is not', async () => {
    show();
    await openIt();
    expect(await screen.findByRole('dialog', { name: 'Ask Fyn' })).toHaveAttribute('aria-modal', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask Fyn' })).toHaveFocus();
  });

  it('asks about what another part of the page shows, in a new chat', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask about rent' }));
    expect(await screen.findByRole('dialog', { name: 'Ask Fyn' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
    expect(fynApi.ask).toHaveBeenCalledExactlyOnceWith(RENT, undefined);
  });

  it('starts on the opening screen each time it is opened', async () => {
    show();
    await openIt();
    await userEvent.click(await screen.findByRole('button', { name: NOVEMBER.text }));
    await screen.findByRole('heading', { name: 'Spending in November 2026' });
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await openIt();
    expect(await screen.findByRole('heading', { name: 'All checked' })).toBeInTheDocument();
  });

  it('opens as a full page with the same chat', async () => {
    show();
    await openIt();
    await userEvent.click(await screen.findByRole('button', { name: NOVEMBER.text }));
    await screen.findByRole('heading', { name: 'Spending in November 2026' });
    await userEvent.click(screen.getByRole('button', { name: 'Open as a full page' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/app/fyn');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
  });
});

describe('the full page', () => {
  const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  beforeEach(() => { past.chats = (page) => Promise.resolve(page === 0
    ? { chats: [{ id: 'a', title: 'Spending in November 2026', updatedAt: at(0) }], more: true }
    : { chats: [{ id: 'b', title: 'Budgets in 2020', updatedAt: '2020-06-01T00:00:00Z' }], more: false }); });

  it('lists past chats, loads more, and opens one', async () => {
    vi.mocked(fynApi.chat).mockResolvedValue({ id: 'b', title: 'B', turns: [
      { id: '1', role: 'user', content: 'An old question', feedback: null, answer: null, createdAt: at(9) },
      { id: '2', role: 'assistant', content: 'An old reply', feedback: null, answer: null, createdAt: at(9) }] });
    show('/app/fyn');
    const chats = await screen.findByRole('navigation', { name: 'Past chats' });
    expect(await within(chats).findByRole('button', { name: 'Spending in November 2026' })).toBeInTheDocument();
    expect(within(chats).getByText('Today')).toBeInTheDocument();
    await userEvent.click(within(chats).getByRole('button', { name: 'Show older chats' }));
    await userEvent.click(await within(chats).findByRole('button', { name: 'Budgets in 2020' }));
    expect(within(chats).getByText('June 2020')).toBeInTheDocument();
    expect(await screen.findByText('An old reply')).toBeInTheDocument();
    expect(within(chats).getByRole('button', { name: 'Budgets in 2020' })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(within(chats).getByRole('button', { name: 'New chat' }));
    expect(await screen.findByRole('heading', { name: 'All checked' })).toBeInTheDocument();
  });

  it('asks there, without a panel over it', async () => {
    show('/app/fyn');
    await userEvent.click(await screen.findByRole('button', { name: 'Ask about rent' }));
    expect(await screen.findByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when past chats could not be loaded', async () => {
    past.chats = () => Promise.reject(new Error('x'));
    show('/app/fyn');
    expect(await screen.findByText("We couldn't load your past chats.")).toBeInTheDocument();
  });
});
