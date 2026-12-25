import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as draw, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { aiInsightsApi, type InsightsAiAnswer } from '../../api/endpoints';
import { AddAnotherMonth, AskMonth, MoneyBack, SmallPayments, StoodOut } from './MonthSections';
import { trackNavigation } from '../../lib/trackNavigation';

vi.mock('../../api/endpoints', () => ({ aiInsightsApi: { answer: vi.fn() } }));
vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

// Every name and amount here is invented.
const questions = [
  { id: 'MOST_GO', question: 'Where did most of it go?', answer: 'Rent took ₹15,000.' },
  { id: 'MOST_OFTEN', question: 'What was my biggest day?', answer: '3 November, ₹16,200.' },
];

function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return draw(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

describe('the shorter sections', () => {
  it('draw nothing without anything to say', () => {
    const { container } = render(
      <>
        <StoodOut facts={[]} /><SmallPayments small={null} /><MoneyBack refunds={[]} />
        <AskMonth month="2026-11" questions={[]} aiAnswers={false} track={vi.fn()} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('answer the first question, and another when it is picked', async () => {
    const track = vi.fn();
    render(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={track} />);
    expect(screen.getByRole('heading', { name: 'Ask about November' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Where did most of it go?' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Rent took ₹15,000.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'What was my biggest day?' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_QUESTION_TAPPED');
    expect(screen.getByText('3 November, ₹16,200.')).toBeInTheDocument();
    expect(screen.queryByText('Rent took ₹15,000.')).not.toBeInTheDocument();
  });

  it('keep an answer when the figures come back with fewer questions', async () => {
    const { rerender } = render(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'What was my biggest day?' }));
    rerender(<AskMonth month="2026-11" questions={questions.slice(0, 1)} aiAnswers={false} track={vi.fn()} />);
    expect(screen.getByText('Rent took ₹15,000.')).toBeInTheDocument();
  });

  it('say what a dot is only where there are dots', () => {
    const small = { count: 30, total: 3000, headline: '30 small payments', detail: 'Each was under ₹200.', rows: [{ name: 'Metro', amount: 3000, count: 30 }] };
    const { rerender } = render(<SmallPayments small={small} />);
    expect(screen.getByText('Each was under ₹200.')).toBeInTheDocument();
    rerender(<SmallPayments small={{ ...small, rows: [{ name: 'Metro', amount: 300, count: 3 }] }} />);
    expect(screen.getByText('Each was under ₹200. One dot is one payment.')).toBeInTheDocument();
  });

  it('ask for the next month only once it has begun', async () => {
    const onImport = vi.fn();
    const { rerender } = render(<MemoryRouter><AddAnotherMonth month="2026-11" today="2026-12-10" onImport={onImport} /></MemoryRouter>);
    expect(screen.getByText('With October or December added, this page also shows what changed and why.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Import a statement' }));
    expect(onImport).toHaveBeenCalledOnce();
    expect(trackNavigation).toHaveBeenCalledWith('import-statement', 'contextual');
    rerender(<MemoryRouter><AddAnotherMonth month="2026-12" today="2026-12-10" onImport={vi.fn()} /></MemoryRouter>);
    expect(screen.getByText('With November added, this page also shows what changed and why.')).toBeInTheDocument();
  });
});

describe('an answer in AI\'s words', () => {
  const LABEL = 'Written by AI from your own figures.';
  const ready = (over: Partial<InsightsAiAnswer> = {}): InsightsAiAnswer => ({
    status: 'ready', text: 'Rent took the most, ₹15,000.', writtenByAi: true, answer: 'Rent took ₹15,000.', ...over,
  });
  const answer = vi.mocked(aiInsightsApi.answer);
  const tap = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  beforeEach(() => { answer.mockReset().mockResolvedValue(ready()); });

  it('comes only after a tap, over the answer already there, and says it is AI', async () => {
    let finish: (a: InsightsAiAnswer) => void = () => {};
    answer.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<AskMonth month="2026-11" questions={questions} aiAnswers track={vi.fn()} />);
    expect(answer).not.toHaveBeenCalled();
    await tap('Where did most of it go?');
    expect(answer).toHaveBeenCalledExactlyOnceWith('2026-11', 'MOST_GO');
    expect(screen.getByText('Rent took ₹15,000.')).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    finish(ready());
    expect(await screen.findByText('Rent took the most, ₹15,000.')).toBeInTheDocument();
    expect(screen.getByText(LABEL)).toBeInTheDocument();
    expect(screen.queryByText('Rent took ₹15,000.')).not.toBeInTheDocument();
  });

  it('is not asked for without a tap when the page was read before answers could be', async () => {
    const saved = {} as { aiAnswers: boolean }; // a page from a server or a saved copy that has no such field
    render(<AskMonth month="2026-11" questions={questions} aiAnswers={saved.aiAnswers} track={vi.fn()} />);
    await new Promise((r) => { setTimeout(r, 20); });
    expect(answer).not.toHaveBeenCalled();
  });

  it('is not asked for when this customer may not have one', async () => {
    render(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={vi.fn()} />);
    await tap('Where did most of it go?');
    expect(answer).not.toHaveBeenCalled();
  });

  it('is asked for once, however often the question is tapped', async () => {
    render(<AskMonth month="2026-11" questions={questions} aiAnswers track={vi.fn()} />);
    await tap('Where did most of it go?');
    await screen.findByText(LABEL);
    answer.mockResolvedValue({ status: 'none', text: null, writtenByAi: false, answer: null });
    await tap('What was my biggest day?');
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    expect(screen.getByText('3 November, ₹16,200.')).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    await tap('Where did most of it go?');
    expect(await screen.findByText(LABEL)).toBeInTheDocument();
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['nothing', () => Promise.resolve(ready({ status: 'none', text: null, writtenByAi: false, answer: null }))],
    ['still writing', () => Promise.resolve(ready({ status: 'generating', text: null, writtenByAi: false, answer: null }))],
    ['words about newer figures', () => Promise.resolve(ready({ answer: 'Rent took ₹15,500.' }))],
    ['an error', () => Promise.reject(new Error('500'))],
  ])('leaves the page\'s own answer when the server has %s', async (_, reply) => {
    answer.mockImplementation(reply);
    render(<AskMonth month="2026-11" questions={questions} aiAnswers track={vi.fn()} />);
    await tap('Where did most of it go?');
    await waitFor(() => expect(answer).toHaveBeenCalled());
    await new Promise((r) => { setTimeout(r, 20); });
    expect(screen.getByText('Rent took ₹15,000.')).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is dropped, and not asked for again, when the figures change or AI is turned off', async () => {
    const { rerender } = render(<AskMonth month="2026-11" questions={questions} aiAnswers track={vi.fn()} />);
    await tap('Where did most of it go?');
    await screen.findByText(LABEL);
    rerender(<AskMonth month="2026-11" questions={questions} aiAnswers={false} track={vi.fn()} />);
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    rerender(<AskMonth month="2026-11" questions={[{ ...questions[0], answer: 'Rent took ₹15,500.' }]} aiAnswers track={vi.fn()} />);
    expect(screen.getByText('Rent took ₹15,500.')).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    expect(answer).toHaveBeenCalledTimes(1);
  });
});
