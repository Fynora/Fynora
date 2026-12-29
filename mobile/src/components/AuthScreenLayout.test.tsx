import { render, screen } from '@testing-library/react-native';
import { KeyboardAvoidingView, Platform, StyleSheet, Text } from 'react-native';
import { AuthScreenLayout } from './AuthScreenLayout';
import { ThemeProvider } from '../theme';

function renderLayout() {
  return render(
    <ThemeProvider>
      <AuthScreenLayout title="Sign in">
        <Text>form fields</Text>
      </AuthScreenLayout>
    </ThemeProvider>
  );
}

describe('AuthScreenLayout', () => {
  it('sets KeyboardAvoidingView to padding behavior on Android too, not just iOS', () => {
    // Regression guard for the same bug fixed in FynScreen (#1641): this layout used to follow
    // the app-wide `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` convention, which
    // leaves KeyboardAvoidingView a no-op on Android (it relies entirely on the OS's own
    // windowSoftInputMode="resize" instead). This layout is the literal outermost element on
    // every auth screen (sign in, register, forgot password, verify phone/email change) with no
    // Modal in between, so it reproduces the same full-screen structure as FynScreen -- confirmed
    // on a real Android emulator (Pixel_10, Expo SDK 57) via a minimal repro mirroring this exact
    // structure: with the old code the password field vanished completely behind the keyboard;
    // with `behavior="padding"` unconditionally it stayed visible above it.
    //
    // Platform.OS is forced to 'android' here (jest-expo's own test default is iOS) -- without
    // this, the OLD, buggy `Platform.OS === 'ios' ? 'padding' : undefined` code would ALSO
    // evaluate to 'padding' under the test runner's default platform, and this test would pass
    // whether or not the real bug was fixed.
    //
    // UNSAFE_getByType, not getByTestId: KeyboardAvoidingView destructures `behavior` out of its
    // own props before spreading the rest onto the host View it renders, so a host-node query
    // would always read `undefined` here regardless of what was actually passed in.
    const originalOS = Platform.OS;
    Platform.OS = 'android';
    try {
      renderLayout();
      expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBe('padding');
    } finally {
      Platform.OS = originalOS;
    }
  });

  it('still renders its children and title', () => {
    renderLayout();
    expect(screen.getByText('Sign in')).toBeTruthy();
    expect(screen.getByText('form fields')).toBeTruthy();
  });

  it('keeps the longest heading word on one line at the largest text size', () => {
    // A line breaks inside a word once that word is wider than the card. "Confirmation" (Verify Email
    // Change) is the widest word in any heading on this layout: 145.6 points at size 22, measured
    // from the Manrope ExtraBold file, so 6.62 times the font size.
    const WIDEST_WORD = 6.62;
    // The narrowest screen in use: a small Android phone, or an iPhone SE with Display Zoom on.
    const NARROWEST_SCREEN = 320;
    renderLayout();
    const title = screen.getByText('Sign in');
    const { fontSize } = StyleSheet.flatten(title.props.style);

    let sides = 0;
    for (let node = title.parent; node; node = node.parent) {
      if (typeof node.type !== 'string') continue;
      for (const style of [node.props.style, node.props.contentContainerStyle]) {
        const { padding = 0, paddingHorizontal = padding, borderWidth = 0 } = StyleSheet.flatten(style) ?? {};
        sides += 2 * (Number(paddingHorizontal) + Number(borderWidth));
      }
    }
    // The screen's own margin and the card's padding and border: 0 would mean this found neither.
    expect(sides).toBeGreaterThanOrEqual(80);

    // No limit means the heading keeps growing while the card does not.
    const limit = title.props.maxFontSizeMultiplier ?? Infinity;
    expect(fontSize * limit * WIDEST_WORD).toBeLessThanOrEqual(NARROWEST_SCREEN - sides);
  });

  it('puts no entering animation on the card or brand row, so the form can never be left invisible', () => {
    // An `entering` animation starts from an opacity-0 frame and on Android intermittently never
    // leaves it -- the nightly Maestro runs caught this card, the whole sign-in form with it,
    // laid out but invisible. Nothing in this layout may carry one.
    renderLayout();
    const withEntering = screen.root.findAll((node) => node.props.entering !== undefined);
    expect(withEntering).toHaveLength(0);
  });
});
