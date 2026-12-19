import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactivateAccountPrompt } from './ReactivateAccountPrompt';

const reactivate = vi.fn();
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ reactivate }) }));

describe('ReactivateAccountPrompt', () => {
  it('moves focus to its heading, since it replaces the button that was pressed', () => {
    render(<ReactivateAccountPrompt token="t" onCancel={vi.fn()} onReactivated={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toHaveFocus();
  });

  it('announces a failed reactivation', async () => {
    reactivate.mockImplementation(async () => {
      throw Object.assign(new Error('x'), { response: { data: { message: 'This link has expired.' } } });
    });
    render(<ReactivateAccountPrompt token="t" onCancel={vi.fn()} onReactivated={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate my account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This link has expired.');
  });
});
