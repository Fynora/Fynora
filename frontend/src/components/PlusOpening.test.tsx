import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PlusOpening } from './PlusOpening';

function show(props: Partial<React.ComponentProps<typeof PlusOpening>> = {}) {
  const onClose = vi.fn();
  const ui = (over: Partial<React.ComponentProps<typeof PlusOpening>> = {}) => (
    <MemoryRouter initialEntries={['/app/billing']}>
      <PlusOpening confirmed={false} fullName="Asha Rao" renewsOn="2027-01-23T06:00:00Z" onClose={onClose} {...props} {...over} />
      <Routes><Route path="/app" element={<p>Dashboard page</p>} /><Route path="*" element={null} /></Routes>
    </MemoryRouter>
  );
  const view = render(ui());
  return { onClose, now: (over: Partial<React.ComponentProps<typeof PlusOpening>>) => view.rerender(ui(over)) };
}

describe('PlusOpening', () => {
  it('says nothing about Plus being on until it is confirmed', () => {
    const { now } = show();
    expect(screen.getByRole('dialog', { name: 'Confirming your payment' })).toHaveFocus();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    now({ confirmed: true });
    const dialog = screen.getByRole('dialog', { name: 'Plus is on' });
    expect(dialog).toHaveTextContent('It’s yours, Asha.');
    expect(dialog).toHaveTextContent('Renews on 23 Jan 2027.');
    expect(screen.getByRole('heading', { name: 'Plus' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Plus is on');
  });

  // What the server saves as the name when Google or Apple gave none.
  it('never greets anyone by their email address', () => {
    show({ confirmed: true, fullName: 'asha@example.com' });
    expect(screen.getByText('It’s yours.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).not.toHaveTextContent('asha@');
  });

  it('keeps the keyboard inside', async () => {
    const user = userEvent.setup();
    show({ confirmed: true });
    await user.tab({ shift: true });
    expect(screen.getByRole('heading')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Go to dashboard' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'See your plan' })).toHaveFocus();
  });

  it('goes to the dashboard, or closes onto the plan', async () => {
    const user = userEvent.setup();
    const { onClose } = show({ confirmed: true });
    await user.click(screen.getByRole('button', { name: 'See your plan' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Dashboard page')).toBeInTheDocument();
  });

  it('closes on Escape even while waiting', async () => {
    const { onClose } = show();
    await userEvent.setup().keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves out a name or a date it does not have', () => {
    show({ confirmed: true, fullName: null, renewsOn: null });
    expect(screen.getByText('It’s yours.')).toBeInTheDocument();
    expect(screen.queryByText(/Renews/)).not.toBeInTheDocument();
  });
});
