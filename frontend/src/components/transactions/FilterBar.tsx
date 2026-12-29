import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronDown, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type { CategoryOption, CategoryTotal } from '../../api/endpoints';
import type { LedgerView } from '../../lib/ledgerAddress';
import { filterNames, KINDS, type FilterKey } from '../../lib/ledgerWords';
import type { Account } from '../../types';
import { CategoryTile } from './CategoryTile';
import { Popover } from './Popover';

/** What taking a filter off changes in the address. */
const OFF: Record<FilterKey, Partial<LedgerView>> = {
  payee: { payeeOf: undefined, personOf: undefined },
  account: { accountId: undefined },
  category: { categoryId: undefined },
  type: { type: undefined },
  status: { status: undefined },
  review: { needsReview: undefined },
  intl: { international: undefined },
  amount: { amountMin: undefined, amountMax: undefined },
};
const TYPES = [['All', undefined], ['Money out', 'EXPENSE'], ['Money in', 'INCOME']] as const;
const down = <ChevronDown size={16} aria-hidden="true" />;

/** The filters of the Transactions page, the ones that are on, and the way into Quick sort. */
export function FilterBar({ view, categories, counts, accounts, waiting, payeeName, onFilter, onClear }: {
  view: LedgerView;
  categories: CategoryOption[];
  /** Payments in each category under every other filter that is on. */
  counts: CategoryTotal[];
  accounts: Account[];
  /** Quick sort's questions. */
  waiting: number;
  payeeName?: string;
  onFilter: (patch: Partial<LedgerView>) => void;
  onClear: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const category = categories.find((c) => c.id === view.categoryId);
  const account = accounts.find((a) => a.id === view.accountId);
  const accountName = (a: Account) => a.name || a.bank.shortName;
  const chips = filterNames(view, { payee: payeeName, category: category?.name, account: account && accountName(account) });
  const more = [view.status, view.needsReview, view.international !== undefined, view.amountMin !== undefined || view.amountMax !== undefined].filter(Boolean).length;
  const onePayee = view.payeeOf || view.personOf;

  return (
    <div ref={bar} tabIndex={-1} role="group" aria-label="Filters" className="outline-none">
      <div className="flex flex-wrap items-center gap-2">
        <div className="tx-switch">
          {TYPES.map(([name, type]) => (
            <button key={name} type="button" aria-pressed={view.type === type} onClick={() => onFilter({ type })}>{name}</button>
          ))}
        </div>
        <Popover name="Category" label={category ? `Category: ${category.name}` : 'Category'} className={category ? 'is-on' : ''} trigger={<><span className="truncate">{category?.name ?? 'Category'}</span>{down}</>}>
          {(close) => <Categories chosen={view.categoryId} categories={categories} counts={counts} onChoose={(categoryId) => { close(); onFilter({ categoryId }); }} />}
        </Popover>
        <Popover name="Account" label={account ? `Account: ${accountName(account)}` : 'Account'} className={account ? 'is-on' : ''} trigger={<><span className="truncate">{account ? accountName(account) : 'Account'}</span>{down}</>}>
          {(close) => {
            const choose = (accountId?: string) => { close(); onFilter({ accountId }); };
            return (
              <>
                <Option chosen={!view.accountId} onClick={() => choose()}>All accounts</Option>
                {accounts.map((a) => <Option key={a.id} chosen={a.id === view.accountId} onClick={() => choose(a.id)}><span className="min-w-0 break-words">{accountName(a)}</span></Option>)}
              </>
            );
          }}
        </Popover>
        <Popover name="Filters" label={more ? `Filters, ${more} on` : 'Filters'} className={more ? 'is-on' : ''} trigger={<><SlidersHorizontal size={16} aria-hidden="true" />{more ? `Filters (${more})` : 'Filters'}</>}>
          {(close) => <More view={view} onFilter={onFilter} close={close} />}
        </Popover>
        {!onePayee && (waiting > 0 || view.sortOpen) && (
          <button type="button" aria-expanded={view.sortOpen} onClick={() => onFilter({ sortOpen: !view.sortOpen })} data-quick-sort className="tx-button">
            <Sparkles size={16} aria-hidden="true" className="text-primary" />
            {waiting > 0 ? `${waiting} ${waiting === 1 ? 'payee' : 'payees'} to check, Quick sort` : 'Quick sort'}
          </button>
        )}
      </div>
      {chips.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {chips.map(({ key, name }) => (
            <button
              key={key} type="button" aria-label={`Remove filter: ${name}`} className="tx-chip is-on"
              onClick={(e) => {
                // The chip goes; focus must not go with it.
                const beside = e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling;
                (beside?.matches('.tx-chip') ? beside as HTMLElement : bar.current)?.focus();
                onFilter(OFF[key]);
              }}
            >
              <span className="min-w-0 truncate">{name}</span><X size={14} aria-hidden="true" />
            </button>
          ))}
          {chips.length > 1 && <button type="button" onClick={() => { bar.current?.focus(); onClear(); }} className="dash-link">Clear filters</button>}
        </div>
      )}
    </div>
  );
}

