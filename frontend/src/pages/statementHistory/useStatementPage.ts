import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountsApi, statementImportsApi } from '../../api/endpoints';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { newestFirst, orderedGroups } from '../../lib/statementRows';
import { checksGaps, datesOf, timelineRow, type GapBar, type Row } from '../../lib/statementTimeline';
import type { AccountStatementGroup, StatementSummary } from '../../types';

/** From here up the details sit beside the list; below, they open over it. */
export const WIDE = '(min-width: 1240px)';
const PARAM = 'statement';

export type StatementDates = ReadonlyMap<string, { start: string; end: string; approximate: boolean }>;
export type ChosenStatement = { kind: 'statement'; statement: StatementSummary; group: AccountStatementGroup };
export type ChosenGap = { kind: 'gap'; gap: GapBar; group: AccountStatementGroup };
export type Chosen = ChosenStatement | ChosenGap | null;

const sameGap = (a: GapBar, b: GapBar) => a.accountId === b.accountId && a.start === b.start && a.end === b.end;

/** One account from its oldest statement to its newest, with the gaps between them. */
function inOrder(row: Row, dates: StatementDates): NonNullable<Chosen>[] {
  const { group, gaps } = row;
  const list: NonNullable<Chosen>[] = newestFirst(group.statements, (s) => dates.get(s.id) ?? null).reverse()
    .map((statement) => ({ kind: 'statement', statement, group }));
  for (const gap of gaps) {
    const after = list.findIndex((x) => x.kind === 'statement' && (dates.get(x.statement.id)?.start ?? '') > gap.end);
    list.splice(after === -1 ? list.length : after, 0, { kind: 'gap', gap, group });
  }
  return list;
}

/** The statements, what they cover, and which one is open. The open one is kept in the address, so refresh and Back work. */
export function useStatementPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const wide = useMediaQuery(WIDE);

  const list = useQuery({ queryKey: ['statement-imports'], queryFn: () => statementImportsApi.listGroupedByAccount() });
  const groups = useMemo(() => orderedGroups(list.data ?? []).filter((g) => g.statements.length > 0), [list.data]);
  const coverage = useQueries({
    queries: groups.filter(checksGaps).map((g) => ({
      queryKey: ['account-coverage', g.accountId], queryFn: () => accountsApi.coverage(g.accountId),
    })),
    combine: (answers) => ({ data: answers.map((a) => a.data), checking: answers.some((a) => a.isLoading) }),
  });

  const { rows, dates } = useMemo(() => {
    const byAccount = new Map(groups.filter(checksGaps).map((g, i) => [g.accountId, coverage.data[i]]));
    return {
      rows: groups.map((g) => timelineRow(g, byAccount.get(g.accountId))),
      dates: new Map(groups.flatMap((g) => g.statements.flatMap((s) => {
        const own = datesOf(s, byAccount.get(g.accountId));
        return own ? [[s.id, own] as const] : [];
      }))) as StatementDates,
    };
  }, [groups, coverage.data]);

  const inAddress = params.get(PARAM);
  // A gap has no address of its own. It is dropped as soon as the address changes under it (Back).
  const [openGap, setOpenGap] = useState<{ gap: GapBar; over: string | null } | null>(null);

  function find(id: string | null): ChosenStatement | null {
    for (const group of groups) {
      const statement = group.statements.find((s) => s.id === id);
      if (statement) return { kind: 'statement', statement, group };
    }
    return null;
  }
  function current(): Chosen {
    if (openGap && openGap.over === inAddress) {
      const row = rows.find((r) => r.group.accountId === openGap.gap.accountId);
      const gap = row?.gaps.find((g) => sameGap(g, openGap.gap));
      if (row && gap) return { kind: 'gap', gap, group: row.group };
    }
    const named = find(inAddress);
    if (named || !wide || groups.length === 0) return named;
    return { kind: 'statement', statement: newestFirst(groups[0].statements, (s) => dates.get(s.id) ?? null)[0], group: groups[0] };
  }
  const chosen = current();

  /** `openedHere` marks a history entry this page added, so closing can step back over it. */
  const openedHere = (location.state as { openedHere?: boolean } | null)?.openedHere === true;
  function setAddress(id: string | null, how: { replace: boolean; openedHere: boolean }) {
    const next = new URLSearchParams(params);
    if (id) next.set(PARAM, id); else next.delete(PARAM);
    void navigate({ search: next.toString() }, { replace: how.replace, state: how.openedHere ? { openedHere: true } : null });
  }

  function choose(id: string) {
    setOpenGap(null);
    if (id === inAddress) return;
    const isOpen = inAddress !== null || wide;
    setAddress(id, { replace: isOpen, openedHere: isOpen ? openedHere : true });
  }
  const chooseGap = (gap: GapBar) => setOpenGap({ gap, over: inAddress });
  function close() {
    setOpenGap(null);
    if (inAddress === null) return;
    if (openedHere) void navigate(-1);
    else setAddress(null, { replace: true, openedHere: false });
  }

  const row = chosen && rows.find((r) => r.group.accountId === chosen.group.accountId);
  const order = row ? inOrder(row, dates) : [];
  const at = order.findIndex((x) => (x.kind === 'gap'
    ? chosen?.kind === 'gap' && sameGap(x.gap, chosen.gap)
    : chosen?.kind === 'statement' && x.statement.id === chosen.statement.id));
  const step = (to: Chosen | undefined) => {
    if (!to) return null;
    return () => (to.kind === 'gap' ? chooseGap(to.gap) : choose(to.statement.id));
  };

  /** A statement that is no longer there. Its row goes at once; the lists are read again by the caller. */
  function removed(id: string, openNext = true) {
    const open = chosen?.kind === 'statement' && chosen.statement.id === id;
    const below = newestFirst(find(id)?.group.statements ?? [], (s) => dates.get(s.id) ?? null);
    const place = below.findIndex((s) => s.id === id);
    queryClient.setQueryData<AccountStatementGroup[]>(['statement-imports'], (now) => now
      ?.map((g) => ({ ...g, statements: g.statements.filter((s) => s.id !== id) })));
    if (!open) return;
    const instead = below[place + 1] ?? below[place - 1];
    if (instead && openNext) choose(instead.id); else close();
  }

  return {
    status: list.data ? 'ready' as const : list.isError ? 'failed' as const : 'loading' as const,
    /** The last refresh failed, so what is on screen may be out of date. */
    stale: list.isError && list.data !== undefined,
    retry: () => { void list.refetch(); },
    groups, rows, dates, wide,
    /** Coverage is still on its way, so "couldn't check" would be wrong. */
    checkingGaps: coverage.checking,
    chosen, choose, chooseGap, close, removed,
    previous: at === -1 ? null : step(order[at - 1]),
    next: at === -1 ? null : step(order[at + 1]),
  };
}
