import type { ReactNode } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { dashboardApi } from '../api/endpoints';
import { DashboardScreen } from '../screens/DashboardScreen';
import type { DashboardSummary } from '../types';
import { forgetDashboardSwitch, useMoneyFlowDashboard } from './dashboardSwitch';

jest.mock('../api/endpoints', () => ({
  dashboardApi: { summary: jest.fn() },
  reportsApi: { availableMonths: jest.fn(() => Promise.resolve([])), forMonth: jest.fn() },
  transactionsApi: { search: jest.fn() },
}));
// The page's own reading of the summary, without its sections: what matters here is that it asks for it too.
const mockOpened = jest.fn();
jest.mock('../screens/MoneyFlowScreen', () => {
  const { useEffect } = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  const { useMoneyMonth } = jest.requireActual('./useMoneyMonth');
  return {
    MoneyFlowScreen: () => {
      const { status, retry } = useMoneyMonth();
      useEffect(() => { mockOpened(); }, []);
      return <Text onPress={retry}>{`new page ${status}`}</Text>;
    },
  };
});
jest.mock('../screens/ClassicDashboardScreen', () => {
  const { Text } = jest.requireActual('react-native');
  return { ClassicDashboardScreen: () => <Text>classic page</Text> };
});
const mockStored = new Map<string, string>();
jest.mock('./safeStorage', () => ({
  safeStorage: {
    getItem: jest.fn((k: string) => Promise.resolve(mockStored.get(k) ?? null)),
    setItem: jest.fn((k: string, v: string) => { mockStored.set(k, v); return Promise.resolve(); }),
    removeItem: jest.fn((k: string) => { mockStored.delete(k); return Promise.resolve(); }),
  },
}));

const summary = dashboardApi.summary as jest.Mock;
const answer = (moneyFlowEnabled?: boolean) => ({ netWorth: 1, moneyFlowEnabled }) as DashboardSummary;

function open(saved?: DashboardSummary) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  if (saved) client.setQueryData(['dashboard-summary'], saved, { updatedAt: 1 });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const seen: string[] = [];
  const view = renderHook(() => { const v = useMoneyFlowDashboard(); seen.push(v); return v; }, { wrapper });
  return { ...view, client, seen };
}

beforeEach(() => { mockStored.clear(); summary.mockReset(); mockOpened.mockClear(); });
afterEach(() => act(() => onlineManager.setOnline(true)));

it('shows the new dashboard when the server says on', async () => {
  summary.mockResolvedValue(answer(true));
  const { result } = open();
  await waitFor(() => expect(result.current).toBe('new'));
});

it('shows the classic dashboard when the server says off', async () => {
  summary.mockResolvedValue(answer(false));
  const { result, seen } = open();
  await waitFor(() => expect(result.current).toBe('classic'));
  expect(seen).not.toContain('new');
});

it('changes at the next refresh, without a restart', async () => {
  summary.mockResolvedValueOnce(answer(true)).mockResolvedValueOnce(answer(false));
  const { result, client } = open();
  await waitFor(() => expect(result.current).toBe('new'));
  await act(() => client.refetchQueries({ queryKey: ['dashboard-summary'] }));
  await waitFor(() => expect(result.current).toBe('classic'));
});

it('uses the last value it saw when there is no answer', async () => {
  summary.mockResolvedValue(answer(false));
  const first = open();
  await waitFor(() => expect(first.result.current).toBe('classic'));
  first.unmount();

  act(() => onlineManager.setOnline(false));
  const { result, seen } = open();
  expect(result.current).toBe('waiting');
  await waitFor(() => expect(result.current).toBe('classic'));
  expect(seen).not.toContain('new');
});

it('waits when it has never had an answer', async () => {
  summary.mockReturnValue(new Promise(() => {}));
  const { result } = open();
  await act(async () => {});
  expect(result.current).toBe('waiting');
});

it('opens the new dashboard, which can say what went wrong, when the first answer never comes', async () => {
  summary.mockRejectedValue(new Error('500'));
  const { result } = open();
  await waitFor(() => expect(result.current).toBe('new'));
});

