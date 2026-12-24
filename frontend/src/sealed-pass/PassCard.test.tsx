import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PassCard } from './PassCard';

describe('PassCard', () => {
  it('shows the question when open', () => {
    render(<PassCard question="EATING_OUT" from="Asha" days={30} note="3 left this month" />);
    expect(screen.getByText('What did eating out really cost?')).toBeInTheDocument();
    expect(screen.getByText('From Asha')).toBeInTheDocument();
    expect(screen.getByText('30 days of Plus')).toBeInTheDocument();
  });

  it('never puts the question on the page while closed', () => {
    const { container } = render(<PassCard closed question="EATING_OUT" from="Asha" />);
    expect(container.textContent).not.toContain('eating out');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is a button only when it can be opened', async () => {
    const onOpen = vi.fn();
    render(<PassCard closed from="Asha" onOpen={onOpen} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open the envelope' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('says "a friend" when the sender has no name to show', () => {
    render(<PassCard question="EATING_OUT" from={null} />);
    expect(screen.getByText('From a friend')).toBeInTheDocument();
  });
});
