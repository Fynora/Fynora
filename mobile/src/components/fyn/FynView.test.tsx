import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as StoreReview from 'expo-store-review';
import { aiInsightsApi, fynApi, fynChatApi, insightsApi, type FynAskResponse, type LookAtServerRow } from '../../api/endpoints';
import { pickFynScreenshot, ScreenshotTooLargeError } from '../../lib/fynScreenshot';
import { answer, asked, card, home, NOVEMBER, RENT } from '../../test/fynData';
import { FynView } from './FynView';
import { useFynChat, type FynChat } from './useFynChat';

jest.mock('../../api/endpoints', () => ({
  fynApi: { home: jest.fn(), ask: jest.fn(), chats: jest.fn(), chat: jest.fn(), agree: jest.fn() },
  fynChatApi: { send: jest.fn(), sendScreenshot: jest.fn(), setFeedback: jest.fn() },
  aiInsightsApi: { lookAt: jest.fn() },
  insightsApi: { acknowledgements: jest.fn(), acknowledge: jest.fn(), undoAcknowledge: jest.fn(), saveRow: jest.fn(), unsaveRow: jest.fn() },
  inflowApi: { kinds: jest.fn().mockResolvedValue([]) },
  recurringApi: {}, categoriesApi: {}, peopleApi: {}, transactionsApi: {}, userApi: {},
}));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../../lib/trackFunnel', () => ({ trackFunnel: jest.fn() }));
jest.mock('../../lib/monitoring', () => ({ reportTransportFailure: jest.fn(), requestStartedAt: () => 0 }));
jest.mock('expo-store-review', () => ({ hasAction: jest.fn(), requestReview: jest.fn() }));
jest.mock('../../lib/fynScreenshot', () => {
  class TooLarge extends Error {}
  return { ScreenshotTooLargeError: TooLarge, pickFynScreenshot: jest.fn() };
});
Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => 'active' });

// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
const said = () => announce.mock.calls.map((c) => c[0]);

const check = (n: number): LookAtServerRow => ({
  kind: 'price-change', key: `PRICE_CHANGE|${n}`, ackKind: 'PRICE_CHANGE', ackItemKey: `${n}`, month: null, total: null, count: null,
  cardName: null, cardLast4: null, people: null, recurring: null, merchant: null, category: null, latestAmount: null, latestDate: null,
  current: null, priorAverage: null, whyAvailable: null, title: `Sample TV ${n} went up by ₹100.`, detail: 'It was ₹499.', payments: [],
});
const checks = (n: number) => jest.mocked(aiInsightsApi.lookAt).mockResolvedValue(
  { rows: Array.from({ length: n }, (_, i) => check(i + 1)), orderedByAi: false });

let chat: FynChat;
function Held() {
  const held = useFynChat();
  chat = held;
  return <FynView chat={held} />;
}
let clients: QueryClient[] = [];
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><Held /></QueryClientProvider>);
}
const box = () => screen.findByLabelText('Ask about your money');
const tap = async (name: string) => { fireEvent.press(await screen.findByRole('button', { name })); };
async function type(text: string) {
  fireEvent.changeText(await box(), text);
  fireEvent(await box(), 'submitEditing');
}
const refused = (status: number, data: object = {}) => Object.assign(new Error('refused'), { isAxiosError: true, response: { status, data } });
const offline = () => Object.assign(new Error('Network Error'), { isAxiosError: true });
function later<T>() {
  let give!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { give = resolve; });
  return { promise, give };
}
const heading = (name: string) => screen.findByRole('header', { name });

afterEach(() => { clients.forEach((c) => c.clear()); clients = []; });
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fynApi.home).mockResolvedValue(home());
  jest.mocked(fynApi.ask).mockResolvedValue(asked());
  jest.mocked(fynChatApi.setFeedback).mockResolvedValue(undefined);
  jest.mocked(insightsApi.acknowledgements).mockResolvedValue([]);
  jest.mocked(insightsApi.acknowledge).mockResolvedValue(undefined as never);
  jest.mocked(insightsApi.undoAcknowledge).mockResolvedValue(undefined as never);
  jest.mocked(StoreReview.hasAction).mockResolvedValue(true);
  checks(0);
});

