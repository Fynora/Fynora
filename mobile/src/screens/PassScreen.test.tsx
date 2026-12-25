import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PassScreen } from './PassScreen';
import { passApi, type PassPreview } from '../api/endpoints';
import { PassContext } from '../sealed-pass/PassProvider';
import { trackNavigation } from '../lib/trackNavigation';

jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../api/endpoints', () => ({ passApi: { mine: jest.fn(), preview: jest.fn(), seen: jest.fn() } }));
// Not spy-able: see LaunchAnimation.test.tsx.
let mockReduced = true;
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return { ...actual, __esModule: true, default: actual.default, useReducedMotion: () => mockReduced };
});
const mockAuth = { token: null as string | null };
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockAuth }));
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }) }));
const mockSetLanding = jest.fn();
jest.mock('../onboarding/OnboardingStepContext', () => ({ useOnboardingStep: () => ({ setLanding: mockSetLanding }) }));
const mockOpenWebUrl = jest.fn();
jest.mock('../lib/webUrl', () => ({ openWebUrl: (p: string) => mockOpenWebUrl(p), linkToShare: (p: string) => p }));

const OPEN: PassPreview = {
  open: true, senderFirstName: 'Asha', question: 'EATING_OUT', friendDays: 30, senderDays: 30, lastDay: '2027-01-23',
};
const CLOSED: PassPreview = { open: false, senderFirstName: null, question: null, friendDays: null, senderDays: null, lastDay: null };
const api = jest.mocked(passApi);
const carry = jest.fn();
const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});

function show(passCode = 'K7MPXRT4WD') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <PassContext.Provider value={{ carry }}><PassScreen route={{ params: { passCode } }} /></PassContext.Provider>
    </QueryClientProvider>);
}
const heading = (name: string) => screen.findByRole('header', { name });
async function openIt() {
  fireEvent.press(await screen.findByRole('button', { name: /^Open the envelope/ }));
  await heading('Find out from your own statement');
}

beforeEach(() => {
  mockAuth.token = null;
  api.preview.mockReset().mockResolvedValue(OPEN);
  api.seen.mockReset().mockResolvedValue(undefined);
  api.mine.mockReset().mockResolvedValue({ received: null } as never);
  mockReduced = true;
});

