import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import type { PeopleItem, PeopleLine, WithPeople } from '../../api/endpoints';
import { FinoraCard, SectionHeader } from '../../design-system';
import { cashDirection, peopleLineLabel } from '../../lib/withPeople';
import { fmt, shortDate } from './reportFormat';

/** What the server calls a payee it has no name for (PersonNames.bankLabel). */
const NO_NAME = 'Unknown';

/** The payments list narrowed to one payment: its name on its day, as Biggest spends opens one. A
 *  payment with no name gets its day alone, since searching "Unknown" would find nothing. */
const ledgerLinkFor = (i: PeopleItem) =>
  `/app/transactions?${new URLSearchParams(
    i.label === NO_NAME ? { from: i.date, to: i.date } : { q: i.label, from: i.date, to: i.date },
  ).toString()}`;

const total = (lines: PeopleLine[]) => lines.reduce((sum, l) => sum + l.amount, 0);

/**
 * "With people" (people spec Part 14): money with people in the month, in two groups that tie to the
 * figures above, then let-go and cash. Each line opens to the payments behind it. Drawn only when the
 * month has something with people.
 */
export function WithPeopleCard({ section }: { section: WithPeople | null | undefined }) {
  if (!section) return null;
  const extras = [section.letGo, section.settledInCash].filter((l): l is PeopleLine => l != null);
  return (
    <FinoraCard>
      <SectionHeader title="With people" size="sm" />
      <div className="space-y-4">
        <Group title="Not your spending" hint="Taken off this month's spending." lines={section.notSpending} />
        <Group title="Came back from people" hint="Not counted as income." lines={section.cameBack} />
        {section.friendBills && <FriendBills line={section.friendBills} />}
        {extras.length > 0 && (
          <ul className="divide-y divide-border border-t border-border">
            {extras.map((l) => <Line key={l.kind} line={l} small />)}
          </ul>
        )}
      </div>
    </FinoraCard>
  );
}

/** Part 16 PR 3: the user's part of bills friends paid, counted in this month's spending (the month it was
 *  covered) with no bank payment behind it -- so nothing to open. */
function FriendBills({ line }: { line: PeopleLine }) {
  const id = 'with-people-friend-bills';
  return (
    <section aria-labelledby={id}>
      <div className="flex items-baseline justify-between">
        <h4 id={id} className="text-sm font-semibold text-ink">Your part of bills friends paid</h4>
        <span className="text-sm font-semibold tabular-nums text-ink">{fmt(line.amount)}</span>
      </div>
      <p className="text-xs text-muted">Counted as spending this month, though no bank payment was made this month.</p>
      <ul className="mt-1 divide-y divide-border">
        {line.items.map((i, n) => (
          <li key={`${i.date}-${n}`} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block truncate text-sm text-ink">{i.label}</span>
              <span className="block truncate text-xs text-muted">{shortDate(i.date)}</span>
            </span>
            <span className="flex-shrink-0 text-sm tabular-nums text-ink">{fmt(i.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Group({ title, hint, lines }: { title: string; hint: string; lines: PeopleLine[] }) {
  if (lines.length === 0) return null;
  const id = `with-people-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <section aria-labelledby={id}>
      <div className="flex items-baseline justify-between">
        <h4 id={id} className="text-sm font-semibold text-ink">{title}</h4>
        <span className="text-sm font-semibold tabular-nums text-ink">{fmt(total(lines))}</span>
      </div>
      <p className="text-xs text-muted">{hint}</p>
      <ul className="mt-1 divide-y divide-border">
        {lines.map((l) => <Line key={l.kind} line={l} />)}
      </ul>
    </section>
  );
}

function Line({ line, small = false }: { line: PeopleLine; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const label = peopleLineLabel(line.kind);
  const listId = `with-people-line-${line.kind}`;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${label}, ${fmt(line.amount)}. ${open ? 'Hide' : 'Show'} the payments.`}
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-3 rounded-md py-2 text-left hover:bg-primary-light/40 ${small ? 'text-xs text-muted' : 'text-sm text-ink'}`}
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronDown aria-hidden className={`h-4 w-4 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
          <span className="truncate">{label}</span>
        </span>
        <span className="flex-shrink-0 tabular-nums">{fmt(line.amount)}</span>
      </button>
      {open && (
        <ul id={listId} className="mb-2 ml-5 divide-y divide-border">
          {line.items.map((i, n) => <Item key={`${i.txnId ?? 'cash'}-${n}`} item={i} />)}
        </ul>
      )}
    </li>
  );
}

function Item({ item }: { item: PeopleItem }) {
  const sub = item.txnId == null ? `${shortDate(item.date)} · ${cashDirection(item.fromUser)}` : shortDate(item.date);
  const body = (
    <>
      <span className="min-w-0">
        <span className="block truncate text-sm text-ink">{item.label}</span>
        <span className="block truncate text-xs text-muted">{sub}</span>
      </span>
      <span className="flex-shrink-0 text-sm tabular-nums text-ink">{fmt(item.amount)}</span>
    </>
  );
  if (item.txnId == null) return <li className="flex items-center justify-between gap-3 py-2">{body}</li>;
  return (
    <li>
      <Link
        to={ledgerLinkFor(item)}
        aria-label={`${item.label}, ${fmt(item.amount)} on ${shortDate(item.date)}. Open it in your payments.`}
        className="flex items-center justify-between gap-3 rounded-md py-2 hover:bg-primary-light/40"
      >
        {body}
      </Link>
    </li>
  );
}
