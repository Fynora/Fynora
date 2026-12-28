import { useReducer } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { FreePlanLimitNotice } from '../../api/endpoints';
import { aDuplicate, anAccount, aRow, aSection, A_LIMIT } from '../../test/importData';
import type { StagedRow } from '../../types';
import { DuplicateQuestions } from './DuplicateQuestions';
import { checkReducer, startCheck, type CheckState } from './importState';
import { PaymentList } from './PaymentList';

let state: CheckState;
function Harness({ rows, limit }: { rows: StagedRow[]; limit?: FreePlanLimitNotice }) {
  const [s, dispatch] = useReducer(checkReducer, null, () => startCheck({ sections: [aSection(rows)], accounts: [], limit }));
  state = s;
  return (
    <>
      <DuplicateQuestions state={s} section={0} accounts={[anAccount('mine', { name: 'HDFC Savings' })]} dispatch={dispatch} />
      <PaymentList state={s} section={0} categories={[]} unreadLines={null} dispatch={dispatch} />
      <button onClick={() => dispatch({ type: 'latest-month', on: true })}>only the month</button>
    </>
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const pair = (i: number) => within(screen.getByTestId(`duplicate-${i}`));

describe('DuplicateQuestions', () => {
  it('shows both payments with their dates, the account and the reason the server gave', () => {
    render(<Harness rows={[aDuplicate('Rent', { date: '2026-11-04', amount: 1200.5 }, {
      existingDescription: 'Rent November', existingDate: '2026-11-05', existingAmount: 1200.5, reason: 'The balance after it is the same.',
    })]} />);
    const q = pair(0);
    expect(q.getByText('In this statement')).toBeInTheDocument();
    expect(q.getByText('Rent')).toBeInTheDocument();
    expect(q.getByText('4 Nov 2026')).toBeInTheDocument();
    expect(q.getByText('Rent November')).toBeInTheDocument();
    expect(q.getByText('5 Nov 2026, HDFC Savings')).toBeInTheDocument();
    expect(q.getAllByText('₹1,200.50')).toHaveLength(2);
    expect(q.getByText('The balance after it is the same.')).toBeInTheDocument();
  });

  it('names no account when it is not one the person has', () => {
    render(<Harness rows={[aDuplicate('Rent', {}, { existingAccountId: 'gone' })]} />);
    expect(pair(0).getAllByText('10 Nov 2026')).toHaveLength(2);
  });

  it('gives both answers the same weight and picks neither', () => {
    render(<Harness rows={[aDuplicate('Rent')]} />);
    expect(button('Same payment, leave it out').className).toBe(button('Different payment, add it').className);
    expect(state.sections[0].review).toEqual({ included: [false], decisions: ['unresolved'] });
  });

  it('asks ten at a time, brings up the next, and folds the answered ones away', async () => {
    render(<Harness rows={Array.from({ length: 25 }, (_, i) => aDuplicate(`Payment ${i}`))} />);
    expect(screen.getAllByRole('button', { name: 'Same payment, leave it out' })).toHaveLength(10);
    expect(screen.getByText('15 more come up as you answer these.')).toBeInTheDocument();
    await userEvent.click(pair(0).getByRole('button', { name: 'Different payment, add it' }));
    expect(screen.getByTestId('duplicate-10')).toBeInTheDocument();
    expect(screen.getByTestId('duplicate-1')).toHaveFocus();

    await userEvent.click(button('Leave out all'));
    expect(screen.getByRole('heading', { name: 'All answered' })).toBeInTheDocument();
    expect(state.sections[0].review.decisions).toEqual(['import', ...Array(24).fill('skip')]);
    expect(screen.queryByTestId('duplicate-12')).not.toBeInTheDocument();

    await userEvent.click(button('Show 25 answered'));
    await userEvent.click(pair(20).getByRole('button', { name: /^Undo/ }));
    expect(screen.getByRole('heading', { name: 'Already added? 1 payment needs your answer' })).toBeInTheDocument();
    expect(screen.getByTestId('duplicate-20')).toHaveFocus();
    await userEvent.click(button('Hide 24 answered'));
    expect(screen.getByTestId('duplicate-20')).toBeInTheDocument();
    expect(screen.queryByTestId('duplicate-12')).not.toBeInTheDocument();
  });

  it('says how many payments match when there are several', () => {
    render(<Harness rows={[aDuplicate('Coffee', {}, { matchCount: 3 })]} />);
    expect(screen.getByText(/You already have 3 payments that match this one/)).toBeInTheDocument();
  });

  it('turns an answer into one line, and moves to the next question, then to the payments', async () => {
    render(<Harness rows={[aDuplicate('Rent'), aRow('Tea'), aDuplicate('Milk')]} />);
    expect(screen.getByRole('heading', { name: 'Already added? 2 payments need your answer' })).toBeInTheDocument();
    expect(screen.getByText(/The other 1 is read and ready/)).toBeInTheDocument();

    await userEvent.click(pair(0).getByRole('button', { name: 'Same payment, leave it out' }));
    expect(screen.getByTestId('duplicate-0')).toHaveTextContent('Rent, ₹100.00: already there, left out');
    expect(screen.getByTestId('duplicate-2')).toHaveFocus();
    expect(screen.getAllByRole('status')[0]).toHaveTextContent('1 left to answer');

    await userEvent.click(pair(2).getByRole('button', { name: 'Different payment, add it' }));
    expect(screen.getByTestId('duplicate-2')).toHaveTextContent('Milk, ₹100.00: will be added');
    expect(screen.getByRole('heading', { name: 'All answered' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '3 payments read' })).toHaveFocus();
    expect(state.sections[0].review).toEqual({ included: [false, true, true], decisions: ['skip', 'import', 'import'] });
  });

  it('goes back to a question left open above when there is none below', async () => {
    render(<Harness rows={[aDuplicate('Rent'), aDuplicate('Milk')]} />);
    await userEvent.click(pair(1).getByRole('button', { name: 'Same payment, leave it out' }));
    expect(screen.getByTestId('duplicate-0')).toHaveFocus();
  });

  it('asks again after Undo, and goes to that question', async () => {
    render(<Harness rows={[aDuplicate('Rent')]} />);
    await userEvent.click(button('Different payment, add it'));
    await userEvent.click(button('Undo, Rent, ₹100.00'));
    expect(state.sections[0].review).toEqual({ included: [false], decisions: ['unresolved'] });
    expect(screen.getByTestId('duplicate-0')).toHaveFocus();
  });

  it('offers one answer for all only while two or more are open, and never over an answer given', async () => {
    render(<Harness rows={[aDuplicate('Rent'), aDuplicate('Milk'), aDuplicate('Tea')]} />);
    await userEvent.click(pair(0).getByRole('button', { name: 'Different payment, add it' }));
    await userEvent.click(button('Leave out all'));
    expect(state.sections[0].review.decisions).toEqual(['import', 'skip', 'skip']);
    expect(screen.queryByRole('button', { name: 'Leave out all' })).not.toBeInTheDocument();
    await userEvent.click(button('Undo, Milk, ₹100.00'));
    expect(screen.queryByRole('button', { name: 'Add all' })).not.toBeInTheDocument();
  });

  it('gives the same answer to payments with the same name when asked to', async () => {
    render(<Harness rows={[aDuplicate('Bus'), aDuplicate('Bus'), aDuplicate('Bus'), aDuplicate('Milk')]} />);
    expect(screen.queryByRole('button', { name: /similar/ })).not.toBeInTheDocument();
    await userEvent.click(pair(0).getByRole('button', { name: 'Same payment, leave it out' }));
    await userEvent.click(button('Apply to 2 similar'));
    expect(state.sections[0].review.decisions).toEqual(['skip', 'skip', 'skip', 'unresolved']);
  });

  it('asks nothing about a payment outside the month being added', async () => {
    render(<Harness limit={A_LIMIT} rows={[aDuplicate('Rent', { date: '2026-10-04' }), aRow('Tea')]} />);
    expect(screen.getByTestId('duplicate-0')).toBeInTheDocument();
    await userEvent.click(button('only the month'));
    expect(screen.queryByTestId('duplicate-0')).not.toBeInTheDocument();
  });

  it('is not there when nothing may be a duplicate', () => {
    render(<Harness rows={[aRow('Tea')]} />);
    expect(screen.queryByRole('heading', { name: /Already added|All answered/ })).not.toBeInTheDocument();
  });
});
