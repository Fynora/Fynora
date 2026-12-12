import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MonthPicker } from './MonthPicker';

const MONTHS = ['2025-12', '2026-09', '2026-10', '2026-11'];

function open(props: Partial<Parameters<typeof MonthPicker>[0]> = {}) {
  const onChange = vi.fn();
  render(<><MonthPicker months={MONTHS} month="2026-10" onChange={onChange} {...props} /><button>After</button></>);
  return { onChange, button: screen.getByRole('button', { name: /October 2026/ }) };
}

describe('MonthPicker', () => {
  it('opens newest first on the chosen month', async () => {
    const { button } = open();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(
      ['November 2026', 'October 2026', 'September 2026', 'December 2025']);
    expect(screen.getByRole('option', { name: 'October 2026' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: 'October 2026' })).toHaveFocus();
  });

  it('moves with the arrow keys, Home and End, and stops at both ends', async () => {
    const { button } = open();
    await userEvent.click(button);
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('option', { name: 'November 2026' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('option', { name: 'November 2026' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('option', { name: 'December 2025' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{Home}{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('option', { name: 'September 2026' })).toHaveFocus();
  });

  it('opens from the closed button with the down arrow', async () => {
    const { button } = open();
    button.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: 'October 2026' })).toHaveFocus();
  });

  it.each(['{Enter}', ' '])('chooses with %j and returns focus', async (key) => {
    const { button, onChange } = open();
    await userEvent.click(button);
    await userEvent.keyboard(`{ArrowDown}${key}`);
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-09');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('says nothing changed when the same month is chosen again', async () => {
    const { button, onChange } = open();
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('option', { name: 'October 2026' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it('closes with Escape and returns focus', async () => {
    const { button, onChange } = open();
    await userEvent.click(button);
    await userEvent.keyboard('{ArrowDown}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(button).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes when focus or the pointer goes elsewhere', async () => {
    const { button } = open();
    await userEvent.click(button);
    await userEvent.tab();
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.click(button);
    await userEvent.click(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('is only a title when there is one month', () => {
    render(<MonthPicker months={['2026-10']} month="2026-10" onChange={vi.fn()} />);
    expect(screen.getByText('October 2026')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
