import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { HelpCircle, Mail, PackageX, Sparkles, Store } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { RequirePermission } from '../components/ProtectedRoute';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Pagination } from '../components/Pagination';
import { StatCard } from '../components/StatCard';
import { adminMerchantsApi } from '../api/endpoints';
import { formatWhen } from '../lib/formatWhen';
import type { GmailMerchantParserStatDto, MerchantCatalogFilter, MerchantCatalogRowDto, MerchantCatalogSort } from '../types';
import { lastSeenLabel, needsARule, toSortLabel } from '../lib/merchantCatalog';

const GMAIL_STATS_WINDOW_DAYS = 30;

/** Green at a healthy rate, amber in between, red once a parser is mostly failing -- the same
 *  three-tier severity split Dashboard.tsx already uses for system health, reused here rather
 *  than inventing new thresholds for what is the same "is this okay / watch it / fix it" signal. */
function successRateClassName(rate: number): string {
  if (rate >= 0.9) return 'text-success';
  if (rate >= 0.5) return 'text-warning';
  return 'text-danger';
}

const PAGE_SIZE = 25;
const SEARCH_DELAY_MS = 300;

const FILTERS: { value: MerchantCatalogFilter; label: string }[] = [
  { value: 'IN_USE', label: 'In use' },
  { value: 'NEEDS_SORTING', label: 'Needs sorting' },
  { value: 'NEW_THIS_MONTH', label: 'New this month' },
  { value: 'STARTER_UNUSED', label: 'Starter, never used' },
];

const SORTS: { value: MerchantCatalogSort; label: string }[] = [
  { value: 'CUSTOMERS', label: 'Most customers' },
  { value: 'PURCHASES', label: 'Most purchases' },
  { value: 'TO_SORT', label: 'Most still to sort' },
  { value: 'LAST_SEEN', label: 'Seen most recently' },
  { value: 'NAME', label: 'Name, A to Z' },
];

function Tag({ tone, children }: { tone: 'muted' | 'warning'; children: React.ReactNode }) {
  const cls = tone === 'warning' ? 'bg-warning-bg text-warning' : 'bg-bg text-muted border border-border';
  return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>;
}

/**
 * Which merchants customers actually buy from (AdminMerchantStatsService). Every account is given
 * the same starter merchants at sign-up, so this ranks by customers who bought there, not by
 * merchant rows. Names fewer than 3 customers bought from are counted, not listed.
 */
