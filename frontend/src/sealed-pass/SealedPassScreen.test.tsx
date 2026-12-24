import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Referrals from '../pages/Referrals';
import { passApi, referralsApi, type MyPasses, type MyReferralsDto } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  referralsApi: { myCode: vi.fn(), mine: vi.fn(), redeem: vi.fn(), applyCode: vi.fn() },
  passApi: { mine: vi.fn(), create: vi.fn(), claim: vi.fn(), answer: vi.fn(), preview: vi.fn(), seen: vi.fn() },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Asha Verma' }) }));

const PASSES: MyPasses = {
  enabled: true, canSend: true, blockedReason: null, passesLeft: 3, nextPassesOn: '2027-01-01', sentThisMonth: 0,
  usedThisMonth: 0, rewardsThisYear: 0, rewardLimit: 3, friendDays: 30, senderDays: 30, received: null, links: [],
};
const REFERRALS: MyReferralsDto = {
  code: 'ABCD1234', referrals: [], walletBalance: 0, referralCount: 0, plusMilestoneCounter: 0,
  premiumMilestoneCounter: 0, canApplyCode: false, grants: [], referralsOwed: 0,
};
const MADE = {
  code: 'K7MPXRT4WD', question: 'SMALL_PAYMENTS' as const, friendDays: 30, senderDays: 30, lastDay: '2027-01-23', passesLeft: 2,
};

function show(passes: Partial<MyPasses> = {}, referrals: Partial<MyReferralsDto> = {}) {
  vi.mocked(passApi.mine).mockResolvedValue({ ...PASSES, ...passes });
  vi.mocked(referralsApi.mine).mockResolvedValue({ ...REFERRALS, ...referrals });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><Referrals /></MemoryRouter></QueryClientProvider>);
}
const refusal = (message: string) => ({ response: { status: 409, data: { message } } });
const SEND = { name: 'Send on WhatsApp' };

let tab: { opener: unknown; close: ReturnType<typeof vi.fn>; location: { replace: ReturnType<typeof vi.fn> } };
let copied: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();
  tab = { opener: window, close: vi.fn(), location: { replace: vi.fn() } };
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  vi.mocked(passApi.create).mockResolvedValue(MADE);
});
afterEach(() => vi.restoreAllMocks());

/** userEvent.setup installs its own clipboard, so ours goes on after it. */
function person(writeText = vi.fn().mockResolvedValue(undefined)) {
  const user = userEvent.setup();
  copied = writeText;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return user;
}

