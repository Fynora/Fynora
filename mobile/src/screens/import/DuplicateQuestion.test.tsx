import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AnsweredDuplicate, DuplicateQuestion } from './DuplicateQuestion';
import type { DuplicateMatch, StagedRow } from '../../types';

/**
 * The review half of "no path silently unticks a row", asserted against what the user actually sees.
 *
 * `lib/importReview.test.ts` proves the state can never untick without asking. This proves the
 * question reaches the screen — because a flagged row that is excluded in state and silent in the
 * UI is exactly the old behaviour wearing new types.
 */

const match = (over: Partial<DuplicateMatch> = {}): DuplicateMatch => ({
  existingTransactionId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  existingAccountId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  existingDate: '2026-07-10',
  existingDescription: 'METRO FARE',
  existingAmount: 45,
  existingType: 'EXPENSE',
  existingImportedAt: '2026-07-11T09:00:00Z',
  matchCount: 1,
  confidence: 'EXACT',
  reason: 'Same date and amount, and a matching description, as a transaction you already have.',
  ...over,
});

const row = (over: Partial<StagedRow> = {}): StagedRow => ({
  date: '2026-07-10',
  description: 'METRO FARE',
  amount: 45,
  type: 'EXPENSE',
  suggestedCategory: 'Transport',
  categorySource: 'rule',
  ruleId: null,
  likelyDuplicate: false,
  referenceNumber: null,
  balanceAfter: null,
  duplicateMatch: null,
  rowPosition: null,
  categoryConfidence: null,
  international: false,
  foreignCurrency: null,
  foreignAmount: null,
  ...over,
});

const testWindow = Dimensions.get('window');
beforeEach(() => Dimensions.set({ window: { ...testWindow, fontScale: 1 } }));
afterAll(() => Dimensions.set({ window: testWindow }));

function ask(over: { row?: Partial<StagedRow>; match?: Partial<DuplicateMatch>; accountName?: string | null; flagged?: boolean } = {}) {
  const onDecide = jest.fn();
  render(
    <DuplicateQuestion
      row={row(over.row)} match={match(over.match)} accountName={over.accountName ?? null}
      balanceFlagged={over.flagged ?? false} descriptionFlagged={over.flagged ?? false} onDecide={onDecide}
    />,
  );
  return onDecide;
}

describe('DuplicateQuestion', () => {
  it('shows both payments, where the other one is, and the question', () => {
    ask({ row: { description: 'SAMPLE METRO' }, accountName: 'Sample Savings' });

    expect(screen.getByText('Is this the same payment?')).toBeTruthy();
    expect(screen.getByText('In this statement')).toBeTruthy();
    expect(screen.getByText('SAMPLE METRO')).toBeTruthy();
    expect(screen.getByText('10 Jul 2026')).toBeTruthy();
    expect(screen.getByText('Already in Fynora')).toBeTruthy();
    expect(screen.getByText('METRO FARE')).toBeTruthy();
    expect(screen.getByText('10 Jul 2026, Sample Savings')).toBeTruthy();
  });

  it('says how many it matches when there is more than one', () => {
    ask({ match: { matchCount: 3 } });
    expect(screen.getByText('Already in Fynora (3 matches)')).toBeTruthy();
  });

  it('says why only when the two are not plainly alike', () => {
    ask();
    expect(screen.queryByText(match().reason)).toBeNull();
    screen.unmount();
    ask({ match: { confidence: 'BALANCE', reason: 'Same amount and closing balance.' } });
    expect(screen.getByText('Same amount and closing balance.')).toBeTruthy();
  });

  it('carries what the statement checks marked on the row', () => {
    ask({ flagged: true });
    expect(screen.getByText("Balance didn't match")).toBeTruthy();
    expect(screen.getByText('Check description')).toBeTruthy();
  });

  it('reports each answer, naming the payment to a screen reader', () => {
    const onDecide = ask();
    fireEvent.press(screen.getByLabelText('Same, skip it: METRO FARE'));
    fireEvent.press(screen.getByLabelText('Different, import: METRO FARE'));
    expect(onDecide.mock.calls).toEqual([['skip'], ['import']]);
  });

  it('puts the answers one under the other at large text', () => {
    Dimensions.set({ window: { ...testWindow, fontScale: 2 } });
    ask();
    let at = screen.getByLabelText(/^Same, skip it/).parent;
    while (at && !StyleSheet.flatten(at.props.style)?.flexDirection) at = at.parent;
    expect(StyleSheet.flatten(at?.props.style).flexDirection).toBe('column');
  });
});

describe('AnsweredDuplicate', () => {
  function answered(over: Partial<React.ComponentProps<typeof AnsweredDuplicate>> = {}) {
    const props = {
      row: row(), included: false, category: 'Transport', similarUnresolved: 0,
      onUndo: jest.fn(), onPressCategory: jest.fn(), onApplyToSimilar: jest.fn(), ...over,
    };
    render(<AnsweredDuplicate {...props} />);
    return props;
  }

  it('is one line with a way back', () => {
    const { onUndo } = answered();
    expect(screen.getByText('METRO FARE: skipped')).toBeTruthy();
    expect(screen.queryByText(/^Category/)).toBeNull();
    fireEvent.press(screen.getByLabelText('Undo: METRO FARE'));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('keeps the category in reach when it will be imported', () => {
    const { onPressCategory } = answered({ included: true });
    expect(screen.getByText('METRO FARE: will be imported')).toBeTruthy();
    fireEvent.press(screen.getByText('Category: Transport'));
    expect(onPressCategory).toHaveBeenCalledTimes(1);
  });

  it('offers the same answer to others like it, only while there are some', () => {
    const { onApplyToSimilar } = answered({ similarUnresolved: 1 });
    fireEvent.press(screen.getByText('Apply to 1 matching transaction'));
    expect(onApplyToSimilar).toHaveBeenCalledTimes(1);
    screen.unmount();
    answered();
    expect(screen.queryByText(/^Apply to/)).toBeNull();
  });
});
