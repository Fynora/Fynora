import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, notesApi } from '../../api/endpoints';
import { NOTES_QUERY_KEY, useNotes, useOpenQuickNote, useQuickNotesOn } from './useQuickNotes';

jest.mock('../../api/endpoints', () => ({
  notesApi: { list: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
const mockNav = { navigate: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNav }));

const plan = (features: Record<string, boolean>) => ({ planCode: 'FREE', planName: 'Free', features });
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => client.clear());

describe('whether quick notes are on', () => {
  it('is on when the plan names QUICK_NOTES', async () => {
    jest.mocked(entitlementsApi.mine).mockResolvedValue(plan({ QUICK_NOTES: true }));
    const { result } = renderHook(() => useQuickNotesOn(), { wrapper });
    expect(result.current).toEqual({ on: false, known: false, failed: false });
    await waitFor(() => expect(result.current).toEqual({ on: true, known: true, failed: false }));
  });

  it.each([[{}], [{ QUICK_NOTES: false }], [{ FYN_CHAT: true }]])('is off, and known to be, for %j', async (features) => {
    jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(features));
    const { result } = renderHook(() => useQuickNotesOn(), { wrapper });
    await waitFor(() => expect(result.current).toEqual({ on: false, known: true, failed: false }));
  });

  it('is not known while the plan could not be read', async () => {
    jest.mocked(entitlementsApi.mine).mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useQuickNotesOn(), { wrapper });
    await waitFor(() => expect(client.getQueryState(['entitlements'])?.status).toBe('error'));
    expect(result.current).toEqual({ on: false, known: false, failed: true });
  });

  it('does not call a plan it already has failed when reading it again fails', async () => {
    // On the test's clock: the failed read reaches the hook through a timer, and must have done so here.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      client.setQueryData(['entitlements'], plan({ QUICK_NOTES: true }));
      jest.mocked(entitlementsApi.mine).mockRejectedValue(new Error('offline'));
      const seen: boolean[] = [];
      const { result } = renderHook(() => {
        seen.push(client.getQueryState(['entitlements'])?.status === 'error');
        return useQuickNotesOn();
      }, { wrapper });
      await act(async () => {
        void client.refetchQueries({ queryKey: ['entitlements'] });
        await jest.advanceTimersByTimeAsync(50);
      });
      // The hook was drawn again after the read had failed.
      expect(seen[seen.length - 1]).toBe(true);
      expect(result.current).toEqual({ on: true, known: true, failed: false });
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads the plan the rest of the app already has', () => {
    client.setQueryData(['entitlements'], plan({ QUICK_NOTES: true }));
    const { result } = renderHook(() => useQuickNotesOn(), { wrapper });
    expect(result.current).toEqual({ on: true, known: true, failed: false });
  });
});

describe('the notes kept on the phone', () => {
  it('asks for them only when told to', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [], total: 0, count: 0 });
    const { result, rerender } = renderHook(({ on }: { on: boolean }) => useNotes(on), { wrapper, initialProps: { on: false } });
    expect(notesApi.list).not.toHaveBeenCalled();
    rerender({ on: true });
    await waitFor(() => expect(result.current.data).toEqual({ notes: [], total: 0, count: 0 }));
    expect(client.getQueryData(NOTES_QUERY_KEY)).toEqual({ notes: [], total: 0, count: 0 });
  });
});

describe('opening the typing screen', () => {
  it('opens it over whatever is on screen, each opening with its own number', () => {
    const { result } = renderHook(() => useOpenQuickNote(), { wrapper });
    result.current();
    expect(mockNav.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });
});
