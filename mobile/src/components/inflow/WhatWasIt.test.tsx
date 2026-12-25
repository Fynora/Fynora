import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { WhatWasIt } from './WhatWasIt';
import { inflowApi } from '../../api/endpoints';
import type { InflowKind } from '../../types';

jest.mock('../../api/endpoints', () => ({
  inflowApi: { setChoice: jest.fn(), clearChoice: jest.fn() },
  transactionsApi: { unlinkRefund: jest.fn() },
}));

const kinds: InflowKind[] = [
  { id: 'k1', name: 'Income', countsAsIncome: true, builtIn: 'INCOME' },
  { id: 'k2', name: 'Refund', countsAsIncome: false, builtIn: 'REFUND' },
];
const names = () => screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);

describe('WhatWasIt', () => {
  it('offers the four answers in order', () => {
    render(<WhatWasIt transactionId="c1" kinds={kinds} onDone={jest.fn()} onMoreChoices={jest.fn()} />);
    expect(names()).toEqual(['Refund for something else', 'Income', 'More choices', 'Not sure']);
  });

  it('leaves out an answer whose type has not loaded', () => {
    render(<WhatWasIt transactionId="c1" kinds={[]} onDone={jest.fn()} onMoreChoices={jest.fn()} />);
    expect(names()).toEqual(['More choices', 'Not sure']);
  });

  it('saves once on a double tap', async () => {
    jest.mocked(inflowApi.setChoice).mockResolvedValue({} as never);
    const onDone = jest.fn();
    render(<WhatWasIt transactionId="c1" kinds={kinds} onDone={onDone} onMoreChoices={jest.fn()} />);
    const income = screen.getByRole('button', { name: 'Income' });
    await act(async () => { fireEvent.press(income); fireEvent.press(income); });
    expect(inflowApi.setChoice).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith({ message: 'Saved as income.', undo: expect.any(Function) });
  });
});
