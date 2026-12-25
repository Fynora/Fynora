import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, fynApi, fynChatApi } from '../api/endpoints';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { TabBarSpaceContext } from '../navigation/useTabBarSpace';
import { asked, home, NOVEMBER, RENT } from '../test/fynData';
import { fynPlan } from '../test/fynOn';
import { FynScreen } from './FynScreen';

/** Ask Fyn with tapped answers on. FynScreen.test.tsx covers the screen while they are off. */
jest.mock('../api/endpoints', () => ({
  fynChatApi: { send: jest.fn(), history: jest.fn(), sendScreenshot: jest.fn(), setFeedback: jest.fn() },
  fynApi: { home: jest.fn(), ask: jest.fn(), chats: jest.fn(), chat: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
  aiInsightsApi: { lookAt: jest.fn().mockResolvedValue({ rows: [], orderedByAi: false }) },
  insightsApi: { acknowledgements: jest.fn().mockResolvedValue([]) },
  inflowApi: { kinds: jest.fn().mockResolvedValue([]) },
  recurringApi: {}, categoriesApi: {}, peopleApi: {}, transactionsApi: {}, userApi: {},
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
const mockNav = { goBack: jest.fn(), navigate: jest.fn() };
let mockParams: object | undefined;
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNav, useRoute: () => ({ params: mockParams }) }));

let client: QueryClient;
const tree = () => (
  <TabBarSpaceContext.Provider value={92}><QueryClientProvider client={client}><FynScreen /></QueryClientProvider></TabBarSpaceContext.Provider>
);
function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(tree());
}
const tap = async (name: string | RegExp) => { fireEvent.press(await screen.findByRole('button', { name })); };
const spending = () => screen.findAllByRole('header', { name: 'Spending in November 2026' });

afterEach(() => client.clear());
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 812, scale: 3, fontScale: 1 });
  mockParams = undefined;
  jest.mocked(entitlementsApi.mine).mockResolvedValue(fynPlan(true));
  jest.mocked(fynApi.home).mockResolvedValue(home());
  jest.mocked(fynApi.ask).mockResolvedValue(asked());
  jest.mocked(fynApi.chats).mockResolvedValue({ chats: [], more: false });
});

it('shows the new screen, blocked from capture, and leaves the old chat alone', async () => {
  show();
  expect(await screen.findByRole('header', { name: 'All checked' })).toBeOnTheScreen();
  expect(usePreventScreenCapture).toHaveBeenCalled();
  expect(fynChatApi.history).not.toHaveBeenCalled();
  await tap('Back');
  expect(mockNav.goBack).toHaveBeenCalled();
});

it('shows neither screen until it knows which', async () => {
  jest.mocked(entitlementsApi.mine).mockReturnValue(new Promise(() => {}));
  show();
  await act(async () => {});
  expect(fynApi.home).not.toHaveBeenCalled();
  expect(fynChatApi.history).not.toHaveBeenCalled();
  expect(screen.queryByText(/isn't included/)).toBeNull();
});

it('asks the question it was opened with, once, and the next one in a new chat', async () => {
  mockParams = { ask: NOVEMBER, nonce: 1 };
  const { rerender } = show();
  await spending();
  rerender(tree());
  expect(fynApi.ask).toHaveBeenCalledTimes(1);
  expect(fynApi.ask).toHaveBeenLastCalledWith(NOVEMBER, undefined);
  mockParams = { ask: RENT, nonce: 2 };
  jest.mocked(fynApi.ask).mockResolvedValue(asked({ question: RENT.text }));
  rerender(tree());
  await waitFor(() => expect(fynApi.ask).toHaveBeenCalledTimes(2));
  expect(fynApi.ask).toHaveBeenLastCalledWith(RENT, undefined);
  expect(await spending()).toHaveLength(1);
});

it('starts afresh when opened again without a question', async () => {
  mockParams = { ask: NOVEMBER, nonce: 1 };
  const { rerender } = show();
  await spending();
  mockParams = { nonce: 2 };
  rerender(tree());
  expect(await screen.findByRole('header', { name: 'All checked' })).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Spending in November 2026' })).toBeNull();
});

it('starts a new chat from the header', async () => {
  show();
  await tap(NOVEMBER.text);
  await spending();
  await tap('New chat');
  expect(await screen.findByRole('header', { name: 'All checked' })).toBeOnTheScreen();
});

describe('past chats', () => {
  const chat = (id: string, title: string) => ({ id, title, updatedAt: new Date().toISOString() });
  it('are listed by day, page by page, and open in place', async () => {
    jest.mocked(fynApi.chats).mockResolvedValueOnce({ chats: [chat('a', 'Rent in October')], more: true })
      .mockResolvedValueOnce({ chats: [chat('b', 'My budgets')], more: false });
    jest.mocked(fynApi.chat).mockResolvedValue({ id: 'b', title: 'My budgets', turns: [
      { id: '1', role: 'user', content: 'Am I over?', feedback: null, answer: null, createdAt: '2026-12-20T10:00:00Z' },
      { id: '2', role: 'assistant', content: 'No, you are not.', feedback: null, answer: null, createdAt: '2026-12-20T10:00:00Z' },
    ] });
    show();
    await screen.findByRole('header', { name: 'All checked' });
    expect(fynApi.chats).not.toHaveBeenCalled();
    await tap('Past chats');
    expect(await screen.findByText('Rent in October')).toBeOnTheScreen();
    expect(screen.getByText('Today')).toBeOnTheScreen();
    await tap('Show older chats');
    await tap('My budgets');
    expect(fynApi.chat).toHaveBeenCalledWith('b');
    expect(await screen.findByText('No, you are not.')).toBeOnTheScreen();
    expect(screen.queryByText('Rent in October')).toBeNull();
  });

  it('say so when there are none, or when they could not load', async () => {
    jest.mocked(fynApi.chats).mockRejectedValueOnce(new Error('offline'));
    show();
    await screen.findByRole('header', { name: 'All checked' });
    await tap('Past chats');
    expect(await screen.findByText("We couldn't load your past chats.")).toBeOnTheScreen();
    await tap('Try again');
    expect(await screen.findByText('Your chats will be here.')).toBeOnTheScreen();
  });
});
