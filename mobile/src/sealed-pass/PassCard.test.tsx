import { fireEvent, render, screen } from '@testing-library/react-native';
import { PassCard } from './PassCard';

describe('PassCard', () => {
  it('leaves the question out altogether while it is closed', () => {
    const onOpen = jest.fn();
    render(<PassCard closed question="EATING_OUT" from="Asha" days={30} onOpen={onOpen} />);
    expect(screen.queryByText('What did eating out really cost?', { includeHiddenElements: true })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Open the envelope from Asha' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows the question, who sent it and what is inside once it is open', () => {
    render(<PassCard question="EATING_OUT" from="Asha" days={30} note="2 left this month" />);
    expect(screen.getByText('What did eating out really cost?')).toBeOnTheScreen();
    expect(screen.getByText('From Asha')).toBeOnTheScreen();
    expect(screen.getByText('30 days of Plus')).toBeOnTheScreen();
    expect(screen.getByText('2 left this month')).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('works without a name, and says nothing about a sender when not asked to', () => {
    const view = render(<PassCard question="EATING_OUT" from={null} days={30} />);
    expect(screen.getByText('From a friend')).toBeOnTheScreen();
    view.rerender(<PassCard closed />);
    expect(screen.queryByText(/^From/)).toBeNull();
  });
});
