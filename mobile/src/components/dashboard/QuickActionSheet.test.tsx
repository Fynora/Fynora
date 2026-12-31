import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Dimensions, ScrollView, StyleSheet } from 'react-native';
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
    expect(tilesFit(390, 1, 3)).toBe(true);
    expect(tilesFit(320, 1, 3)).toBe(true);
    expect(tilesFit(390, 1.3, 3)).toBe(true);
    expect(tilesFit(320, 1.3, 3)).toBe(false);
    expect(tilesFit(390, 2, 3)).toBe(false);
    // Two tiles are measured as three across, as before: a tile is never narrower than that.
    expect(tilesFit(320, 1.3, 2)).toBe(false);
  });

  // Four tiles go two to a row, so each has more room than one of three across.
  it('gives four tiles two to a row, and rows only once two across no longer fit', () => {
    expect(tilesFit(390, 1, 4)).toBe(true);
    expect(tilesFit(320, 1.3, 4)).toBe(true);
    expect(tilesFit(390, 2, 4)).toBe(true);
    expect(tilesFit(320, 2, 4)).toBe(false);
    expect(tilesFit(390, 3.1, 4)).toBe(false);
  });
});

describe('Quick note in the sheet', () => {
  const testWindow = Dimensions.get('window');
  const at = (width: number, fontScale: number) => Dimensions.set({ window: { ...testWindow, width, fontScale } });
  afterEach(() => Dimensions.set({ window: testWindow }));

  const sheet = (props: { onQuickNote?: () => void; onAskFyn?: () => void; onClose?: () => void } = {}) => (
    <ThemeProvider>
      <QuickActionSheet visible onClose={props.onClose ?? jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()}
        onAskFyn={props.onAskFyn} onQuickNote={props.onQuickNote} />
    </ThemeProvider>
  );
  const labels = () => screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
  const tile = (name: string) => screen.getByRole('button', { name });

  it('shows Quick note first among the small tiles when given onQuickNote, and leaves it out otherwise', () => {
    const onQuickNote = jest.fn();
    const onClose = jest.fn();
    const { rerender } = render(sheet({ onAskFyn: jest.fn() }));
    expect(labels()).toEqual(['Close', 'Import statement', 'Add transaction', 'Add goal', 'Ask Fyn']);
    rerender(sheet({ onAskFyn: jest.fn(), onQuickNote, onClose }));
    expect(labels()).toEqual(['Close', 'Import statement', 'Quick note', 'Add transaction', 'Add goal', 'Ask Fyn']);
    fireEvent.press(tile('Quick note'));
    expect(onQuickNote).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps three tiles in one row and puts four in two rows of two', () => {
    at(390, 1);
    const { rerender } = render(sheet({ onQuickNote: jest.fn() }));
    // Three: one row, each taking an equal share.
    expect(screen.getByTestId('quick-action-tiles')).not.toHaveStyle({ flexWrap: 'wrap' });
    expect(tile('Quick note')).toHaveStyle({ flex: 1 });
    rerender(sheet({ onQuickNote: jest.fn(), onAskFyn: jest.fn() }));
    // Four: two rows, each with two tiles sharing it equally. Not one row that wraps, with each tile's
    // width worked out from the screen's: the sheet is a hair narrower than the screen (its edge
    // line), so two such tiles did not fit and each took a row of its own (seen on an iPhone simulator).
    expect(screen.getByTestId('quick-action-tiles')).not.toHaveStyle({ flexDirection: 'row' });
    expect(screen.getByTestId('quick-action-tiles')).not.toHaveStyle({ flexWrap: 'wrap' });
    const rows = screen.getAllByTestId('quick-action-tile-row');
    expect(rows.map((row) => within(row).getAllByRole('button').map((b) => b.props.accessibilityLabel)))
      .toEqual([['Quick note', 'Add transaction'], ['Add goal', 'Ask Fyn']]);
    for (const row of rows) {
      expect(row).toHaveStyle({ flexDirection: 'row' });
      expect(row).not.toHaveStyle({ flexWrap: 'wrap' });
    }
    for (const name of ['Quick note', 'Add transaction', 'Add goal', 'Ask Fyn']) {
      expect(tile(name)).toHaveStyle({ flex: 1 });
      expect(StyleSheet.flatten(tile(name).props.style).width).toBeUndefined();
    }
  });

  it('falls back to full-width rows at large text, with four choices', () => {
    at(320, 2);
    render(sheet({ onQuickNote: jest.fn(), onAskFyn: jest.fn() }));
    expect(screen.getByTestId('quick-action-tiles')).not.toHaveStyle({ flexDirection: 'row' });
    expect(screen.queryByTestId('quick-action-tile-row')).toBeNull();
    for (const name of ['Quick note', 'Add transaction', 'Add goal', 'Ask Fyn']) {
      expect(tile(name)).toHaveStyle({ flexDirection: 'row' });
    }
  });

  it('stops the words "Quick note" growing where the other tiles\' words stop', () => {
    render(sheet({ onQuickNote: jest.fn() }));
    expect(screen.getByText('Quick note').props.maxFontSizeMultiplier).toBe(2);
  });
});
