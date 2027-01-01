import { transactionsApi } from '../api/endpoints';
import type { Transaction } from '../types';

/** One payment as it is now, read from its day: there is no call for one by itself. Null when it is not there,
 *  deleted or moved to another day. */
export async function readPayment(id: string, date: string): Promise<Transaction | null> {
  let after: string | undefined;
  for (;;) {
    const page = await transactionsApi.search({ dateFrom: date, dateTo: date, page: 0, size: 100, sortField: 'date', sortDir: 'desc', after });
    const found = page.content.find((t) => t.id === id);
    if (found) return found;
    if (page.content.length === 0 || page.totalElements <= page.content.length) return null;
    after = page.content[page.content.length - 1].id;
  }
}
