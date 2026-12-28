import { useEffect, useMemo, useRef, useState, type Dispatch } from 'react';
import type { CategoryOption } from '../../api/endpoints';
import { GlassPanel } from '../../components/GlassPanel';
import { COLOR_HEX, ICON_COMPONENTS } from '../../lib/categoryIcons';
import { formatForeignAmount } from '../../lib/foreignAmount';
import { isUnconfirmedGuess } from '../../lib/importReview';
import { longMonth } from '../../lib/statementMonths';
import { shownRows, type CheckAction, type CheckState } from './importState';
import { day, exact, payments } from './importText';
import { rowsToLookAt } from './rowsToLookAt';

export const PAYMENTS_TITLE_ID = 'payments-title';

const FIRST = 10;
const MORE = 40;

type Show = 'all' | 'guess' | 'look' | 'out';

/** Every payment read from one account's part of the statement: what it is, whether it is added, and its category. */
export function PaymentList({ state, section, categories, unreadLines, dispatch }: {
  state: CheckState;
  section: number;
  categories: CategoryOption[];
  /** How many lines could not be read as payments. Null when that is not known. */
  unreadLines: number | null;
  dispatch: Dispatch<CheckAction>;
}) {
  const { rows, review, chosenCategory, verification } = state.sections[section];
  const shown = shownRows(state, section);
  // Kept as it was when the filter was pressed, so a payment never leaves the list while it is being changed.
  const [filter, setFilter] = useState<{ show: Exclude<Show, 'all'>; positions: Set<number> } | null>(null);
  const [limit, setLimit] = useState(FIRST);
  const items = useRef(new Map<number, HTMLLIElement>());
  const focusOn = useRef<number | null>(null);
  useEffect(() => {
    if (focusOn.current === null) return;
    items.current.get(focusOn.current)?.focus();
    focusOn.current = null;
  });

  const look = useMemo(() => rowsToLookAt(verification, rows.length), [verification, rows.length]);
  const byName = useMemo(() => new Map(categories.map((c) => [c.name, c])), [categories]);
  const waiting = (i: number) => review.decisions[i] === 'unresolved';
  const isGuess = (i: number) => isUnconfirmedGuess(rows[i].categorySource) && chosenCategory[i] === rows[i].suggestedCategory;

  const found: Record<Exclude<Show, 'all'>, number[]> = {
    guess: shown.filter(isGuess),
    look: shown.filter((i) => look.has(i)),
    out: shown.filter((i) => !review.included[i] && !waiting(i)),
  };
  const show: Show = filter?.show ?? 'all';
  const listed = filter ? shown.filter((i) => filter.positions.has(i)) : shown;
  const page = listed.slice(0, limit);
  const left = listed.length - page.length;
  const month = state.month && longMonth(state.month.from.slice(0, 7), false);
  const title = {
    all: month ? `${payments(shown.length)} in ${month}` : `${payments(shown.length)} read`,
    guess: 'Category is a guess', look: 'To look at', out: 'Left out',
  }[show];
  const choices: { id: Show; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'guess', label: `Guesses ${found.guess.length}` },
    { id: 'look', label: `To look at ${found.look.length}` },
    { id: 'out', label: `Left out ${found.out.length}` },
  ];
  const offered = choices.filter(({ id }) => id === 'all' || id === show || found[id].length > 0);

  return (
    <GlassPanel aria-labelledby={PAYMENTS_TITLE_ID}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={PAYMENTS_TITLE_ID} tabIndex={-1} className="font-display text-base font-semibold text-ink focus:outline-none">{title}</h2>
        {offered.length > 1 && (
          <div className="import-seg" role="group" aria-label="Show">
            {offered.map(({ id, label }) => (
              <button
                key={id} type="button" aria-pressed={show === id}
                onClick={() => { setFilter(id === 'all' ? null : { show: id, positions: new Set(found[id]) }); setLimit(FIRST); }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {show === 'guess' && <p className="mt-1 text-[13px] text-muted">Fix them here, or later in Quick sort. They don't stop the import.</p>}
      {unreadLines ? (
        <p className="mt-1 text-[13px] text-muted">
          {unreadLines === 1 ? "1 line wasn't read as a payment. It may be a note" : `${unreadLines.toLocaleString('en-IN')} lines weren't read as payments. They may be notes`} or
          a balance on the statement.
        </p>
      ) : null}

      <ul className="mt-2">
        {page.map((i) => {
          const row = rows[i];
          const asked = waiting(i);
          const out = !review.included[i] && !asked;
          const option = byName.get(chosenCategory[i]);
          const Icon = ICON_COMPONENTS[option?.icon ?? 'tag'] ?? ICON_COMPONENTS.tag;
          const color = COLOR_HEX[option?.color ?? 'gray'] ?? COLOR_HEX.gray;
          const foreign = formatForeignAmount(row.foreignCurrency, row.foreignAmount);
          const facts = [
            ...(look.has(i) ? [`Row ${i + 1}`] : []), day(row.date, false), ...(row.merchant ? [row.merchant] : []),
            ...(row.international ? ['International'] : []), ...(out && row.duplicateMatch ? ['Already in Fynora'] : []),
          ];
          return (
            <li
              key={i} ref={(el) => { if (el) items.current.set(i, el); else items.current.delete(i); }} tabIndex={-1} data-testid={`payment-${i}`}
              className={`import-payment${out ? ' is-out' : ''}`}
            >
              <label className="import-tick">
                <input
                  type="checkbox" checked={review.included[i]} disabled={asked} aria-describedby={asked ? `asked-${section}-${i}` : undefined}
                  aria-label={`Add ${row.description}, ${exact(row.amount)}`}
                  onChange={(e) => dispatch({ type: 'tick', section, index: i, include: e.target.checked })}
                />
              </label>
              <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-[10px]" style={{ background: `${color}20`, color }}>
                <Icon size={16} />
              </span>
              <div className="min-w-0">
                <p className="import-payment-name" title={row.description}>{row.description}</p>
                <p className="text-[13px] leading-snug text-muted">
                  {facts.join(', ')}
                  {look.get(i)?.map((why) => <span key={why} className="import-dot">{why}</span>)}
                  {isGuess(i) && <span className="import-dot">Check category</span>}
                  {asked && <span id={`asked-${section}-${i}`} className="import-dot">Answer the question above</span>}
                </p>
              </div>
              <div className="import-category">
                <select
                  value={chosenCategory[i]} aria-label={`Category for ${row.description}, ${exact(row.amount)}`}
                  onChange={(e) => dispatch({ type: 'category', section, index: i, category: e.target.value })}
                >
                  {/* A category the file named is what Add saves, so it is shown even when the person does not have it. */}
                  {!option && (
                    <option value={chosenCategory[i]}>{chosenCategory[i]}{categories.length > 0 && chosenCategory[i] ? ' (new category)' : ''}</option>
                  )}
                  {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <p className={`import-amount ${row.type === 'INCOME' ? 'text-success' : 'text-danger'}`}>
                <span className="sr-only">{row.type === 'INCOME' ? 'Money in ' : 'Money out '}</span>{exact(row.amount)}
                {foreign && <span className="block text-xs font-normal text-muted">{foreign}</span>}
              </p>
            </li>
          );
        })}
      </ul>
      {left > 0 && (
        <div className="pb-1 pt-4 text-center">
          <button type="button" className="dash-button tap" onClick={() => { focusOn.current = listed[limit]; setLimit(limit + MORE); }}>
            Show {Math.min(left, MORE)} more
          </button>
          <p className="mt-1.5 text-xs text-muted">{page.length} of {listed.length.toLocaleString('en-IN')}</p>
        </div>
      )}
    </GlassPanel>
  );
}
