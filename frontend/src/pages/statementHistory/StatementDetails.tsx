import { useState, type ReactNode } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Crown, Download, FileText, RefreshCw, Trash2 } from 'lucide-react';
import { statementImportsApi } from '../../api/endpoints';
import { importAgainBlocked, money, onlyMonthAdded, rowName, transactionCount } from '../../lib/statementRows';
import { spanText } from '../../lib/statementTimeline';
import type { StatementSummary } from '../../types';
import { formatDate } from '../../utils/date';
import { DetailsHeader, Line } from './DetailsHeader';
import { StatementTransactions } from './StatementTransactions';
import type { ChosenStatement, StatementDates } from './useStatementPage';

const ORDER = ['first', 'second', 'third', 'fourth', 'fifth'];

/** A statement's own transactions, asked again on every opening: a delete is described by how many there are. */
const transactionsQuery = (id: string) => ({
  queryKey: ['statement-import-transactions', id], queryFn: () => statementImportsApi.transactions(id), staleTime: 0,
});

/** How many transactions each statement holds now, or null while that is not known. */
export function useHeldTransactions(statements: StatementSummary[]): (number | null)[] {
  return useQueries({ queries: statements.map((s) => transactionsQuery(s.id)) }).map((q) => q.data?.length ?? null);
}

const Note = ({ children }: { children: ReactNode }) => (
  <div className="mt-3.5 rounded-xl bg-ink/[0.055] px-3.5 py-2.5 text-[13px] text-ink">{children}</div>
);
const NoteLink = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="dash-link mr-4 max-md:min-h-[44px]">{children}</button>
);

/** Every live copy of the same file, first import first. Empty when it was imported once. */
function sameFile(s: StatementSummary, all: StatementSummary[]): StatementSummary[] {
  const first = s.sameFileAs ?? s.id;
  const later = all.filter((x) => x.sameFileAs === first).sort((a, b) => a.importedAt.localeCompare(b.importedAt));
  const original = all.find((x) => x.id === first);
  return original && later.length > 0 ? [original, ...later] : [];
}

