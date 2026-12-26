import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { aiInsightsApi, fynApi, fynChatApi, insightsApi, type FynAskResponse, type LookAtServerRow } from '../../api/endpoints';
import { answer, asked, card, home, NOVEMBER, RENT } from '../../test/fynData';
import { FynView } from './FynView';
import { useFynChat, type FynChat } from './useFynChat';

vi.mock('../../api/endpoints', () => ({
  fynApi: { home: vi.fn(), ask: vi.fn(), chats: vi.fn(), chat: vi.fn(), agree: vi.fn() },
  fynChatApi: { send: vi.fn(), sendScreenshot: vi.fn(), setFeedback: vi.fn() },
  aiInsightsApi: { lookAt: vi.fn() },
  insightsApi: { acknowledgements: vi.fn(), acknowledge: vi.fn(), undoAcknowledge: vi.fn(), saveRow: vi.fn(), unsaveRow: vi.fn() },
  inflowApi: { kinds: vi.fn().mockResolvedValue([]) },
  recurringApi: {}, categoriesApi: {}, peopleApi: {}, transactionsApi: {}, userApi: {},
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));
vi.mock('../../lib/trackFunnel', () => ({ trackFunnel: vi.fn() }));

const check = (n: number): LookAtServerRow => ({
  kind: 'price-change', key: `PRICE_CHANGE|${n}`, ackKind: 'PRICE_CHANGE', ackItemKey: `${n}`, month: null, total: null, count: null,
  cardName: null, cardLast4: null, people: null, recurring: null, merchant: null, category: null, latestAmount: null, latestDate: null,
  current: null, priorAverage: null, whyAvailable: null, title: `Sample TV ${n} went up by ₹100.`, detail: 'It was ₹499.', payments: [],
});
const checks = (n: number) => vi.mocked(aiInsightsApi.lookAt).mockResolvedValue(
  { rows: Array.from({ length: n }, (_, i) => check(i + 1)), orderedByAi: false });

let chat: FynChat;
function Held() {
  chat = useFynChat();
  return <FynView chat={chat} onLeave={left} />;
}
const left = vi.fn();
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><Held /></QueryClientProvider></MemoryRouter>);
}
const box = () => screen.findByRole('textbox', { name: 'Ask about your money' });
const tap = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
const refused = (status: number, data: object = {}) => Object.assign(new Error('refused'), { response: { status, data } });
function later<T>() {
  let give!: (value: T) => void, fail!: (e: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => { give = resolve; fail = reject; });
  return { promise, give, fail };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fynApi.home).mockResolvedValue(home());
  vi.mocked(fynApi.ask).mockResolvedValue(asked());
  vi.mocked(fynChatApi.setFeedback).mockResolvedValue(undefined);
  vi.mocked(insightsApi.acknowledgements).mockResolvedValue([]);
  vi.mocked(insightsApi.acknowledge).mockResolvedValue(undefined as never);
  vi.mocked(insightsApi.undoAcknowledge).mockResolvedValue(undefined as never);
  checks(0);
});

describe('the opening screen', () => {
  it('starts with what is worth checking: three of them, and the rest in Insights', async () => {
    checks(5);
    show();
    expect(await screen.findByRole('heading', { name: '5 things to check' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: /Sample TV/ })).toHaveLength(3);
    expect(screen.getByText('From your statements: savings to 20 December.')).toBeInTheDocument();
    const all = screen.getByRole('link', { name: 'See all 5 in Insights' });
    expect(all).toHaveAttribute('href', '/app/insights#look-at');
    await userEvent.click(all);
    expect(left).toHaveBeenCalled();
  });

  it('marks one done with the same record as Insights, and takes it back', async () => {
    checks(1);
    show();
    expect(await screen.findByRole('heading', { name: '1 thing to check' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Got it/ }));
    expect(insightsApi.acknowledge).toHaveBeenCalledWith('PRICE_CHANGE', '1');
    expect(await screen.findByRole('heading', { name: 'All checked' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(insightsApi.undoAcknowledge).toHaveBeenCalledWith('PRICE_CHANGE', '1');
  });

  it('says all is checked when there is nothing, and still offers questions', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'All checked' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: NOVEMBER.text })).toBeEnabled();
    expect(screen.queryByRole('link', { name: /in Insights/ })).toBeNull();
  });

  it('asks someone with nothing in Fynora for a statement, and shows nothing else', async () => {
    vi.mocked(fynApi.home).mockResolvedValue(home({ hasRecords: false, covered: null, questions: [] }));
    show();
    expect(await screen.findByText('Add a statement to ask me about your spending, budgets and balance.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add statement' })).toHaveAttribute('href', '/app/import');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'All checked' })).toBeNull();
  });

  it('says so when it could not load, and tries again', async () => {
    vi.mocked(fynApi.home).mockRejectedValueOnce(refused(500));
    show();
    expect(await screen.findByText("We couldn't load Fyn.")).toBeInTheDocument();
    await tap('Try again');
    expect(await screen.findByRole('button', { name: NOVEMBER.text })).toBeInTheDocument();
  });
});

