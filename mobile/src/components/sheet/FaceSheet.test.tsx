import type { ComponentProps } from 'react';
import { AccessibilityInfo, Dimensions, Keyboard, Modal, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen as view, within } from '@testing-library/react-native';
import * as inputs from '../TextInput';
import { FaceSheet, SHEET_CLOSE_MS } from './FaceSheet';
import { FaceBody } from './SheetParts';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 34 }) }));

type Props = ComponentProps<typeof FaceSheet>;
const onClose = jest.fn();
const onClosed = jest.fn();
const goBack = jest.fn();
const sheet = (over: Partial<Props> = {}) => (
  <FaceSheet open heading="Savings" faceKey="details" busy={false} back={null} onClose={onClose} onClosed={onClosed} testID="a-sheet" {...over}>
    {over.children ?? <Text>What it holds</Text>}
  </FaceSheet>
);
// The glass reads a phone setting after it is drawn.
const show = async (over?: Partial<Props>) => { render(sheet(over)); await act(async () => {}); };
const button = (name: string) => view.getByRole('button', { name });
const outside = () => view.getByTestId('sheet-backdrop', { includeHiddenElements: true });
const androidBack = () => act(() => view.UNSAFE_getByType(Modal).props.onRequestClose({}));
const textSize = (fontScale: number) => jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 667, scale: 2, fontScale });

beforeEach(() => jest.clearAllMocks());
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

it('is one modal that slides up, with its title, its words and what it holds', async () => {
  await show({ sub: 'State Bank' });
  expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
  expect(view.UNSAFE_getByType(Modal).props).toMatchObject({ visible: true, transparent: true, animationType: 'slide' });
  const inside = within(view.getByTestId('a-sheet'));
  expect(inside.getByRole('header')).toHaveTextContent('Savings');
  for (const text of ['State Bank', 'What it holds']) expect(inside.getByText(text)).toBeOnTheScreen();
  expect(view.getByTestId('a-sheet').props.accessibilityViewIsModal).toBe(true);
  expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
});
it('says its title and its words the way they are spoken', async () => {
  await show({ heading: 'Card ••4821', spokenHeading: 'Card ending 4821', sub: 'Bank ••4821', spokenSub: 'Bank ending 4821' });
  expect(view.getByRole('header').props.accessibilityLabel).toBe('Card ending 4821');
  expect(view.getByLabelText('Bank ending 4821')).toHaveTextContent('Bank ••4821');
});
it('draws a new title for a new spoken one, as an iPhone keeps saying the first while the words stay the same', async () => {
  await show({ heading: 'Payment', spokenHeading: 'Sample Shop' });
  const first = view.getByRole('header');
  view.rerender(sheet({ heading: 'Payment', spokenHeading: 'Sample Shop' }));
  expect(view.getByRole('header') === first).toBe(true);
  view.rerender(sheet({ heading: 'Payment', spokenHeading: 'Sample Bakery' }));
  expect(view.getByRole('header') === first).toBe(false);
  expect(view.getByRole('header').props.accessibilityLabel).toBe('Sample Bakery');
});

it('keeps one title on Android, which reads out its change in place', async () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  await show({ heading: 'Payment', spokenHeading: 'Sample Shop' });
  const first = view.getByRole('header');
  view.rerender(sheet({ heading: 'Payment', spokenHeading: 'Sample Bakery' }));
  expect(view.getByRole('header') === first).toBe(true);
  os.restore();
});
it('has no empty line when there are no words under the title', async () => {
  await show();
  expect(within(view.getByTestId('sheet-header')).UNSAFE_getAllByType(Text).filter((x) => x.props.children === undefined)).toHaveLength(0);
});
it('shows a picture beside its title, which a screen reader skips, at any text size', async () => {
  for (const scale of [1, 2]) {
    textSize(scale);
    await show({ leading: <Text>Logo</Text> });
    const inHeader = within(view.getByTestId('sheet-header'));
    expect(inHeader.getByText('Logo', { includeHiddenElements: true })).toBeTruthy();
    expect(inHeader.queryByText('Logo')).toBeNull();
    view.unmount();
  }
});

