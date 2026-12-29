/** Whole rupees, as the server sends them to be shown. A sign is for the words around the amount to carry. */
export const rupees = (n: number) => `₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;

/** The same, for a balance: one below zero keeps its sign. */
export const signedRupees = (n: number) => `${Math.round(n) < 0 ? '-' : ''}${rupees(n)}`;

/** To the paisa, always with its two decimals and its sign: a figure to check against a bank's own. */
export const exactPaise = (n: number) => `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
