import { memo, useState } from 'react';
import { UserRound } from 'lucide-react';
import type { CategoryOption } from '../../api/endpoints';
import { isPerson, rowWords } from '../../lib/ledgerRow';
import { rowTitle } from '../../lib/rowTitle';
import { rupees } from '../../pages/dashboard/rupees';
import type { Transaction } from '../../types';
import { MerchantLogo } from '../MerchantLogo';
import { CategoryTile } from './CategoryTile';

/** The logo of the shop, its initials, or a person. */
export function PayeeMark({ transaction: t, size }: { transaction: Transaction; size: number }) {
  if (!isPerson(t)) return <MerchantLogo merchant={rowTitle(t)} domain={t.logoDomain} size={size} className="rounded-full" />;
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className="grid flex-shrink-0 place-items-center rounded-full bg-ink/[0.08] text-ink">
      <UserRound size={Math.round(size / 2)} />
    </span>
  );
}

/** One payment. The title is the button that opens it and covers the row; the category is a button of its
 *  own on top of that. */
export const TransactionRow = memo(function TransactionRow({ transaction: t, category, accountName, share, selected, onOpen, onCategory }: {
  transaction: Transaction; category: CategoryOption | undefined; accountName: string | undefined;
  /** The person's own part of a shared bill. */
  share: number | undefined;
  selected: boolean; onOpen: (t: Transaction, byKeyboard: boolean) => void; onCategory: (t: Transaction, button: HTMLElement) => void;
}) {
  const title = rowTitle(t);
  const received = t.type === 'INCOME';
  const name = t.categoryName || 'No category';
  // A new category's icon pops once. The rows a page opens with stay still.
  const [first] = useState(t.categoryId);
  return (
    <li className={`tx-row ${selected ? 'is-open' : ''}`}>
      <PayeeMark transaction={t} size={36} />
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          <button
            type="button" data-payment={t.id} aria-expanded={selected} aria-label={`${title}, ${rupees(t.amount)} ${received ? 'received' : 'paid'}`}
            onClick={(e) => onOpen(t, e.detail === 0)} className="tx-open"
          >
            {title}
          </button>
          {rowWords(t).map((w) => <span key={w.word} title={w.hint} className={`tx-word ${w.ask ? 'is-ask' : ''}`}>{w.word}</span>)}
        </div>
        <p className="tx-under"><span className="tx-under-category">{name}{accountName && ', '}</span>{accountName}</p>
      </div>
      <button type="button" data-category-of={t.id} aria-haspopup="dialog" aria-label={`Category: ${name}. Change`} onClick={(e) => onCategory(t, e.currentTarget)} className="tx-category">
        <span key={t.categoryId} className={t.categoryId === first ? '' : 'tx-pop-in'}><CategoryTile icon={category?.icon ?? 'tag'} color={category?.color ?? 'gray'} size={28} /></span>
        <span className="truncate">{name}</span>
      </button>
      <span className="tx-account">{accountName}</span>
      <span className="text-right">
        <span className={`tx-amount ${received ? 'text-success' : 'text-danger'}`}>{received ? '+' : '-'}{rupees(t.amount)}</span>
        {share !== undefined && <small className="block text-xs text-muted">Your share {rupees(share)}</small>}
      </span>
    </li>
  );
});
