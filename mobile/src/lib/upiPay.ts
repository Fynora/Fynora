import { create } from 'qrcode';

/**
 * The UPI request Ask hands over, as a QR card or a link. Amounts are whole paise here, so the
 * request carries exactly the figure on the card. The same functions, with the same tests, are in
 * frontend/src/lib/upiPay.ts.
 *
 * Only pa, pn, am and cu: a person asking a friend has no merchant code, reference or signature,
 * and inventing one would make a payment app distrust the request.
 */

/** Google Pay's help says a QR scanned from the photo gallery pays at most ₹2,000. */
export const GALLERY_LIMIT_PAISE = 200000;

/** NPCI's UPI FAQ: a normal UPI payment is at most ₹1 lakh (banks may allow less). A request for
 *  more is one no UPI app can pay, so Ask never puts more than this in a QR. */
export const UPI_PAYMENT_LIMIT_PAISE = 10000000;

/** What "full" asks for: all that is owed, or ₹1,00,000 when more is owed. */
export function fullAskPaise(owedPaise: number): number {
  return Math.min(owedPaise, UPI_PAYMENT_LIMIT_PAISE);
}

/** "₹1,23,456.78": Indian grouping, always with paise, as the card shows it. */
export function paiseLabel(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The name the request and the card give the payee: the user's own, else their UPI id's handle. */
export function payeeOf(upiId: string, name: string | null): string {
  return name?.trim() || upiId.split('@')[0];
}

/** What one card shows. `url` is the UPI request the QR carries; the rest is printed around it, so
 *  the image still says what it is for once it is saved or forwarded without any message. */
export interface CardContent {
  amountPaise: number | null;
  payeeName: string;
  upiId: string;
  url: string;
  created: Date;
}

/** The request, paid to the user's own UPI id. NPCI's linking specification makes the payee's
 *  name (pn) mandatory: the user's own name, or the handle of their UPI id when there is none. */
export function upiPayUrl(a: { upiId: string; payeeName: string | null; amountPaise: number | null }): string {
  const payee = payeeOf(a.upiId, a.payeeName);
  const amount = a.amountPaise == null ? '' : `&am=${(a.amountPaise / 100).toFixed(2)}`;
  return `upi://pay?pa=${encodeURIComponent(a.upiId)}&pn=${encodeURIComponent(payee)}${amount}&cu=INR`;
}

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** A typed amount, in paise: rupees, optionally paise, commas allowed; above zero, no more than
 *  what is owed, and no more than one UPI payment can be. Read from the text, never through a
 *  float, so 125.75 is 12575 exactly. */
export function parseAmount(text: string, maxPaise: number): { paise: number } | { error: string } {
  const plain = text.trim().replace(/,/g, '');
  if (!AMOUNT.test(plain)) return { error: 'Enter an amount, such as 500.' };
  const [rupees, fraction = ''] = plain.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  if (paise <= 0) return { error: 'Enter an amount, such as 500.' };
  if (paise > maxPaise) return { error: `That is more than ${paiseLabel(maxPaise)} owed.` };
  if (paise > UPI_PAYMENT_LIMIT_PAISE) {
    return { error: `Each request here can be for up to ${paiseLabel(UPI_PAYMENT_LIMIT_PAISE)}. Ask for the rest once this is paid.` };
  }
  return { paise };
}

/** Whether to say that saved images may not pay this much: above the gallery limit, or when the
 *  friend chooses the amount and might type more. */
export function showsGalleryNotice(amountPaise: number | null): boolean {
  return amountPaise == null || amountPaise > GALLERY_LIMIT_PAISE;
}

/** The text "Copy reminder" copies, sent beside the card: it names the UPI id, so a friend whose app
 *  refuses the image can still pay. */
export function reminderText(a: { upiId: string; amountPaise: number | null }): string {
  const what = a.amountPaise == null
    ? 'Hi, a reminder about the money still open between us.'
    : `Hi, a reminder that ${paiseLabel(a.amountPaise)} is still open between us.`;
  return `${what} You can pay with the QR I've sent, or to ${a.upiId}.`;
}

/** The QR's dark and light modules, row by row, at error correction M: the level that keeps the
 *  modules large enough to survive a chat app's image compression. */
export function qrModules(url: string): boolean[][] {
  const m = create(url, { errorCorrectionLevel: 'M' }).modules;
  return Array.from({ length: m.size }, (_, r) => Array.from({ length: m.size }, (_, c) => Boolean(m.get(r, c))));
}
