import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReferralsScreen } from '../screens/ReferralsScreen';
import { passApi, referralsApi, type MyPasses, type MyReferralsDto } from '../api/endpoints';

jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../api/endpoints', () => ({
  referralsApi: { myCode: jest.fn(), mine: jest.fn(), redeem: jest.fn(), applyCode: jest.fn() },
  passApi: { mine: jest.fn(), create: jest.fn() },
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Asha Verma' }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: (...a: unknown[]) => mockNavigate(...a) }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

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
const LINK = 'https://app.fynora.net/pass?c=K7MPXRT4WD';
const SEND = { name: 'Send on WhatsApp' };

const passes = jest.mocked(passApi);
const referrals = jest.mocked(referralsApi);
const openURL = jest.spyOn(Linking, 'openURL');
const share = jest.spyOn(Share, 'share');
const copy = jest.mocked(Clipboard.setStringAsync);
const mockNavigate = jest.fn();

function show(mine: Partial<MyPasses> = {}, old: Partial<MyReferralsDto> = {}) {
  passes.mine.mockResolvedValue({ ...PASSES, ...mine });
  referrals.mine.mockResolvedValue({ ...REFERRALS, ...old });
  return render(tree());
}
function tree() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={client}><ReferralsScreen /></QueryClientProvider>;
}
const refusal = (message: string) => ({ isAxiosError: true, response: { status: 409, data: { message } } });

beforeEach(() => {
  // Only this file's own: jest.resetAllMocks would also empty the shared stand-ins (haptics).
  for (const m of [...Object.values(passes), ...Object.values(referrals), openURL, share, copy]) (m as jest.Mock).mockReset();
  passes.create.mockResolvedValue(MADE);
  openURL.mockResolvedValue(undefined);
  share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  copy.mockResolvedValue(true);
});

