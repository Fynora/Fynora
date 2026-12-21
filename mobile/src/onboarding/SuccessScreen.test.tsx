import { StyleSheet, useWindowDimensions } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { SuccessScreen, IMPORT_STEPS, STACK_STEPS_FONT_SCALE } from './SuccessScreen';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));
const setFontScale = (fontScale: number) =>
  (useWindowDimensions as jest.Mock).mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const insideScrollView = (node: ReactTestInstance): boolean => {
  for (let n: ReactTestInstance | null = node; n; n = n.parent) {
    if (String(n.type) === 'RCTScrollView') return true;
  }
  return false;
};

describe('SuccessScreen', () => {
  it('leads with one job: adding a statement', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(screen.getByRole('header', { name: "You're all set" })).toBeTruthy();
    expect(screen.getByText(/fills in your spending, budgets and balances/)).toBeTruthy();
  });

  it('explains how to add a statement in three numbered steps', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(IMPORT_STEPS).toHaveLength(3);
    IMPORT_STEPS.forEach((step, i) => {
      expect(screen.getByText(String(i + 1))).toBeTruthy();
      expect(screen.getByText(step)).toBeTruthy();
    });
  });

  // The six-item checklist lives on Home; here its unchecked boxes looked tappable and were not.
  it('no longer repeats the Home checklist', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(screen.queryByText(/Next steps/)).toBeNull();
    expect(screen.queryByText(/Create a budget/)).toBeNull();
    expect(screen.queryByText(/☐/)).toBeNull();
  });

  it('asks for Import when Add a statement is pressed', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} />);
    fireEvent.press(screen.getByRole('button', { name: 'Add a statement' }));
    expect(onDone.mock.calls).toEqual([['import']]);
  });

  it('asks for nothing but Home when Explore the app first is pressed', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} />);
    fireEvent.press(screen.getByRole('button', { name: 'Explore the app first' }));
    expect(onDone.mock.calls).toEqual([[]]);
  });

  it('asks for Accounts when Add an account instead is pressed', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} />);
    fireEvent.press(screen.getByRole('button', { name: 'Add an account instead' }));
    expect(onDone.mock.calls).toEqual([['accounts']]);
  });

  it('gives each link a full-size touch row, so a tap between them hits neither by mistake', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    const rowOf = (name: string) => {
      let n: ReactTestInstance | null = screen.getByRole('button', { name });
      while (n && !StyleSheet.flatten(n.props.style)?.minHeight) n = n.parent;
      return StyleSheet.flatten(n?.props.style);
    };
    expect(rowOf('Explore the app first')?.minHeight).toBe(44);
    expect(rowOf('Add an account instead')?.minHeight).toBe(44);
  });

  // At the largest text sizes the page scrolls and its first line sat under the status bar.
  it('keeps clear of the status bar and the home indicator', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    const pad = StyleSheet.flatten(screen.getByTestId('success-scroll').props.contentContainerStyle);
    expect(pad.paddingTop).toBe(47 + 24);
    expect(pad.paddingBottom).toBe(34 + 24);
  });

  // A fixed 26 pt circle cut the digit off at the largest text sizes.
  it('lets the step number circles grow with the text', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    const circle = StyleSheet.flatten(screen.getByText('1').parent?.parent?.props.style);
    expect(circle.width).toBeUndefined();
    expect(circle.height).toBeUndefined();
    expect(circle.minWidth).toBe(26);
  });

  // Beside the number, a step had so little width at accessibility sizes that words broke mid-word.
  it('puts each number above its step at accessibility text sizes, and beside it below them', () => {
    const direction = () => StyleSheet.flatten(screen.getAllByTestId('import-step')[0].props.style).flexDirection;
    setFontScale(STACK_STEPS_FONT_SCALE - 0.01);
    const { unmount } = render(<SuccessScreen onDone={jest.fn()} />);
    expect(direction()).toBe('row');
    unmount();
    setFontScale(STACK_STEPS_FONT_SCALE);
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(direction()).toBe('column');
    setFontScale(1);
  });

  // Nothing showed the save was under way, so people tapped again.
  it('shows it is saving, and takes no second press meanwhile', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} saving />);
    const main = screen.getByRole('button', { name: /Add a statement/ });
    expect(main).toBeBusy();
    fireEvent.press(main);
    fireEvent.press(screen.getByRole('button', { name: 'Explore the app first' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add an account instead' }));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the error message when passed one, as an alert', () => {
    render(<SuccessScreen onDone={jest.fn()} error="Something went wrong." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong.');
  });

  it('shows no error text when error is not passed', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('scrolls, so its buttons can always be reached at large text sizes', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(insideScrollView(screen.getByRole('button', { name: 'Add a statement' }))).toBe(true);
    expect(insideScrollView(screen.getByRole('button', { name: 'Add an account instead' }))).toBe(true);
  });
});
