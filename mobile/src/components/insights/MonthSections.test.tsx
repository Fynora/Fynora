import { fireEvent, render, screen } from '@testing-library/react-native';
import { AddAnotherMonth, AskMonth, MoneyBack, SmallPayments, StoodOut } from './MonthSections';

// Every name and amount here is invented.
const questions = [
  { question: 'Where did most of it go?', answer: 'Rent took ₹15,000.' },
  { question: 'What was my biggest day?', answer: '3 November, ₹16,200.' },
];

describe('the shorter sections', () => {
  it('draw nothing without anything to say', () => {
    const { toJSON } = render(
      <>
        <StoodOut facts={[]} /><SmallPayments small={null} /><MoneyBack refunds={[]} />
        <AskMonth month="2026-11" questions={[]} track={jest.fn()} />
      </>,
    );
    expect(toJSON()).toBeNull();
  });

  it('answer the first question, and another when it is picked', () => {
    const track = jest.fn();
    render(<AskMonth month="2026-11" questions={questions} track={track} />);
    expect(screen.getByRole('header', { name: 'Ask about November' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Where did most of it go?' })).toBeSelected();
    expect(screen.getByText('Rent took ₹15,000.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'What was my biggest day?' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_QUESTION_TAPPED');
    expect(screen.getByText('3 November, ₹16,200.')).toBeOnTheScreen();
    expect(screen.queryByText('Rent took ₹15,000.')).toBeNull();
  });

  it('keep an answer when the figures come back with fewer questions', () => {
    const { rerender } = render(<AskMonth month="2026-11" questions={questions} track={jest.fn()} />);
    fireEvent.press(screen.getByRole('button', { name: 'What was my biggest day?' }));
    rerender(<AskMonth month="2026-11" questions={questions.slice(0, 1)} track={jest.fn()} />);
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
