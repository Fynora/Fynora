import { createRef } from 'react';
import { Platform, StyleSheet, type TextInputInstance } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PinnedBar, SEARCH_DEBOUNCE_MS, SearchRow, TitleRow } from './TitleBar';
import { ThemeProvider } from '../../theme';
import { light } from '../../theme/palette';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));
const { useReduceTransparency } = jest.requireMock('../../lib/useReduceTransparency');
// A stand-in for the native glass view that keeps its props readable.
jest.mock('expo-glass-effect', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    GlassView: (props: object) => React.createElement(View, { testID: 'ledger-pinned-glass', ...props }),
    isLiquidGlassAvailable: jest.fn(() => true),
    isGlassEffectAPIAvailable: jest.fn(() => true),
  };
});
const glass = jest.requireMock('expo-glass-effect');

const originalOS = Platform.OS;
afterEach(() => {
  (Platform as { OS: string }).OS = originalOS;
  useReduceTransparency.mockReturnValue(false);
  glass.isLiquidGlassAvailable.mockReturnValue(true);
  jest.clearAllMocks();
});

describe('the title row', () => {
  const title = (over: Partial<Parameters<typeof TitleRow>[0]> = {}) => render(<ThemeProvider><TitleRow onAdd={jest.fn()} {...over} /></ThemeProvider>);

  it('has search, Ask Fyn and Add beside the title', () => {
    const [onSearch, onAskFyn, onAdd] = [jest.fn(), jest.fn(), jest.fn()];
    title({ onSearch, onAskFyn, onAdd });
    for (const name of ['Search transactions', 'Ask Fyn', 'Add transaction']) fireEvent.press(screen.getByRole('button', { name }));
    for (const pressed of [onSearch, onAskFyn, onAdd]) expect(pressed).toHaveBeenCalledTimes(1);
  });

  it('leaves out what there is nothing for', () => {
    title();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('keeps the title on one line and shrinks it to fit, never breaking the word', () => {
    // Seen at accessibility-large on an iPhone 17 Pro simulator: "Transactio" / "ns".
    title();
    expect(screen.getByRole('header', { name: 'Transactions' }).props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: 1.4 });
  });
});

describe('the search row', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const [onTyping, onSearch, onCancel] = [jest.fn(), jest.fn(), jest.fn()];
  const open = (initial = '') => render(
    <ThemeProvider><SearchRow initial={initial} focused inputRef={createRef<TextInputInstance>()} {...{ onTyping, onSearch, onCancel }} /></ThemeProvider>,
  );
  const box = () => screen.getByLabelText('Search transactions');
  const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

  it('hands over what was typed last, once, after a pause', () => {
    open();
    for (const text of ['r', 're', 'rent']) fireEvent.changeText(box(), text);
    wait(SEARCH_DEBOUNCE_MS - 1);
    expect(onSearch).not.toHaveBeenCalled();
    wait(1);
    expect(onSearch.mock.calls).toEqual([['rent']]);
    expect(onTyping).toHaveBeenCalledTimes(3);
  });

  it('empties from its button, and hands that over too', () => {
    open('rent');
    fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    wait(SEARCH_DEBOUNCE_MS);
    expect(box().props.value).toBe('');
    expect(onSearch.mock.calls).toEqual([['']]);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('drops a search still waiting when it goes away', () => {
    const row = open();
    fireEvent.changeText(box(), 'rent');
    row.unmount();
    wait(SEARCH_DEBOUNCE_MS * 2);
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('has no line height of its own, which on an iPhone pushes the words to the bottom', () => {
    open();
    expect(StyleSheet.flatten(box().props.style).lineHeight).toBe(0); // iOS's "no fixed line" (components/TextInput)
  });
});

describe('the small bar', () => {
  const handlers = { onSearch: jest.fn(), onTop: jest.fn() };
  const bar = (shown: boolean) => (
    <ThemeProvider><PinnedBar shown={shown} topInset={59} words="October 2026, Dining" total="₹6,240 spent" {...handlers} /></ThemeProvider>
  );

  it('covers the status bar area and 54 points under it', () => {
    render(bar(false));
    expect(screen.getByTestId('ledger-pinned-bar')).toHaveStyle({ position: 'absolute', top: 0, height: 113 });
  });

  it('at rest lets touches through and hides its buttons from everyone', () => {
    render(bar(false));
    expect(screen.getByTestId('ledger-pinned-bar').props.pointerEvents).toBe('none');
    expect(screen.queryByLabelText('Search transactions')).toBeNull();
    expect(screen.queryByLabelText(/October/)).toBeNull();
  });

  it('once the list has moved, says what is shown, goes to the top and opens the search', () => {
    // The surface and the contents come together: found on the simulator, a frosted bar without
    // them hid the large title and its buttons and offered nothing in their place.
    render(bar(true));
    fireEvent.press(screen.getByRole('button', { name: 'October 2026, Dining, ₹6,240 spent' }));
    fireEvent.press(screen.getByRole('button', { name: 'Search transactions' }));
    expect(handlers.onTop).toHaveBeenCalledTimes(1);
    expect(handlers.onSearch).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ledger-pinned-bar').props.pointerEvents).toBe('box-none');
  });

  it('keeps its two lines inside its fixed height', () => {
    render(bar(true));
    for (const words of ['October 2026, Dining', '₹6,240 spent']) expect(screen.getByText(words).props).toMatchObject({ numberOfLines: 1, maxFontSizeMultiplier: 1.2 });
  });

  it('on Liquid Glass changes the glass style with the library animation, never by opacity', () => {
    const view = render(bar(false));
    expect(screen.getByTestId('ledger-pinned-glass').props.glassEffectStyle)
      .toEqual({ style: 'none', animate: true, animationDuration: 0.15 });
    view.rerender(bar(true));
    const g = screen.getByTestId('ledger-pinned-glass');
    expect(g.props.glassEffectStyle).toEqual({ style: 'regular', animate: true, animationDuration: 0.15 });
    expect(g).not.toHaveStyle({ opacity: 0 });
    expect(screen.getByTestId('ledger-pinned-bar')).not.toHaveStyle({ opacity: 0 });
  });

  it('is a solid card-coloured bar under Reduce Transparency, with no glass view', () => {
    useReduceTransparency.mockReturnValue(true);
    render(bar(true));
    expect(screen.queryByTestId('ledger-pinned-glass')).toBeNull();
    expect(screen.getByTestId('ledger-pinned-fill', { includeHiddenElements: true })).toHaveStyle({ backgroundColor: light.card });
  });

  it('is a solid bar on Android, where a see-through fill would show the list through it', () => {
    (Platform as { OS: string }).OS = 'android';
    render(bar(true));
    expect(screen.queryByTestId('ledger-pinned-glass')).toBeNull();
    expect(screen.getByTestId('ledger-pinned-fill', { includeHiddenElements: true })).toHaveStyle({ backgroundColor: light.card });
  });

  it('on iOS without Liquid Glass shows a blur only while solid', () => {
    glass.isLiquidGlassAvailable.mockReturnValue(false);
    const view = render(bar(false));
    expect(screen.queryByTestId('ledger-pinned-blur', { includeHiddenElements: true })).toBeNull();
    view.rerender(bar(true));
    expect(screen.getByTestId('ledger-pinned-blur', { includeHiddenElements: true })).toBeTruthy();
  });
});