describe('which screen Refer and earn shows', () => {
  it('keeps the old screen, seven-friend rule included, while the switch is off', async () => {
    show({ enabled: false, canSend: false });
    expect(await screen.findByText('Your referral link')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('shows the new screen while it is on, and offers nobody the seven-friend rule', async () => {
    show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Send a friend a question about their money' })).toBeInTheDocument();
    expect(screen.queryByText(/7 of them|\/ 7/)).toBeNull();
    expect(screen.queryByText('Your referral link')).toBeNull();
    expect(screen.queryByText('Earlier referrals')).toBeNull();
  });

  it('offers to try again when it cannot be loaded, instead of guessing which screen', async () => {
    vi.mocked(passApi.mine).mockRejectedValue(new Error('offline'));
    vi.mocked(referralsApi.mine).mockResolvedValue(REFERRALS);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><Referrals /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Your referral link')).toBeNull();
  });
});

describe('sending a pass', () => {
  it('sends the chosen question, and keeps the name out of the request', async () => {
    const user = person();
    show();
    await user.click(await screen.findByRole('radio', { name: 'What did eating out really cost?' }));
    await user.type(screen.getByRole('textbox', { name: /name/i }), 'Rohan');
    await user.click(screen.getByRole('button', SEND));

    await waitFor(() => expect(tab.location.replace).toHaveBeenCalled());
    expect(passApi.create).toHaveBeenCalledWith('EATING_OUT');
    const text = new URL(tab.location.replace.mock.calls[0][0]).searchParams.get('text');
    expect(text).toContain('Hey Rohan,');
    expect(text).toContain('/pass?c=K7MPXRT4WD');
    expect(tab.opener).toBeNull();
  });

  it('uses one pass, however many times its link is copied or sent', async () => {
    const user = person();
    show();
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText(/One person can open it, until 23 January/)).toBeInTheDocument();
    expect(copied).toHaveBeenCalledWith(`${window.location.origin}/pass?c=K7MPXRT4WD`);
    await user.click(screen.getByRole('button', { name: /Copy link|Copied/ }));
    expect(screen.getByRole('link', SEND)).toHaveAttribute('href', expect.stringContaining('https://wa.me/'));
    expect(passApi.create).toHaveBeenCalledTimes(1);
  });

  it('two quick taps make one pass', async () => {
    const user = person();
    show();
    let finish: (v: typeof MADE) => void = () => {};
    vi.mocked(passApi.create).mockReturnValue(new Promise((r) => { finish = r; }));
    const button = await screen.findByRole('button', SEND);
    await user.dblClick(button);
    finish(MADE);
    await screen.findByText(/One person can open it/);
    expect(passApi.create).toHaveBeenCalledTimes(1);
  });

  it('still gives the link when the browser blocks the new window', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const user = person();
    show();
    await user.click(await screen.findByRole('button', SEND));
    expect(await screen.findByRole('link', SEND)).toHaveAttribute('href', expect.stringContaining('wa.me'));
  });

  it('shows the link to copy by hand when the clipboard is blocked', async () => {
    const user = person(vi.fn().mockRejectedValue(new Error('no')));
    show();
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByLabelText('Copy your link:')).toHaveValue(`${window.location.origin}/pass?c=K7MPXRT4WD`);
  });

  it("says the server's reason when a pass is refused, and closes the empty window", async () => {
    vi.mocked(passApi.create).mockRejectedValue(refusal("You've sent your 3 passes this month. New ones on 1 January."));
    const user = person();
    show();
    await user.click(await screen.findByRole('button', SEND));
    expect(await screen.findByRole('alert')).toHaveTextContent("You've sent your 3 passes this month.");
    expect(tab.close).toHaveBeenCalled();
  });

  it('keeps the link on screen after the last pass of the month is used', async () => {
    const user = person();
    show({ passesLeft: 1 });
    await screen.findByRole('button', SEND);
    vi.mocked(passApi.create).mockResolvedValue({ ...MADE, passesLeft: 0 });
    vi.mocked(passApi.mine).mockResolvedValue({
      ...PASSES, canSend: false, blockedReason: 'NONE_LEFT', passesLeft: 0, sentThisMonth: 3, links: [MADE],
    });
    await user.click(screen.getByRole('button', SEND));
    expect(await screen.findByRole('link', SEND)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('No passes left this month')).toBeInTheDocument());
    expect(screen.getByRole('link', SEND)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send another question' })).toBeNull();
  });
});

