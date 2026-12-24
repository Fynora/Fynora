import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Pass from './Pass';
import { passApi, type PassPreview } from '../api/endpoints';
import { PassContext } from '../sealed-pass/PassProvider';

vi.mock('../api/endpoints', () => ({
  passApi: { mine: vi.fn(), create: vi.fn(), claim: vi.fn(), answer: vi.fn(), preview: vi.fn(), seen: vi.fn() },
}));
const auth = vi.hoisted(() => ({ value: { token: null as string | null, phoneVerified: false, bootstrapping: false } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.value }));

const OPEN: PassPreview = {
  open: true, senderFirstName: 'Asha', question: 'EATING_OUT', friendDays: 30, senderDays: 30, lastDay: '2027-01-23',
};
const CLOSED: PassPreview = { open: false, senderFirstName: null, question: null, friendDays: null, senderDays: null, lastDay: null };
const carry = vi.fn();

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname} {JSON.stringify(l.state)}</p>;
}
function show(address = '/pass?c=K7MPXRT4WD') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PassContext.Provider value={{ carry, notice: null, dismissNotice: () => {} }}>
        <MemoryRouter initialEntries={[address]}>
          <Routes><Route path="/pass" element={<Pass />} /><Route path="*" element={<Where />} /></Routes>
        </MemoryRouter>
      </PassContext.Provider>
    </QueryClientProvider>);
}
function reduceMotion(on: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: on && query.includes('reduce'), media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList);
}
async function openIt() {
  fireEvent.click(await screen.findByRole('button', { name: 'Open the envelope' }));
  await screen.findByRole('heading', { name: 'Find out from your own statement' });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.value = { token: null, phoneVerified: false, bootstrapping: false };
  vi.mocked(passApi.preview).mockResolvedValue(OPEN);
  vi.mocked(passApi.seen).mockResolvedValue(undefined);
  reduceMotion(true);
});
afterEach(() => vi.restoreAllMocks());

describe('the closed envelope', () => {
  it('says who sent it and what Fynora is, before anything is asked, and keeps the question shut', async () => {
    const { container } = show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Asha sealed a question for you' })).toBeInTheDocument();
    expect(screen.getByText(/shows where your money went\. No bank login/)).toBeInTheDocument();
    expect(container.textContent).not.toContain('eating out');
    expect(passApi.seen).not.toHaveBeenCalled();
  });

  it('works without a name', async () => {
    vi.mocked(passApi.preview).mockResolvedValue({ ...OPEN, senderFirstName: null });
    show();
    expect(await screen.findByRole('heading', { name: 'A friend sealed a question for you' })).toBeInTheDocument();
    await openIt();
    expect(screen.getByText("Your friend")).toBeInTheDocument();
  });

  it('cannot be opened while it is still loading', () => {
    vi.mocked(passApi.preview).mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'A question only your statement can answer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open the envelope' })).toBeNull();
  });
});

describe('opened', () => {
  it('shows the question, what each side gets and what the sender may guess', async () => {
    show();
    await openIt();
    expect(screen.getByText('What did eating out really cost?')).toBeInTheDocument();
    expect(screen.getByText('30 days of Plus when you save your first statement. It ends by itself.')).toBeInTheDocument();
    expect(screen.getByText('Gets 30 days of Plus too, so she may guess it was you. She never sees your statement or your answer.'.replace(/she/gi, (m) => (m === 'She' ? 'They' : 'they')).replace('never sees', 'never see'))).toBeInTheDocument();
    expect(screen.getByText('K7MPX RT4WD')).toBeInTheDocument();
    expect(passApi.seen).toHaveBeenCalledWith('K7MPXRT4WD', 'OPENED');
  });

  it('mentions no reward when the sender gets none', async () => {
    vi.mocked(passApi.preview).mockResolvedValue({ ...OPEN, friendDays: 60, senderDays: 0 });
    show();
    await openIt();
    expect(screen.getByText(/Is told that a pass was used, so they may guess it was you/)).toBeInTheDocument();
    expect(screen.queryByText(/days of Plus too/)).toBeNull();
  });

  it('opens at once with reduced motion, and in under a second without', async () => {
    reduceMotion(false);
    show();
    const envelope = await screen.findByRole('button', { name: 'Open the envelope' });
    vi.useFakeTimers();
    try {
      fireEvent.click(envelope);
      expect(screen.queryByRole('heading', { name: 'Find out from your own statement' })).toBeNull();
      act(() => { vi.advanceTimersByTime(900); });
      expect(screen.getByRole('heading', { name: 'Find out from your own statement' })).toHaveFocus();
    } finally { vi.useRealTimers(); }
  });

  it('still opens when the count of opened passes cannot be sent', async () => {
    vi.mocked(passApi.seen).mockRejectedValue(new Error('offline'));
    show();
    await openIt();
  });
});

