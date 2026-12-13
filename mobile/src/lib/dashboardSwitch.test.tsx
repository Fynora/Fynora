import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { dashboardApi } from '../api/endpoints';
import type { DashboardSummary } from '../types';
import { forgetDashboardSwitch, useMoneyFlowDashboard } from './dashboardSwitch';

jest.mock('../api/endpoints', () => ({ dashboardApi: { summary: jest.fn() } }));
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

beforeEach(() => { mockStored.clear(); summary.mockReset(); });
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
