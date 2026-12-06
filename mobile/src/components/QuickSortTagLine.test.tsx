import { fireEvent, render, screen } from '@testing-library/react-native';
import { QuickSortTagLine } from './QuickSortTagLine';

jest.mock('../lib/haptics');
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

describe('QuickSortTagLine', () => {
  it('asks who the person is, with the quick tags one tap away', () => {
    render(<QuickSortTagLine payee="Sample Cook" disabled={false} onPick={jest.fn()} />);
    expect(screen.getByText('Who is Sample Cook to you?')).toBeOnTheScreen();
    for (const name of ['Cook', 'Maid', 'Driver', 'Landlord', 'Family', 'Friend']) {
      expect(screen.getByRole('button', { name })).toBeOnTheScreen();
    }
  });

  it('a quick tag picks that tag; Family picks Relative', () => {
    const onPick = jest.fn();
    render(<QuickSortTagLine payee="Sample Cook" disabled={false} onPick={onPick} />);
    fireEvent.press(screen.getByRole('button', { name: 'Cook' }));
    fireEvent.press(screen.getByRole('button', { name: 'Family' }));
    expect(onPick.mock.calls).toEqual([['COOK'], ['RELATIVE']]);
  });

  it('More tags lists every tag, grouped, and a pick picks it', () => {
    const onPick = jest.fn();
    render(<QuickSortTagLine payee="Sample Tutor" disabled={false} onPick={onPick} />);
    expect(screen.queryByTestId('option-Tutor')).not.toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'More tags' }));
    expect(screen.getByText('Service')).toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('option-Tutor'));
    expect(onPick).toHaveBeenCalledWith('TUTOR');
    expect(screen.queryByTestId('option-Tutor')).not.toBeOnTheScreen();
  });

  it('picks nothing while disabled', () => {
    const onPick = jest.fn();
    render(<QuickSortTagLine payee="Sample Cook" disabled onPick={onPick} />);
    fireEvent.press(screen.getByRole('button', { name: 'Cook' }));
    expect(onPick).not.toHaveBeenCalled();
  });
});
