import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { notesApi, type QuickNote } from '../../api/endpoints';
import { AppAlert } from '../../lib/appAlert';
import { toLocalDateString } from '../../lib/format';
import { NoteEditSheet } from './NoteEditSheet';
import { NOTES_QUERY_KEY } from './useQuickNotes';

/** Changing or removing one note (docs/superpowers/specs/2026-12-31-quick-note-design.md). */
jest.mock('../../api/endpoints', () => ({
  notesApi: { list: jest.fn(), update: jest.fn(), remove: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
// Whether the phone asks for less see-through is read a moment after a panel is drawn, which would land
// outside a test that has already finished. Not known is what a panel starts from.
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: () => null }));
const mockKeyboard = { up: false };
jest.mock('../../lib/useKeyboardVisible', () => ({ useKeyboardVisible: () => mockKeyboard.up }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
// The date field stands in as two buttons: what it is given is kept, one press picks 30 December 2026 and
// the other clears the date, as the real field can when it is not told the date is required.
let mockDateProps: { label: string; value: string | null; minimumDate?: Date; maximumDate?: Date; required?: boolean };
jest.mock('../DateField', () => {
  const React = jest.requireActual('react');
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    DateField: (props: typeof mockDateProps & { onChange: (value: string | null) => void }) => {
      mockDateProps = props;
      return React.createElement(
        React.Fragment, null,
        React.createElement(
          Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Pick 30 December', onPress: () => props.onChange('2026-12-30') },
          React.createElement(Text, null, `${props.label}: ${props.value}`),
        ),
        React.createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Clear the date', onPress: () => props.onChange(null) }),
      );
    },
  };
});

const NOW = new Date(2026, 11, 31, 10, 0);
const note = (over: Partial<QuickNote> = {}): QuickNote => ({
  id: 'n1', amount: 250, words: 'chai', paidWith: 'BANK', noteDate: '2026-12-31', createdAt: '2026-12-31T06:00:00Z',
  removed: false, ...over,
});
const refused = (status: number, message: string) => ({ isAxiosError: true, response: { status, data: { message } } });

let client: QueryClient;
let stale: jest.SpyInstance;
const closed = jest.fn();
function show(of: QuickNote = note()) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  stale = jest.spyOn(client, 'invalidateQueries');
  render(<QueryClientProvider client={client}><NoteEditSheet note={of} onClose={closed} /></QueryClientProvider>);
}
const amount = () => screen.getByLabelText('Amount in rupees');
const words = () => screen.getByLabelText('Words');
const save = () => screen.getByRole('button', { name: 'Save changes' });
const remove = () => screen.getByRole('button', { name: 'Remove note' });
const press = async (button: ReturnType<typeof save>) => {
  fireEvent.press(button);
  await act(async () => {});
};
/** Presses a button of the question the sheet last asked. */
const answer = async (alert: jest.SpyInstance, text: string) => {
  const buttons = alert.mock.calls[alert.mock.calls.length - 1][2] as { text: string; onPress?: () => void }[];
  await act(async () => { buttons.find((button) => button.text === text)?.onPress?.(); });
};

afterEach(() => { client.clear(); jest.useRealTimers(); });
beforeEach(() => {
  jest.clearAllMocks();
  mockKeyboard.up = false;
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.mocked(notesApi.update).mockImplementation(async (id, body) => note({ id, ...body }));
  jest.mocked(notesApi.remove).mockResolvedValue(undefined);
});

describe('what it shows', () => {
  it('opens on the note as it is', () => {
    show(note({ amount: 1200.5, words: 'petrol', paidWith: 'CASH', noteDate: '2026-12-28' }));
    expect(screen.getByRole('header', { name: 'Change note' })).toBeOnTheScreen();
    expect(amount()).toHaveProp('value', '1200.5');
    expect(words()).toHaveProp('value', 'petrol');
    // A note always has a day, so the field offers no way to clear it.
    expect(mockDateProps).toMatchObject({ label: 'Date', value: '2026-12-28', required: true });
    expect(screen.getByRole('radio', { name: 'Cash' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Bank or card' })).not.toBeChecked();
  });

  // The room for the phone's clock is part of the dimmed page above the sheet. Left as a gap over the
  // sheet, it showed a band of the page with no dimming (seen on an iPhone simulator).
  it('dims the page all the way down to the sheet, and stays clear of the phone\'s clock', () => {
    show();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveStyle({ flex: 1, minHeight: 47 });
    const sheet = screen.getByTestId('note-sheet');
    expect(sheet).toHaveStyle({ flexShrink: 1, paddingBottom: 34 + 16 });
    expect(sheet).not.toHaveStyle({ marginTop: 47 });
  });

  // The room kept for the phone's own edge is under the keyboard while it is up. Kept above it as well,
  // it pushed "Remove note" half out of sight (seen on an iPhone simulator).
  it('keeps no room for the phone\'s edge while the keyboard is up', () => {
    mockKeyboard.up = true;
    show();
    expect(screen.getByTestId('note-sheet')).toHaveStyle({ paddingBottom: 16 });
  });

  it('offers no day after today and none more than 366 days back', () => {
    show();
    expect(toLocalDateString(mockDateProps.maximumDate!)).toBe('2026-12-31');
    expect(toLocalDateString(mockDateProps.minimumDate!)).toBe('2025-12-30');
  });

  it('still offers the day an older note already has', () => {
    show(note({ noteDate: '2025-06-01' }));
    expect(toLocalDateString(mockDateProps.minimumDate!)).toBe('2025-06-01');
  });
});

describe('saving a change', () => {
  it('saves a changed amount, words, date and kind, then closes and has the notes read again', async () => {
    show();
    fireEvent.changeText(amount(), '1,300');
    fireEvent.changeText(words(), '  tea and samosa ');
    fireEvent.press(screen.getByRole('button', { name: 'Pick 30 December' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await press(save());
    expect(notesApi.update).toHaveBeenCalledTimes(1);
    expect(notesApi.update).toHaveBeenCalledWith('n1', { amount: 1300, words: 'tea and samosa', paidWith: 'CASH', noteDate: '2026-12-30' });
    expect(stale).toHaveBeenCalledWith({ queryKey: NOTES_QUERY_KEY });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('saves a change of the day alone', async () => {
    show();
    fireEvent.press(screen.getByRole('button', { name: 'Pick 30 December' }));
    await press(save());
    expect(notesApi.update).toHaveBeenCalledWith('n1', { amount: 250, words: 'chai', paidWith: 'BANK', noteDate: '2026-12-30' });
  });

  it('saves a change of the kind alone', async () => {
    show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await press(save());
    expect(notesApi.update).toHaveBeenCalledWith('n1', { amount: 250, words: 'chai', paidWith: 'CASH', noteDate: '2026-12-31' });
  });

  it('keeps the day the note has when the date is cleared', async () => {
    show(note({ noteDate: '2026-12-28' }));
    fireEvent.press(screen.getByRole('button', { name: 'Clear the date' }));
    expect(mockDateProps.value).toBe('2026-12-28');
    await press(save());
    expect(notesApi.update).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('closes without asking the server when nothing was changed', async () => {
    show();
    await press(save());
    expect(notesApi.update).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it.each([['0'], [''], ['abc'], ['12.345'], ['250 chai'], ['100000000']])('cannot save the amount "%s"', async (typed) => {
    show();
    fireEvent.changeText(amount(), typed);
    expect(save()).toBeDisabled();
    await press(save());
    expect(notesApi.update).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it('says what an amount must be once one is typed that cannot be saved, and not for an empty box', () => {
    show();
    fireEvent.changeText(amount(), '');
    expect(screen.queryByText('Enter an amount above 0, with at most two decimals.')).toBeNull();
    fireEvent.changeText(amount(), '12.345');
    expect(screen.getByText('Enter an amount above 0, with at most two decimals.')).toBeOnTheScreen();
  });

  it('cannot save words past 140 characters, and says so', async () => {
    show();
    fireEvent.changeText(words(), 'a'.repeat(140));
    expect(save()).not.toBeDisabled();
    fireEvent.changeText(words(), 'a'.repeat(141));
    expect(save()).toBeDisabled();
    expect(screen.getByText('Use 140 characters or fewer.')).toBeOnTheScreen();
    await press(save());
    expect(notesApi.update).not.toHaveBeenCalled();
  });

  it('saves a note with no words', async () => {
    show();
    fireEvent.changeText(words(), '   ');
    await press(save());
    expect(notesApi.update).toHaveBeenCalledWith('n1', { amount: 250, words: '', paidWith: 'BANK', noteDate: '2026-12-31' });
  });

  it('sends one change for two presses that land before the screen has drawn the first', async () => {
    show();
    fireEvent.changeText(amount(), '300');
    await act(async () => {
      fireEvent.press(save());
      fireEvent.press(save());
    });
    expect(notesApi.update).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('sends one change for two presses, and cannot be closed while it is on its way', async () => {
    let settle!: (value: QuickNote) => void;
    jest.mocked(notesApi.update).mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    show();
    fireEvent.changeText(amount(), '300');
    fireEvent.press(save());
    fireEvent.press(save());
    expect(notesApi.update).toHaveBeenCalledTimes(1);
    expect(remove()).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(closed).not.toHaveBeenCalled();
    await act(async () => { settle(note({ amount: 300 })); });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('shows the server\'s message when a change is refused, and keeps what was typed', async () => {
    jest.mocked(notesApi.update).mockRejectedValue(refused(400, 'The date can be at most one year back.'));
    show();
    fireEvent.changeText(amount(), '300');
    await press(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved. The date can be at most one year back.');
    // The note is still the server's, so nothing the phone holds is out of date.
    expect(stale).not.toHaveBeenCalled();
    expect(amount()).toHaveProp('value', '300');
    expect(closed).not.toHaveBeenCalled();
    expect(save()).not.toBeDisabled();
  });

  it.each([[new Error('offline')], [refused(500, 'java.lang.IllegalStateException')], [refused(400, '   ')]])('says only that it was not saved for %j', async (failure) => {
    jest.mocked(notesApi.update).mockRejectedValue(failure);
    show();
    fireEvent.changeText(amount(), '300');
    await press(save());
    expect(screen.getByRole('alert')).toHaveTextContent(/^Not saved\. Try again\.$/);
  });

  it('has the plan and the notes read again when the server no longer knows the note', async () => {
    jest.mocked(notesApi.update).mockRejectedValue(refused(404, 'Note not found.'));
    show();
    fireEvent.changeText(amount(), '300');
    await press(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Note not found.');
    expect(stale).toHaveBeenCalledWith({ queryKey: ['entitlements'] });
    expect(stale).toHaveBeenCalledWith({ queryKey: NOTES_QUERY_KEY });
  });

  it('clears the last message when saving again', async () => {
    let settle!: (value: QuickNote) => void;
    jest.mocked(notesApi.update).mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    show();
    fireEvent.changeText(amount(), '300');
    await press(save());
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    await press(save());
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => { settle(note({ amount: 300 })); });
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('removing the note', () => {
  it('asks first, and removes nothing when "Keep" is chosen', async () => {
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    show();
    await press(remove());
    expect(alert).toHaveBeenCalledWith('Remove this note?', 'This cannot be undone.', [
      expect.objectContaining({ text: 'Keep', style: 'cancel' }), expect.objectContaining({ text: 'Remove', style: 'destructive' }),
    ]);
    expect(notesApi.remove).not.toHaveBeenCalled();
    await answer(alert, 'Keep');
    expect(notesApi.remove).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it('removes the note only after "Remove" is chosen, then closes and has the notes read again', async () => {
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    show();
    await press(remove());
    await answer(alert, 'Remove');
    expect(notesApi.remove).toHaveBeenCalledWith('n1');
    expect(stale).toHaveBeenCalledWith({ queryKey: NOTES_QUERY_KEY });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('counts a note the server no longer has as removed', async () => {
    jest.mocked(notesApi.remove).mockRejectedValue(refused(404, 'Note not found.'));
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    show();
    await press(remove());
    await answer(alert, 'Remove');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('says so when it could not be removed, and stays open', async () => {
    jest.mocked(notesApi.remove).mockRejectedValue(new Error('offline'));
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    show();
    await press(remove());
    await answer(alert, 'Remove');
    expect(screen.getByRole('alert')).toHaveTextContent('Not removed. Try again.');
    expect(closed).not.toHaveBeenCalled();
  });
});
