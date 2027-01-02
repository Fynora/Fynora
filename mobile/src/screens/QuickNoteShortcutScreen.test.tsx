import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { __resetNoteWithoutUnlockForTests } from '../lib/noteWithoutUnlock';
import { ThemeProvider } from '../theme';
import { TabBarSpaceContext } from '../navigation/useTabBarSpace';
import { QuickNoteShortcutScreen, quickNoteAppLink } from './QuickNoteShortcutScreen';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
// The link is built from the build's own scheme: "finora" from the store, "finora-dev" for a development build.
jest.mock('expo-linking', () => ({ createURL: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
}));
// Whether the phone asks for less see-through is read a moment after a panel is drawn, which would land
// outside a test that has already finished. Not known is what a panel starts from.
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: () => null }));

const copy = jest.mocked(Clipboard.setStringAsync);
const built = jest.mocked(Linking.createURL);

function show() {
  return render(
    <ThemeProvider>
      <TabBarSpaceContext.Provider value={96}><QuickNoteShortcutScreen /></TabBarSpaceContext.Provider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  built.mockImplementation((path) => `finora://${path}`);
  copy.mockResolvedValue(true);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the link', () => {
  it('is the app\'s own scheme and the page, with nothing else in it', () => {
    expect(quickNoteAppLink()).toBe('finora://app/note');
    expect(built).toHaveBeenCalledWith('app/note');
    built.mockImplementation((path) => `finora-dev://${path}`);
    expect(quickNoteAppLink()).toBe('finora-dev://app/note');
  });

  // Whatever the page hands out has to be a link the app itself opens on the typing screen.
  it.each([
    ['the app\'s settings cannot be read', () => { throw new Error('no manifest'); }],
    ['a development server\'s address comes back', () => 'exp://127.0.0.1:8081/--/app/note'],
    ['another scheme comes back', () => 'com.fynora.app://app/note'],
    ['another page comes back', () => 'finora://app/notes'],
    ['nothing comes back', () => ''],
  ])('falls to the store build\'s link when %s', (_what, answer) => {
    built.mockImplementation(answer);
    expect(quickNoteAppLink()).toBe('finora://app/note');
  });
});

