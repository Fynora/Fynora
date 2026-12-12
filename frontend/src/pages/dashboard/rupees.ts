/** Whole rupees, as the server sends them to be shown. A sign is for the words around the amount to carry. */
export const rupees = (n: number) => `₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
