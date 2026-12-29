import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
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
      renderPad({ error: 'Wrong PIN. 2 tries left.', footer: <Text>Forgot PIN?</Text> });

      const scroll = within(screen.getByTestId('pin-pad-scroll'));
      for (const text of ['Enter your Fynora PIN', 'Wrong PIN. 2 tries left.', 'Forgot PIN?']) {
        expect(scroll.getByText(text)).toBeTruthy();
      }
      expect(scroll.getByLabelText('Delete')).toBeTruthy();
    });
  });
});