describe('the Back Tap page', () => {
  it('has a title a screen reader reads as one', () => {
    show();
    expect(screen.getByRole('header', { name: 'Open Quick note faster' })).toBeOnTheScreen();
  });

  it('lists the steps in order', () => {
    show();
    // Each is one thing to a screen reader: the number and the words are read together.
    for (const step of screen.getAllByTestId(/^shortcut-step-/)) expect(step).toHaveProp('accessible', true);
    const steps = screen.getAllByTestId(/^shortcut-step-/).map((step) => step.props.accessibilityLabel);
    expect(steps).toEqual([
      'Step 1. Copy this link.',
      'Step 2. Open the Shortcuts app. Tap +, then Add Action, and choose Open URLs.',
      'Step 3. Paste the link. Name the shortcut Fynora note.',
      'Step 4. Open Settings, then Accessibility, Touch, Back Tap. Choose Double Tap, then Fynora note.',
      'Step 5. Now tap the back of your iPhone twice to write a note.',
    ]);
    expect(screen.getByText('Fynora still asks for your PIN or Face ID first.')).toBeOnTheScreen();
  });

  // The Shortcuts app changed with iOS 27: a new shortcut opens on a page that asks for it in words, with
  // no "Add Action" on it. The list of actions is behind Edit. Seen on an iPhone simulator. Whether every
  // iPhone on that version shows that page was not seen, so Edit is named as something that may be there.
  it.each(['27.0', '27.1.2', '28.0'])('tells an iPhone on iOS %s to search for the action, through Edit if it is there', (version) => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
    show();
    expect(screen.getByTestId('shortcut-step-2')).toHaveProp(
      'accessibilityLabel', 'Step 2. Open the Shortcuts app and tap +. If you see Edit, tap it. Then search for Open URLs and tap it.',
    );
    expect(screen.getAllByTestId(/^shortcut-step-/)).toHaveLength(5);
  });

  // Followed on a real iPhone on iOS 27: the link goes into the faint word "URL" in the action's row, the
  // name is changed from the menu under the name at the top ("Rename"), and Back Tap lists shortcuts on a
  // page of their own ("Shortcuts"), which is left by the tick at its top.
  it.each(['27.0', '27.3.1', '28.0'])('tells an iPhone on iOS %s where the link goes, how to name the shortcut and where Back Tap keeps it', (version) => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
    show();
    expect(screen.getByTestId('shortcut-step-3')).toHaveProp(
      'accessibilityLabel', 'Step 3. Tap the word URL and paste the link. Then tap the name at the top, tap Rename, and call it Fynora note.',
    );
    expect(screen.getByTestId('shortcut-step-4')).toHaveProp(
      'accessibilityLabel', 'Step 4. Open Settings, then Accessibility, Touch, Back Tap. Tap Double Tap, then Shortcuts, then Fynora note, and tap the tick at the top.',
    );
  });

  // Not followed on a phone of that age, so nothing more is claimed about it than before.
  it.each(['16.4', '18.6', '26.2', undefined])('keeps the shorter third and fourth steps for an iPhone on iOS %s', (version) => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version as unknown as string);
    show();
    expect(screen.getByTestId('shortcut-step-3')).toHaveProp('accessibilityLabel', 'Step 3. Paste the link. Name the shortcut Fynora note.');
    expect(screen.getByTestId('shortcut-step-4')).toHaveProp(
      'accessibilityLabel', 'Step 4. Open Settings, then Accessibility, Touch, Back Tap. Choose Double Tap, then Fynora note.',
    );
  });

  it.each(['16.4', '18.6', '26.2'])('keeps "Add Action" for an iPhone on iOS %s', (version) => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
    show();
    expect(screen.getByTestId('shortcut-step-2')).toHaveProp(
      'accessibilityLabel', 'Step 2. Open the Shortcuts app. Tap +, then Add Action, and choose Open URLs.',
    );
  });

  it('keeps "Add Action" when the version cannot be read', () => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(undefined as unknown as string);
    show();
    expect(screen.getByTestId('shortcut-step-2')).toHaveProp(
      'accessibilityLabel', 'Step 2. Open the Shortcuts app. Tap +, then Add Action, and choose Open URLs.',
    );
  });

  it('says what to answer when the iPhone asks whether the shortcut may open the app', () => {
    show();
    expect(screen.getByText('If your iPhone asks whether the shortcut may open Fynora, tap Allow.')).toBeOnTheScreen();
  });

  // Design: docs/superpowers/specs/2027-01-02-note-without-unlock-design.md.
  describe('writing a note without unlocking', () => {
    const STILL_ASKS = 'Fynora still asks for your PIN or Face ID first.';
    const SWITCH = 'Write notes without unlocking';
    beforeEach(() => __resetNoteWithoutUnlockForTests());
    afterEach(async () => {
      await SecureStore.deleteItemAsync('finora_note_without_unlock');
    });

    it('says Fynora still asks for the PIN or Face ID, and offers the switch that changes that, off', async () => {
      show();
      await act(async () => {});
      expect(screen.getByText(STILL_ASKS)).toBeOnTheScreen();
      expect(screen.getByLabelText(SWITCH)).toHaveProp('value', false);
    });

    it('stops saying so once the switch is on', async () => {
      show();
      await act(async () => {});
      await act(async () => fireEvent(screen.getByLabelText(SWITCH), 'valueChange', true));
      expect(screen.getByLabelText(SWITCH)).toHaveProp('value', true);
      expect(screen.queryByText(STILL_ASKS)).toBeNull();
    });

    it('does not say so to a person who turned the switch on before', async () => {
      await SecureStore.setItemAsync('finora_note_without_unlock', 'true');
      show();
      await act(async () => {});
      expect(screen.getByLabelText(SWITCH)).toHaveProp('value', true);
      expect(screen.queryByText(STILL_ASKS)).toBeNull();
    });
  });

  it('shows the link itself, so it can be read and copied by hand', () => {
    show();
    expect(screen.getByText('finora://app/note')).toHaveProp('selectable', true);
  });

  it('puts the link and its button under the first step, and under no other', () => {
    show();
    const under = within(screen.getByTestId('shortcut-under-1'));
    expect(under.getByText('finora://app/note')).toBeOnTheScreen();
    expect(under.getByRole('button', { name: 'Copy link' })).toBeOnTheScreen();
    expect(screen.queryAllByTestId(/^shortcut-under-/)).toHaveLength(1);
  });

  it('copies the app link, and says "Copied" for two seconds', async () => {
    show();
    fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
    await act(async () => {});
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith('finora://app/note');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeOnTheScreen();
    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Success);
    await act(async () => { jest.advanceTimersByTime(1999); });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeOnTheScreen();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeOnTheScreen();
  });

  it('copies the development build\'s own link in a development build', async () => {
    built.mockImplementation((path) => `finora-dev://${path}`);
    show();
    // What is shown is what is copied.
    expect(screen.getByText('finora-dev://app/note')).toBeOnTheScreen();
    expect(screen.queryByText('finora://app/note')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
    await act(async () => {});
    expect(copy).toHaveBeenCalledWith('finora-dev://app/note');
  });

  // Nothing was copied, so nothing says it was.
  it.each([
    ['the phone refuses', () => copy.mockRejectedValue(new Error('denied'))],
    ['the phone says nothing was copied', () => copy.mockResolvedValue(false)],
  ])('does not say "Copied" when %s, and says how to copy by hand', async (_what, arrange) => {
    arrange();
    show();
    fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Not copied. Press and hold the link to copy it.');
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
    // A second try that works clears the message.
    copy.mockResolvedValue(true);
    fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
    await act(async () => {});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Copied' })).toBeOnTheScreen();
  });

  it('leaves room for the tab bar under the last line', () => {
    show();
    expect(screen.getByTestId('shortcut-page').props.contentContainerStyle).toEqual(
      expect.arrayContaining([expect.objectContaining({ paddingBottom: expect.any(Number) })]),
    );
  });
});