describe('a tapped question', () => {
  it('is answered with its figures and what to ask next, without AI', async () => {
    show();
    await tap(NOVEMBER.text);
    expect(fynApi.ask).toHaveBeenCalledWith(NOVEMBER, undefined);
    expect(await screen.findByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'All checked' })).toBeNull();
    await tap(RENT.text);
    expect(fynApi.ask).toHaveBeenLastCalledWith(RENT, 'chat-1');
    expect(fynChatApi.send).not.toHaveBeenCalled();
  });

  it('offers what to ask next under the newest answer only', async () => {
    show();
    await tap(NOVEMBER.text);
    await tap(RENT.text);
    await waitFor(() => expect(screen.getAllByRole('heading', { name: 'Spending in November 2026' })).toHaveLength(2));
    expect(screen.getAllByRole('button', { name: RENT.text })).toHaveLength(1);
  });

  it('is asked once when tapped twice', async () => {
    const wait = later<FynAskResponse>();
    vi.mocked(fynApi.ask).mockReturnValue(wait.promise);
    show();
    const button = await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => { button.click(); button.click(); });
    expect(fynApi.ask).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Adding up your payments');
    await act(async () => wait.give(asked()));
    expect(screen.getByRole('status')).toHaveTextContent('You spent ₹26,750 in November 2026.');
  });

  it('never lands in a chat started after it', async () => {
    const wait = later<FynAskResponse>();
    vi.mocked(fynApi.ask).mockReturnValueOnce(wait.promise);
    show();
    await tap(NOVEMBER.text);
    act(() => chat.fresh());
    await act(async () => wait.give(asked()));
    expect(await screen.findByRole('heading', { name: 'All checked' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Spending in November 2026' })).toBeNull();
    await tap(NOVEMBER.text);
    expect(fynApi.ask).toHaveBeenLastCalledWith(NOVEMBER, undefined);
  });

  it('keeps the question when it fails, and asks it again', async () => {
    vi.mocked(fynApi.ask).mockRejectedValueOnce(refused(500));
    show();
    await tap(NOVEMBER.text);
    expect(await screen.findByText("Fyn couldn't answer that right now. Please try again.", { ignore: '[role="status"]' })).toBeInTheDocument();
    await tap('Try again');
    expect(await screen.findByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
    expect(screen.queryByText(/couldn't answer/)).toBeNull();
    expect(screen.getAllByText(NOVEMBER.text)).toHaveLength(1);
  });

  it('says it is the connection when there was no answer at all', async () => {
    vi.mocked(fynApi.ask).mockRejectedValueOnce(new Error('Network Error'));
    show();
    await tap(NOVEMBER.text);
    expect(await screen.findByText("You're offline or the connection dropped. Check it and try again.", { ignore: '[role="status"]' })).toBeInTheDocument();
  });

  it('is rated, rated off again, and put back when that is not saved', async () => {
    show();
    await tap(NOVEMBER.text);
    await tap('Helpful');
    expect(fynChatApi.setFeedback).toHaveBeenLastCalledWith('m-1', 'HELPFUL');
    expect(screen.getByRole('button', { name: 'Helpful' })).toHaveAttribute('aria-pressed', 'true');
    await tap('Helpful');
    expect(fynChatApi.setFeedback).toHaveBeenLastCalledWith('m-1', null);
    vi.mocked(fynChatApi.setFeedback).mockRejectedValueOnce(refused(500));
    await tap('Not helpful');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Not helpful' })).toHaveAttribute('aria-pressed', 'false'));
  });
});

describe('a typed question', () => {
  beforeEach(() => vi.mocked(fynChatApi.send).mockResolvedValue({ conversationId: 'chat-2', messageId: 'm-2', reply: 'Your typed answer.' }));

  it('is sent, and the count of free ones is read again', async () => {
    show();
    expect(await screen.findByText('2 of 3 free questions left today. Questions you tap are free.')).toBeInTheDocument();
    vi.mocked(fynApi.home).mockResolvedValue(home({ typed: { state: 'READY', left: 1, limit: 3 } }));
    await userEvent.type(await box(), '  How am I doing?  {Enter}');
    expect(fynChatApi.send).toHaveBeenCalledWith('How am I doing?', undefined, true);
    expect(await screen.findAllByText('Your typed answer.')).not.toHaveLength(0);
    expect(await screen.findByText(/^1 of 3 free questions left/)).toBeInTheDocument();
    expect(await box()).toHaveValue('');
  });

  it('is answered with figures when the server has them, and with what to ask next', async () => {
    vi.mocked(fynChatApi.send).mockResolvedValue({ ...asked(), next: [RENT] });
    show();
    await userEvent.type(await box(), 'november?{Enter}');
    expect(await screen.findByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
    await tap(RENT.text);
    expect(fynApi.ask).toHaveBeenLastCalledWith(RENT, 'chat-1');
  });

  it('goes on in the same chat as a tapped one', async () => {
    show();
    await tap(NOVEMBER.text);
    await screen.findByRole('heading', { name: 'Spending in November 2026' });
    await userEvent.type(await box(), 'And before?{Enter}');
    expect(fynChatApi.send).toHaveBeenCalledWith('And before?', 'chat-1', true);
  });

  it('is not sent blank, or by the Enter that finishes composing a word', async () => {
    show();
    const input = await box();
    await userEvent.type(input, '   {Enter}');
    fireEvent.change(input, { target: { value: 'kitna' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(fynChatApi.send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it.each([
    ['LIMIT_REACHED', "You've used your 3 free questions for now. Questions you tap are always free.", '/app/billing', 'See Plus'],
    ['AI_OFF', 'Turn on AI features to type your own questions.', '/app/settings?tab=data', 'Open Settings'],
    ['UNAVAILABLE', "You can't type questions right now. You can still tap one.", null, null],
  ] as const)('is replaced by one line while %s, and tapping still works', async (state, words, href, link) => {
    vi.mocked(fynApi.home).mockResolvedValue(home({ typed: { state, left: state === 'LIMIT_REACHED' ? 0 : null, limit: state === 'LIMIT_REACHED' ? 3 : null } }));
    show();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    if (link) expect(screen.getByRole('link', { name: link })).toHaveAttribute('href', href);
    await tap(NOVEMBER.text);
    expect(await screen.findByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
  });

  it('waits until the person has read what typing sends and agreed, and then the box is ready to type in', async () => {
    vi.mocked(fynApi.home).mockResolvedValue(home({ typed: { state: 'AGREE_FIRST', left: 3, limit: 3 } }));
    vi.mocked(fynApi.agree).mockRejectedValueOnce(refused(409, { errorCode: 'PRIVACY_005', message: 'This text has changed.' }));
    show();
    expect(await screen.findByRole('heading', { name: 'Before you type a question' })).toBeInTheDocument();
    expect(screen.getByText(/any category you created if you name it/)).toBeInTheDocument();
    expect(screen.getByText(/Questions you tap never go to AI\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(screen.queryByRole('textbox')).toBeNull();

    await tap('Agree and type');
    expect(await screen.findByRole('alert')).toHaveTextContent('This text has changed.');

    vi.mocked(fynApi.agree).mockResolvedValue(undefined);
    vi.mocked(fynApi.home).mockResolvedValue(home());
    await tap('Agree and type');
    expect(fynApi.agree).toHaveBeenLastCalledWith('2026-12');
    expect(await box()).toHaveFocus();
    expect(screen.queryByText('Before you type a question')).toBeNull();
  });

  it('does not take the focus when nothing was agreed to', async () => {
    show();
    expect(await box()).not.toHaveFocus();
  });

  it("says the server's reason when refused, and leaves Settings to turn AI on", async () => {
    vi.mocked(fynChatApi.send).mockRejectedValueOnce(refused(403, { errorCode: 'PRIVACY_001', message: 'AI features are off.' }));
    show();
    await userEvent.type(await box(), 'Hello{Enter}');
    expect(await screen.findByText('AI features are off.', { ignore: '[role="status"]' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('carries a screenshot, and refuses one it cannot read', async () => {
    vi.mocked(fynChatApi.sendScreenshot).mockResolvedValue({ conversationId: 'c', messageId: 'm', reply: 'Seen.' });
    show();
    await box();
    const file = screen.getByTestId('fyn-screenshot-input');
    fireEvent.change(file, { target: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText('Please attach a PNG, JPEG, or WebP screenshot.')).toBeInTheDocument();
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 8 * 1024 * 1024 + 1 });
    fireEvent.change(file, { target: { files: [big] } });
    expect(await screen.findByText('This screenshot is too large. Choose one under 8 MB.')).toBeInTheDocument();
    const shot = new File(['x'], 'shot.png', { type: 'image/png' });
    fireEvent.change(file, { target: { files: [shot] } });
    expect(screen.getByText('shot.png')).toBeInTheDocument();
    await tap('Send');
    expect(fynChatApi.sendScreenshot).toHaveBeenCalledWith(shot, '', undefined);
    expect(await screen.findAllByText('Seen.')).not.toHaveLength(0);
  });
});

describe('a past chat', () => {
  const turn = (id: string, role: string, content: string, over = {}) =>
    ({ id, role, content, feedback: null, answer: null, createdAt: '2026-12-20T10:00:00Z', ...over });
  it('comes back with the figures it had, and goes on', async () => {
    vi.mocked(fynApi.chat).mockResolvedValue({ id: 'old', title: 'Old', turns: [
      turn('1', 'user', NOVEMBER.text), turn('2', 'assistant', 'x', { answer: answer({ cards: [card({ asOf: '2020-12-20' })] }), feedback: 'HELPFUL' }),
      turn('3', 'user', 'Typed'), turn('4', 'assistant', 'A typed reply.'), turn('5', 'user', 'Never answered'),
    ] });
    show();
    await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => chat.open('old'));
    expect(await screen.findByText('As of 20 December 2020')).toBeInTheDocument();
    expect(screen.getByText('A typed reply.')).toBeInTheDocument();
    expect(screen.getByText("Fyn couldn't answer this one.")).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Helpful' })[0]).toHaveAttribute('aria-pressed', 'true');
    // Nothing new was said, so nothing is announced.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await userEvent.type(await box(), 'More{Enter}');
    expect(fynChatApi.send).toHaveBeenCalledWith('More', 'old', true);
  });

  it('that arrives after a new question was asked does not replace it', async () => {
    const wait = later<never>();
    vi.mocked(fynApi.chat).mockReturnValue(wait.promise);
    show();
    await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => chat.open('old'));
    act(() => chat.fresh());
    await tap(NOVEMBER.text);
    await act(async () => wait.give({ id: 'old', title: 'Old', turns: [turn('1', 'user', 'Old question')] } as never));
    expect(screen.queryByText('Old question')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Spending in November 2026' })).toBeInTheDocument();
  });

  it('that cannot be opened says so', async () => {
    vi.mocked(fynApi.chat).mockRejectedValue(refused(404));
    show();
    await screen.findByRole('button', { name: NOVEMBER.text });
    act(() => chat.open('gone'));
    expect(await screen.findByText("We couldn't open this chat.")).toBeInTheDocument();
    expect(within(document.body).getByRole('button', { name: 'New chat' })).toBeInTheDocument();
  });
});
