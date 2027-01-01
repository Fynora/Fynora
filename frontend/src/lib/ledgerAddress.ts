import { parseLedgerUrlFilters } from './ledgerUrlFilters';
import { datesOf, periodOf, type LedgerView } from './ledgerView';

export { monthsBetween } from './calendar';
export * from './ledgerView';

/**
 * What the Transactions page shows, read from its address and written back to it. The address is the
 * only copy: the page keeps none of this in its own state, so Back, a reload and a link all agree.
 */

const STATUSES: ReadonlySet<string> = new Set(['OK', 'TRANSFER', 'INVESTMENT_TRANSFER', 'REFUND', 'REVERSAL', 'DUPLICATE', 'SUPERSEDED']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Rupees with at most two decimals; no sign and no exponent. */
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

function amount(text: string | null): number | undefined {
  return text !== null && AMOUNT.test(text) ? Number(text) : undefined;
}

export function readView(params: URLSearchParams): LedgerView {
  const known = parseLedgerUrlFilters(params);
  const view: LedgerView = { period: periodOf(known.dateFrom, known.dateTo), sortOpen: params.get('sort') === '1' };
  const q = params.get('q')?.trim();
  if (q) view.q = q;
  if (known.categoryId) view.categoryId = known.categoryId;
  if (known.categoryName) view.categoryName = known.categoryName;
  if (known.payeeOf) view.payeeOf = known.payeeOf;
  if (known.personOf) view.personOf = known.personOf;
  const account = params.get('account')?.trim();
  if (account && UUID.test(account)) view.accountId = account;
  const type = params.get('type');
  if (type === 'EXPENSE' || type === 'INCOME') view.type = type;
  const status = params.get('status');
  if (status && STATUSES.has(status)) view.status = status;
  const intl = params.get('intl');
  if (intl === '1' || intl === '0') view.international = intl === '1';
  if (params.get('review') === '1') view.needsReview = true;
  const [min, max] = [amount(params.get('min')), amount(params.get('max'))];
  // The wrong way round they would match nothing, which reads as "you have no payments".
  if (min === undefined || max === undefined || min <= max) {
    if (min !== undefined) view.amountMin = min;
    if (max !== undefined) view.amountMax = max;
  }
  return view;
}

export function writeView(view: LedgerView): URLSearchParams {
  const { dateFrom, dateTo } = datesOf(view.period);
  const parts: [string, string | undefined][] = [
    ['q', view.q],
    ['from', dateFrom],
    ['to', dateTo],
    ['categoryId', view.categoryId],
    ['category', view.categoryId ? undefined : view.categoryName],
    ['account', view.accountId],
    ['type', view.type],
    ['status', view.status],
    ['intl', view.international === undefined ? undefined : view.international ? '1' : '0'],
    ['review', view.needsReview && '1'],
    ['min', view.amountMin?.toString()],
    ['max', view.amountMax?.toString()],
    ['payee', view.payeeOf],
    ['person', view.personOf],
    ['sort', view.sortOpen ? '1' : undefined],
  ];
  return new URLSearchParams(parts.filter((p): p is [string, string] => !!p[1]));
}