const inWords = (list: string[]) => `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

export function StatementDetails({
  chosen: { statement: s, group }, all, dates, summaryIncluded, summaryBusy, wholeFileAllowed, error, onOriginal, onSummary, onImportAgain, onDelete, onChoose, onPlans, previous, next, onClose,
}: {
  chosen: ChosenStatement; all: StatementSummary[]; dates: StatementDates;
  /** Null while the plan is not known. Only a known "no" shows the crown. */
  summaryIncluded: boolean | null; summaryBusy: boolean;
  /** Whether this plan can add more than one month of a file. Null while the plan is not known. */
  wholeFileAllowed: boolean | null; error: string | null;
  onOriginal: () => void; onSummary: () => void; onImportAgain: () => void; onDelete: () => void; onChoose: (id: string) => void; onPlans: () => void;
  previous: (() => void) | null; next: (() => void) | null; onClose?: () => void;
}) {
  const [allShownFor, setAllShownFor] = useState<string | null>(null);
  const copies = sameFile(s, all);
  const own = useQuery(transactionsQuery(s.id));
  const held = useHeldTransactions(copies);
  const when = dates.get(s.id);
  const newer = all.find((x) => x.id === s.supersededBy);
  const earlier = all.filter((x) => x.supersededBy === s.id);
  const blocked = importAgainBlocked(s, group);
  const onlyMonth = onlyMonthAdded(s, copies);
  // The rest comes in by importing the file again, so nothing is offered where that is off.
  const addRest = blocked === null ? wholeFileAllowed : null;
  const type = /\.(pdf|csv|xlsx?)$/i.exec(s.fileName)?.[1].toUpperCase();
  const isDue = s.totalAmountDue !== null || s.paymentDueDate !== null;

  return (
    <>
      <DetailsHeader title={rowName(s)} previous={previous} next={next} onClose={onClose}>
        {group.accountName}{when && `, ${when.approximate ? 'about ' : ''}${spanText(when.start, when.end)}`}
      </DetailsHeader>

      {s.supersededBy && (
        <Note>
          <p><b className="font-semibold">Replaced.</b> A newer statement took its place, so these transactions aren't counted.</p>
          {newer && <NoteLink onClick={() => onChoose(newer.id)}>Open the newer one</NoteLink>}
        </Note>
      )}
      {earlier.length > 0 && (
        <Note>
          <p>This replaced {earlier.length === 1 ? 'an earlier copy' : `${earlier.length} earlier copies`}.</p>
          {earlier.map((x) => <NoteLink key={x.id} onClick={() => onChoose(x.id)}>{earlier.length === 1 ? 'See the earlier copy' : `See ${rowName(x)}`}</NoteLink>)}
        </Note>
      )}
      {copies.length > 0 && held.every((n) => n !== null) && (
        <Note>
          <p>
            <b className="font-semibold">You imported this file {copies.length === 2 ? 'twice' : `${copies.length} times`}.</b>{' '}
            {copies.length === 2
              ? `The first holds ${transactionCount(held[0]!)} now, the second ${held[1]}.`
              : `They hold ${inWords(held.map(String))} transactions now.`} Deleting one removes only its own.
          </p>
          {copies.map((x, i) => x.id !== s.id && <NoteLink key={x.id} onClick={() => onChoose(x.id)}>Open the {ORDER[i] ?? `one from ${formatDate(x.importedAt)}`}</NoteLink>)}
        </Note>
      )}
      {onlyMonth && (
        <Note>
          <p>Only {onlyMonth} was added from this file.{addRest === true && ' Import it again to add the rest.'}{addRest === false && ' Plus can add the rest.'}</p>
          {addRest === false && <NoteLink onClick={onPlans}>See Plus</NoteLink>}
        </Note>
      )}
      {when?.approximate && <Note>This file prints no dates. They come from its first and last transaction.</Note>}

      {isDue ? (
        <dl className="mt-4 border-t border-ink/10 pt-2">
          {s.totalAmountDue !== null && <Line label="Total due" value={money(s.totalAmountDue)} />}
          {s.paymentDueDate && <Line label="Due date" value={formatDate(s.paymentDueDate)} />}
        </dl>
      ) : (s.openingBalance !== null || s.closingBalance !== null) && (
        <dl className="mt-4 border-t border-ink/10 pt-2">
          {s.openingBalance !== null && <Line label="Opening balance" value={money(s.openingBalance)} />}
          {s.closingBalance !== null && <Line strong={s.openingBalance !== null} label="Closing balance" value={money(s.closingBalance)} />}
        </dl>
      )}

      <div className="mt-4 grid gap-2">
        <button type="button" onClick={onOriginal} className="cover-action is-main"><Download size={18} aria-hidden="true" />Download original{type && <small>{type}</small>}</button>
        <button type="button" onClick={onSummary} disabled={summaryBusy} aria-busy={summaryBusy} className="cover-action">
          <FileText size={18} aria-hidden="true" />{summaryBusy ? 'Making the summary…' : 'Fynora summary'}
          {summaryIncluded === false ? <small className="inline-flex items-center gap-1"><Crown size={14} aria-hidden="true" />Plus</small> : <small>PDF</small>}
        </button>
        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      </div>

      <StatementTransactions
        statement={s} transactions={own.data} failed={own.isError} onRetry={() => { void own.refetch(); }}
        showAll={allShownFor === s.id} onShowAll={(show) => setAllShownFor(show ? s.id : null)}
      />

      <p className="mt-4 text-[13px] text-muted [overflow-wrap:anywhere]">Imported {formatDate(s.importedAt)}. Uploaded as {s.fileName}</p>
      <div className="mt-3 border-t border-ink/10 pt-2">
        <button type="button" onClick={onImportAgain} disabled={blocked !== null} aria-describedby={blocked ? 'import-again-why' : undefined} className="cover-quiet">
          <RefreshCw size={18} aria-hidden="true" />Import this file again
        </button>
        {blocked && <p id="import-again-why" className="pb-2 pl-[29px] text-[13px] text-muted">{blocked}</p>}
        <button type="button" onClick={onDelete} className="cover-quiet text-danger"><Trash2 size={18} aria-hidden="true" />Delete statement</button>
      </div>
    </>
  );
}