describe('which screen Refer and earn shows', () => {
  it('keeps the old screen, seven-friend rule included, while the switch is off', async () => {
    show({ enabled: false, canSend: false });
    expect(await screen.findByText('Your referral code')).toBeOnTheScreen();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('shows the new screen while it is on, without the seven-friend rule or the Premium picture', async () => {
    show();
    expect(await screen.findByRole('header', { name: 'Send a friend a question about their money' })).toBeOnTheScreen();
    expect(screen.queryByText(/7 of them|\/ 7/)).toBeNull();
    expect(screen.queryByTestId('referral-hero')).toBeNull();
    expect(screen.queryByText('Earlier referrals')).toBeNull();
  });

  it('offers to try again when it cannot be loaded, instead of guessing which screen', async () => {
    passes.mine.mockRejectedValue(new Error('offline'));
    referrals.mine.mockResolvedValue(REFERRALS);
    render(tree());
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.queryByText('Your referral code')).toBeNull();
    await waitFor(() => expect(passes.mine).toHaveBeenCalledTimes(2));
  });
});

describe('sending a pass', () => {
  it('sends the chosen question, and keeps the name out of the request', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'What did eating out really cost?' }));
    fireEvent.changeText(screen.getByLabelText("Friend's name, if you like"), 'Rohan');
    fireEvent.press(screen.getByRole('button', SEND));
    await waitFor(() => expect(openURL).toHaveBeenCalled());
    expect(passes.create).toHaveBeenCalledWith('EATING_OUT');
    const url = openURL.mock.calls[0][0];
    expect(url).toMatch(/^whatsapp:\/\/send\?text=/);
    expect(decodeURIComponent(url)).toContain('Hey Rohan,');
    expect(decodeURIComponent(url)).toContain(LINK);
    expect(share).not.toHaveBeenCalled();
  });

  it('uses one pass, however many times its link is copied or sent', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText('One person can open it, until 23 January.')).toBeOnTheScreen();
    expect(copy).toHaveBeenCalledWith(LINK);
    fireEvent.press(await screen.findByRole('button', SEND));
    await waitFor(() => expect(openURL).toHaveBeenCalled());
    expect(passes.create).toHaveBeenCalledTimes(1);
  });

  it('two quick taps make one pass', async () => {
    show();
    let finish: (v: typeof MADE) => void = () => {};
    passes.create.mockReturnValue(new Promise((r) => { finish = r; }));
    const button = await screen.findByRole('button', SEND);
    fireEvent.press(button);
    fireEvent.press(button);
    await act(async () => finish(MADE));
    expect(passes.create).toHaveBeenCalledTimes(1);
  });

  it("opens the phone's own share sheet when WhatsApp is not there, with the same pass", async () => {
    openURL.mockRejectedValue(new Error('no app'));
    show();
    fireEvent.press(await screen.findByRole('button', SEND));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: expect.stringContaining(LINK) }));
    expect(await screen.findByText('Your pass is ready')).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(passes.create).toHaveBeenCalledTimes(1);
  });

  it('shows the link to copy by hand when copying fails', async () => {
    copy.mockRejectedValue(new Error('no'));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText(LINK)).toBeOnTheScreen();
    expect(screen.queryByText('Copied')).toBeNull();
  });

  it("says the server's reason when a pass is refused", async () => {
    passes.create.mockRejectedValue(refusal("You've sent your 3 passes this month. New ones on 1 January."));
    show();
    fireEvent.press(await screen.findByRole('button', SEND));
    expect(await screen.findByText("You've sent your 3 passes this month. New ones on 1 January.")).toBeOnTheScreen();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('keeps the link on screen after the last pass of the month is used', async () => {
    show({ passesLeft: 1 });
    const send = await screen.findByRole('button', SEND);
    passes.create.mockResolvedValue({ ...MADE, passesLeft: 0 });
    passes.mine.mockResolvedValue({
      ...PASSES, canSend: false, blockedReason: 'NONE_LEFT', passesLeft: 0, sentThisMonth: 3, links: [MADE],
    });
    fireEvent.press(send);
    expect(await screen.findByText('No passes left this month')).toBeOnTheScreen();
    expect(screen.getByRole('button', SEND)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Send another question' })).toBeNull();
  });
});

describe('what the screen promises', () => {
  it('says what each side gets, from the server', async () => {
    show();
    expect(await screen.findByText('30 days of Plus, from their first saved statement.')).toBeOnTheScreen();
    expect(screen.getByText('30 days of Plus when a pass is used, up to 3 times a year.')).toBeOnTheScreen();
    expect(screen.getByText('3 a month. New ones on 1 January.')).toBeOnTheScreen();
    expect(screen.getByText(/You never see their answer, their statement or their spending/)).toBeOnTheScreen();
  });

  it('tells a paying sender the friend gets more and they get nothing', async () => {
    show({ friendDays: 60, senderDays: 0 });
    expect(await screen.findByText('You already pay for Plus, so your friend gets 60 days instead of 30.')).toBeOnTheScreen();
    expect(screen.queryByText(/when a pass is used, up to/)).toBeNull();
  });

  it('says so at the yearly limit, and still lets them send', async () => {
    show({ senderDays: 0, rewardsThisYear: 3 });
    expect(await screen.findByText("You've earned your 3 free months this year. Your friend still gets 30 days.")).toBeOnTheScreen();
    expect(screen.getByRole('button', SEND)).toBeEnabled();
  });

  it('asks for a statement first, with a way to add one', async () => {
    show({ canSend: false, blockedReason: 'STATEMENT' });
    fireEvent.press(await screen.findByRole('button', { name: 'Add a statement' }));
    expect(mockNavigate).toHaveBeenCalledWith('Import');
    expect(screen.queryByRole('button', SEND)).toBeNull();
  });

  it('lists earlier links so one never sent is not lost', async () => {
    show({ canSend: false, blockedReason: 'NONE_LEFT', passesLeft: 0, sentThisMonth: 3, usedThisMonth: 1, rewardsThisYear: 1, links: [MADE] });
    expect(await screen.findByText('Links you made')).toBeOnTheScreen();
    expect(screen.getByText("Each one opens for one person. Used ones stay here, and we can't say which.")).toBeOnTheScreen();
    expect(screen.getByText('1 of 3 free months this year')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Copy link: How much do small payments add up to?' }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith(LINK));
    expect(passes.create).not.toHaveBeenCalled();
  });

  it('leads back to a pass a friend sent them', async () => {
    const received = { question: 'EATING_OUT' as const, senderFirstName: 'Meera', friendDays: 30, senderDays: 30, used: true };
    const first = show({ received });
    fireEvent.press(await screen.findByRole('button', { name: 'See your answer' }));
    expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'PassAnswer', initial: false });
    first.unmount();
    show({ canSend: false, blockedReason: 'STATEMENT', received: { ...received, used: false } });
    fireEvent.press(await screen.findByRole('button', { name: 'Add a statement to open it' }));
    expect(mockNavigate).toHaveBeenCalledWith('Import');
  });
});