describe('the opening screen', () => {
  it('starts with what is worth checking: three of them, and the rest in Insights', async () => {
    checks(5);
    show();
    expect(await heading('5 things to check')).toBeOnTheScreen();
    expect(screen.getAllByRole('header', { name: /Sample TV/ })).toHaveLength(3);
    expect(screen.getByText('From your statements: savings to 20 December.')).toBeOnTheScreen();
    await tap('See all 5 in Insights');
    expect(navigate).toHaveBeenCalledWith('Insights');
  });

  it('marks one done with the same record as Insights, and takes it back', async () => {
    checks(1);
    show();
    expect(await heading('1 thing to check')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: /^Got it/ }));
    expect(await heading('All checked')).toBeOnTheScreen();
    await waitFor(() => expect(insightsApi.acknowledge).toHaveBeenCalledWith('PRICE_CHANGE', '1'));
    fireEvent.press(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(insightsApi.undoAcknowledge).toHaveBeenCalledWith('PRICE_CHANGE', '1'));
  });

  it('says all is checked when there is nothing, and still offers questions', async () => {
    show();
    expect(await heading('All checked')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: NOVEMBER.text })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /in Insights/ })).toBeNull();
  });

  it('asks someone with nothing in Fynora for a statement, and shows nothing else', async () => {
    jest.mocked(fynApi.home).mockResolvedValue(home({ hasRecords: false, covered: null, questions: [] }));
    show();
    expect(await screen.findByText('Add a statement to ask me about your spending, budgets and balance.')).toBeOnTheScreen();
    await tap('Add statement');
    expect(navigate).toHaveBeenCalledWith('Import');
    expect(screen.queryByLabelText('Ask about your money')).toBeNull();
    expect(screen.queryByRole('header', { name: 'All checked' })).toBeNull();
  });

  it('says so when it could not load, and tries again', async () => {
    jest.mocked(fynApi.home).mockRejectedValueOnce(refused(500));
    show();
    expect(await screen.findByText("We couldn't load Fyn.")).toBeOnTheScreen();
    await tap('Try again');
    expect(await screen.findByRole('button', { name: NOVEMBER.text })).toBeOnTheScreen();
  });
});

describe('a tapped question', () => {
  const SPENDING = 'Spending in November 2026';
  it('is answered with its figures and what to ask next, without AI', async () => {
    show();
    await tap(NOVEMBER.text);
    expect(fynApi.ask).toHaveBeenCalledWith(NOVEMBER, undefined);
    expect(await heading(SPENDING)).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'All checked' })).toBeNull();
    await tap(RENT.text);
    expect(fynApi.ask).toHaveBeenLastCalledWith(RENT, 'chat-1');
    await waitFor(() => expect(screen.getAllByRole('header', { name: SPENDING })).toHaveLength(2));
    // What to ask next is under the newest answer only.
    expect(screen.getAllByRole('button', { name: RENT.text })).toHaveLength(1);
    expect(fynChatApi.send).not.toHaveBeenCalled();
  });

  it('is asked once when tapped twice, and read out as it goes', async () => {
    const wait = later<FynAskResponse>();
    jest.mocked(fynApi.ask).mockReturnValue(wait.promise);
    show();
    const button = await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => { button.props.onClick?.({ nativeEvent: {} }); button.props.onClick?.({ nativeEvent: {} }); });
    act(() => { chat.ask(NOVEMBER); });
    expect(fynApi.ask).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Adding up your payments…')).toBeOnTheScreen();
    await act(async () => wait.give(asked()));
    expect(said()).toEqual(['Adding up your payments…', 'You spent ₹26,750 in November 2026.']);
  });

  it('never lands in a chat started after it', async () => {
    const wait = later<FynAskResponse>();
    jest.mocked(fynApi.ask).mockReturnValueOnce(wait.promise);
    show();
    await tap(NOVEMBER.text);
    act(() => chat.fresh());
    await act(async () => wait.give(asked()));
    expect(await heading('All checked')).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: SPENDING })).toBeNull();
    await tap(NOVEMBER.text);
    expect(fynApi.ask).toHaveBeenLastCalledWith(NOVEMBER, undefined);
  });

  it('keeps the question when it fails, and asks it again', async () => {
    jest.mocked(fynApi.ask).mockRejectedValueOnce(refused(502, { message: "Fyn couldn't answer that right now." }));
    show();
    await tap(NOVEMBER.text);
    expect(await screen.findByText("Fyn couldn't answer that right now.")).toBeOnTheScreen();
    await tap('Try again');
    expect(await heading(SPENDING)).toBeOnTheScreen();
    expect(screen.queryByText(/couldn't answer/)).toBeNull();
    expect(screen.getAllByText(NOVEMBER.text)).toHaveLength(1);
  });

  it('says it is the connection when there was no answer at all', async () => {
    jest.mocked(fynApi.ask).mockRejectedValueOnce(offline());
    show();
    await tap(NOVEMBER.text);
    expect(await screen.findByText("Can't reach Fynora. Check your connection and try again.")).toBeOnTheScreen();
  });

  it('is rated, rated off again, and put back when that is not saved', async () => {
    show();
    await tap(NOVEMBER.text);
    await tap('Helpful');
    expect(fynChatApi.setFeedback).toHaveBeenLastCalledWith('m-1', 'HELPFUL');
    expect(screen.getByRole('button', { name: 'Helpful', selected: true })).toBeOnTheScreen();
    await act(async () => {});
    await tap('Helpful');
    expect(fynChatApi.setFeedback).toHaveBeenLastCalledWith('m-1', null);
    await act(async () => {});
    jest.mocked(fynChatApi.setFeedback).mockRejectedValueOnce(refused(500));
    await tap('Not helpful');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Not helpful', selected: false })).toBeOnTheScreen());
  });

  it('asks for a store rating after the third answer of a visit, however it was asked', async () => {
    jest.mocked(fynChatApi.send).mockResolvedValue({ conversationId: 'chat-1', messageId: 'm-9', reply: 'Typed.' });
    show();
    await tap(NOVEMBER.text);
    await heading(SPENDING);
    await type('And you?');
    await screen.findByText('Typed.');
    await act(async () => {});
    expect(StoreReview.requestReview).not.toHaveBeenCalled();
    act(() => chat.fresh());
    await tap(NOVEMBER.text);
    await waitFor(() => expect(StoreReview.requestReview).toHaveBeenCalledTimes(1));
  });
});

