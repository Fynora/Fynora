import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { PinSetup, SAVED_MS } from './PinSetup';
import * as pinLock from '../lib/pinLock';
import * as appLock from '../lib/appLock';
import { ThemeProvider } from '../theme';

jest.mock('expo-crypto', () => require('../test/expoCryptoNodeMock'));

const mocked = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;

const CHOOSE = 'Choose a 4-digit PIN';
const AGAIN = 'Enter it once more';
const OFFER = 'Unlock with Face ID or fingerprint?';
/** "PIN set" shows for SAVED_MS before the page moves on, which is most of the default wait. */
const AFTER_PIN_SET = { timeout: SAVED_MS + 2000 };

function renderSetup(props: Partial<Parameters<typeof PinSetup>[0]> = {}) {
  const onDone = jest.fn();
  const view = render(
    <ThemeProvider>
      <PinSetup onDone={onDone} {...props} />
    </ThemeProvider>
  );
  return { onDone, unmount: view.unmount };
}

async function type(pin: string) {
  for (const d of pin) {
    await act(async () => {
      fireEvent.press(screen.getByLabelText(d));
    });
  }
}

describe('PinSetup', () => {
  it('asks for the PIN twice and saves it', async () => {
    const { onDone } = renderSetup();

    expect(screen.getByText(CHOOSE)).toBeTruthy();
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    await type('4821');
    expect(await screen.findByText(AGAIN)).toBeTruthy();
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    await type('4821');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(await pinLock.checkPin('4821')).toEqual({ ok: true });
  });

  it('says the PIN is set, with every box filled, before it moves on', async () => {
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');

    expect(await screen.findByText('PIN set')).toBeTruthy();
    expect(screen.getByLabelText('4 of 4 digits entered')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    // Saved already: "PIN set" is never shown for a PIN that is not.
    expect(await pinLock.hasPin()).toBe(true);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
  });

  it('takes no more digits while it says the PIN is set', async () => {
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');
    await screen.findByText('PIN set');
    await type('7350');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(await pinLock.checkPin('4821')).toEqual({ ok: true });
  });

  // Change PIN has a Cancel under this page. The PIN is saved by the time "PIN set" shows, so
  // whoever opened the page must hear of it even if the page is closed in that moment.
  it('tells its owner at once when it goes away while it says the PIN is set', async () => {
    const { onDone, unmount } = renderSetup({ offerBiometrics: false });

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');
    await screen.findByText('PIN set');
    expect(onDone).not.toHaveBeenCalled();
    unmount();

    expect(onDone).toHaveBeenCalledTimes(1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, SAVED_MS + 200));
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  // Change PIN has no Fynora name above the pad, so the Back key is all that holds the top row open.
  it('keeps the heading and boxes where they were when it says the PIN is set', async () => {
    renderSetup({ brand: false, offerBiometrics: false });

    await type('4821');
    await screen.findByText(AGAIN);
    expect(screen.getByTestId('pin-pad-header')).toBeTruthy();
    await type('4821');
    await screen.findByText('PIN set');

    expect(screen.getByTestId('pin-pad-header')).toBeTruthy();
    expect(screen.queryByLabelText('Back')).toBeNull();
  });

  it('tells the owner it has now, not the one it had when the PIN was typed', async () => {
    const first = jest.fn();
    const second = jest.fn();
    const view = render(
      <ThemeProvider>
        <PinSetup onDone={first} offerBiometrics={false} />
      </ThemeProvider>
    );

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');
    await screen.findByText('PIN set');
    view.rerender(
      <ThemeProvider>
        <PinSetup onDone={second} offerBiometrics={false} />
      </ThemeProvider>
    );

    await waitFor(() => expect(second).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(first).not.toHaveBeenCalled();
  });

  // Cancel on Change PIN can land while the PIN is being written. It is saved all the same, so the
  // owner hears of it as soon as it is, not after a "PIN set" that nobody is shown.
  it('tells its owner as soon as the PIN is saved when it went away while saving', async () => {
    let finishSaving: () => void = () => {};
    const setPin = jest.spyOn(pinLock, 'setPin').mockImplementation(
      () => new Promise<void>((resolve) => { finishSaving = resolve; })
    );
    try {
      const { onDone, unmount } = renderSetup({ offerBiometrics: false });
      await type('4821');
      await screen.findByText(AGAIN);
      await type('4821');
      expect(setPin).toHaveBeenCalledWith('4821');
      unmount();
      expect(onDone).not.toHaveBeenCalled();

      await act(async () => {
        finishSaving();
      });

      expect(onDone).toHaveBeenCalledTimes(1);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, SAVED_MS + 200));
      });
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      setPin.mockRestore();
    }
  });

  it('says each new page aloud for a screen reader', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
    try {
      renderSetup({ offerBiometrics: false });
      expect(announce).not.toHaveBeenCalled();

      await type('4821');
      await screen.findByText(AGAIN);
      expect(announce).toHaveBeenLastCalledWith(AGAIN, { queue: true });

      await type('4821');
      await screen.findByText('PIN set');
      expect(announce).toHaveBeenLastCalledWith('PIN set', { queue: true });
    } finally {
      announce.mockRestore();
    }
  });

  it('goes back to the first step on the Android back button', async () => {
    const handlers: (() => boolean)[] = [];
    const listen = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      const entry = listener as () => boolean;
      handlers.push(entry);
      return { remove: jest.fn(() => handlers.splice(handlers.indexOf(entry), 1)) };
    });
    try {
      renderSetup();
      // Nothing to go back to on the first step: the button does what it does everywhere else.
      expect(handlers).toHaveLength(0);
      await type('4821');
      await screen.findByText(AGAIN);

      let handled = false;
      await act(async () => {
        handled = [...handlers].reverse().some((handler) => handler());
      });

      expect(handled).toBe(true);
      expect(await screen.findByText(CHOOSE)).toBeTruthy();
    } finally {
      listen.mockRestore();
    }
  });

  it('tells its owner nothing when it goes away before a PIN is saved', async () => {
    const { onDone, unmount } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    unmount();

    expect(onDone).not.toHaveBeenCalled();
    expect(await pinLock.hasPin()).toBe(false);
  });

  // The PIN is saved by then; a failed Face ID check must not leave the user on the confirm pad.
  it('finishes when checking for Face ID or fingerprint fails after the PIN is saved', async () => {
    mocked.hasHardwareAsync.mockRejectedValueOnce(new Error('biometric service busy'));
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(await pinLock.checkPin('4821')).toEqual({ ok: true });
  });

  it.each(['1234', '0000', '9876'])('turns away %s as easy to guess, and stays on the first step', async (easy) => {
    const { onDone } = renderSetup();

    await type(easy);

    expect(await screen.findByText('That PIN is easy to guess. Pick another.')).toBeTruthy();
    expect(screen.getByText(CHOOSE)).toBeTruthy();
    expect(screen.queryByText(AGAIN)).toBeNull();
    expect(await pinLock.hasPin()).toBe(false);

    // The next PIN is taken as usual.
    await type('4821');
    expect(await screen.findByText(AGAIN)).toBeTruthy();
    expect(screen.queryByText('That PIN is easy to guess. Pick another.')).toBeNull();
    await type('4821');
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(await pinLock.checkPin('4821')).toEqual({ ok: true });
  });

  it('stays on the second step when the two PINs differ, saves nothing, and takes the right one next', async () => {
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4822');

    expect(await screen.findByText("That doesn't match. Try again.")).toBeTruthy();
    expect(screen.getByText(AGAIN)).toBeTruthy();
    expect(screen.queryByText(CHOOSE)).toBeNull();
    expect(await pinLock.hasPin()).toBe(false);
    expect(onDone).not.toHaveBeenCalled();

    await type('4821');
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(await pinLock.checkPin('4821')).toEqual({ ok: true });
  });

  it('offers a different PIN after a mismatch, and forgets the first one', async () => {
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    expect(screen.queryByText('Choose a different PIN')).toBeNull();
    await type('4822');
    fireEvent.press(await screen.findByText('Choose a different PIN'));

    expect(await screen.findByText(CHOOSE)).toBeTruthy();
    expect(screen.queryByText("That doesn't match. Try again.")).toBeNull();
    await type('7350');
    await screen.findByText(AGAIN);
    await type('7350');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(await pinLock.checkPin('7350')).toEqual({ ok: true });
  });

  it('goes back from the second step to choose another PIN', async () => {
    renderSetup();

    expect(screen.queryByLabelText('Back')).toBeNull();
    await type('4821');
    await screen.findByText(AGAIN);
    fireEvent.press(screen.getByLabelText('Back'));

    expect(await screen.findByText(CHOOSE)).toBeTruthy();
    expect(screen.queryByLabelText('Back')).toBeNull();
    // The second step now checks against the new choice, not the one left behind.
    await type('7350');
    await screen.findByText(AGAIN);
    await type('4821');
    expect(await screen.findByText("That doesn't match. Try again.")).toBeTruthy();
    expect(await pinLock.hasPin()).toBe(false);
  });

  it('goes back to the first step, and says so, when the PIN cannot be saved', async () => {
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    // Once only. A spy on this mock that was restored afterwards left saving broken in the tests after it.
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('keychain locked'));
    await type('4821');

    expect(await screen.findByText("We couldn't save your PIN. Please try again.")).toBeTruthy();
    expect(screen.getByText(CHOOSE)).toBeTruthy();
    expect(screen.queryByText('PIN set')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(await pinLock.hasPin()).toBe(false);
  });

  it('says the PIN stays on the phone, on both steps', async () => {
    renderSetup();

    expect(screen.getByText('Your PIN stays on this phone.')).toBeTruthy();
    await type('4821');
    await screen.findByText(AGAIN);
    expect(screen.getByText('Your PIN stays on this phone.')).toBeTruthy();
  });

  describe('at the default text size', () => {
    // The test phone's text size is double, where the Fynora name makes way for the wording.
    let normal: jest.SpyInstance;
    beforeEach(() => {
      normal = jest
        .spyOn(require('react-native'), 'useWindowDimensions')
        .mockReturnValue({ ...Dimensions.get('window'), fontScale: 1 });
    });
    afterEach(() => normal.mockRestore());

    it('shows the Fynora name unless told not to', () => {
      renderSetup();
      expect(screen.getByText('FYNORA')).toBeTruthy();
    });

    it('leaves the Fynora name out when opened from inside the app', () => {
      renderSetup({ brand: false });
      expect(screen.queryByText('FYNORA')).toBeNull();
    });

    it('shows the Fynora name on the Face ID offer too', async () => {
      mocked.isEnrolledAsync.mockResolvedValue(true);
      renderSetup();

      await type('4821');
      await screen.findByText(AGAIN);
      await type('4821');
      await screen.findByText(OFFER, {}, AFTER_PIN_SET);

      expect(screen.getByText('FYNORA')).toBeTruthy();
      expect(screen.getByText('One more thing, if you like')).toBeTruthy();
    });
  });

  it('offers Face ID or fingerprint when the phone has it, and turns it on after a scan', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(true);
    mocked.authenticateAsync.mockResolvedValueOnce({ success: true } as never);
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');

    expect(await screen.findByText(OFFER, {}, AFTER_PIN_SET)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByText('Turn on'));
    });

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(await appLock.isEnabled()).toBe(true);
  });

  it('keeps the offer readable and both its buttons reachable at the largest text size', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(true);
    renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');
    const title = await screen.findByText(OFFER, {}, AFTER_PIN_SET);

    // The page scrolls: the wording can outgrow a small phone, and there is no other way past the offer.
    const scroll = within(screen.getByTestId('biometric-offer-scroll'));
    expect(scroll.getByText('Turn on')).toBeTruthy();
    expect(scroll.getByText('Not now')).toBeTruthy();
    // "fingerprint?" is 154.4 points wide in the heading font at the default size (the sum of the
    // font file's own letter widths, before the heading's tighter letter spacing). A 320-point
    // screen leaves it 272.
    expect(154.4 * (title.props.maxFontSizeMultiplier ?? Infinity)).toBeLessThanOrEqual(272);
  });

  it('leaves biometrics off with Not now', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(true);
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');
    await screen.findByText(OFFER, {}, AFTER_PIN_SET);
    await act(async () => {
      fireEvent.press(screen.getByText('Not now'));
    });

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(await appLock.isEnabled()).toBe(false);
  });

  it('leaves biometrics off when the scan fails, and still finishes', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(true);
    mocked.authenticateAsync.mockResolvedValueOnce({ success: false } as never);
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');
    await screen.findByText(OFFER, {}, AFTER_PIN_SET);
    await act(async () => {
      fireEvent.press(screen.getByText('Turn on'));
    });

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(await appLock.isEnabled()).toBe(false);
  });

  it('skips the offer for someone who already had the biometric App Lock on', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(true);
    await SecureStore.setItemAsync('finora_app_lock_enabled', 'true');
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(screen.queryByText(OFFER)).toBeNull();
    expect(await appLock.isEnabled()).toBe(true);
  });

  it('skips the offer on a phone with no biometrics', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(false);
    const { onDone } = renderSetup();

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(screen.queryByText(OFFER)).toBeNull();
  });

  it('skips the offer when told to, even on a phone that has Face ID or fingerprint', async () => {
    mocked.isEnrolledAsync.mockResolvedValue(true);
    const { onDone } = renderSetup({ offerBiometrics: false });

    await type('4821');
    await screen.findByText(AGAIN);
    await type('4821');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), AFTER_PIN_SET);
    expect(screen.queryByText(OFFER)).toBeNull();
  });
});
