import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StagedRowCard } from './StagedRowCard';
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

const flagged = (over: Partial<StagedRow> = {}) =>
  row({ likelyDuplicate: true, duplicateMatch: match(), ...over });

function renderCard(props: Partial<React.ComponentProps<typeof StagedRowCard>> = {}) {
  const onDecide = jest.fn();
  const onApplyToSimilar = jest.fn();
  render(
    <StagedRowCard
      row={flagged()}
      included={false}
      category="Transport"
      onToggleIncluded={jest.fn()}
      onPressCategory={jest.fn()}
      decision="unresolved"
      onDecide={onDecide}
      similarUnresolved={0}
      onApplyToSimilar={onApplyToSimilar}
      {...props}
    />
  );
  return { onDecide, onApplyToSimilar };
}

// React Native's test window has fontScale 2, which is the large-text layout; these are about the
// ordinary one unless a test says otherwise.
const testWindow = Dimensions.get('window');
beforeEach(() => Dimensions.set({ window: { ...testWindow, fontScale: 1 } }));
afterAll(() => Dimensions.set({ window: testWindow }));

describe('StagedRowCard — duplicate review', () => {
  /** The lowest opacity between the element and the root: what it is actually drawn at. */
  function drawnOpacity(el: ReturnType<typeof screen.getByText>) {
    let lowest = 1;
    for (let at: typeof el | null = el; at; at = at.parent) {
      lowest = Math.min(lowest, Number(StyleSheet.flatten(at.props.style)?.opacity ?? 1));
    }
    return lowest;
  }

  it('shows a row that still needs an answer at full strength, not as switched off', () => {
    renderCard();

    expect(drawnOpacity(screen.getByText('Possible duplicate'))).toBe(1);
    expect(drawnOpacity(screen.getByText('Import anyway'))).toBe(1);
    expect(drawnOpacity(screen.getByText('Skip this transaction'))).toBe(1);
  });

  it('fades a row once it is left out, but not the action it still offers', () => {
    renderCard({ decision: 'skip', similarUnresolved: 2 });

    expect(drawnOpacity(screen.getByText('METRO FARE'))).toBeLessThan(1);
    expect(drawnOpacity(screen.getByText('Apply to 2 matching transactions'))).toBe(1);
  });

  it('puts the answers one under the other, and cuts no name, at large text', () => {
    const before = Dimensions.get('window');
    Dimensions.set({ window: { ...before, fontScale: 2 } });
    try {
      renderCard();
      for (const name of screen.getAllByText('METRO FARE')) expect(name.props.numberOfLines).toBeUndefined();
      const buttons = screen.getByRole('button', { name: /^Skip this transaction/ }).parent;
      let row = buttons;
      while (row && !StyleSheet.flatten(row.props.style)?.flexDirection) row = row.parent;
      expect(StyleSheet.flatten(row?.props.style).flexDirection).toBe('column');
    } finally {
      Dimensions.set({ window: before });
    }
  });

  it('writes dates in words', () => {
    renderCard();

    expect(screen.getAllByText('10 Jul 2026')).toHaveLength(2);
    expect(screen.queryByText('2026-07-10')).toBeNull();
  });

  it('puts the question and its evidence in front of the user', () => {
    renderCard();

    // Exact, not a regex: the reason sentence below also ends "...a transaction you already have."
    expect(screen.getByText('Matches a transaction you already have')).toBeTruthy();
    // The evidence, not just the claim: what it is being compared against.
    expect(screen.getByText(match().reason)).toBeTruthy();
    // Twice on purpose: the staged row and the transaction it is being compared against. Seeing
    // both at once is the comparison -- one of them alone is just an assertion the user must trust.
    expect(screen.getAllByText('METRO FARE')).toHaveLength(2);
    expect(screen.getByLabelText(/import anyway/i)).toBeTruthy();
    expect(screen.getByLabelText(/skip this transaction/i)).toBeTruthy();
  });

  it('reports the answer the user gave', () => {
    const { onDecide } = renderCard();
    fireEvent.press(screen.getByLabelText(/import anyway/i));
    expect(onDecide).toHaveBeenCalledWith('import');
  });

  it('reports a skip as a skip', () => {
    const { onDecide } = renderCard();
    fireEvent.press(screen.getByLabelText(/skip this transaction/i));
    expect(onDecide).toHaveBeenCalledWith('skip');
  });

  /** Once answered, the badge carries the outcome. Re-asking would suggest the answer had not
   *  registered. */
  it('stops asking once the row has an answer', () => {
    renderCard({ decision: 'import', included: true });
    expect(screen.queryByLabelText(/import anyway/i)).toBeNull();
    expect(screen.getByText(/duplicate — importing/i)).toBeTruthy();
  });

  it('asks nothing about a row the engine never questioned', () => {
    renderCard({ row: row(), decision: 'import', included: true });
    expect(screen.queryByText(/a transaction you already have/i)).toBeNull();
    expect(screen.queryByLabelText(/import anyway/i)).toBeNull();
  });

  /**
   * A row flagged with no evidence must not render a review it cannot support. The backend derives
   * one from the other so this does not happen today; the card must not start showing an empty
   * comparison if it ever does.
   */
  it('shows no review block for a flagged row carrying no match', () => {
    renderCard({ row: row({ likelyDuplicate: true, duplicateMatch: null }) });
    expect(screen.queryByText(/a transaction you already have/i)).toBeNull();
    expect(screen.queryByLabelText(/import anyway/i)).toBeNull();
  });

  describe('apply to similar', () => {
    it('is not offered while this row is itself unanswered', () => {
      renderCard({ similarUnresolved: 3 });
      expect(screen.queryByText(/apply to 3 matching transactions/i)).toBeNull();
    });

    it('is offered once this row has an answer to apply', () => {
      renderCard({ decision: 'skip', similarUnresolved: 3 });
      expect(screen.getByText(/apply to 3 matching transactions/i)).toBeTruthy();
    });

    it('is not offered when nothing identical is still outstanding', () => {
      renderCard({ decision: 'skip', similarUnresolved: 0 });
      expect(screen.queryByText(/apply to/i)).toBeNull();
    });

    it('reads as singular for one row', () => {
      renderCard({ decision: 'import', similarUnresolved: 1 });
      expect(screen.getByText('Apply to 1 matching transaction')).toBeTruthy();
    });
  });
});

