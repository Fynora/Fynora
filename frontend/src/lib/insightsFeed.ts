import type {
  AckKind, FindingKind, InsightSavedRow, InsightsPayment, LookAtServerRow, PeopleSuggestion, RecurringItem,
} from '../api/endpoints';

/**
 * The website Insights page's rows (docs/superpowers/specs/2026-10-24-web-insights-redesign-design.md):
 * what needs a look, what is coming up and what is paid regularly. The same rules as
 * mobile/src/lib/insightsFeed.ts, so the two apps say the same thing about the same money. Pure, so
 * every rule is tested on its own.
 */

/** The "Worth a look" rows of a month. Null is the newest month: the Insights page and the sidebar dot
 *  share that key, so the dot costs no second request while the page is open. */
export const lookAtKey = (month: string | null) => ['ai-insights', 'look-at', month] as const;
export const LOOK_AT_KEY = lookAtKey(null);

/** How many months one payment of each cadence covers. RecurringService's labels. */
const MONTHLY_FACTOR: Record<string, number> = {
  Weekly: 52 / 12,
  Biweekly: 26 / 12,
  Monthly: 1,
  Quarterly: 1 / 3,
};

interface Dismissible {
  ackKind: AckKind;
  ackItemKey: string;
}

interface Listed {
  /** The server's own key, `KIND|itemKey`: what "Check later" stores. */
  key: string;
  /** Kept with "Check later". */
  saved: boolean;
}

export type FindingRow = Listed & Dismissible & {
  kind: 'finding'; finding: FindingKind; title: string; detail: string; accountName: string | null; payments: InsightsPayment[];
};
export type LookAtRow = Listed & (
  | ({
      kind: 'card-statement'; month: string; total: number; count: number;
      cardName: string | null; cardLast4: string | null;
    } & Dismissible)
  | { kind: 'people'; item: PeopleSuggestion }
  | { kind: 'new-recurring'; item: RecurringItem }
  | ({ kind: 'amount-changed'; merchant: string; category: string; latestAmount: number; latestDate: string } & Dismissible)
  | Omit<FindingRow, keyof Listed>
);

/** One entry in the acknowledgement set: `${kind}|${itemKey}`. */
export function ackEntry(kind: AckKind, itemKey: string): string {
  return `${kind}|${itemKey}`;
}

/** "September 2026". */
export function monthLong(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/**
 * The server's "Worth a look" rows, in its order. A row of a kind this page does not know, or missing a
 * field its kind needs, is left out rather than drawn broken -- a newer server may add kinds.
 */
export function lookAtRowsFromServer(rows: LookAtServerRow[]): LookAtRow[] {
  const out: LookAtRow[] = [];
  for (const r of rows) {
    const listed = { key: r.key, saved: r.saved === true };
    switch (r.kind) {
      case 'card-statement':
        if (r.month && r.total != null && r.count != null && r.ackKind && r.ackItemKey) {
          out.push({
            ...listed, kind: 'card-statement', month: r.month, total: r.total, count: r.count, cardName: r.cardName,
            cardLast4: r.cardLast4, ackKind: r.ackKind, ackItemKey: r.ackItemKey,
          });
        }
        break;
      case 'people':
        if (r.people) out.push({ ...listed, kind: 'people', item: r.people });
        break;
      case 'new-recurring':
        if (r.recurring) out.push({ ...listed, kind: 'new-recurring', item: r.recurring });
        break;
      case 'amount-changed':
        if (r.merchant && r.latestAmount != null && r.latestDate && r.ackKind && r.ackItemKey) {
          out.push({
            ...listed, kind: 'amount-changed', merchant: r.merchant, category: r.category ?? '', latestAmount: r.latestAmount,
            latestDate: r.latestDate, ackKind: r.ackKind, ackItemKey: r.ackItemKey,
          });
        }
        break;
      case 'equal-payments':
      case 'bank-charge':
      case 'price-change':
        if (r.title && r.detail && r.ackKind && r.ackItemKey) {
          out.push({
            ...listed, kind: 'finding', finding: r.kind, title: r.title, detail: r.detail, accountName: r.accountName ?? null,
            payments: r.payments ?? [], ackKind: r.ackKind, ackItemKey: r.ackItemKey,
          });
        }
        break;
      default:
        break;
    }
  }
  return out;
}

/** The "Got it" kind and key a row is stored under; null for a new repeating payment, which is
 *  answered, never dismissed. */
export function rowAck(row: LookAtRow): { kind: AckKind; itemKey: string } | null {
  if (row.kind === 'new-recurring') return null;
  if (row.kind === 'people') return { kind: row.item.kind, itemKey: row.item.ackKey };
  return { kind: row.ackKind, itemKey: row.ackItemKey };
}

/** Whether a row was marked "Got it": by its kind's key, as the server stores it. */
export function isAcked(row: LookAtRow, acks: Set<string>): boolean {
  const ack = rowAck(row);
  return ack !== null && acks.has(ackEntry(ack.kind, ack.itemKey));
}

/** What "Check later" stores for a row: its key's two halves. A payee in the second may hold a "|". */
export function savedRef(row: LookAtRow): InsightSavedRow {
  const cut = row.key.indexOf('|');
  return { kind: row.key.slice(0, cut) as InsightSavedRow['kind'], itemKey: row.key.slice(cut + 1) };
}

/** A row in a few words: for "Done: ...", "Saved for later: ..." and screen-reader labels. */
export function rowLabel(row: LookAtRow): string {
  switch (row.kind) {
    case 'card-statement': return `Card statement for ${monthLong(row.month)}`;
    case 'people': return row.item.label;
    case 'new-recurring': return `New repeating payment: ${row.item.merchant}`;
    case 'amount-changed': return `Amount changed: ${row.merchant}`;
    // Its title is a sentence; the line it stands in has its own ending.
    case 'finding': return row.title.replace(/\.$/, '');
  }
}

/**
 * "Still to go out": repeating payments by their next expected date, soonest first. A date before today
 * is flagged `past` -- the data stops at the latest statement, so it may well have been paid -- and
 * never counted in what is still to go out this month. A shared bill counts at the whole payment:
 * that is what leaves the account; the others' shares come in separately.
 */
export function comingUp(recurring: RecurringItem[], today: string): {
  rows: { item: RecurringItem; past: boolean }[];
  stillToGoOut: number;
} {
  const thisMonth = today.slice(0, 7);
  const rows = [...recurring]
    .sort((a, b) => a.nextEstimate.localeCompare(b.nextEstimate))
    .map((item) => ({ item, past: item.nextEstimate < today }));
  const stillToGoOut = rows
    .filter((r) => !r.past && r.item.nextEstimate.slice(0, 7) === thisMonth)
    .reduce((sum, r) => sum + r.item.averageAmount, 0);
  return { rows, stillToGoOut };
}

/** "Paid regularly": every repeating payment as a monthly amount, largest first, with the total. A
 *  bill other people share counts at the user's share, as every other figure does. */
export function paidRegularly(recurring: RecurringItem[]): {
  rows: { item: RecurringItem; monthly: number; rising: boolean }[];
  monthlyTotal: number;
} {
  const rows = recurring
    .map((item) => ({
      item,
      monthly: (item.yourShare ?? item.averageAmount) * (MONTHLY_FACTOR[item.label] ?? 1),
      rising: item.latestAmount != null && item.latestAmount > item.averageAmount,
    }))
    .sort((a, b) => b.monthly - a.monthly);
  const monthlyTotal = rows.reduce((sum, r) => sum + r.monthly, 0);
  return { rows, monthlyTotal };
}
