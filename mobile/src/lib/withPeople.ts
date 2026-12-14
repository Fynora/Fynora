/**
 * "With people" in Reports (people spec Part 14): what each line is called. Web and phone use the same
 * words (frontend/src/lib/withPeople.ts).
 */
const LABELS: Record<string, string> = {
  LENT: 'Lent',
  REPAID: 'You paid back',
  SHARE_OF_BILL: "Others' shares of your bills",
  SPLIT_SETTLED: 'Split parts settled',
  SPLIT_OWED: 'Split parts still owed',
  OFFICE_PART: "Office's part of your bills",
  PAID_BACK: 'Paid back to you',
  PART_PAID: 'For their split parts',
  SHARE_RECEIVED: 'Shares of your bills',
  OFFICE_PAID: 'Office paid you back',
  BORROWED: 'Borrowed',
  NOT_ANSWERED: 'Not answered yet',
  LET_GO: 'Let go (counted in your spending)',
  CASH: 'Settled in cash (not bank money)',
  FRIEND_BILL: 'Bills friends paid',
};

/** The line's name; a kind this app does not know yet reads "Other". */
export function peopleLineLabel(kind: string): string {
  return LABELS[kind] ?? 'Other';
}

/** For a cash item: who paid whom, in words. */
export function cashDirection(fromUser: boolean | null): string {
  return fromUser ? 'You paid them' : 'They paid you';
}
