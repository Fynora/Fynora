import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { transactionsApi } from '../../api/endpoints';
import { aPayment } from '../../test/ledgerData';
import { ChangeNote, NOTE_MS } from './ChangeNote';

jest.mock('../../api/endpoints', () => jest.requireActual('../../test/mockPaymentApi').mockPaymentApi());
let mockReader = false;
jest.mock('../../lib/useScreenReaderOn', () => ({ useScreenReaderOn: () => mockReader }));

const undo = jest.mocked(transactionsApi.undoCategory);
const refused = (status: number) => Object.assign(new Error('no'), { isAxiosError: true, response: { status, data: {} } });
const onClose = jest.fn();
const onUndone = jest.fn();
const note = (change: { text: string; undo?: string }) => <ChangeNote change={change} onClose={onClose} onUndone={onUndone} />;
const pressUndo = () => act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Undo' })); });

beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers(); mockReader = false; });
afterEach(() => jest.useRealTimers());

it('says what changed, and goes after ten seconds', () => {
  render(note({ text: 'Saved.' }));
  expect(screen.getByText('Saved.')).toBeTruthy();
  act(() => jest.advanceTimersByTime(NOTE_MS - 1));
  expect(onClose).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('stays while a screen reader is on', () => {
  mockReader = true;
  render(note({ text: 'Saved.' }));
  act(() => jest.advanceTimersByTime(NOTE_MS * 3));
  expect(onClose).not.toHaveBeenCalled();
});

it('offers Undo only when there is something to undo', () => {
  const { rerender } = render(note({ text: 'Saved.' }));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  rerender(note({ text: 'Saved.', undo: 'a' }));
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
});

it('undoes, and gives the payment as it is now', async () => {
  const now = aPayment({ id: 'a' });
  undo.mockResolvedValue(now);
  render(note({ text: 'Saved.', undo: 'a' }));
  await pressUndo();
  expect(undo).toHaveBeenCalledWith('a');
  expect(onUndone).toHaveBeenCalledWith(now);
  expect(screen.getByText('Undone.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('does not go while the undo runs, and undoes once for two presses', async () => {
  undo.mockReturnValue(new Promise(() => {}));
  render(note({ text: 'Saved.', undo: 'a' }));
  const button = screen.getByRole('button', { name: 'Undo' });
  await act(async () => { fireEvent.press(button); fireEvent.press(button); });
  act(() => jest.advanceTimersByTime(NOTE_MS * 2));
  expect(onClose).not.toHaveBeenCalled();
  expect(undo).toHaveBeenCalledTimes(1);
});

it('says when it can no longer be undone, and takes Undo away', async () => {
  undo.mockRejectedValue(refused(409));
  render(note({ text: 'Saved.', undo: 'a' }));
  await pressUndo();
  expect(screen.getByText("This change can't be undone any more.")).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('keeps Undo when it failed for another reason', async () => {
  undo.mockRejectedValue(refused(500));
  render(note({ text: 'Saved.', undo: 'a' }));
  await pressUndo();
  expect(screen.getByText("Couldn't undo that. Try again.")).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
});

it('starts again for another change, even in the same words', async () => {
  undo.mockResolvedValue(aPayment({ id: 'a' }));
  const { rerender } = render(note({ text: 'Saved.', undo: 'a' }));
  await pressUndo();
  rerender(note({ text: 'Saved.', undo: 'b' }));
  expect(screen.getByText('Saved.')).toBeTruthy();
  act(() => jest.advanceTimersByTime(NOTE_MS - 1));
  expect(onClose).not.toHaveBeenCalled();
});

it('is read out once, also when it moves from the sheet to the screen', () => {
  const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const change = { text: 'Saved.' };
  const first = render(note(change));
  act(() => jest.advanceTimersByTime(1000));
  first.unmount();
  render(note(change));
  act(() => jest.advanceTimersByTime(1000));
  expect(say.mock.calls.filter(([text]) => text === 'Saved.')).toHaveLength(1);
});

it('can be closed', () => {
  render(note({ text: 'Saved.' }));
  fireEvent.press(screen.getByRole('button', { name: 'Close this message' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
