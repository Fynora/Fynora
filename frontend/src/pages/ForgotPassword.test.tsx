import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ForgotPassword from './ForgotPassword';
import { authApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({ authApi: { forgotPassword: vi.fn() } }));

function renderPage() {
  render(<MemoryRouter><ForgotPassword /></MemoryRouter>);
  return userEvent.setup();
}

const emailField = () => screen.getByLabelText('Email');
const sendButton = () => screen.getByRole('button', { name: 'Send reset link' });

describe('ForgotPassword', () => {
  beforeEach(() => {
    vi.mocked(authApi.forgotPassword).mockReset().mockResolvedValue({ message: 'ok', devResetLink: null });
  });

  it('has the form heading as its one main heading, and does not take focus on a page load', () => {
    renderPage();
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Reset your password']);
    expect(document.body).toHaveFocus();
  });

  it('sends the link to the trimmed address, then says so and moves focus there', async () => {
    const user = renderPage();
    await user.type(emailField(), ' jane@example.com ');
    await user.click(sendButton());

    expect(await screen.findByRole('heading', { level: 1, name: 'Check your email' })).toHaveFocus();
    expect(authApi.forgotPassword).toHaveBeenCalledWith('jane@example.com');
    expect(screen.getByText('jane@example.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/auth');
  });

  it('lets someone who mistyped go back and send to another address', async () => {
    const user = renderPage();
    await user.type(emailField(), 'jnae@example.com');
    await user.click(sendButton());
    await user.click(await screen.findByRole('button', { name: 'Use a different email' }));

    expect(emailField()).toHaveFocus();
    expect(emailField()).toHaveValue('jnae@example.com');
    await user.clear(emailField());
    await user.type(emailField(), 'jane@example.com');
    await user.click(sendButton());
    expect(await screen.findByText('jane@example.com')).toBeInTheDocument();
    expect(authApi.forgotPassword).toHaveBeenLastCalledWith('jane@example.com');
  });

  it('keeps the address fixed while the link is being sent', async () => {
    let finish!: (v: { message: string; devResetLink: null }) => void;
    vi.mocked(authApi.forgotPassword).mockReturnValue(new Promise((resolve) => { finish = resolve; }) as never);
    const user = renderPage();
    await user.type(emailField(), 'jane@example.com');
    await user.click(sendButton());
    await user.type(emailField(), 'x');
    expect(emailField()).toHaveValue('jane@example.com');
    finish({ message: 'ok', devResetLink: null });
    expect(await screen.findByText('jane@example.com')).toBeInTheDocument();
  });

  it('announces a failure and gives focus back to the button', async () => {
    vi.mocked(authApi.forgotPassword).mockRejectedValue({ response: { data: { message: 'Too many attempts. Try again later.' } } });
    const user = renderPage();
    await user.type(emailField(), 'jane@example.com');
    await user.click(sendButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again later.');
    await waitFor(() => expect(sendButton()).toHaveFocus());
  });
});