describe('what the screen promises', () => {
  it('says what each side gets, from the server', async () => {
    show();
    expect(await screen.findByText('30 days of Plus, from their first saved statement.')).toBeInTheDocument();
    expect(screen.getByText('30 days of Plus when a pass is used, up to 3 times a year.')).toBeInTheDocument();
    expect(screen.getByText('3 a month. New ones on 1 January.')).toBeInTheDocument();
    expect(screen.getByText(/You never see their answer, their statement or their spending/)).toBeInTheDocument();
  });

  it('tells a paying sender the friend gets more and they get nothing', async () => {
    show({ friendDays: 60, senderDays: 0 });
    expect(await screen.findByText('You already pay for Plus, so your friend gets 60 days instead of 30.')).toBeInTheDocument();
    expect(screen.queryByText(/when a pass is used, up to/)).toBeNull();
  });

  it('says so at the yearly limit, and still lets them send', async () => {
    show({ senderDays: 0, rewardsThisYear: 3 });
    expect(await screen.findByText("You've earned your 3 free months this year. Your friend still gets 30 days.")).toBeInTheDocument();
    expect(screen.getByRole('button', SEND)).toBeEnabled();
  });

  it('asks for a statement first, with a way to add one', async () => {
    show({ canSend: false, blockedReason: 'STATEMENT' });
    expect(await screen.findByRole('link', { name: 'Add a statement' })).toHaveAttribute('href', '/app/import');
    expect(screen.queryByRole('button', SEND)).toBeNull();
  });

  it('lists earlier links so one never sent is not lost', async () => {
    const user = person();
    show({ canSend: false, blockedReason: 'NONE_LEFT', passesLeft: 0, sentThisMonth: 3, usedThisMonth: 1, rewardsThisYear: 1, links: [MADE] });
    expect(await screen.findByText('Links you made')).toBeInTheDocument();
    // The server keeps used links in this list, so it never tells the sender who joined.
    expect(screen.getByText("Each one opens for one person. Used ones stay here, and we can't say which.")).toBeInTheDocument();
    expect(screen.getByText('1 of 3 free months this year')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Copy link.*small payments/i }));
    expect(copied).toHaveBeenCalledWith(`${window.location.origin}/pass?c=K7MPXRT4WD`);
    expect(passApi.create).not.toHaveBeenCalled();
  });

  it('leads back to a pass a friend sent them', async () => {
    show({ received: { question: 'EATING_OUT', senderFirstName: 'Meera', friendDays: 30, senderDays: 30, used: true } });
    expect(await screen.findByRole('link', { name: 'See your answer' })).toHaveAttribute('href', '/app/pass');
  });
});

describe('entering a code', () => {
  it('asks for a pass code only from someone a pass can still help', async () => {
    const first = show({ canSend: false, blockedReason: 'STATEMENT' }, { canApplyCode: true });
    expect(await screen.findByText('Have a code from a friend?')).toBeInTheDocument();
    expect(screen.getByLabelText("Friend's code")).toHaveAttribute('placeholder', "Friend's code");
    first.unmount();
    show({}, { canApplyCode: true });
    expect(await screen.findByText('Were you invited by a friend?')).toBeInTheDocument();
    expect(screen.queryByText(/code from their pass/)).toBeNull();
  });
});

describe('earlier referrals', () => {
  it('keeps the progress and the reward of someone who has any', async () => {
    show({}, { premiumMilestoneCounter: 2, referrals: [{
      referralId: 'r1', referredUserFullName: 'Test Friend', status: 'SUBSCRIBED', reward: null, createdAt: '2026-10-01T00:00:00Z',
    }] });
    expect(await screen.findByText('Earlier referrals')).toBeInTheDocument();
    expect(screen.getByText(/2 \/ 7 referrals/)).toBeInTheDocument();
    expect(screen.getByText('Test Friend')).toBeInTheDocument();
  });

  it('can still redeem an earned month', async () => {
    const user = person();
    vi.mocked(referralsApi.redeem).mockResolvedValue(undefined);
    show({}, { premiumMilestoneCounter: 7 });
    await user.click(await screen.findByRole('button', { name: 'Redeem Plus' }));
    expect(referralsApi.redeem).toHaveBeenCalledWith('PLUS');
  });

  it('shows a month that is waiting for their paid plan to end', async () => {
    show({ friendDays: 60, senderDays: 0 }, { grants: [{ id: 'g1', tier: 'PLUS', status: 'PENDING', activatedAt: null, expiresAt: null }] });
    expect(await screen.findByText("starts once you're no longer on Plus")).toBeInTheDocument();
    expect(screen.queryByText('Earlier referrals')).toBeNull();
  });
});
