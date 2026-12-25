import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhatWasIt } from './WhatWasIt';
import { inflowApi } from '../../api/endpoints';

vi.mock('../../api/endpoints', () => ({
  inflowApi: { setChoice: vi.fn(), clearChoice: vi.fn() },
  transactionsApi: { unlinkRefund: vi.fn() },
}));

const kinds = [
  { id: 'k1', name: 'Income', countsAsIncome: true, builtIn: 'INCOME' as const },
  { id: 'k2', name: 'Refund', countsAsIncome: false, builtIn: 'REFUND' as const },
];

describe('WhatWasIt', () => {
  it('offers the four answers in order', () => {
    render(<WhatWasIt transactionId="c1" kinds={kinds} onDone={vi.fn()} onMoreChoices={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Refund for something else', 'Income', 'More choices', 'Not sure']);
  });

  it('leaves out an answer whose type has not loaded', () => {
    render(<WhatWasIt transactionId="c1" kinds={[]} onDone={vi.fn()} onMoreChoices={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['More choices', 'Not sure']);
  });

  it('saves once on a double click', async () => {
    vi.mocked(inflowApi.setChoice).mockResolvedValue({} as never);
    const onDone = vi.fn();
    render(<WhatWasIt transactionId="c1" kinds={kinds} onDone={onDone} onMoreChoices={vi.fn()} />);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Income' }));
    expect(inflowApi.setChoice).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith({ message: 'Saved as income.', undo: expect.any(Function) });
  });
});
