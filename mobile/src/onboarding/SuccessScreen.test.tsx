import { render, screen, fireEvent } from '@testing-library/react-native';
import { SuccessScreen } from './SuccessScreen';

describe('SuccessScreen', () => {
  it('shows all 6 checklist items', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(screen.getByText(/Complete your profile/)).toBeTruthy();
    expect(screen.getByText(/Start with one statement/)).toBeTruthy();
    expect(screen.getByText(/Review transactions/)).toBeTruthy();
    expect(screen.getByText(/Create a budget/)).toBeTruthy();
    expect(screen.getByText(/Create a goal/)).toBeTruthy();
    expect(screen.getByText(/View insights/)).toBeTruthy();
  });

  it('asks for Import when Import statement is pressed', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} />);
    fireEvent.press(screen.getByText('Import statement'));
    expect(onDone).toHaveBeenCalledWith('import');
  });

  it('asks for Accounts when Add account is pressed', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} />);
    fireEvent.press(screen.getByText('Add account'));
    expect(onDone).toHaveBeenCalledWith('accounts');
  });

  it('asks for nothing but Home when Go to Home is pressed', () => {
    const onDone = jest.fn();
    render(<SuccessScreen onDone={onDone} />);
    fireEvent.press(screen.getByText('Go to Home'));
    expect(onDone.mock.calls).toEqual([[]]);
  });

  it('shows the error message when passed one', () => {
    render(<SuccessScreen onDone={jest.fn()} error="Something went wrong." />);
    expect(screen.getByText('Something went wrong.')).toBeTruthy();
  });

  it('shows no error text when error is not passed', () => {
    render(<SuccessScreen onDone={jest.fn()} />);
    expect(screen.queryByText(/went wrong/i)).toBeNull();
  });
});
