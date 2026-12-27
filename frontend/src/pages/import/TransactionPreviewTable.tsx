import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ROW_FLAG_LABEL, type FlaggedRows } from '../../components/verificationFlags';
import { isUnconfirmedGuess, type RowReview } from '../../lib/importReview';
import { IconButton } from '../../design-system';
import type { StagedRow } from '../../types';
import { formatDateDDMMMYYYY } from '../../utils/date';
import { formatForeignAmount } from '../../lib/foreignAmount';

/** The original-currency amount printed beside an international row's rupee amount, if any. */
function ForeignAmountNote({ row }: { row: StagedRow }) {
  const foreign = formatForeignAmount(row.foreignCurrency, row.foreignAmount);
  return foreign ? <div className="text-2xs text-muted">{foreign}</div> : null;
}

// The staged-row table (include checkbox, date/description/amount, category picker) -- shared
// between the single-account review step and each account card in the multi-account review step.
export function TransactionPreviewTable({
  rows,
  flagged,
  review,
  onToggleIncluded,
  chosenCategory,
  setChosenCategory,
  categories,
}: {
  rows: StagedRow[];
  // The rows the verification panel is talking about, marked here so nobody has to count to one --
  // see components/verificationFlags.ts for when a report can and cannot say where they are.
  flagged: FlaggedRows;
  // The whole review rather than a bare boolean[]: the include flags and the decisions that gate
  // them are one value by construction (see lib/importReview.ts), and taking them apart here is
  // how the multi-account path ended up able to untick a row with no decision attached to it.
  review: RowReview;
  onToggleIncluded: (index: number, include: boolean) => void;
  chosenCategory: string[];
  setChosenCategory: (updater: (arr: string[]) => string[]) => void;
  categories: string[];
}) {
  const PAGE_SIZE = 10;
  const [page, setPage] = useState(0);

  // A new file staged (or a re-upload replacing this one) always means page 0 is the right place
  // to land, not whatever page the previous file happened to leave selected.
  useEffect(() => {
    setPage(0);
  }, [rows]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const start = currentPage * PAGE_SIZE;
  // Pair each row with its ORIGINAL index before slicing -- onToggleIncluded/setChosenCategory
  // both index into the full rows/review/chosenCategory arrays, so a page-relative index would
  // silently toggle or recategorize the wrong row the moment the user isn't on page 1.
  const pageEntries = rows.map((r, i): [StagedRow, number] => [r, i]).slice(start, start + PAGE_SIZE);

  return (
    <>
      <table className="w-full text-xs font-mono mb-4">
        <thead>
          <tr className="text-left text-2xs uppercase text-muted">
            <th className="p-1"></th>
            {/* The row's place in the whole list, not on this page: the verification panel names a
                row by this number, and the list is paged. */}
            <th className="p-1 text-right" aria-label="Row number">#</th>
            <th className="p-1">Date</th><th className="p-1">Description</th>
            <th className="p-1 text-right">DR</th><th className="p-1 text-right">CR</th><th className="p-1">Category</th>
          </tr>
        </thead>
        <tbody>
          {pageEntries.map(([r, i]) => (
            <tr key={i} className="border-b border-dashed">
              <td className="p-1">
                <input
                  type="checkbox"
                  aria-label={`Include ${r.description}`}
                  checked={review.included[i]}
                  onChange={(e) => onToggleIncluded(i, e.target.checked)}
                />
              </td>
              <td className="p-1 text-right text-muted">{i + 1}</td>
              <td className="p-1">{formatDateDDMMMYYYY(r.date)}</td>
              <td className="p-1">
                {r.description}
                {r.merchant && (
                  <div className="text-2xs text-muted">Detected: {r.merchant}</div>
                )}
                {flagged.balance?.includes(i) && (
                  <span className="text-2xs uppercase ml-1 text-warning">{ROW_FLAG_LABEL.balance}</span>
                )}
                {/* Same-day order (spec 2026-11-09): marked so the panel can point at it, but muted --
                    the row's amount and balance are right. */}
                {flagged.sameDayOrder?.includes(i) && (
                  <span className="text-2xs uppercase ml-1 text-muted">{ROW_FLAG_LABEL.sameDayOrder}</span>
                )}
                {flagged.description?.includes(i) && (
                  <span className="text-2xs uppercase ml-1 text-warning">{ROW_FLAG_LABEL.description}</span>
                )}
                {r.likelyDuplicate && <span className="text-danger text-2xs uppercase ml-1">duplicate</span>}
                {isUnconfirmedGuess(r.categorySource) && (
                  <span className="text-2xs uppercase ml-1 text-warning">Check category</span>
                )}
                {r.international && <span className="text-2xs uppercase ml-1 text-muted">international</span>}
              </td>
              {/* r.type is the backend's own authoritative direction signal (StagedRow.type,
                  'INCOME' | 'EXPENSE') -- amount itself is always the absolute value, never signed,
                  so direction must come from type, never inferred from the number's sign. The
                  foreign amount, when printed, sits under the rupee amount it was billed as. */}
              <td className="p-1 text-right">
                {r.type === 'EXPENSE' ? `₹${r.amount}` : '—'}
                {r.type === 'EXPENSE' && <ForeignAmountNote row={r} />}
              </td>
              <td className="p-1 text-right">
                {r.type === 'INCOME' ? `₹${r.amount}` : '—'}
                {r.type === 'INCOME' && <ForeignAmountNote row={r} />}
              </td>
              <td className="p-1">
                <select
                  value={chosenCategory[i]}
                  onChange={(e) => setChosenCategory((arr) => arr.map((v, j) => (j === i ? e.target.value : v)))}
                  className="bg-card text-ink border border-border rounded px-1 py-0.5 text-xs"
                >
                  {/* A staged category that is not one of the user's own (a CSV's Category column
                      can name anything) is still what confirm will save -- as a new category. With
                      no option for it the browser showed the list's FIRST category instead, so the
                      screen and the saved result disagreed; a real statement showed "Salary" on
                      every row that way. */}
                  {chosenCategory[i] && categories.length > 0 && !categories.includes(chosenCategory[i]) && (
                    <option value={chosenCategory[i]}>{chosenCategory[i]} (new category)</option>
                  )}
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > PAGE_SIZE && (
        <div className="flex items-center justify-between text-xs text-muted mb-4 font-sans">
          <p>
            Showing <span className="text-ink font-medium">{start + 1}</span>
            {'–'}
            <span className="text-ink font-medium">{Math.min(start + PAGE_SIZE, rows.length)}</span>
            {' of '}
            <span className="text-ink font-medium">{rows.length}</span>
          </p>
          <div className="flex items-center gap-2">
            <IconButton
              size="sm"
              icon={<ChevronLeft size={14} />}
              aria-label="Previous page"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={currentPage === 0}
            />
            <span className="text-ink">Page {currentPage + 1} of {totalPages}</span>
            <IconButton
              size="sm"
              icon={<ChevronRight size={14} />}
              aria-label="Next page"
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={currentPage + 1 >= totalPages}
            />
          </div>
        </div>
      )}
    </>
  );
}
