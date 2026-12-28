import { useReducer } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CategoryOption } from '../../api/endpoints';
import { aDuplicate, aRow, aSection, A_LIMIT } from '../../test/importData';
import type { StagedRow, VerificationReport } from '../../types';
import { checkReducer, startCheck, type CheckState } from './importState';
import { PaymentList } from './PaymentList';

const category = (name: string): CategoryOption => ({ id: name, name, isSystem: true, icon: 'tag', color: 'blue' });
const report = (...findings: unknown[]) =>
  ({ findings, headerReconstructionUncertain: false, textSource: 'NATIVE', reliabilityStatus: 'REVIEW_RECOMMENDED' }) as unknown as VerificationReport;

let state: CheckState;
function Harness({ rows, verification = null, unread = null, categories = [category('Groceries'), category('Food')] }: {
  rows: StagedRow[]; verification?: VerificationReport | null; unread?: number | null; categories?: CategoryOption[];
}) {
  const [s, dispatch] = useReducer(checkReducer, null, () =>
    startCheck({ sections: [aSection(rows, {}, { verification })], accounts: [], limit: A_LIMIT }));
  state = s;
  return (
    <>
      <PaymentList state={s} section={0} categories={categories} unreadLines={unread} dispatch={dispatch} />
      <button onClick={() => dispatch({ type: 'latest-month', on: true })}>only the month</button>
      <button onClick={() => dispatch({ type: 'decide', section: 0, index: 0, decision: 'skip' })}>answer the first</button>
    </>
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const many = (n: number) => Array.from({ length: n }, (_, i) => aRow(`Payment ${i + 1}`));
const listed = () => screen.queryAllByTestId(/^payment-/);
const row = (i: number) => within(screen.getByTestId(`payment-${i}`));

describe('PaymentList', () => {
  it('shows ten, then forty more at a time, and goes to the first new one', async () => {
    render(<Harness rows={many(57)} />);
    expect(screen.getByRole('heading', { name: '57 payments read' })).toBeInTheDocument();
    expect(listed()).toHaveLength(10);
    await userEvent.click(button('Show 40 more'));
    expect(listed()).toHaveLength(50);
    expect(screen.getByTestId('payment-10')).toHaveFocus();
    await userEvent.click(button('Show 7 more'));
    expect(listed()).toHaveLength(57);
    expect(screen.queryByRole('button', { name: /more/ })).not.toBeInTheDocument();
  });

  it('offers no filter that has nothing in it', () => {
    render(<Harness rows={many(2)} />);
    expect(screen.queryByRole('group', { name: 'Show' })).not.toBeInTheDocument();
  });

  it('keeps a guess in the list while it is being changed, and stops calling it one', async () => {
    render(<Harness rows={[aRow('Shop', { categorySource: 'default' }), aRow('Tea')]} />);
    expect(row(0).getByText('Check category')).toBeInTheDocument();
    expect(row(1).queryByText('Check category')).not.toBeInTheDocument();
    await userEvent.click(button('Guesses 1'));
    expect(listed()).toHaveLength(1);
    await userEvent.selectOptions(row(0).getByRole('combobox'), 'Food');
    expect(state.sections[0].chosenCategory).toEqual(['Food', 'Groceries']);
    expect(row(0).queryByText('Check category')).not.toBeInTheDocument();
    expect(button('Guesses 0')).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows what was left out', async () => {
    render(<Harness rows={many(3)} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Add Payment 2, ₹100.00' }));
    await userEvent.click(button('Left out 1'));
    expect(listed().map((r) => r.dataset.testid)).toEqual(['payment-1']);
    await userEvent.click(button('All'));
    expect(listed()).toHaveLength(3);
  });

  it('finds the payments a check names, by their place in the whole statement', async () => {
    const chain = { rule: 'BALANCE_CHAIN', outcome: 'WARNING', details: { discrepancies: [{ displayIndex: 12 }] } };
    const twoWays = { rule: 'COLUMN_AMBIGUITY', outcome: 'WARNING', details: { rowIndexBasis: 'ROWS_SHOWN', ambiguities: [{ rowIndex: 3 }, { rowIndex: 99 }, {}] } };
    const rows = many(14).map((r, i) => (i < 2 ? { ...r, date: '2026-10-05' } : r));
    render(<Harness rows={rows} verification={report(chain, twoWays)} />);
    await userEvent.click(button('only the month'));
    expect(screen.getByRole('heading', { name: '12 payments in November' })).toBeInTheDocument();
    await userEvent.click(button('To look at 2'));
    expect(screen.getByTestId('payment-3')).toHaveTextContent('Row 4, 10 Nov');
    expect(screen.getByTestId('payment-3')).toHaveTextContent('Could be read two ways');
    expect(screen.getByTestId('payment-12')).toHaveTextContent('Row 13, 10 Nov');
    expect(screen.getByTestId('payment-12')).toHaveTextContent("Balance didn't match");
  });

  it('names no row when the server does not say where it is', () => {
    render(<Harness rows={many(3)} verification={report({ rule: 'COLUMN_AMBIGUITY', outcome: 'WARNING', details: { ambiguities: [{ rowIndex: 1 }] } })} />);
    expect(screen.queryByRole('button', { name: /To look at/ })).not.toBeInTheDocument();
  });

  it('shows a category the person does not have as a new one', () => {
    render(<Harness rows={[aRow('Kite', { suggestedCategory: 'Hobbies', categorySource: 'file' })]} />);
    expect(row(0).getByRole('option', { name: 'Hobbies (new category)' })).toBeInTheDocument();
    expect(row(0).getByRole('combobox')).toHaveValue('Hobbies');
  });

  it('calls no category new when the list of them could not be loaded', () => {
    render(<Harness categories={[]} rows={[aRow('Tea')]} />);
    expect(row(0).getByRole('option', { name: 'Groceries' })).toBeInTheDocument();
  });

  it('shows money in green and out red, in paise, and the amount abroad', () => {
    render(<Harness rows={[aRow('Pay', { type: 'INCOME', amount: 93500 }), aRow('Hotel', { amount: 1053.4, international: true, foreignCurrency: 'USD', foreignAmount: 12.5 })]} />);
    expect(row(0).getByText('₹93,500.00')).toHaveClass('text-success');
    expect(row(1).getByText('₹1,053.40')).toHaveClass('text-danger');
    expect(row(1).getByText('USD 12.50')).toBeInTheDocument();
    expect(screen.getByTestId('payment-1')).toHaveTextContent('International');
  });

  it('does not let an unanswered question be ticked, and an answered one keeps tick and answer together', async () => {
    render(<Harness rows={[aDuplicate('Rent')]} />);
    const tick = screen.getByRole('checkbox', { name: 'Add Rent, ₹100.00' });
    expect(tick).toBeDisabled();
    expect(tick).not.toBeChecked();
    expect(tick).toHaveAccessibleDescription('Answer the question above');
    expect(screen.queryByRole('button', { name: /Left out/ })).not.toBeInTheDocument();
    await userEvent.click(button('answer the first'));
    expect(button('Left out 1')).toBeInTheDocument();
    await userEvent.click(tick);
    expect(state.sections[0].review).toEqual({ included: [true], decisions: ['import'] });
    await userEvent.click(tick);
    expect(state.sections[0].review).toEqual({ included: [false], decisions: ['skip'] });
  });

  it.each([
    [3, "3 lines weren't read as payments. They may be notes or a balance on the statement."],
    [1, "1 line wasn't read as a payment. It may be a note or a balance on the statement."],
  ])('says %i lines were not read', (unread, words) => {
    render(<Harness rows={many(1)} unread={unread} />);
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it.each([null, 0])('says nothing about unread lines for %s', (unread) => {
    render(<Harness rows={many(1)} unread={unread} />);
    expect(screen.queryByText(/read as/)).not.toBeInTheDocument();
  });
});
