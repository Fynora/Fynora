import { useState } from 'react';
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from '../../design-system';
import { DetailsFrame } from './DetailsFrame';

function Page({ wide }: { wide: boolean }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Row</button>
      <DetailsFrame wide={wide} open={open} shownId="a" onClose={() => setOpen(false)}><button type="button" onClick={() => setAsking(true)}>Delete</button></DetailsFrame>
      {asking && <ConfirmDialog title="Sure?" message="" onConfirm={() => {}} onCancel={() => setAsking(false)} />}
    </>
  );
}

it('holds focus over the page, closes the top window only, and gives focus back to the row', async () => {
  const user = userEvent.setup();
  render(<Page wide={false} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Row' }));
  expect(screen.getByRole('dialog', { name: 'Statement details' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus();
  expect(document.body.style.overflow).toBe('hidden');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Row' })).toHaveFocus();
  expect(document.body.style.overflow).toBe('');
});

it('closes on a press outside', async () => {
  const user = userEvent.setup();
  render(<Page wide={false} />);
  await user.click(screen.getByRole('button', { name: 'Row' }));
  await user.click(screen.getByTestId('details-backdrop'));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('never takes focus beside the list', async () => {
  const user = userEvent.setup();
  render(<Page wide />);
  expect(screen.getByRole('region', { name: 'Statement details' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Row' }));
  expect(screen.getByRole('button', { name: 'Row' })).toHaveFocus();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