describe('before the first typed question', () => {
  it('waits until the person has read what typing sends and agreed', async () => {
    jest.mocked(fynApi.home).mockResolvedValue(home({ typed: { state: 'AGREE_FIRST', left: 3, limit: 3 } }));
    jest.mocked(fynApi.agree).mockRejectedValueOnce(refused(409, { errorCode: 'PRIVACY_005', message: 'This text has changed.' }));
    show();
    expect(await screen.findByRole('header', { name: 'Before you type a question' })).toBeOnTheScreen();
    expect(screen.getByText(/any category you created if you name it/)).toBeOnTheScreen();
    expect(screen.getByText(/Questions you tap never go to AI\./)).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Ask about your money')).toBeNull();

    await tap('Agree and type');
    expect(await screen.findByRole('alert')).toHaveTextContent('This text has changed.');

    jest.mocked(fynApi.agree).mockResolvedValue(undefined);
    jest.mocked(fynApi.home).mockResolvedValue(home());
    await tap('Agree and type');
    expect(fynApi.agree).toHaveBeenLastCalledWith('2026-12');
    expect(await box()).toBeOnTheScreen();
    expect(screen.queryByText('Before you type a question')).toBeNull();
  });
});

describe('a typed question', () => {
  beforeEach(() => { jest.mocked(fynChatApi.send).mockResolvedValue({ conversationId: 'chat-2', messageId: 'm-2', reply: 'Your typed answer.' }); });

  it('is sent, and the count of free ones is read again', async () => {
    show();
    expect(await screen.findByText('2 of 3 free questions left today. Questions you tap are free.')).toBeOnTheScreen();
    jest.mocked(fynApi.home).mockResolvedValue(home({ typed: { state: 'READY', left: 1, limit: 3 } }));
    await type('  How am I doing?  ');
    expect(fynChatApi.send).toHaveBeenCalledWith('How am I doing?', undefined, true);
    expect(await screen.findByText('Your typed answer.')).toBeOnTheScreen();
    expect(await screen.findByText(/^1 of 3 free questions left/)).toBeOnTheScreen();
    expect(await box()).toHaveProp('value', '');
  });

  it('is answered with figures when the server has them, and with what to ask next', async () => {
    jest.mocked(fynChatApi.send).mockResolvedValue({ ...asked(), next: [RENT] });
    show();
    await type('november?');
    expect(await heading('Spending in November 2026')).toBeOnTheScreen();
    await tap(RENT.text);
    expect(fynApi.ask).toHaveBeenLastCalledWith(RENT, 'chat-1');
  });

  it('goes on in the same chat as a tapped one, and is not sent blank or while waiting', async () => {
    show();
    await type('   ');
    expect(fynChatApi.send).not.toHaveBeenCalled();
    const wait = later<FynAskResponse>();
    jest.mocked(fynApi.ask).mockReturnValue(wait.promise);
    await tap(NOVEMBER.text);
    await type('And before?');
    expect(fynChatApi.send).not.toHaveBeenCalled();
    expect(await box()).toHaveProp('value', 'And before?');
    await act(async () => wait.give(asked()));
    await tap('Send');
    expect(fynChatApi.send).toHaveBeenCalledWith('And before?', 'chat-1', true);
    await screen.findByText('Your typed answer.');
  });

  it.each([
    ['LIMIT_REACHED', "You've used your 3 free questions for now. Questions you tap are always free.", 'Subscription', 'See Plus'],
    ['AI_OFF', 'Turn on AI features to type your own questions.', 'SettingsData', 'Open Settings'],
    ['UNAVAILABLE', "You can't type questions right now. You can still tap one.", null, null],
  ] as const)('is replaced by one line while %s, and tapping still works', async (state, words, to, link) => {
    const limited = state === 'LIMIT_REACHED';
    jest.mocked(fynApi.home).mockResolvedValue(home({ typed: { state, left: limited ? 0 : null, limit: limited ? 3 : null } }));
    show();
    expect(await screen.findByText(words)).toBeOnTheScreen();
    expect(screen.queryByLabelText('Ask about your money')).toBeNull();
    if (link) {
      await tap(link);
      expect(navigate).toHaveBeenCalledWith('More', { screen: to, initial: false });
    }
    await tap(NOVEMBER.text);
    expect(await heading('Spending in November 2026')).toBeOnTheScreen();
  });

  it("says the server's reason when refused, and leaves Settings to turn AI on", async () => {
    jest.mocked(fynChatApi.send).mockRejectedValueOnce(refused(403, { errorCode: 'PRIVACY_001', message: 'AI features are off.' }));
    show();
    await type('Hello');
    expect(await screen.findByText('AI features are off.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await tap('Open Settings');
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'SettingsData', initial: false });
  });

  it('carries a screenshot, and says when it is too large', async () => {
    jest.mocked(fynChatApi.sendScreenshot).mockResolvedValue({ conversationId: 'c', messageId: 'm', reply: 'Seen.' });
    jest.mocked(pickFynScreenshot).mockRejectedValueOnce(new ScreenshotTooLargeError('This screenshot is too large. Choose one under 8 MB.'));
    show();
    await tap('Attach a screenshot');
    expect(await screen.findByText('This screenshot is too large. Choose one under 8 MB.')).toBeOnTheScreen();
    const shot = { uri: 'file:///shot.png', name: 'shot.png', type: 'image/png' };
    jest.mocked(pickFynScreenshot).mockResolvedValue(shot);
    await tap('Attach a screenshot');
    expect(await screen.findByText('shot.png')).toBeOnTheScreen();
    expect(screen.queryByText(/too large/)).toBeNull();
    await tap('Send');
    expect(fynChatApi.sendScreenshot).toHaveBeenCalledWith(shot, '', undefined);
    expect(await screen.findByText('Seen.')).toBeOnTheScreen();
  });
});