it('treats a saved answer from the old app as no answer', async () => {
  let reply: (s: DashboardSummary) => void = () => {};
  summary.mockReturnValue(new Promise<DashboardSummary>((r) => { reply = r; }));
  const { result, seen } = open(answer());
  await act(async () => {});
  expect(result.current).toBe('waiting');
  await act(async () => reply(answer(true)));
  await waitFor(() => expect(result.current).toBe('new'));
  expect(seen).not.toContain('classic');
});

it('forgets the last value on sign-out', async () => {
  summary.mockResolvedValue(answer(false));
  const first = open();
  await waitFor(() => expect(first.result.current).toBe('classic'));
  first.unmount();
  await forgetDashboardSwitch();
  summary.mockReturnValue(new Promise(() => {}));
  const { result } = open();
  await act(async () => {});
  expect(result.current).toBe('waiting');
});

describe('Home, whose page asks for the same summary', () => {
  const after = <T,>(ms: number, settle: () => T) => new Promise<T>((resolve, reject) => {
    setTimeout(() => { try { resolve(settle()); } catch (e) { reject(e as Error); } }, ms);
  });
  const fails = () => after(20, () => { throw new Error('500'); });
  const pause = (ms: number) => act(() => after(ms, () => {}));

  function openHome(client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } })) {
    return { client, ...render(<QueryClientProvider client={client}><DashboardScreen /></QueryClientProvider>) };
  }

  it('opens the page once and stops asking when the server keeps failing', async () => {
    summary.mockImplementation(fails);
    openHome();
    expect(screen.getByTestId('dashboard-waiting')).toBeOnTheScreen();
    await pause(500);
    // The switch's own request, and the one the page makes as it opens.
    expect({ requests: summary.mock.calls.length, opened: mockOpened.mock.calls.length }).toEqual({ requests: 2, opened: 1 });
    expect(screen.getByText('new page failed')).toBeOnTheScreen();
  });

  it('keeps the page while it tries again, and follows the answer that then comes', async () => {
    summary.mockImplementation(fails);
    const { client } = openHome();
    await screen.findByText(/new page/);
    await pause(100);

    summary.mockImplementation(() => after(20, () => answer(true)));
    fireEvent.press(screen.getByText('new page failed'));
    await screen.findByText('new page ready');
    expect(mockOpened).toHaveBeenCalledTimes(1);

    summary.mockImplementation(() => after(20, () => answer(false)));
    await act(() => client.refetchQueries({ queryKey: ['dashboard-summary'] }));
    expect(await screen.findByText('classic page')).toBeOnTheScreen();
  });

  it('goes from the failed page to the classic one when that is the first answer', async () => {
    summary.mockImplementation(fails);
    openHome();
    await screen.findByText(/new page/);
    await pause(100);
    summary.mockImplementation(() => after(20, () => answer(false)));
    fireEvent.press(screen.getByText('new page failed'));
    expect(await screen.findByText('classic page')).toBeOnTheScreen();
  });

  it('keeps the page opened without a connection when the connection returns', async () => {
    act(() => onlineManager.setOnline(false));
    summary.mockImplementation(() => after(20, () => answer(true)));
    openHome();
    await screen.findByText('new page failed');
    act(() => onlineManager.setOnline(true));
    await screen.findByText('new page ready');
    expect(mockOpened).toHaveBeenCalledTimes(1);
  });

  it('opens once when the server answers without naming a dashboard', async () => {
    summary.mockImplementation(() => after(20, () => answer()));
    const { client } = openHome();
    await screen.findByText('new page ready');
    await act(() => client.refetchQueries({ queryKey: ['dashboard-summary'] }));
    expect(mockOpened).toHaveBeenCalledTimes(1);
  });

  it('waits again for the next account after a sign-out', async () => {
    summary.mockImplementation(fails);
    const { client, unmount } = openHome();
    await screen.findByText(/new page/);
    await pause(100);
    // What AuthContext does: the tabs go away, and so does everything the account left behind.
    unmount();
    client.clear();
    await forgetDashboardSwitch();

    summary.mockImplementation(() => after(60, () => answer(false)));
    openHome(client);
    await pause(20);
    expect(screen.getByTestId('dashboard-waiting')).toBeOnTheScreen();
    expect(await screen.findByText('classic page')).toBeOnTheScreen();
    expect(mockOpened).toHaveBeenCalledTimes(1);
  });
});
