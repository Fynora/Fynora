import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions, Platform, StyleSheet, Text } from 'react-native';
import { PinPad } from './PinPad';
import { ThemeProvider } from '../theme';

function renderPad(props: Partial<Parameters<typeof PinPad>[0]> = {}) {
  const onComplete = jest.fn();
  render(
    <ThemeProvider>
      <PinPad title="Enter your Fynora PIN" onComplete={onComplete} {...props} />
    </ThemeProvider>
  );
  return { onComplete };
}

function press(...keys: string[]) {
  for (const k of keys) fireEvent.press(screen.getByLabelText(k));
}

describe('PinPad', () => {
  it('hands over the PIN once the fourth digit is entered', () => {
    const { onComplete } = renderPad();

    press('1', '2', '3');
    expect(onComplete).not.toHaveBeenCalled();
    press('4');

    expect(onComplete).toHaveBeenCalledWith('1234');
  });

  it('starts empty again after handing over a PIN', () => {
    const { onComplete } = renderPad();

    press('1', '2', '3', '4', '5', '6', '7', '8');

    expect(onComplete).toHaveBeenNthCalledWith(1, '1234');
    expect(onComplete).toHaveBeenNthCalledWith(2, '5678');
  });

  it('deletes the last digit', () => {
    const { onComplete } = renderPad();

    press('1', '2', 'Delete', '9', '8', '7');

    expect(onComplete).toHaveBeenCalledWith('1987');
  });

  it('says how many digits are entered, without saying which', () => {
    renderPad();
    press('7', '3');

    expect(screen.getByLabelText('2 of 4 digits entered')).toBeTruthy();
    expect(screen.queryByText('73')).toBeNull();
  });

  it('shows the error and the title', () => {
    renderPad({ error: 'Wrong PIN. 2 tries left.' });

    expect(screen.getByText('Enter your Fynora PIN')).toBeTruthy();
    expect(screen.getByText('Wrong PIN. 2 tries left.')).toBeTruthy();
  });

  it('offers the biometric key only when given a handler', () => {
    const onBiometric = jest.fn();
    renderPad({ onBiometric });
    fireEvent.press(screen.getByLabelText('Unlock with Face ID or fingerprint'));
    expect(onBiometric).toHaveBeenCalledTimes(1);
  });

  it('has no biometric key without a handler', () => {
    renderPad();
    expect(screen.queryByLabelText('Unlock with Face ID or fingerprint')).toBeNull();
  });

  it('ignores digits while busy', () => {
    const { onComplete } = renderPad({ busy: true });
    press('1', '2', '3', '4');
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('takes no digits once done, and shows every box filled', () => {
    const { onComplete } = renderPad({ done: true });

    expect(screen.getByLabelText('4 of 4 digits entered')).toBeTruthy();
    press('1', '2', '3', '4', 'Delete');
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByLabelText('4 of 4 digits entered')).toBeTruthy();
  });

  // Two taps can reach the pad before it has drawn the first one. Neither may be lost: a PIN one
  // digit short is a wrong PIN, and wrong PINs are counted.
  it('counts every digit when keys land before the pad is drawn again', () => {
    const { onComplete } = renderPad();

    act(() => {
      press('1', '2');
    });
    expect(screen.getByLabelText('2 of 4 digits entered')).toBeTruthy();

    act(() => {
      press('3', '4', '5');
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('1234');
    expect(screen.getByLabelText('1 of 4 digits entered')).toBeTruthy();
  });

  describe('the Back key', () => {
    let handlers: (() => boolean)[];
    const pressAndroidBack = () => [...handlers].reverse().some((handler) => handler());

    let listen: jest.SpyInstance;

    beforeEach(() => {
      handlers = [];
      listen = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
        const entry = listener as () => boolean;
        handlers.push(entry);
        return { remove: jest.fn(() => handlers.splice(handlers.indexOf(entry), 1)) };
      });
    });

    afterEach(() => listen.mockRestore());

    it('keeps its room but goes away once done, so nothing under it moves', () => {
      const onBack = jest.fn();
      renderPad({ onBack, done: true });
      expect(screen.getByTestId('pin-pad-header')).toBeTruthy();
      expect(screen.queryByLabelText('Back')).toBeNull();
    });

    it('stays where it is but does nothing while busy', () => {
      const onBack = jest.fn();
      renderPad({ onBack, busy: true });
      fireEvent.press(screen.getByLabelText('Back'));
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Back').props.accessibilityState).toMatchObject({ disabled: true });
    });

    it('is what the Android back button does', () => {
      const onBack = jest.fn();
      renderPad({ onBack });
      let handled = false;
      act(() => {
        handled = pressAndroidBack();
      });
      expect(handled).toBe(true);
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('keeps the Android back button from leaving the app while busy or done, and goes nowhere', () => {
      const onBack = jest.fn();
      renderPad({ onBack, busy: true });
      expect(pressAndroidBack()).toBe(true);
      screen.unmount();

      renderPad({ onBack, done: true });
      expect(pressAndroidBack()).toBe(true);
      expect(onBack).not.toHaveBeenCalled();
    });

    it('leaves the Android back button alone on a pad with no Back key', () => {
      renderPad();
      expect(handlers).toHaveLength(0);
    });
  });

  describe('when a PIN is turned away', () => {
    const border = (i: number) => StyleSheet.flatten(screen.getByTestId(`pin-box-${i}`).props.style).borderColor;

    function Harness({ busy = false }: { busy?: boolean }) {
      const [error, setError] = useState<string | null>(null);
      return (
        <ThemeProvider>
          <PinPad title="Enter your Fynora PIN" error={error} busy={busy} onComplete={() => setError('Wrong PIN.')} />
        </ThemeProvider>
      );
    }

    it('marks every box, then clears the marking at the next digit but keeps the message', () => {
      render(<Harness />);
      const plain = border(3);

      press('1', '2', '3', '4');
      expect(screen.getByText('Wrong PIN.')).toBeTruthy();
      const marked = [0, 1, 2, 3].map(border);
      expect(new Set(marked).size).toBe(1);
      expect(marked[0]).not.toBe(plain);

      press('5');
      expect(border(3)).toBe(plain);
      expect(border(0)).not.toBe(marked[0]);
      // It can carry how many tries are left.
      expect(screen.getByText('Wrong PIN.')).toBeTruthy();
    });

    it('marks nothing while the answer is not in yet', () => {
      const view = render(<Harness />);
      const plain = border(3);
      press('1', '2', '3', '4');
      expect(border(3)).not.toBe(plain);

      // The next PIN is being checked: the message on screen is still the last one's.
      view.rerender(<Harness busy />);
      expect(border(3)).toBe(plain);
    });

    it('marks the boxes of a pad that opens with a message already', () => {
      renderPad();
      const plain = border(3);
      screen.unmount();

      renderPad({ error: "We couldn't save your PIN. Please try again." });
      expect(border(3)).not.toBe(plain);
    });

    describe('for a screen reader', () => {
      let announce: jest.SpyInstance;

      beforeEach(() => {
        announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
      });

      afterEach(() => announce.mockRestore());

      // iOS has no live regions: the message is read only if it is announced.
      it('reads the message aloud on an iPhone, each time a PIN comes back', () => {
        render(<Harness />);
        expect(announce).not.toHaveBeenCalled();

        press('1', '2', '3', '4');
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenLastCalledWith('Wrong PIN.', { queue: true });

        press('5', '6', '7', '8');
        expect(announce).toHaveBeenCalledTimes(2);
      });

      // Android reads a live region when its wording changes, so only a repeat needs saying.
      it('reads only a repeated message aloud on Android, where the first is read by itself', () => {
        const android = jest.replaceProperty(Platform, 'OS', 'android');
        try {
          render(<Harness />);
          press('1', '2', '3', '4');
          expect(announce).not.toHaveBeenCalled();

          press('5', '6', '7', '8');
          expect(announce).toHaveBeenCalledTimes(1);
          expect(announce).toHaveBeenLastCalledWith('Wrong PIN.', { queue: true });
        } finally {
          android.restore();
        }
      });

      it('reads a message the pad opens with', () => {
        renderPad({ error: "We couldn't save your PIN. Please try again." });
        expect(announce).toHaveBeenCalledWith("We couldn't save your PIN. Please try again.", { queue: true });
      });

      it('says nothing while the answer is not in yet', () => {
        const view = render(<Harness busy />);
        view.rerender(<Harness busy />);
        expect(announce).not.toHaveBeenCalled();
      });
    });
  });

  describe('optional parts', () => {
    it('has a Back key only when given a handler', () => {
      const onBack = jest.fn();
      renderPad({ onBack });
      fireEvent.press(screen.getByLabelText('Back'));
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('has no Back key without a handler', () => {
      renderPad();
      expect(screen.queryByLabelText('Back')).toBeNull();
    });

    it('shows the step it is on', () => {
      renderPad({ progress: { step: 2, of: 2 } });
      expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    });

    it('shows the Fynora name only when asked to', () => {
      // The test phone's text size is double, where the name makes way for the wording.
      const normal = jest
        .spyOn(require('react-native'), 'useWindowDimensions')
        .mockReturnValue({ ...Dimensions.get('window'), fontScale: 1 });
      try {
        renderPad({ brand: true });
        expect(screen.getByText('FYNORA')).toBeTruthy();
        screen.unmount();

        renderPad();
        expect(screen.queryByText('FYNORA')).toBeNull();
      } finally {
        normal.mockRestore();
      }
    });

    it('shows the line under the keys', () => {
      renderPad({ note: 'Your PIN stays on this phone.' });
      expect(screen.getByText('Your PIN stays on this phone.')).toBeTruthy();
    });

    it('offers the way out of an error only while there is an error', () => {
      const onPress = jest.fn();
      const errorAction = { label: 'Choose a different PIN', onPress };
      renderPad({ errorAction });
      expect(screen.queryByText('Choose a different PIN')).toBeNull();
      screen.unmount();

      renderPad({ errorAction, error: "That doesn't match. Try again." });
      fireEvent.press(screen.getByText('Choose a different PIN'));
      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });

  describe('on a short phone', () => {
    // Android's own line height for the system font, padding included; iOS's is shorter (about 1.2).
    const TALLEST_LINE = 1.33;
    let short: jest.SpyInstance;

    beforeEach(() => {
      const real = Dimensions.get('window');
      short = jest
        .spyOn(require('react-native'), 'useWindowDimensions')
        .mockReturnValue({ ...real, width: 320, height: 568, fontScale: 1 });
    });
    afterEach(() => short.mockRestore());

    it('uses smaller keys than on a tall one, still big enough to tap', () => {
      renderPad();
      const { height } = StyleSheet.flatten(screen.getByLabelText('5').props.style);
      short.mockRestore();
      screen.unmount();
      const real = Dimensions.get('window');
      short = jest
        .spyOn(require('react-native'), 'useWindowDimensions')
        .mockReturnValue({ ...real, width: 390, height: 844, fontScale: 1 });
      renderPad();
      const tall = StyleSheet.flatten(screen.getByLabelText('5').props.style).height;

      expect(height).toBeLessThan(tall);
      expect(height).toBeGreaterThanOrEqual(44);
    });

    it.each(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])('keeps %s inside its key at the largest text size', (d) => {
      renderPad();
      const digit = screen.getByText(d);
      const { fontSize } = StyleSheet.flatten(digit.props.style);
      const { height } = StyleSheet.flatten(screen.getByLabelText(d).props.style);

      const limit = digit.props.maxFontSizeMultiplier ?? Infinity;
      expect(fontSize * limit * TALLEST_LINE).toBeLessThanOrEqual(height);
    });
  });

  it('makes way for the wording at large text sizes: no Fynora name, but the Back key stays', () => {
    const real = Dimensions.get('window');
    const large = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ ...real, fontScale: 1.6 });
    try {
      renderPad({ brand: true, onBack: jest.fn() });
      expect(screen.queryByText('FYNORA')).toBeNull();
      expect(screen.getByLabelText('Back')).toBeTruthy();
    } finally {
      large.mockRestore();
    }
  });

  describe('at the largest text size', () => {
    // Android's own line height for the system font, padding included; iOS's is shorter (about 1.2).
    const TALLEST_LINE = 1.33;

    it.each(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])('keeps %s inside its key', (d) => {
      renderPad();
      const digit = screen.getByText(d);
      const { fontSize } = StyleSheet.flatten(digit.props.style);
      const { height } = StyleSheet.flatten(screen.getByLabelText(d).props.style);

      // No limit means the digit keeps growing while its key does not.
      const limit = digit.props.maxFontSizeMultiplier ?? Infinity;
      expect(fontSize * limit * TALLEST_LINE).toBeLessThanOrEqual(height);
    });

    it('scrolls, so a heading, error and footer that outgrow the screen can still be reached', () => {
      renderPad({
        error: 'Wrong PIN. 2 tries left.',
        footer: <Text>Forgot PIN?</Text>,
        note: 'Your PIN stays on this phone.',
        progress: { step: 1, of: 2 },
      });

      const scroll = within(screen.getByTestId('pin-pad-scroll'));
      for (const text of [
        'Enter your Fynora PIN', 'Wrong PIN. 2 tries left.', 'Forgot PIN?', 'Your PIN stays on this phone.', 'Step 1 of 2',
      ]) {
        expect(scroll.getByText(text)).toBeTruthy();
      }
      expect(scroll.getByLabelText('Delete')).toBeTruthy();
    });
  });
});
