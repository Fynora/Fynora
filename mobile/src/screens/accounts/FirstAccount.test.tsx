import { act, fireEvent, render, screen as view } from '@testing-library/react-native';
import { FirstAccount } from './FirstAccount';

const onImport = jest.fn();
const onByHand = jest.fn();
beforeEach(async () => {
  onImport.mockReset(); onByHand.mockReset();
  render(<FirstAccount onImport={onImport} onByHand={onByHand} />);
  await act(async () => {});
});

it('says how to begin, in the words of the web', () => {
  expect(view.getByRole('header', { name: 'Add your first account from a statement' })).toBeOnTheScreen();
  expect(view.getByText('Choose a PDF or CSV from your bank. We read what we can and ask you to check the rest.')).toBeOnTheScreen();
});

it('has the three steps, each read out as one', () => {
  for (const step of [
    'Choose the file. Locked PDFs are fine. We ask for the password.',
    'Check what we read. The bank, the last four digits, the balance and each transaction.',
    'See it here. With the date its balance is from.',
  ]) expect(view.getByLabelText(step)).toBeOnTheScreen();
});

it('imports a statement, or adds one by hand', () => {
  fireEvent.press(view.getByRole('button', { name: 'Import a statement' }));
  expect([onImport.mock.calls.length, onByHand.mock.calls.length]).toEqual([1, 0]);
  fireEvent.press(view.getByRole('button', { name: 'Add an account by hand' }));
  expect([onImport.mock.calls.length, onByHand.mock.calls.length]).toEqual([1, 1]);
});
