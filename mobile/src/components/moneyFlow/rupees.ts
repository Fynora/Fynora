import { fmtCurrency } from '../../lib/format';

/** Whole rupees, with a minus when there is one to show: thirty paise overdrawn is ₹0, not -₹0. */
export const rupees = (amount: number) => fmtCurrency(Math.round(amount));
