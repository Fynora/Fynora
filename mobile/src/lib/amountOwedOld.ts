// The cards-only rules, for the screens that do not yet know bank accounts and wallets can be unknown too.
// Use isBalanceUnknown and leftOutNote from ./amountOwed in anything new; this file goes once those screens do.

/** A card whose balance was summed from zero (the server's AmountOwedRule): show no figure for it. */
export function isAmountOwedUnknown(account: { accountType: string; amountOwedKnown?: boolean }): boolean {
  return account.accountType === 'CREDIT_CARD' && account.amountOwedKnown === false;
}

/** Said under a total that leaves such cards out; null when it leaves none out. */
export function unknownCardsNote(count: number | null | undefined): string | null {
  if (!count || count <= 0) return null;
  return `Leaves out ${count} card${count === 1 ? '' : 's'} whose amount owed isn't known.`;
}
