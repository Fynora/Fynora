import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { QuickActionSheet, tilesFit } from './QuickActionSheet';
import { ThemeProvider } from '../../theme';

describe('QuickActionSheet', () => {
  it('renders nothing when not visible', () => {
    const { queryByText } = render(
      <ThemeProvider>
        <QuickActionSheet visible={false} onClose={jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} />
      </ThemeProvider>
    );
    expect(queryByText('Import statement')).toBeNull();
  });

  it('fires the right callback per row and closes', () => {
    const onImportStatement = jest.fn();
    const onClose = jest.fn();
    render(
      <ThemeProvider>
        <QuickActionSheet visible onClose={onClose} onImportStatement={onImportStatement} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} />
      </ThemeProvider>
    );

    fireEvent.press(screen.getByText('Import statement'));
    expect(onImportStatement).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('offers Ask Fyn only when it is given a way to open it', () => {
    const onAskFyn = jest.fn();
    const sheet = (ask?: () => void) => (
      <ThemeProvider>
        <QuickActionSheet visible onClose={jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} onAskFyn={ask} />
      </ThemeProvider>
    );
    const { rerender } = render(sheet());
    expect(screen.queryByText('Ask Fyn')).toBeNull();
    rerender(sheet(onAskFyn));
    fireEvent.press(screen.getByText('Ask Fyn'));
    expect(onAskFyn).toHaveBeenCalledTimes(1);
  });

  it('has a heading a screen reader reads as one, then the choices in order', () => {
    render(
      <ThemeProvider>
        <QuickActionSheet visible onClose={jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} onAskFyn={jest.fn()} />
      </ThemeProvider>
    );
    expect(screen.getByRole('header')).toHaveTextContent('Quick actions');
    expect(screen.getByText('PDF or CSV from your bank')).toBeTruthy();
    const order = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(order).toEqual(['Close', 'Import statement', 'Add transaction', 'Add goal', 'Ask Fyn']);
  });

  it('keeps every choice reachable at the largest text size', () => {
    render(<QuickActionSheet visible onClose={jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} onAskFyn={jest.fn()} />);
    // The words stop growing before one breaks in the middle, and the sheet scrolls below the clock.
    for (const words of ['Quick actions', 'Import statement', 'PDF or CSV from your bank', 'Add transaction', 'Ask Fyn']) {
      expect(screen.getByText(words).props.maxFontSizeMultiplier).toBe(2);
    }
    expect(screen.UNSAFE_getByType(ScrollView)).toBeTruthy();
  });

  it('puts the tiles in rows where three across would not fit their words', () => {
    expect(tilesFit(390, 1)).toBe(true);
    expect(tilesFit(320, 1)).toBe(true);
    expect(tilesFit(390, 1.3)).toBe(true);
    expect(tilesFit(320, 1.3)).toBe(false);
    expect(tilesFit(390, 2)).toBe(false);
  });
});
