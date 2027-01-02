import type { Transaction } from '../types';
import { mayHaveGoneThrough } from './accountForm';
import { readPayment } from './readPayment';

/** The payment after a save. When no reply came the save may have been made all the same, so the payment is read,
 *  by the day it has then, and given when it is as it was to be. Otherwise the failure stands. */
export async function sentOrFound(request: Promise<Transaction>, id: string, date: string, asWanted: (now: Transaction) => boolean): Promise<Transaction> {
  try {
    return await request;
  } catch (e) {
    const now = mayHaveGoneThrough(e) ? await readPayment(id, date).catch(() => null) : null;
    if (now && asWanted(now)) return now;
    throw e;
  }
}
