import type { PeopleLine, ReportData } from '../../api/endpoints';
import { comparisonGateNote, comparisonMonthName } from '../../lib/reportComparison';
import { methodBreakdown } from './methodBreakdown';
import { peopleLineLabel } from '../../lib/withPeople';
import { monthLabelLong } from './reportFormat';

/** One decimal, so 12.34 reads as 12.3 and a whole number stays whole. */
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** Why the savings rate is not in the file, in the words the report itself uses. Null when it is. */
function withheldRate(report: ReportData): string | null {
  if (report.savingsRatePct != null) {
    return (report.moneyFlow?.shown.uncounted ?? 0) > 0
      ? 'Not shown: some of the money received is not counted as income yet' : null;
  }
  switch (report.savingsRateGateReason) {
    case 'NO_INCOME': return 'Not shown: no income was counted this month';
    case 'UNRESOLVED_EXCEEDS_INCOME': return 'Not shown: money received has not been sorted into income yet';
    default: return null;
  }
}

/**
 * The month as CSV rows: the totals and what qualifies them, then the categories, the biggest spends
 * and the spend per day. A file has no screen around it to explain a figure, so every caveat the
 * report shows on screen is a row here too: a month only partly in the data, money received that is
 * not counted as income yet, a savings rate the server withheld, a comparison it did not trust. A
 * section the report has no data for (an older server, a month with nothing spent) is left out whole
 * rather than written as an empty header.
 */
export function reportCsvRows(report: ReportData): (string | number)[][] {
  const rows: (string | number)[][] = [
    ['Month', report.month],
    ['Income', report.income],
    ['Expense', report.expense],
    ['Net', report.income - report.expense],
  ];

  const why = withheldRate(report);
  if (why) rows.push(['Savings rate', why]);
  else if (report.savingsRatePct != null) rows.push(['Savings rate (%)', oneDecimal(report.savingsRatePct)]);

  const cmp = report.comparison;
  if (cmp) {
    const prior = comparisonMonthName(cmp.previousMonth, report.month);
    if (cmp.reliable) {
      // "change", because the figure is how far it moved, not the earlier month's income or net.
      if (cmp.incomeDeltaPct != null) rows.push([`Income change vs ${prior} (%)`, oneDecimal(cmp.incomeDeltaPct)]);
      if (cmp.expenseDeltaPct != null) rows.push([`Expense change vs ${prior} (%)`, oneDecimal(cmp.expenseDeltaPct)]);
      if (cmp.netDelta != null) rows.push([`Net change vs ${prior}`, cmp.netDelta]);
    }
    const note = comparisonGateNote(cmp, monthLabelLong(report.month).split(' ')[0], prior);
    if (note) rows.push(['Comparison', note]);
  }

  if ((report.unresolvedInflow ?? 0) > 0) {
    rows.push(['Received, not counted as income yet', report.unresolvedInflow!]);
  }
  if (report.complete === false) {
    rows.push(['Note', "Part of this month isn't in yet, so these figures may change."]);
  }

  rows.push([], ['Category', 'Amount'], ...report.categories.map((c): (string | number)[] => [c.category, c.amount]));

  // Only when the card would be drawn: a file that lists "Not identified" as nearly everything says
  // little, and the screen leaves it out for the same reason.
  const methods = methodBreakdown(report.paymentMethods);
  if (methods) {
    rows.push([], ['Spending by payment method'], ['Method', 'Amount'],
      ...methods.named.map((r): (string | number)[] => [r.label, r.amount]),
      ...(methods.unidentified ? [[methods.unidentified.label, methods.unidentified.amount] as (string | number)[]] : []));
  }

  if (report.biggestSpends && report.biggestSpends.length > 0) {
    rows.push([], ['Biggest spends'], ['Date', 'Description', 'Category', 'Amount'],
      ...report.biggestSpends.map((s): (string | number)[] => [s.date, s.label, s.category, s.amount]));
  }
  // People Part 14: each line of "With people" with its group, then the payments behind it.
  const wp = report.withPeople;
  if (wp) {
    const groups: [string, PeopleLine[]][] = [
      ['Not your spending', wp.notSpending],
      ['Came back from people', wp.cameBack],
      ['Also', [wp.letGo, wp.settledInCash].filter((l): l is PeopleLine => l != null)],
      // Part 16 PR 3: spending this month with no bank payment behind it.
      ['Your part of bills friends paid', wp.friendBills ? [wp.friendBills] : []],
    ];
    rows.push([], ['With people'], ['Group', 'Line', 'Date', 'Payment', 'Amount']);
    for (const [group, lines] of groups) {
      for (const l of lines) {
        rows.push([group, peopleLineLabel(l.kind), '', '', l.amount],
          ...l.items.map((i): (string | number)[] => [group, peopleLineLabel(l.kind), i.date, i.label, i.amount]));
      }
    }
  }
  if (report.dailySpend && report.dailySpend.length > 0) {
    rows.push([], ['Spend by day'], ['Date', 'Amount'],
      ...report.dailySpend.map((d): (string | number)[] => [d.date, d.amount]));
  }
  return rows;
}
