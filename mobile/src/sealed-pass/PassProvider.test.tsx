import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Pressable, Text, type AppStateStatus } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CLAIM_RETRY_MS, PASS_CODE_KEY, PassProvider, usePass } from './PassProvider';
import { passApi } from '../api/endpoints';
import { AppAlert } from '../lib/appAlert';
import { safeStorage } from '../lib/safeStorage';

jest.mock('../api/endpoints', () => ({ passApi: { claim: jest.fn() } }));
const mockAuth: { value: { token: string | null; phoneVerified: boolean; dismissReferralPrompt: jest.Mock } } = {
  value: { token: null, phoneVerified: false, dismissReferralPrompt: jest.fn() },
};
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockAuth.value }));
const mockStore = new Map<string, string>();
jest.mock('../lib/safeStorage', () => ({
  safeStorage: {
    getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
    removeItem: jest.fn(async (k: string) => { mockStore.delete(k); }),
  },
}));

const CODE = 'K7MPXRT4WD';
const RECEIVED = { question: 'EATING_OUT' as const, senderFirstName: 'Asha', friendDays: 30, senderDays: 30, used: false };
const claim = jest.mocked(passApi.claim);
const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
let client: QueryClient;
let onAppState: (s: AppStateStatus) => void = () => {};

function Opener() {
  const { carry } = usePass();
  return <Pressable accessibilityRole="button" onPress={() => carry(CODE)}><Text>take</Text></Pressable>;
}
const tree = () => <QueryClientProvider client={client}><PassProvider><Opener /></PassProvider></QueryClientProvider>;
const signedIn = (phoneVerified = true) => { mockAuth.value = { ...mockAuth.value, token: 't', phoneVerified }; };
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  mockStore.clear();
  alert.mockClear();
  claim.mockReset().mockResolvedValue(RECEIVED);
  mockAuth.value = { token: null, phoneVerified: false, dismissReferralPrompt: jest.fn() };
  client = new QueryClient();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    onAppState = listener as typeof onAppState;
    return { remove: jest.fn() } as never;
  });
});
afterEach(() => jest.useRealTimers());

describe('carrying a pass through sign-up', () => {
  it('claims it as soon as the phone is verified, and not before', async () => {
    const view = render(tree());
    await settle();
    fireEvent.press(screen.getByText('take'));
    signedIn(false); view.rerender(tree());
    await settle();
    expect(claim).not.toHaveBeenCalled();
    signedIn(); view.rerender(tree());
    await waitFor(() => expect(mockStore.has(PASS_CODE_KEY)).toBe(false));
    expect(claim).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenCalledWith(CODE);
    expect(mockAuth.value.dismissReferralPrompt).toHaveBeenCalled();
  });

  it('survives the app being closed in between', async () => {
    const first = render(tree());
    await settle();
    fireEvent.press(screen.getByText('take'));
    await settle();
    first.unmount();
    signedIn();
    render(tree());
    await waitFor(() => expect(claim).toHaveBeenCalledWith(CODE));
  });

  it('keeps the pass just opened over an older one still being read from storage', async () => {
    let finish: (v: string) => void = () => {};
    jest.mocked(safeStorage.getItem).mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const view = render(tree());
    fireEvent.press(screen.getByText('take'));
    await act(async () => finish('ZZZZZZZZZZ'));
    signedIn(); view.rerender(tree());
    await waitFor(() => expect(claim).toHaveBeenCalledWith(CODE));
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it("says why when it is refused, in the server's words, and does not ask again", async () => {
    claim.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: 'You already have a pass.' } } });
    mockStore.set(PASS_CODE_KEY, CODE);
    signedIn();
    render(tree());
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Your pass was not added', 'You already have a pass.'));
    expect(mockStore.has(PASS_CODE_KEY)).toBe(false);
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, { status: 500 }, { status: 429 }, { status: 401 }, { status: 403 }])('keeps it and tries again after %j', async (response) => {
    jest.useFakeTimers();
    claim.mockRejectedValue({ response });
    mockStore.set(PASS_CODE_KEY, CODE);
    signedIn();
    render(tree());
    await act(async () => { await jest.advanceTimersByTimeAsync(10); });
    expect(mockStore.get(PASS_CODE_KEY)).toBe(CODE);
    expect(alert).not.toHaveBeenCalled();
    claim.mockResolvedValue(RECEIVED);
    await act(async () => { await jest.advanceTimersByTimeAsync(CLAIM_RETRY_MS + 10); });
    expect(mockStore.has(PASS_CODE_KEY)).toBe(false);
  });

  it('tries at once when the app is opened again, without waiting out the pause', async () => {
    claim.mockRejectedValueOnce(new Error('offline'));
    mockStore.set(PASS_CODE_KEY, CODE);
    signedIn();
    render(tree());
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1));
    await settle();
    act(() => onAppState('active'));
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(2));
  });

  it('forgets it at sign-out, so the next person on this phone does not get it', async () => {
    claim.mockRejectedValue(new Error('offline'));
    signedIn();
    const view = render(tree());
    await settle();
    fireEvent.press(screen.getByText('take'));
    await settle();
    mockAuth.value = { ...mockAuth.value, token: null, phoneVerified: false };
    view.rerender(tree());
    await waitFor(() => expect(mockStore.has(PASS_CODE_KEY)).toBe(false));
    const before = claim.mock.calls.length;
    signedIn(); view.rerender(tree());
    await settle();
    expect(claim).toHaveBeenCalledTimes(before);
  });

  it('does nothing at all for anyone without a pass', async () => {
    signedIn();
    render(tree());
    await settle();
    expect(claim).not.toHaveBeenCalled();
  });
});