function MerchantIntelligenceContent() {
  const [filter, setFilter] = useState<MerchantCatalogFilter>('IN_USE');
  const [sort, setSort] = useState<MerchantCatalogSort>('CUSTOMERS');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const today = useMemo(() => new Date(), []);

  // Search waits for a pause in typing, then starts from the first page -- only when the text really
  // changed, so opening the page or typing a space never undoes a page the admin moved to.
  useEffect(() => {
    const next = search.trim();
    if (next === q) return;
    const id = setTimeout(() => { setQ(next); setPage(0); }, SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [search, q]);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['admin-merchant-catalog', filter, sort, q, page],
    queryFn: () => adminMerchantsApi.catalog({ filter, sort, q: q || undefined, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  // The list can shrink between loads; a page past its end moves to the last page.
  const lastPage = data ? data.rows.totalPages - 1 : 0;
  useEffect(() => {
    if (data && !isFetching && lastPage >= 0 && page > lastPage) setPage(lastPage);
  }, [data, isFetching, lastPage, page]);
  // A failed refresh keeps what is on screen; only a load with nothing to show is an error.
  const loadError = data ? null : error;
  const summary = data?.summary;
  const unconfirmedPct = summary && summary.merchantsInUse > 0
    ? Math.round((summary.unconfirmedInUse / summary.merchantsInUse) * 100) : null;
  const line = data?.needsSortingPct ?? 20;
  const min = data?.minCustomers ?? 3;
  const loadingValue = '…';

  const columns: DataTableColumn<MerchantCatalogRowDto>[] = [
    {
      header: 'Merchant',
      render: (m) => (
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-bg border border-border flex items-center justify-center flex-shrink-0">
            <Store size={13} className="text-muted" />
          </span>
          <span className="font-medium text-ink">{m.name}</span>
          {m.starter && <Tag tone="muted">starter</Tag>}
          {m.spellings > 1 && <Tag tone="muted">{`${m.spellings} spellings`}</Tag>}
          {needsARule(m.toSortPurchases, m.purchases, line) && <Tag tone="warning">needs a rule</Tag>}
        </div>
      ),
    },
    { header: 'Customers', render: (m) => m.customers, cellClassName: 'text-ink' },
    { header: 'Purchases', render: (m) => m.purchases.toLocaleString('en-IN'), cellClassName: 'text-muted' },
    {
      header: 'Still to sort',
      render: (m) => {
        return toSortLabel(m.toSortPurchases, m.purchases);
      },
      cellClassName: 'text-muted',
    },
    { header: 'Last seen', render: (m) => lastSeenLabel(m.lastSeen, today), cellClassName: 'text-muted' },
  ];

  const empty = filter === 'STARTER_UNUSED'
    ? 'Every starter merchant has a purchase.'
    : q ? `No merchant bought from by ${min} or more customers matches "${q}".`
      : `No merchant has purchases from ${min} or more customers here yet.`;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard icon={Store} label="Merchants in use" value={isLoading ? loadingValue : summary?.namesInUse.toLocaleString('en-IN') ?? '—'} />
          <StatCard icon={Sparkles} label="New this month" value={isLoading ? loadingValue : summary?.newThisMonth ?? '—'} />
          <StatCard icon={HelpCircle} label="Unconfirmed guesses" value={isLoading ? loadingValue : unconfirmedPct == null ? '—' : `${unconfirmedPct}%`} />
          <StatCard icon={PackageX} label="Starter never used" value={isLoading ? loadingValue : summary ? `${summary.starterUnused} of ${summary.starterTotal}` : '—'} />
        </div>
        <p className="text-sm text-muted max-w-3xl">
          Counts are purchases: expense rows on a merchant, leaving out duplicates, transfers, card bill payments,
          replaced statements, deleted accounts and staff accounts. Unconfirmed guesses are merchants with purchases
          that the engine created and nobody has confirmed yet
          {summary ? ` (${summary.unconfirmedInUse.toLocaleString('en-IN')} of ${summary.merchantsInUse.toLocaleString('en-IN')})` : ''}:{' '}
          <Link to="/merchant-review" className="underline hover:text-ink">review them</Link>. Every new account is given
          the same {summary?.starterTotal ?? 34} starter merchants, marked &quot;starter&quot;.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted flex flex-col gap-1">
          Search
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Merchant name"
            className="border border-border rounded-lg px-2 py-1 text-sm text-ink bg-card w-52"
          />
        </label>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => { setFilter(f.value); setPage(0); }}
              className={`rounded-lg border px-2.5 py-1 text-sm ${filter === f.value
                ? 'border-primary bg-primary/10 text-ink font-medium' : 'border-border text-muted hover:text-ink'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {filter !== 'STARTER_UNUSED' && (
        <label className="text-xs text-muted flex flex-col gap-1 sm:ml-auto">
          Sort by
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value as MerchantCatalogSort); setPage(0); }}
            className="border border-border rounded-lg px-2 py-1 text-sm text-ink bg-card"
          >
            {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        )}
      </div>

      <div className="space-y-3">
        <DataTable
          columns={columns}
          rows={data?.rows.content}
          keyFor={(m) => m.name}
          loading={isLoading}
          error={loadError}
          emptyMessage={empty}
        />
        {data && data.rows.totalPages > 1 && (
          <Pagination
            page={data.rows.page}
            totalPages={data.rows.totalPages}
            totalElements={data.rows.totalElements}
            pageSize={data.rows.size}
            onPageChange={setPage}
          />
        )}
        <p className="text-xs text-muted">
          {isFetching && !isLoading ? 'Updating… ' : ''}
          {data && filter !== 'STARTER_UNUSED' && data.hiddenNames > 0
            ? `${data.hiddenNames === 1 ? '1 name' : `${data.hiddenNames.toLocaleString('en-IN')} names`} bought from by fewer than ${min} customers ${data.hiddenNames === 1 ? 'is' : 'are'} not listed: such a name can be a person paid by UPI rather than a shop. `
            : ''}
          To rename or merge one customer&apos;s merchants, open that account from Users and use its Merchants section.
        </p>
      </div>
    </div>
  );
}

/**
 * Gmail receipt parser health, by authenticated sending domain -- C6.2. A distinct dataset from
 * the merchant catalog above (email domains and extraction outcomes, not the categorization
 * catalog), shown on the same page because it's the same MERCHANT_MANAGE audience asking the same
 * kind of question: "which merchants need attention?" The problem this answers: a merchant
 * changes their email template, a parser's success rate silently collapses, and today Fynora
 * finds out when a user complains rather than before.
 *
 * <p>Sorted worst-success-rate-first by the backend, so the domains most worth a look are already
 * at the top -- see GmailMerchantStatsService's own ordering comment.
 */
function GmailParserStatsContent() {
  const since = useMemo(
    () => new Date(Date.now() - GMAIL_STATS_WINDOW_DAYS * 24 * 60 * 60 * 1000),
    [],
  );
  const { data: stats, isLoading, error: loadError } = useQuery({
    queryKey: ['admin-gmail-merchant-parser-stats', since.toISOString()],
    queryFn: () => adminMerchantsApi.gmailParserStats(since),
  });

  const columns: DataTableColumn<GmailMerchantParserStatDto>[] = [
    {
      header: 'Merchant',
      render: (m) => (
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-bg border border-border flex items-center justify-center flex-shrink-0">
            <Mail size={13} className="text-muted" />
          </span>
          <div>
            <div className="font-medium text-ink">{m.merchant}</div>
            <div className="text-xs text-muted">{m.domain}</div>
          </div>
        </div>
      ),
    },
    {
      header: 'Success rate',
      render: (m) => m.successRate === null
        ? <span className="text-muted italic">No parser yet</span>
        : <span className={successRateClassName(m.successRate)}>{Math.round(m.successRate * 100)}%</span>,
    },
    { header: 'Parsed', render: (m) => m.parsed, cellClassName: 'text-muted' },
    { header: 'Failed', render: (m) => m.parseFailed, cellClassName: 'text-muted' },
    { header: 'Not a receipt', render: (m) => m.skippedNotReceipt, cellClassName: 'text-muted' },
    { header: 'No parser', render: (m) => m.noParserYet, cellClassName: 'text-muted' },
    { header: 'Last seen', render: (m) => formatWhen(m.lastSeen), cellClassName: 'text-muted' },
  ];

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted max-w-xl">
        Every trusted-sender email Fynora's Gmail sync has processed in the last {GMAIL_STATS_WINDOW_DAYS} days,
        grouped by sending domain. "No parser" is coverage the platform doesn't have yet, not a
        fault -- it has no success rate to report. A domain with a real rate that drops is the
        signal worth acting on: the merchant likely changed their email template.
      </p>
      <DataTable
        columns={columns}
        rows={stats}
        keyFor={(m) => m.domain}
        loading={isLoading}
        error={loadError}
        emptyMessage={`No Gmail receipts processed in the last ${GMAIL_STATS_WINDOW_DAYS} days.`}
      />
    </div>
  );
}

export default function MerchantIntelligence() {
  return (
    <AdminLayout title="Merchant Intelligence" subtitle="Which merchants customers buy from, and which need attention">
      <RequirePermission permission="MERCHANT_MANAGE">
        <div className="space-y-10">
          <MerchantIntelligenceContent />
          <div>
            <h2 className="text-lg font-semibold text-ink mb-1">Gmail receipt parsers</h2>
            <GmailParserStatsContent />
          </div>
        </div>
      </RequirePermission>
    </AdminLayout>
  );
}
