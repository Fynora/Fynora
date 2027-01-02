import { transactionsApi } from '../api/endpoints';

/** The system category an ATM withdrawal goes under. */
const CASH_CATEGORY = 'Cash Withdrawal';

export const GOT_CASH = 'I got cash for this';
/** Said beside the choice: it must not be taken for paying someone back. */
export const GOT_CASH_HINT = '"I got cash for this" is for the same amount in notes, not for paying back a bill or loan.';

/**
 * A payment to a person who handed over the same amount in notes is an ATM withdrawal in all but
 * name, so it is filed as one. Nobody owes anybody: no loan answer is saved. For this payment only,
 * as one swap says nothing about the person's other payments.
 */
export const fileAsCash = (txnId: string) => transactionsApi.updateCategory(txnId, CASH_CATEGORY, 'ONLY_THIS');

export const isFiledAsCash = (categoryName: string | null | undefined) => categoryName === CASH_CATEGORY;