/**
 * Track C/C3: isUnconfirmedGuess already surfaces the LOW-confidence sources ("Needs review").
 * This is the other half -- naming the source for the ones with real evidence behind them, so a
 * confident suggestion doesn't read as indistinguishable from a lucky keyword match.
 */
describe('StagedRowCard — confident-source provenance (Track C/C3)', () => {
  it.each([
    ['learned', 'Learned from you'],
    ['user_rule', 'Your rule'],
    ['global_rule', 'Community rule'],
    ['file', 'From your statement'],
  ])('labels a %s row as "%s"', (categorySource, label) => {
    renderCard({ row: row({ categorySource: categorySource as StagedRow['categorySource'] }) });
    expect(screen.getByText(label)).toBeTruthy();
  });

  // The common, unremarkable path -- badging every row here would be exactly the noise "Needs a
  // look" exists to stand out from.
  it('shows no provenance badge for a plain keyword-table match', () => {
    renderCard({ row: row({ categorySource: 'rule' }) });
    expect(screen.queryByText('Learned from you')).toBeNull();
    expect(screen.queryByText('Your rule')).toBeNull();
    expect(screen.queryByText('Community rule')).toBeNull();
    expect(screen.queryByText('From your statement')).toBeNull();
  });

  // Mutually exclusive by construction (categorySource is one value) -- pinned explicitly so a
  // future categorySource added to both functions can't silently render both badges on one row.
  it.each(['default', 'structural_p2p'] as const)(
    'shows "Needs review" rather than a provenance badge for %s',
    (categorySource) => {
      renderCard({ row: row({ categorySource }) });
      expect(screen.getByText('Needs review')).toBeTruthy();
      expect(screen.queryByText('Learned from you')).toBeNull();
      expect(screen.queryByText('Your rule')).toBeNull();
      expect(screen.queryByText('Community rule')).toBeNull();
      expect(screen.queryByText('From your statement')).toBeNull();
    }
  );
});

/**
 * The verification panel says "that row is marked in the list below". These are the marks, and the
 * one behaviour that goes with them: a description flagged as too long is the thing to read, so it
 * is not cut to two lines.
 */
describe('StagedRowCard — rows the verification panel points at', () => {
  const plain = { row: row(), decision: 'import' as const, included: true };

  it('carries no mark when the panel points at no row', () => {
    renderCard(plain);

    expect(screen.queryByText("Balance didn't match")).toBeNull();
    expect(screen.queryByText('Check description')).toBeNull();
    expect(screen.getByText('METRO FARE').props.numberOfLines).toBe(2);
  });

  it('marks a row whose balance did not match', () => {
    renderCard({ ...plain, balanceFlagged: true });

    expect(screen.getByText("Balance didn't match")).toBeTruthy();
    expect(screen.queryByText('Check description')).toBeNull();
    // Only a flagged description is shown in full.
    expect(screen.getByText('METRO FARE').props.numberOfLines).toBe(2);
  });

  it('marks a row whose description needs reading, and shows all of it', () => {
    const long = 'METRO FARE This sentence was never part of the narration. It stands in for a page footer.';
    renderCard({ ...plain, row: row({ description: long }), descriptionFlagged: true });

    expect(screen.getByText('Check description')).toBeTruthy();
    expect(screen.queryByText("Balance didn't match")).toBeNull();
    expect(screen.getByText(long).props.numberOfLines).toBeUndefined();
  });

  // Spec 2026-11-09: a neutral mark for a row whose balance disagreed only through same-day order.
  it('marks a same-day order row neutrally, never as a balance that did not match', () => {
    renderCard({ ...plain, sameDayOrderFlagged: true });

    expect(screen.getByText('Same-day order')).toBeTruthy();
    expect(screen.queryByText("Balance didn't match")).toBeNull();
  });

  it('carries both marks, beside a duplicate question', () => {
    renderCard({ balanceFlagged: true, descriptionFlagged: true });

    expect(screen.getByText("Balance didn't match")).toBeTruthy();
    expect(screen.getByText('Check description')).toBeTruthy();
    expect(screen.getByText('Possible duplicate')).toBeTruthy();
  });
});

describe('StagedRowCard — international rows', () => {
  it('marks an international row and shows the foreign amount under the rupee amount', () => {
    renderCard({
      row: row({ description: 'SAMPLE CLOUD HOST', amount: 1050, international: true, foreignCurrency: 'USD', foreignAmount: 12.5 }),
      decision: 'import',
      included: true,
    });

    expect(screen.getByText('International')).toBeTruthy();
    expect(screen.getByText('USD 12.50')).toBeTruthy();
  });

  it('marks an international GST/markup row that printed no foreign amount', () => {
    renderCard({ row: row({ international: true }), decision: 'import', included: true });

    expect(screen.getByText('International')).toBeTruthy();
    expect(screen.queryByText(/^[A-Z]{3} \d/)).toBeNull();
  });

  it('shows neither for a domestic row', () => {
    renderCard({ row: row(), decision: 'import', included: true });

    expect(screen.queryByText('International')).toBeNull();
    expect(screen.queryByText(/^[A-Z]{3} \d/)).toBeNull();
  });
});
