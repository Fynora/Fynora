import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { __resetNoteWithoutUnlockForTests, isKnownOn } from '../../lib/noteWithoutUnlock';
import { ThemeProvider } from '../../theme';
import { NoteWithoutUnlockSwitch } from './NoteWithoutUnlockSwitch';

/**
 * The person's switch for writing a note in front of the app lock
 * (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md). It is the same switch in Settings
 * and on the Back Tap page.
 */
const SWITCH = 'Write notes without unlocking';
const KEY = 'finora_note_without_unlock';

let stored: Map<string, string>;
async function show(twice = false) {
  const shown = render(
    <ThemeProvider>
      <View testID="first"><NoteWithoutUnlockSwitch /></View>
      {twice ? <View testID="second"><NoteWithoutUnlockSwitch /></View> : null}
    </ThemeProvider>,
  );
  await act(async () => {});
  return shown;
}
const toggle = (which = 0) => screen.getAllByLabelText(SWITCH)[which];
const turn = (on: boolean, which = 0) => act(async () => fireEvent(toggle(which), 'valueChange', on));

beforeEach(() => {
  __resetNoteWithoutUnlockForTests();
  stored = new Map();
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => stored.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { stored.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { stored.delete(key); });
});
afterEach(() => jest.restoreAllMocks());

it('is off until turned on, and says plainly what turning it on allows', async () => {
  await show();
  expect(toggle()).toHaveProp('value', false);
  expect(screen.getByText(SWITCH)).toBeOnTheScreen();
  expect(screen.getByText(
    'The Quick note link opens a box for writing a note. Nothing saved in Fynora can be seen there. '
    + 'Anyone holding your unlocked phone could add a note.',
  )).toBeOnTheScreen();
});

it('shows on when it was turned on before', async () => {
  stored.set(KEY, 'true');
  await show();
  expect(toggle()).toHaveProp('value', true);
});

it('turns on, and the lock knows at once', async () => {
  await show();
  await turn(true);
  expect(toggle()).toHaveProp('value', true);
  expect(stored.get(KEY)).toBe('true');
  expect(isKnownOn()).toBe(true);
});

it('turns off, leaving nothing on the phone', async () => {
  stored.set(KEY, 'true');
  await show();
  await turn(false);
  expect(toggle()).toHaveProp('value', false);
  expect(stored.has(KEY)).toBe(false);
  expect(isKnownOn()).toBe(false);
});

it('stays off and says so when the phone did not keep the choice', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('no room'));
  await show();
  await turn(true);
  expect(toggle()).toHaveProp('value', false);
  expect(screen.getByRole('alert')).toHaveTextContent('Not turned on. Try again.');
  expect(isKnownOn()).toBe(false);
});

it('turns off when the phone will not take the stored choice away: off is written over it', async () => {
  stored.set(KEY, 'true');
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValue(new Error('busy'));
  await show();
  await turn(false);
  expect(toggle()).toHaveProp('value', false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(isKnownOn()).toBe(false);
});

it('stays on and says so when the phone could not turn it off either way', async () => {
  stored.set(KEY, 'true');
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValue(new Error('busy'));
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('busy'));
  await show();
  await turn(false);
  expect(toggle()).toHaveProp('value', true);
  expect(screen.getByRole('alert')).toHaveTextContent('Not turned off. Try again.');
});

it('shows off when the phone cannot say', async () => {
  stored.set(KEY, 'true');
  jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error('keychain locked'));
  await show();
  expect(toggle()).toHaveProp('value', false);
});

it('is the same in both places it is shown: changed in one, it changes in the other', async () => {
  await show(true);
  await turn(true, 0);
  expect(toggle(1)).toHaveProp('value', true);
  await turn(false, 1);
  expect(toggle(0)).toHaveProp('value', false);
});

it('forgets an earlier "Try again" once the change goes through', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('no room'));
  await show();
  await turn(true);
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  await turn(true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toggle()).toHaveProp('value', true);
});
