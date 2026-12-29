import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aRow, aSection } from '../../test/importData';
import type { DetectedAccountInfo, VerificationReport } from '../../types';
import { AmountsPart } from './AmountsPart';
import { initialSectionState } from './importSection';

const report = (status: string, ...findings: [string, string, unknown?][]) => ({
  findings: findings.map(([rule, outcome, details = {}]) => ({ rule, outcome, details })),
  headerReconstructionUncertain: false, textSource: 'NATIVE', reliabilityStatus: status,
}) as unknown as VerificationReport;
const rows = [aRow('Tea', { amount: 0.1 }), aRow('Milk', { amount: 0.2 }), aRow('Pay', { type: 'INCOME', amount: 50 })];
const draw = (verification: VerificationReport | null, detected: Partial<DetectedAccountInfo> = {}) =>
  render(<AmountsPart section={initialSectionState(aSection(rows, detected, { verification }), [])} />);
const figures = () => Array.from(document.querySelectorAll('dl > div')).map((d) => d.textContent);
const checks = () => screen.getByText('What we checked').closest('details')!;

describe('AmountsPart', () => {
  it('shows the whole statement in four figures', () => {
    draw(report('CLEAN', ['STATEMENT_TOTALS', 'VERIFIED']));
    expect(figures()).toEqual(['Balance on 1 November₹1,000.00', 'Money in+ ₹50.00', 'Money out− ₹0.30', 'Balance on 30 November₹900.00']);
    expect(screen.getByText('The whole statement adds up to the balance printed on it.')).toHaveClass('text-success');
    expect(checks()).not.toHaveAttribute('open');
  });

  it('leaves out what the statement does not print', () => {
    draw(null, { openingBalance: null, closingBalance: null });
    expect(figures()).toEqual(['Money in+ ₹50.00', 'Money out− ₹0.30']);
    expect(screen.getByText("These amounts weren't checked against the statement.")).toBeInTheDocument();
    expect(screen.queryByText('What we checked')).not.toBeInTheDocument();
  });

  it('shows a card as spent, paid back, total due and pay by', () => {
    draw(null, { suggestedAccountType: 'CREDIT_CARD', totalAmountDue: 4120.3, paymentDueDate: '2026-12-18' });
    expect(figures()).toEqual(['Spent₹0.30', 'Paid back₹50.00', 'Total due₹4,120.30', 'Pay by18 December']);
  });

  it('says when a card is owed money', () => {
    draw(null, { suggestedAccountType: 'CREDIT_CARD', totalAmountDue: -100 });
    expect(figures()).toContain('Total due₹100.00 in credit');
  });

  it('opens the checks when something needs a look, and says what was expected', () => {
    draw(report('NEEDS_ATTENTION', ['STATEMENT_TOTALS', 'FAILED', { expectedClosingBalance: 900, closingBalance: 950 }]));
    expect(screen.getByRole('note')).toHaveTextContent('The payments we read come to a closing balance of ₹900.00. The statement prints ₹950.00.');
    expect(checks()).toHaveAttribute('open');
    expect(screen.getByRole('button', { name: 'Look at this first' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens the checks for damaged pages', () => {
    draw(report('REVIEW_RECOMMENDED', ['STATEMENT_TOTALS', 'VERIFIED'], ['CONTENT_INTEGRITY', 'WARNING', { damagedPages: [2] }]));
    expect(checks()).toHaveAttribute('open');
    expect(screen.getByText(/Affected: page 2/)).toBeInTheDocument();
  });

  it('is never green when nothing could be checked', () => {
    draw(report('CLEAN', ['ROW_ACCOUNTING', 'VERIFIED']));
    expect(screen.getByText("This statement doesn't print enough to check the amounts.")).toHaveClass('text-muted');
  });

  it('opens and closes on a phone', async () => {
    draw(report('REVIEW_RECOMMENDED', ['STATEMENT_TOTALS', 'VERIFIED'], ['ROW_ACCOUNTING', 'WARNING']));
    const toggle = screen.getByRole('button', { name: 'Amounts add up, 1 note' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});
