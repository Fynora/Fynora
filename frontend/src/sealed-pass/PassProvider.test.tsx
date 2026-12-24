import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CLAIM_RETRY_MS, PASS_CODE_KEY, PassNotice, PassProvider, usePass } from './PassProvider';
import { passApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({ passApi: { claim: vi.fn() } }));
const auth = vi.hoisted(() => ({ value: { token: null as string | null, phoneVerified: false, dismissReferralPrompt: () => {} } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.value }));

const RECEIVED = { question: 'EATING_OUT' as const, senderFirstName: 'Asha', friendDays: 30, senderDays: 30, used: false };
function Opener() { const { carry } = usePass(); return <button onClick={() => carry('K7MPXRT4WD')}>take</button>; }
const tree = () => (
  <StrictMode><MemoryRouter><QueryClientProvider client={client}><PassProvider><PassNotice /><Opener /></PassProvider></QueryClientProvider></MemoryRouter></StrictMode>
);
let client: QueryClient;
const signedIn = (phoneVerified = true) => { auth.value = { ...auth.value, token: 't', phoneVerified }; };

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  auth.value = { token: null, phoneVerified: false, dismissReferralPrompt: vi.fn() };
  client = new QueryClient();
  vi.mocked(passApi.claim).mockResolvedValue(RECEIVED);
});
afterEach(() => vi.useRealTimers());

describe('carrying a pass through sign-up', () => {
  it('claims it as soon as the phone is verified, and not before', async () => {
    const { rerender } = render(tree());
    act(() => screen.getByText('take').click());
    signedIn(false); rerender(tree());
    expect(passApi.claim).not.toHaveBeenCalled();
    signedIn(); rerender(tree());
    await waitFor(() => expect(sessionStorage.getItem(PASS_CODE_KEY)).toBeNull());
    expect(passApi.claim).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(auth.value.dismissReferralPrompt).toHaveBeenCalled();
  });

  it('survives a reload in between', async () => {
    const first = render(tree());
    act(() => screen.getByText('take').click());
    first.unmount();
    signedIn();
    render(tree());
    await waitFor(() => expect(passApi.claim).toHaveBeenCalledWith('K7MPXRT4WD'));
  });

  it("says why when it is refused, in the server's words, and does not ask again", async () => {
    vi.mocked(passApi.claim).mockRejectedValue({ response: { status: 409, data: { message: 'You already have a pass.' } } });
    sessionStorage.setItem(PASS_CODE_KEY, 'K7MPXRT4WD');
    signedIn();
    render(tree());
    expect(await screen.findByText('You already have a pass.')).toBeInTheDocument();
    expect(sessionStorage.getItem(PASS_CODE_KEY)).toBeNull();
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(screen.queryByText('You already have a pass.')).toBeNull();
  });

  it.each([undefined, { status: 500 }, { status: 429 }, { status: 401 }, { status: 403 }])('keeps it and tries again after %j', async (response) => {
    vi.useFakeTimers();
    vi.mocked(passApi.claim).mockRejectedValue({ response });
    sessionStorage.setItem(PASS_CODE_KEY, 'K7MPXRT4WD');
    signedIn();
    render(tree());
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(sessionStorage.getItem(PASS_CODE_KEY)).toBe('K7MPXRT4WD');
    vi.mocked(passApi.claim).mockResolvedValue(RECEIVED);
    await act(async () => { await vi.advanceTimersByTimeAsync(CLAIM_RETRY_MS + 10); });
    expect(sessionStorage.getItem(PASS_CODE_KEY)).toBeNull();
  });

  it('forgets it at sign-out, so the next person on this computer does not get it', async () => {
    vi.mocked(passApi.claim).mockRejectedValue(new Error('offline'));
    signedIn();
    const { rerender } = render(tree());
    act(() => screen.getByText('take').click());
    auth.value = { ...auth.value, token: null, phoneVerified: false };
    rerender(tree());
    await waitFor(() => expect(sessionStorage.getItem(PASS_CODE_KEY)).toBeNull());
  });

  it('does nothing at all for anyone without a pass', () => {
    signedIn();
    render(tree());
    expect(passApi.claim).not.toHaveBeenCalled();
  });
});
