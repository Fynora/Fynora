import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhoStep } from './WhoStep';

describe('WhoStep', () => {
  it('offers Person, Shop, Bank and Not sure under its question', () => {
    render(<WhoStep value={undefined} onPick={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Who is this?' });
    expect(group).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Person', 'Shop', 'Bank', 'Not sure']);
  });

  it('reports the type picked, and null for Not sure', async () => {
    const onPick = vi.fn();
    render(<WhoStep value={undefined} onPick={onPick} />);
    await userEvent.click(screen.getByRole('button', { name: 'Shop' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bank' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(onPick.mock.calls.map((c) => c[0])).toEqual(['BUSINESS', 'FINANCIAL_INSTITUTION', null]);
  });

  it('marks the picked answer as pressed', () => {
    render(<WhoStep value="PERSON" onPick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Person' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Shop' })).toHaveAttribute('aria-pressed', 'false');
  });
});
