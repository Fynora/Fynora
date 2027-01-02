import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CashForm } from './CashForm';

describe('CashForm', () => {
  it('drops what was typed when the balance moves under it, so cash already saved is not saved again', async () => {
    const onSave = vi.fn();
    const form = (owed: number) => <CashForm label="Friend K" owed={owed} busy={false} onSave={onSave} onCancel={vi.fn()} />;
    const { rerender } = render(form(1000));
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '500');
    rerender(form(500));
    expect(screen.getByLabelText('How much did Friend K give you in cash?')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'All ₹500' })).toBeEnabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps what was typed when nothing moved', async () => {
    const form = () => <CashForm label="Friend K" owed={-1000} busy={false} onSave={vi.fn()} onCancel={vi.fn()} />;
    const { rerender } = render(form());
    await userEvent.type(screen.getByLabelText('How much did you give Friend K in cash?'), '500');
    rerender(form());
    expect(screen.getByLabelText('How much did you give Friend K in cash?')).toHaveValue('500');
  });
});