function Option({ chosen, label, onClick, children }: { chosen: boolean; label?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={chosen} aria-label={label} onClick={onClick} className="tx-option">
      {children}{chosen && <Check size={16} aria-hidden="true" className="ml-auto shrink-0" />}
    </button>
  );
}

function Categories({ chosen, categories, counts, onChoose }: {
  chosen: string | undefined; categories: CategoryOption[]; counts: CategoryTotal[]; onChoose: (id?: string) => void;
}) {
  const count = new Map(counts.map((c) => [c.categoryId, c.count]));
  const listed = categories.map((c) => ({ ...c, count: count.get(c.id) ?? 0 }))
    // The chosen one stays, or there would be nothing here to say what is on.
    .filter((c) => c.count > 0 || c.id === chosen)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return (
    <>
      <Option chosen={!chosen} onClick={() => onChoose()}>All categories</Option>
      {listed.map((c) => (
        <Option key={c.id} chosen={c.id === chosen} label={`${c.name}, ${c.count === 0 ? 'no payments' : `${c.count} ${c.count === 1 ? 'payment' : 'payments'}`}`} onClick={() => onChoose(c.id)}>
          <CategoryTile icon={c.icon} color={c.color} size={28} />
          <span className="min-w-0 flex-1 break-words">{c.name}</span>
          <span className="tabular-nums text-muted">{c.count}</span>
        </Option>
      ))}
    </>
  );
}

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
/** An amount as typed: nothing, a number, or null for something that is not an amount. */
function read(text: string): number | undefined | null {
  const plain = text.replace(/[₹,\s]/g, '');
  if (!plain) return undefined;
  return AMOUNT.test(plain) ? Number(plain) : null;
}

function More({ view, onFilter, close }: { view: LedgerView; onFilter: (patch: Partial<LedgerView>) => void; close: () => void }) {
  const [min, setMin] = useState(view.amountMin?.toString() ?? '');
  const [max, setMax] = useState(view.amountMax?.toString() ?? '');
  const [wrong, setWrong] = useState<string | null>(null);
  const chip = (name: string, on: boolean, patch: Partial<LedgerView>, off: Partial<LedgerView>) => (
    <button key={name} type="button" aria-pressed={on} onClick={() => onFilter(on ? off : patch)} className="tx-chip">{name}</button>
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const [amountMin, amountMax] = [read(min), read(max)];
    if (amountMin === null || amountMax === null) return setWrong('Type an amount like 450 or 450.50.');
    if (amountMin !== undefined && amountMax !== undefined && amountMin > amountMax) return setWrong('The lowest amount is above the highest.');
    close();
    onFilter({ amountMin, amountMax });
  }
  const field = (name: string, label: string, value: string, set: (value: string) => void) => (
    <label className="min-w-0 flex-1 text-[13px] text-muted">
      {name}
      <input inputMode="decimal" autoComplete="off" aria-label={label} placeholder="₹" value={value} onChange={(e) => { set(e.target.value); setWrong(null); }} className="tx-field mt-1" />
    </label>
  );

  return (
    <div className="tx-more-filters">
      <h3>Show only</h3>
      <div>
        {chip('Check category', !!view.needsReview, { needsReview: true }, OFF.review)}
        {chip('International', view.international === true, { international: true }, OFF.intl)}
        {chip('Domestic', view.international === false, { international: false }, OFF.intl)}
      </div>
      <h3>Kind</h3>
      <div>{KINDS.map((k) => chip(k.name, view.status === k.status, { status: k.status }, OFF.status))}</div>
      <h3>Amount</h3>
      <form onSubmit={submit}>
        <div className="flex gap-2">{field('From', 'Lowest amount', min, setMin)}{field('To', 'Highest amount', max, setMax)}</div>
        {wrong && <p role="alert" className="mt-2 text-[13px] text-danger">{wrong}</p>}
        <button type="submit" className="dash-button mt-3 w-full">Show these amounts</button>
      </form>
    </div>
  );
}