describe('a past chat', () => {
  const turn = (id: string, role: string, content: string, over = {}) =>
    ({ id, role, content, feedback: null, answer: null, createdAt: '2026-12-20T10:00:00Z', ...over });
  it('comes back with the figures it had, and goes on', async () => {
    jest.mocked(fynChatApi.send).mockResolvedValue({ conversationId: 'old', messageId: 'm', reply: 'More.' });
    jest.mocked(fynApi.chat).mockResolvedValue({ id: 'old', title: 'Old', turns: [
      turn('1', 'user', NOVEMBER.text), turn('2', 'assistant', 'x', { answer: answer({ cards: [card({ asOf: '2020-12-20' })] }), feedback: 'HELPFUL' }),
      turn('3', 'user', 'Typed'), turn('4', 'assistant', 'A typed reply.'), turn('5', 'user', 'Never answered'),
    ] });
    show();
    await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => chat.open('old'));
    expect(await screen.findByText('As of 20 December 2020')).toBeOnTheScreen();
    expect(screen.getByText('A typed reply.')).toBeOnTheScreen();
    expect(screen.getByText("Fyn couldn't answer this one.")).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Helpful', selected: true })).toHaveLength(1);
    // Nothing new was said, so nothing is read out.
    expect(said()).toEqual([]);
    await type('More');
    expect(fynChatApi.send).toHaveBeenCalledWith('More', 'old', true);
    await screen.findByText('More.');
  });

  it('that arrives after a new question was asked does not replace it', async () => {
    const wait = later<never>();
    jest.mocked(fynApi.chat).mockReturnValue(wait.promise);
    show();
    await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => chat.open('old'));
    act(() => chat.fresh());
    await tap(NOVEMBER.text);
    await act(async () => wait.give({ id: 'old', title: 'Old', turns: [turn('1', 'user', 'Old question')] } as never));
    expect(screen.queryByText('Old question')).toBeNull();
    expect(screen.getByRole('header', { name: 'Spending in November 2026' })).toBeOnTheScreen();
  });

  it('that cannot be opened says so', async () => {
    jest.mocked(fynApi.chat).mockRejectedValue(refused(404));
    show();
    await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => chat.open('gone'));
    expect(await screen.findByText("We couldn't open this chat.")).toBeOnTheScreen();
    await tap('New chat');
    expect(await heading('All checked')).toBeOnTheScreen();
  });
});