it('leaves no empty strip for the home bar while the keyboard covers it', async () => {
  const heard: Record<string, (() => void)[]> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, then: () => void) => {
    (heard[event] ??= []).push(then);
    return { remove: jest.fn() };
  }) as never);
  await show();
  const under = () => StyleSheet.flatten(view.getByTestId('a-sheet').props.style).paddingBottom;
  const before = under();
  act(() => heard.keyboardWillShow.forEach((tell) => tell()));
  expect(under()).toBe(before - 34);
  // A keyboard that is only a toolbar covers nothing, so the page must not show under the sheet.
  expect(view.getByTestId('sheet-floor', { includeHiddenElements: true })).toHaveStyle({ position: 'absolute', bottom: 0, height: 34 });
  act(() => heard.keyboardWillHide.forEach((tell) => tell()));
  expect(under()).toBe(before);
  expect(view.queryByTestId('sheet-floor', { includeHiddenElements: true })).toBeNull();
});

it('scrolls under the home bar, so a row cut there shows that more follows', async () => {
  await show({ children: <FaceBody><Text>Rows</Text></FaceBody> });
  const { style, contentContainerStyle } = view.UNSAFE_getByType(ScrollView).props;
  const under = StyleSheet.flatten(view.getByTestId('a-sheet').props.style).paddingBottom;
  expect(StyleSheet.flatten(style).marginBottom).toBe(-under);
  // The last row still stops above it.
  expect(StyleSheet.flatten(contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(under);
});

describe('leaving', () => {
  it("goes back first with Android's back button, then closes", async () => {
    await show({ back: goBack });
    androidBack();
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(sheet());
    androidBack();
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('closes from Close and from outside, even with a way back', async () => {
    await show({ back: goBack });
    fireEvent.press(button('Close'));
    fireEvent.press(outside());
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.press(button('Back'));
    expect(goBack).toHaveBeenCalledTimes(1);
  });
  it('cannot be left while busy', async () => {
    await show({ back: goBack, busy: true });
    for (const name of ['Back', 'Close']) { expect(button(name)).toBeDisabled(); fireEvent.press(button(name)); }
    fireEvent.press(outside());
    androidBack();
    expect(goBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('sliding away', () => {
  beforeEach(() => jest.useFakeTimers());
  const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  it('says it has gone once, and only after it has slid away', async () => {
    await show();
    view.rerender(sheet({ open: false }));
    expect(view.UNSAFE_getByType(Modal).props.visible).toBe(false);
    wait(SHEET_CLOSE_MS - 1);
    expect(onClosed).not.toHaveBeenCalled();
    // A new function halfway must not start the wait again.
    const newer = jest.fn();
    view.rerender(sheet({ open: false, onClosed: newer }));
    wait(1);
    expect(newer).toHaveBeenCalledTimes(1);
    view.rerender(sheet({ open: false, onClosed: newer }));
    wait(SHEET_CLOSE_MS * 2);
    expect(newer).toHaveBeenCalledTimes(1);
    expect(onClosed).not.toHaveBeenCalled();
  });
  it('says nothing when it opens again first, or was never open', async () => {
    await show({ open: false });
    wait(SHEET_CLOSE_MS * 2);
    view.rerender(sheet());
    view.rerender(sheet({ open: false }));
    wait(SHEET_CLOSE_MS - 1);
    view.rerender(sheet());
    wait(SHEET_CLOSE_MS * 2);
    expect(onClosed).not.toHaveBeenCalled();
  });
});

it('moves a screen reader to the title when it opens and when its face changes, and not otherwise', async () => {
  jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'findNodeHandle').mockReturnValue(7);
  const focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {});
  await show({ open: false });
  expect(focus).not.toHaveBeenCalled();
  view.rerender(sheet());
  expect(focus).toHaveBeenCalledWith(7);
  focus.mockClear();
  view.rerender(sheet({ heading: 'Current' }));
  expect(focus).not.toHaveBeenCalled();
  view.rerender(sheet({ heading: 'Edit', faceKey: 'edit', back: goBack }));
  expect(focus).toHaveBeenCalledTimes(1);
});

describe('the header', () => {
  const direction = () => StyleSheet.flatten(view.getByTestId('sheet-header').props.style).flexDirection;
  const buttons = () => within(view.getByTestId('sheet-header')).getAllByRole('button').map((x) => x.props.accessibilityLabel);
  const extra = <Text accessibilityRole="button" accessibilityLabel="Next">n</Text>;
  it('is one row at 1.5, with Back before the title', async () => {
    textSize(1.5);
    await show({ back: goBack, actions: extra });
    expect(direction()).toBe('row');
    expect(buttons()).toEqual(['Back', 'Next', 'Close']);
  });
  it('has its buttons over the title from 1.6, and every one still there', async () => {
    textSize(1.6);
    await show({ back: goBack, actions: extra });
    expect(direction()).toBe('column-reverse');
    expect(buttons()).toEqual(['Back', 'Next', 'Close']);
    expect(view.getByRole('header').props.maxFontSizeMultiplier).toBe(1.8);
  });
});

describe.each(['ios', 'android'] as const)('the field being typed in, on %s', (os) => {
  const own = Platform.OS;
  beforeEach(() => { Platform.OS = os; });
  afterEach(() => { Platform.OS = own; });
  /** A field at these places on the screen, in a body that shows from 100 down to 400 and is scrolled by 50. */
  const shrinkWith = async (field: { y: number; height: number } | null, scrolled = 50) => {
    const at = (y: number, height: number) => ({ measureInWindow: (then: (...box: number[]) => void) => then(0, y, 300, height) });
    const opened: (() => void)[] = [];
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, then: () => void) => {
      if (event === 'keyboardDidShow') opened.push(then);
      return { remove: jest.fn() };
    }) as never);
    jest.spyOn(inputs, 'focusedBox').mockReturnValue((field && at(field.y, field.height)) as never);
    await show({ children: <FaceBody foot={<Text>Save</Text>}><Text>Fields</Text></FaceBody> });
    const body = view.UNSAFE_getByType(ScrollView).instance as unknown as { getNativeScrollRef: jest.Mock; scrollTo: jest.Mock };
    body.getNativeScrollRef.mockReturnValue(at(100, 300));
    body.scrollTo.mockClear();
    fireEvent.scroll(view.getByTestId('face-scroll'), { nativeEvent: { contentOffset: { y: scrolled } } });
    fireEvent(view.getByTestId('face-scroll'), 'layout', { persist: () => {}, nativeEvent: { layout: { height: 300 } } });
    // An iPhone is still moving the sheet then, and would stop the scroll at where it used to end.
    if (os === 'ios') {
      expect(body.scrollTo).not.toHaveBeenCalled();
      act(() => opened.forEach((tell) => tell()));
    }
    return body.scrollTo;
  };
  it('comes up above what stays at the bottom when the keyboard leaves less room', async () => {
    // Its end is at 480, 80 below what shows, and it gets 8 of air.
    expect(await shrinkWith({ y: 400, height: 80 })).toHaveBeenCalledWith({ y: 138, animated: true });
  });
  it('shows its start when it is taller than the room', async () => {
    expect(await shrinkWith({ y: 200, height: 500 })).toHaveBeenCalledWith({ y: 150, animated: true });
  });
  it('comes down when it is hidden above', async () => {
    expect(await shrinkWith({ y: 70, height: 40 })).toHaveBeenCalledWith({ y: 20, animated: true });
  });
  it('stays where it is when all of it shows, and when nothing is being typed', async () => {
    expect(await shrinkWith({ y: 120, height: 80 })).not.toHaveBeenCalled();
    view.unmount();
    expect(await shrinkWith(null)).not.toHaveBeenCalled();
  });
});
