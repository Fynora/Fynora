import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Period } from '../../lib/ledgerAddress';
import { PeriodPicker } from './PeriodPicker';

const months = ['2026-12', '2026-10', '2026-09'];
function show(period: Period, list = months) {
  const onPeriod = vi.fn();
  const { rerender } = render(<PeriodPicker period={period} months={list} onPeriod={onPeriod} />);
  return { onPeriod, rerender };
}
const open = () => userEvent.click(screen.getByRole('button', { name: /^Dates: / }));

describe('PeriodPicker', () => {
  it('names the dates shown, and lists all dates and every month with payments', async () => {
    const { onPeriod } = show({ kind: 'month', month: '2026-10' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await open();
    expect(screen.getByRole('button', { name: 'Dates: October 2026' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('button', { name: /20|All dates/ }).slice(1).map((b) => b.textContent)).toEqual(['All dates', 'December 2026', 'October 2026', 'September 2026']);
    expect(screen.getByRole('button', { name: 'October 2026' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'September 2026' }));
    expect(onPeriod).toHaveBeenCalledExactlyOnceWith({ kind: 'month', month: '2026-09' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Dates: / })).toHaveFocus();
  });

  it('moves a month at a time, and stops at the first and last with payments', async () => {
    const { onPeriod, rerender } = show({ kind: 'month', month: '2026-10' });
    await userEvent.click(screen.getByRole('button', { name: 'Later month' }));
    expect(onPeriod).toHaveBeenLastCalledWith({ kind: 'month', month: '2026-11' });
    await userEvent.click(screen.getByRole('button', { name: 'Earlier month' }));
    expect(onPeriod).toHaveBeenLastCalledWith({ kind: 'month', month: '2026-09' });
    rerender(<PeriodPicker period={{ kind: 'month', month: '2026-09' }} months={months} onPeriod={onPeriod} />);
    expect(screen.getByRole('button', { name: 'Earlier month' })).toBeDisabled();
    rerender(<PeriodPicker period={{ kind: 'month', month: '2026-12' }} months={months} onPeriod={onPeriod} />);
    expect(screen.getByRole('button', { name: 'Later month' })).toBeDisabled();
  });

  it('goes over the end of a year', async () => {
    const { onPeriod } = show({ kind: 'month', month: '2027-01' }, ['2027-02', '2026-12']);
    await userEvent.click(screen.getByRole('button', { name: 'Earlier month' }));
    expect(onPeriod).toHaveBeenCalledWith({ kind: 'month', month: '2026-12' });
  });

  it('has no arrows outside a month, or while the months are unknown', () => {
    const { rerender } = show({ kind: 'all' });
    expect(screen.queryByRole('button', { name: 'Earlier month' })).not.toBeInTheDocument();
    rerender(<PeriodPicker period={{ kind: 'month', month: '2026-10' }} months={[]} onPeriod={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Earlier month' })).toBeDisabled();
  });

  it('shows chosen dates, and starts from the ones on screen', async () => {
    const { onPeriod } = show({ kind: 'month', month: '2026-10' });
    await open();
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-10-31');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-05' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-20' } });
    expect(onPeriod).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Show these dates' }));
    expect(onPeriod).toHaveBeenCalledWith({ kind: 'range', from: '2026-10-05', to: '2026-11-20' });
  });

  it('refuses dates the wrong way round', async () => {
    const { onPeriod } = show({ kind: 'all' });
    await open();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-05' } });
    await userEvent.click(screen.getByRole('button', { name: 'Show these dates' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The end date is before the start date.');
    expect(onPeriod).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show these dates' }));
    expect(onPeriod).toHaveBeenCalledWith({ kind: 'range', from: '2026-11-20' });
  });

  it('closes with Escape, giving focus back, and on a press outside', async () => {
    show({ kind: 'all' });
    await open();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dates: All dates' })).toHaveFocus();
    await open();
    await userEvent.click(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