describe('going on', () => {
  it('takes a new person to sign-up and then to Import, pass in hand', async () => {
    show();
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'I have my statement' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(screen.getByTestId('where')).toHaveTextContent('/auth {"from":"/app/import"}');
  });

  it('takes someone already signed in straight to Import', async () => {
    auth.value = { token: 't', phoneVerified: true, bootstrapping: false };
    vi.mocked(passApi.mine).mockResolvedValue({ received: null } as never);
    show();
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'I have my statement' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/import');
  });

  it('waits with someone who has no statement yet', async () => {
    show();
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: "I don't have it yet" }));
    expect(screen.getByRole('heading', { level: 1, name: 'No problem, your pass will wait' })).toBeInTheDocument();
    expect(screen.getByText(/until 23 January/)).toBeInTheDocument();
    expect(screen.getByText(/A PDF with a password is fine/)).toBeInTheDocument();
    expect(passApi.seen).toHaveBeenCalledWith('K7MPXRT4WD', 'NOT_READY');
    expect(carry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Join now, add it later' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(screen.getByTestId('where')).toHaveTextContent('/auth');
  });

  it("offers their own browser only inside another app's", async () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get');
    agent.mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/130.0 Mobile Safari/537.36');
    const { unmount } = show();
    await openIt();
    expect(screen.getByText('Open in your browser')).toBeInTheDocument();
    unmount();
    agent.mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36');
    show();
    await openIt();
    expect(screen.queryByText('Open in your browser')).toBeNull();
  });
});

describe('a pass that cannot be opened', () => {
  it('says so without saying which reason, and does not strand someone who already joined', async () => {
    vi.mocked(passApi.preview).mockResolvedValue(CLOSED);
    show();
    expect(await screen.findByRole('heading', { name: "This pass can't be opened" })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('leads the person who claimed it back to their question', async () => {
    auth.value = { token: 't', phoneVerified: true, bootstrapping: false };
    vi.mocked(passApi.preview).mockResolvedValue(CLOSED);
    vi.mocked(passApi.mine).mockResolvedValue({
      received: { question: 'EATING_OUT', senderFirstName: 'Asha', friendDays: 30, senderDays: 30, used: false },
    } as never);
    show();
    expect(await screen.findByRole('link', { name: 'Add your statement' })).toHaveAttribute('href', '/app/import');
  });

  it.each(['/pass', '/pass?c=', '/pass?c=mine', '/pass?c=../../auth/me', '/pass?c=TOOLONGCODE1'])('asks the server nothing for %s', async (address) => {
    show(address);
    expect(await screen.findByRole('heading', { name: "This pass can't be opened" })).toBeInTheDocument();
    expect(passApi.preview).not.toHaveBeenCalled();
  });

  it('accepts a code however it was typed', async () => {
    show('/pass?c=k7mpx-rt4wd');
    await waitFor(() => expect(passApi.preview).toHaveBeenCalledWith('K7MPXRT4WD'));
  });

  it('offers to try again after a lost connection, not a verdict on the pass', async () => {
    vi.mocked(passApi.preview).mockRejectedValueOnce(new Error('offline'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Asha sealed a question for you' })).toBeInTheDocument();
  });
});