describe('the closed envelope', () => {
  it('says who sent it and what Fynora is, before anything is asked, and keeps the question shut', async () => {
    show();
    expect(await heading('Asha sealed a question for you')).toBeOnTheScreen();
    expect(screen.getByText(/shows where your money went\. No bank login/)).toBeOnTheScreen();
    expect(screen.queryByText(/eating out/, { includeHiddenElements: true })).toBeNull();
    expect(api.seen).not.toHaveBeenCalled();
  });

  it('works without a name', async () => {
    api.preview.mockResolvedValue({ ...OPEN, senderFirstName: null });
    show();
    expect(await heading('A friend sealed a question for you')).toBeOnTheScreen();
    await openIt();
    expect(screen.getByText('Your friend')).toBeOnTheScreen();
  });

  it('cannot be opened while it is still loading', () => {
    api.preview.mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.getByRole('header', { name: 'A question only your statement can answer' })).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('opened', () => {
  it('shows the question, what each side gets and what the sender may guess', async () => {
    show();
    await openIt();
    expect(screen.getByText('What did eating out really cost?')).toBeOnTheScreen();
    expect(screen.getByText('30 days of Plus when you save your first statement. It ends by itself.')).toBeOnTheScreen();
    expect(screen.getByText('Gets 30 days of Plus too, so they may guess it was you. They never see your statement or your answer.')).toBeOnTheScreen();
    expect(screen.getByText(/Some statements need a person to check them, for up to 48 hours/)).toBeOnTheScreen();
    expect(api.seen).toHaveBeenCalledWith('K7MPXRT4WD', 'OPENED');
    expect(focus).toHaveBeenCalled();
  });

  it('mentions no reward when the sender gets none', async () => {
    api.preview.mockResolvedValue({ ...OPEN, friendDays: 60, senderDays: 0 });
    show();
    await openIt();
    expect(screen.getByText(/Is told that a pass was used, so they may guess it was you/)).toBeOnTheScreen();
    expect(screen.queryByText(/days of Plus too/)).toBeNull();
  });

  it('takes under a second to open when motion is allowed', async () => {
    mockReduced = false;
    show();
    const envelope = await screen.findByRole('button', { name: 'Open the envelope from Asha' });
    jest.useFakeTimers();
    try {
      fireEvent.press(envelope);
      expect(screen.queryByText('Find out from your own statement')).toBeNull();
      act(() => { jest.advanceTimersByTime(900); });
      expect(screen.getByText('Find out from your own statement')).toBeOnTheScreen();
    } finally { jest.useRealTimers(); }
  });

  it('still opens when the count of opened passes cannot be sent', async () => {
    api.seen.mockRejectedValue(new Error('offline'));
    show();
    await openIt();
  });
});

describe('going on', () => {
  it('takes a new person to sign-up, and on to Import if they already have an account', async () => {
    show();
    await openIt();
    fireEvent.press(screen.getByRole('button', { name: 'I have my statement' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(mockSetLanding).toHaveBeenCalledWith('import');
    expect(mockNavigate).toHaveBeenCalledWith('AuthEntry');
  });

  it('takes someone already signed in straight to Import, and leaves no used pass behind', async () => {
    mockAuth.token = 't';
    show();
    await openIt();
    fireEvent.press(screen.getByRole('button', { name: 'I have my statement' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(mockGoBack).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('Import');
    expect(mockSetLanding).not.toHaveBeenCalled();
  });

  it('waits with someone who has no statement yet', async () => {
    show();
    await openIt();
    fireEvent.press(screen.getByRole('button', { name: "I don't have it yet" }));
    expect(await heading('No problem, your pass will wait')).toBeOnTheScreen();
    expect(screen.getByText('Use it any day until 23 January.')).toBeOnTheScreen();
    expect(screen.getByText(/A PDF with a password is fine/)).toBeOnTheScreen();
    expect(api.seen).toHaveBeenCalledWith('K7MPXRT4WD', 'NOT_READY');
    expect(carry).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Show me how for my bank' }));
    expect(mockOpenWebUrl).toHaveBeenCalledWith('/banks');
    fireEvent.press(screen.getByRole('button', { name: 'Join now, add it later' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(mockSetLanding).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('AuthEntry');
  });

  it('keeps it in the account of someone signed in, who has nothing to join', async () => {
    mockAuth.token = 't';
    show();
    await openIt();
    fireEvent.press(screen.getByRole('button', { name: "I don't have it yet" }));
    expect(screen.queryByText(/Join now/)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Keep it in my account' }));
    expect(carry).toHaveBeenCalledWith('K7MPXRT4WD');
    expect(mockGoBack).toHaveBeenCalled();
  });
});

describe('a pass that cannot be opened', () => {
  it('says so without saying which reason, and does not strand someone who already joined', async () => {
    api.preview.mockResolvedValue(CLOSED);
    show();
    expect(await heading("This pass can't be opened")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Sign in or join' }));
    expect(mockNavigate).toHaveBeenCalledWith('AuthEntry');
    expect(api.mine).not.toHaveBeenCalled();
  });

  it.each([[false, 'Add your statement', ['Import']], [true, 'See your answer', ['More', { screen: 'PassAnswer', initial: false }]]])(
    'leads the person who claimed it back to their question (used: %s)', async (used, name, to) => {
      mockAuth.token = 't';
      api.preview.mockResolvedValue(CLOSED);
      api.mine.mockResolvedValue({ received: { question: 'EATING_OUT', senderFirstName: 'Asha', friendDays: 30, senderDays: 30, used } } as never);
      show();
      fireEvent.press(await screen.findByRole('button', { name }));
      expect(mockNavigate).toHaveBeenCalledWith(...to);
    });

  it('gives someone signed in without a pass a way on', async () => {
    mockAuth.token = 't';
    api.preview.mockResolvedValue(CLOSED);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Go to Home' }));
    expect(trackNavigation).toHaveBeenCalledWith('home', 'contextual');
    expect(mockNavigate).toHaveBeenCalledWith('Home');
  });

  it('asks the server nothing for a link without a real code', async () => {
    show('');
    expect(await heading("This pass can't be opened")).toBeOnTheScreen();
    expect(api.preview).not.toHaveBeenCalled();
  });

  it('offers to try again after a lost connection, not a verdict on the pass', async () => {
    api.preview.mockRejectedValueOnce(new Error('offline'));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('Asha sealed a question for you')).toBeOnTheScreen());
  });
});
