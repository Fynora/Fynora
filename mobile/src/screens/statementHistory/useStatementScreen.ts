import { useCallback, useMemo, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountsApi, statementImportsApi } from '../../api/endpoints';
import { orderedGroups } from '../../lib/statementRows';
import { entries, entriesInYear, inYear, statementDates, yearsToShow, type Entry } from '../../lib/statementScreen';
import { checksGaps, shortHistory, timelineRow, type GapBar } from '../../lib/statementTimeline';

/** What is open, by id: the list can be read again under it, and the sheet then shows what is there now. */
type Open = { kind: 'statement'; id: string } | { kind: 'gap'; accountId: string; start: string; end: string };

const PULLED = ['statement-imports', 'account-coverage', 'import-jobs-recent', 'statement-refresh-overview'];

const isOpen = (entry: Entry, open: Open) => (entry.kind === 'gap'
  ? open.kind === 'gap' && open.accountId === entry.group.accountId && open.start === entry.gap.start && open.end === entry.gap.end
  : open.kind === 'statement' && open.id === entry.statement.id);
const lastYear = (entry: Entry, dates: ReturnType<typeof statementDates>) => Number(
  (entry.kind === 'gap' ? entry.gap.end : dates.get(entry.statement.id)?.end)?.slice(0, 4)
    ?? new Date(entry.kind === 'statement' ? entry.statement.importedAt : '').getFullYear(),
);

/**
 * The statements, the days they cover, the year and account shown, and which statement or gap is open.
 * `asked` is the account another screen wants shown, once for each nonce.
 */
export function useStatementScreen(asked?: { accountId?: string; nonce?: number }) {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['statement-imports'], queryFn: () => statementImportsApi.listGroupedByAccount() });
  const groups = useMemo(() => orderedGroups(list.data ?? []).filter((g) => g.statements.length > 0), [list.data]);
  const coverage = useQueries({
    queries: groups.filter(checksGaps).map((g) => ({
      // The Import tab's own key and settings (YourStatements), so both show one answer.
      queryKey: ['account-coverage', g.accountId], queryFn: () => accountsApi.coverage(g.accountId), retry: false,
    })),
    combine: (answers) => ({ data: answers.map((a) => a.data), checking: answers.some((a) => a.isLoading) }),
  });

  const { rows, dates, byAccount } = useMemo(() => {
    const found = new Map(groups.filter(checksGaps).map((g, i) => [g.accountId, coverage.data[i]]));
    const own = statementDates(groups, found);
    const all = groups.map((g) => timelineRow(g, found.get(g.accountId)));
    return { rows: all, dates: own, byAccount: new Map(all.map((r) => [r.group.accountId, entries(r, own)])) };
  }, [groups, coverage.data]);

  const years = useMemo(() => yearsToShow(groups, dates), [groups, dates]);
  const first = years[0] ?? new Date().getFullYear();
  const last = years[years.length - 1] ?? first;

  // One account with a few statements has no year to choose, so all of them are listed.
  const few = shortHistory(rows);
  const short = few && { title: few.title, line: coverage.checking ? null : few.line };

  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const account = chosen !== null && byAccount.has(chosen) ? chosen : null;
  const newest = (own: Entry[]) => Math.max(...own.map((e) => lastYear(e, dates)));
  const [picked, setPicked] = useState<number | null>(null);
  const accountsLast = account === null ? last : newest(byAccount.get(account)!);
  // Every year from the first to the last, also one with no statement: a gap can fill a whole year.
  const year = picked !== null && picked >= first && picked <= last ? picked : accountsLast;
  const [answered, setAnswered] = useState<number | null>(null);
  // The year is not picked here: the list, and what it covers, may still be on their way.
  if (asked?.accountId !== undefined && asked.nonce !== undefined && asked.nonce !== answered) {
    setAnswered(asked.nonce);
    setChosen(asked.accountId);
    setPicked(null);
    setSearch('');
  }
  function setAccount(id: string | null) {
    setChosen(id);
    if (year !== last) setPicked(year);
    const own = id === null ? undefined : byAccount.get(id);
    // An account with nothing in the year shown moves to its own newest one.
    if (own && entriesInYear(own, dates, year).length === 0) setPicked(newest(own));
  }

  const [opened, setOpened] = useState<Open | null>(null);
  const [gone, setGone] = useState(false);
  const order = opened ? [...byAccount.values()].find((all) => all.some((e) => isOpen(e, opened))) ?? [] : [];
  const at = opened ? order.findIndex((e) => isOpen(e, opened)) : -1;
  // Deleted somewhere else while it was open. It closes rather than showing another one in its place.
  if (opened && at === -1 && list.data) {
    setOpened(null);
    if (opened.kind === 'statement') setGone(true);
  }

  const show = (entry: Entry) => {
    setGone(false);
    setOpened(entry.kind === 'gap'
      ? { kind: 'gap', accountId: entry.group.accountId, start: entry.gap.start, end: entry.gap.end }
      : { kind: 'statement', id: entry.statement.id });
    // Its row has to be there when the sheet closes.
    if (!inYear(entry, dates, year)) setPicked(lastYear(entry, dates));
  };
  const find = (what: Open) => {
    const entry = [...byAccount.values()].flat().find((e) => isOpen(e, what));
    if (entry) show(entry);
  };
  const step = (entry: Entry | undefined) => (entry ? () => show(entry) : null);

  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all(PULLED.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    } finally {
      setRefreshing(false);
    }
  }, [queryClient]);

  return {
    // With no connection the first load waits instead of failing, and would show its shape for ever.
    status: list.data ? 'ready' as const : list.isError || list.fetchStatus === 'paused' ? 'failed' as const : 'loading' as const,
    /** What is shown is older than the last try to read it. */
    stale: list.isError && list.data !== undefined,
    refreshing,
    refresh,
    groups,
    rows,
    dates,
    /** Coverage is still on its way, so "couldn't check" would be wrong. */
    checkingGaps: coverage.checking,
    short,
    /** Every statement and gap of an account, oldest first. */
    entriesOf: (accountId: string): Entry[] => byAccount.get(accountId) ?? [],
    years: { first, last },
    year,
    setYear: (y: number) => setPicked(Math.min(last, Math.max(first, y))),
    search,
    setSearch,
    account,
    setAccount,
    clear: () => { setSearch(''); setChosen(null); },
    open: at === -1 ? null : order[at],
    openStatement: (id: string) => find({ kind: 'statement', id }),
    openGap: (gap: GapBar) => find({ kind: 'gap', accountId: gap.accountId, start: gap.start, end: gap.end }),
    close: () => setOpened(null),
    previous: at === -1 ? null : step(order[at - 1]),
    next: at === -1 ? null : step(order[at + 1]),
    gone,
    /** Told by an action that the server no longer has the statement. */
    setGone,
  };
}
export type StatementScreen = ReturnType<typeof useStatementScreen>;
