import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GlassPanel } from './GlassPanel';

it('is a section with the shared glass look, and keeps what it is given', () => {
  render(<GlassPanel aria-label="Accounts" className="extra" id="x">rows</GlassPanel>);
  const panel = screen.getByRole('region', { name: 'Accounts' });
  expect(panel).toHaveClass('glass-panel', 'extra');
  expect(panel).toHaveAttribute('id', 'x');
  expect(panel).toHaveTextContent('rows');
});
