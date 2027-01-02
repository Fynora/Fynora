import { fireEvent, render, screen } from '@testing-library/react-native';
import { CashForm } from './CashForm';

describe('CashForm', () => {
  const field = 'How much did Friend K give you in cash?';
  it('drops what was typed when the balance moves under it, so cash already saved is not saved again', () => {
    const onSave = jest.fn();
    const form = (owed: number) => <CashForm label="Friend K" owed={owed} busy={false} onSave={onSave} onCancel={jest.fn()} />;
    const { rerender } = render(form(1000));
    fireEvent.changeText(screen.getByLabelText(field), '500');
    rerender(form(1000));
    expect(screen.getByLabelText(field).props.value).toBe('500');
    rerender(form(500));
    expect(screen.getByLabelText(field).props.value).toBe('');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'All ₹500' })).toBeEnabled();
  });
});
