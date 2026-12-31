import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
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
afterEach(() => jest.useRealTimers());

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