describe('entering a code', () => {
  it('asks for a pass code only from someone a pass can still help', async () => {
    const first = show({ canSend: false, blockedReason: 'STATEMENT' }, { canApplyCode: true });
    expect(await screen.findByText('Have a code from a friend?')).toBeOnTheScreen();
    expect(screen.getByLabelText("Friend's code")).toBeOnTheScreen();
    first.unmount();
    show({}, { canApplyCode: true });
    expect(await screen.findByText('Were you invited by a friend?')).toBeOnTheScreen();
    expect(screen.queryByText(/code from their pass/)).toBeNull();
  });

  it('shows the pass at once after its code is added', async () => {
    referrals.applyCode.mockResolvedValue(undefined);
    show({ canSend: false, blockedReason: 'STATEMENT' }, { canApplyCode: true });
    fireEvent.changeText(await screen.findByLabelText("Friend's code"), 'k7mpxrt4wd');
    passes.mine.mockResolvedValue({
      ...PASSES, canSend: false, blockedReason: 'STATEMENT',
      received: { question: 'EATING_OUT', senderFirstName: 'Meera', friendDays: 30, senderDays: 30, used: false },
    });
    fireEvent.press(screen.getByRole('button', { name: 'Add code' }));
    expect(await screen.findByText('Your question from Meera')).toBeOnTheScreen();
  });
});

describe('earlier referrals', () => {
  it('keeps the progress and the reward of someone who has any', async () => {
    show({}, { premiumMilestoneCounter: 2, referrals: [{
      referralId: 'r1', referredUserFullName: 'Test Friend', status: 'SUBSCRIBED', reward: null, createdAt: '2026-10-01T00:00:00Z',
    }] });
    expect(await screen.findByText('Earlier referrals')).toBeOnTheScreen();
    expect(screen.getByText(/2 \/ 7 referrals/)).toBeOnTheScreen();
    expect(screen.getByText('Test Friend')).toBeOnTheScreen();
  });

  it('can still redeem an earned month', async () => {
    referrals.redeem.mockResolvedValue(undefined);
    show({}, { premiumMilestoneCounter: 7 });
    fireEvent.press(await screen.findByRole('button', { name: 'Redeem Plus' }));
    await waitFor(() => expect(referrals.redeem).toHaveBeenCalledWith('PLUS'));
  });

  it('shows a month that is waiting for their paid plan to end', async () => {
    show({ friendDays: 60, senderDays: 0 }, { grants: [{ id: 'g1', tier: 'PLUS', status: 'PENDING', activatedAt: null, expiresAt: null }] });
    expect(await screen.findByText("starts once you're no longer on Plus")).toBeOnTheScreen();
    expect(screen.queryByText('Earlier referrals')).toBeNull();
  });
});
