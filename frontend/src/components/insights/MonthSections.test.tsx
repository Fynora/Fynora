import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AddAnotherMonth, AskMonth, MoneyBack, SmallPayments, StoodOut } from './MonthSections';
import { trackNavigation } from '../../lib/trackNavigation';

vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

// Every name and amount here is invented.
const questions = [
  { question: 'Where did most of it go?', answer: 'Rent took ₹15,000.' },
  { question: 'What was my biggest day?', answer: '3 November, ₹16,200.' },
];

describe('the shorter sections', () => {
  it('draw nothing without anything to say', () => {
    const { container } = render(
      <>
        <StoodOut facts={[]} /><SmallPayments small={null} /><MoneyBack refunds={[]} />
        <AskMonth month="2026-11" questions={[]} track={vi.fn()} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('answer the first question, and another when it is picked', async () => {
    const track = vi.fn();
    render(<AskMonth month="2026-11" questions={questions} track={track} />);
    expect(screen.getByRole('heading', { name: 'Ask about November' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Where did most of it go?' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Rent took ₹15,000.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'What was my biggest day?' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_QUESTION_TAPPED');
    expect(screen.getByText('3 November, ₹16,200.')).toBeInTheDocument();
    expect(screen.queryByText('Rent took ₹15,000.')).not.toBeInTheDocument();
  });

  it('keep an answer when the figures come back with fewer questions', async () => {
    const { rerender } = render(<AskMonth month="2026-11" questions={questions} track={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'What was my biggest day?' }));
    rerender(<AskMonth month="2026-11" questions={questions.slice(0, 1)} track={vi.fn()} />);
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
