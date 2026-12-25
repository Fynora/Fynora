import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as draw, screen, waitFor } from '@testing-library/react-native';
import { aiInsightsApi, type InsightsAiAnswer } from '../../api/endpoints';
import { AddAnotherMonth, AskMonth, MoneyBack, SmallPayments, StoodOut } from './MonthSections';

jest.mock('../../api/endpoints', () => ({ aiInsightsApi: { answer: jest.fn() } }));

// Every name and amount here is invented.
const questions = [
  { id: 'MOST_GO', question: 'Where did most of it go?', answer: 'Rent took ₹15,000.' },
  { id: 'MOST_OFTEN', question: 'What was my biggest day?', answer: '3 November, ₹16,200.' },
];

let client: QueryClient;
afterEach(() => client.clear());
function render(ui: ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return draw(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

describe('the shorter sections', () => {
  it('draw nothing without anything to say', () => {
    const { toJSON } = render(
      <>
        <StoodOut facts={[]} /><SmallPayments small={null} /><MoneyBack refunds={[]} />
        <AskMonth month="2026-11" questions={[]} aiAnswers={false} track={jest.fn()} />
      </>,
    );
    expect(toJSON()).toBeNull();
  });

  it('answer the first question, and another when it is picked', () => {
    const track = jest.fn();
    render(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={track} />);
    expect(screen.getByRole('header', { name: 'Ask about November' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Where did most of it go?' })).toBeSelected();
    expect(screen.getByText('Rent took ₹15,000.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'What was my biggest day?' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_QUESTION_TAPPED');
    expect(screen.getByText('3 November, ₹16,200.')).toBeOnTheScreen();
    expect(screen.queryByText('Rent took ₹15,000.')).toBeNull();
  });

  it('keep an answer when the figures come back with fewer questions', () => {
    const { rerender } = render(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={jest.fn()} />);
    fireEvent.press(screen.getByRole('button', { name: 'What was my biggest day?' }));
    rerender(<AskMonth month="2026-11" questions={questions.slice(0, 1)} aiAnswers={false} track={jest.fn()} />);
    expect(screen.getByText('Rent took ₹15,000.')).toBeOnTheScreen();
  });

  it('say what a dot is only where there are dots', () => {
    const small = { count: 30, total: 3000, headline: '30 small payments', detail: 'Each was under ₹200.', rows: [{ name: 'Metro', amount: 3000, count: 30 }] };
    const { rerender } = render(<SmallPayments small={small} />);
    expect(screen.getByText('Each was under ₹200.')).toBeOnTheScreen();
    rerender(<SmallPayments small={{ ...small, rows: [{ name: 'Metro', amount: 300, count: 3 }] }} />);
    expect(screen.getByText('Each was under ₹200. One dot is one payment.')).toBeOnTheScreen();
  });

  it('ask for the next month only once it has begun', () => {
    const onImport = jest.fn();
    const { rerender } = render(<AddAnotherMonth month="2026-11" today="2026-12-10" onImport={onImport} />);
    expect(screen.getByText('With October or December added, this page also shows what changed and why.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Import a statement' }));
    expect(onImport).toHaveBeenCalledTimes(1);
    rerender(<AddAnotherMonth month="2026-12" today="2026-12-10" onImport={jest.fn()} />);
    expect(screen.getByText('With November added, this page also shows what changed and why.')).toBeOnTheScreen();
  });
});

describe('an answer in AI\'s words', () => {
  const LABEL = 'Written by AI from your own figures.';
  const ready = (over: Partial<InsightsAiAnswer> = {}): InsightsAiAnswer => ({
    status: 'ready', text: 'Rent took the most, ₹15,000.', writtenByAi: true, answer: 'Rent took ₹15,000.', ...over,
  });
  const answer = aiInsightsApi.answer as jest.Mock;
  const tap = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
  beforeEach(() => { answer.mockReset().mockResolvedValue(ready()); });

  it('comes only after a tap, over the answer already there, and says it is AI', async () => {
    let finish: (a: InsightsAiAnswer) => void = () => {};
    answer.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<AskMonth month="2026-11" questions={questions} aiAnswers track={jest.fn()} />);
    expect(answer).not.toHaveBeenCalled();
    tap('Where did most of it go?');
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith('2026-11', 'MOST_GO');
    expect(screen.getByText('Rent took ₹15,000.')).toBeOnTheScreen();
    expect(screen.queryByText(LABEL)).toBeNull();
    await act(async () => finish(ready()));
    expect(await screen.findByText('Rent took the most, ₹15,000.')).toBeOnTheScreen();
    expect(screen.getByText(LABEL)).toBeOnTheScreen();
    expect(screen.queryByText('Rent took ₹15,000.')).toBeNull();
  });

  it('is not asked for without a tap when the page was read before answers could be', async () => {
    const saved = {} as { aiAnswers: boolean }; // a page from a server or a saved copy that has no such field
    render(<AskMonth month="2026-11" questions={questions} aiAnswers={saved.aiAnswers} track={jest.fn()} />);
    await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });
    expect(answer).not.toHaveBeenCalled();
  });

  it('is not asked for when this customer may not have one', () => {
    render(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={jest.fn()} />);
    tap('Where did most of it go?');
    expect(answer).not.toHaveBeenCalled();
  });

  it('is asked for once, however often the question is tapped', async () => {
    render(<AskMonth month="2026-11" questions={questions} aiAnswers track={jest.fn()} />);
    tap('Where did most of it go?');
    await screen.findByText(LABEL);
    answer.mockResolvedValue({ status: 'none', text: null, writtenByAi: false, answer: null });
    tap('What was my biggest day?');
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    expect(screen.getByText('3 November, ₹16,200.')).toBeOnTheScreen();
    expect(screen.queryByText(LABEL)).toBeNull();
    tap('Where did most of it go?');
    expect(await screen.findByText(LABEL)).toBeOnTheScreen();
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['nothing', () => Promise.resolve(ready({ status: 'none', text: null, writtenByAi: false, answer: null }))],
    ['still writing', () => Promise.resolve(ready({ status: 'generating', text: null, writtenByAi: false, answer: null }))],
    ['words about newer figures', () => Promise.resolve(ready({ answer: 'Rent took ₹15,500.' }))],
    ['an error', () => Promise.reject(new Error('500'))],
  ])('leaves the page\'s own answer when the server has %s', async (_, reply) => {
    answer.mockImplementation(reply);
    render(<AskMonth month="2026-11" questions={questions} aiAnswers track={jest.fn()} />);
    tap('Where did most of it go?');
    await waitFor(() => expect(answer).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });
    expect(screen.getByText('Rent took ₹15,000.')).toBeOnTheScreen();
    expect(screen.queryByText(LABEL)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is dropped, and not asked for again, when the figures change or AI is turned off', async () => {
    const { rerender } = render(<AskMonth month="2026-11" questions={questions} aiAnswers track={jest.fn()} />);
    tap('Where did most of it go?');
    await screen.findByText(LABEL);
    rerender(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={jest.fn()} />);
    expect(screen.queryByText(LABEL)).toBeNull();
    rerender(<AskMonth month="2026-11" questions={[{ ...questions[0], answer: 'Rent took ₹15,500.' }]} aiAnswers track={jest.fn()} />);
    expect(screen.getByText('Rent took ₹15,500.')).toBeOnTheScreen();
    expect(screen.queryByText(LABEL)).toBeNull();
    expect(answer).toHaveBeenCalledTimes(1);
  });
});
