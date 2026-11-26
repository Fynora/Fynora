import { useEffect, useId, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronRight, CircleSlash, Eye, ListFilter, Plus, Pencil, Sparkles, Split, Trash2, FlaskConical, Check, X as XIcon } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { RequirePermission } from '../components/ProtectedRoute';
import { FormPanel } from '../components/FormPanel';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Pagination } from '../components/Pagination';
import { StatCard } from '../components/StatCard';
import { useAdminAuth } from '../context/AdminAuthContext';
import { useNotify } from '../context/NotificationContext';
import { adminMerchantsApi, adminRulesApi } from '../api/endpoints';
import type { CreateRuleRequest, RuleDto, RuleOverviewFilter, RuleOverviewRowDto, RuleOverviewSort, RuleTextDto } from '../types';
import { lastSeenLabel, toSortLabel } from '../lib/merchantCatalog';
import { formatDay, localDay, ruleMentionsName, shareLabel } from '../lib/ruleOverview';
import { ruleAmountRange } from '../lib/ruleAmountRange';

// PAYEE: the payee name, money going out only -- see the backend's RuleEngineService.
const FIELDS = ['DESCRIPTION', 'AMOUNT', 'MERCHANT', 'ACCOUNT_TYPE', 'PAYEE'];
const OPERATORS = ['CONTAINS', 'EQUALS', 'STARTS_WITH', 'GT', 'LT', 'BETWEEN'];
const ACTION_TYPES = ['ASSIGN_CATEGORY', 'MARK_TRANSFER', 'MARK_INVESTMENT', 'MARK_SUBSCRIPTION', 'ADD_TAG'];

const PAGE_SIZE = 20;

const BLANK_FORM: CreateRuleRequest = {
  field: 'DESCRIPTION', operator: 'CONTAINS', comparisonValue: '', actionType: 'ASSIGN_CATEGORY', actionValue: '', priority: 100,
};

function errorMessage(err: any, fallback: string) {
  return err?.response?.data?.message ?? fallback;
}

const BLANK_TEST_SAMPLE = { sampleDescription: '', sampleAmount: '', sampleMerchant: '', sampleAccountType: '' };

/** Lets an admin check "would this rule match?" against sample transaction fields before saving
 *  it -- reuses AdminRuleController's POST /admin/rules/test, which evaluates the exact same
 *  RuleEngineService.matches() logic a real transaction goes through, without persisting
 *  anything. Lives inside RuleForm (below) so it always tests whatever's currently typed into
 *  field/operator/comparisonValue, saved or not. */
function TestRulePanel({ field, operator, comparisonValue }: { field: string; operator: string; comparisonValue: string }) {
  const [sample, setSample] = useState(BLANK_TEST_SAMPLE);

  const testMutation = useMutation({
    mutationFn: () => adminRulesApi.test({
      field,
      operator,
      comparisonValue,
      sampleDescription: sample.sampleDescription || undefined,
      sampleAmount: sample.sampleAmount ? Number(sample.sampleAmount) : undefined,
      sampleMerchant: sample.sampleMerchant || undefined,
      sampleAccountType: sample.sampleAccountType || undefined,
    }),
  });

  return (
    <div className="bg-bg border border-border rounded-lg p-3.5">
      <div className="flex items-center gap-1.5 mb-2.5">
        <FlaskConical size={13} className="text-primary" />
        <h4 className="text-xs font-semibold text-ink">Test this rule</h4>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <input
          placeholder="Sample description"
          value={sample.sampleDescription}
          onChange={(e) => setSample({ ...sample, sampleDescription: e.target.value })}
          className="bg-card border border-border rounded-lg px-2.5 py-1.5 text-xs"
        />
        <input
          placeholder="Sample merchant"
          value={sample.sampleMerchant}
          onChange={(e) => setSample({ ...sample, sampleMerchant: e.target.value })}
          className="bg-card border border-border rounded-lg px-2.5 py-1.5 text-xs"
        />
        <input
          type="number"
          placeholder="Sample amount"
          value={sample.sampleAmount}
          onChange={(e) => setSample({ ...sample, sampleAmount: e.target.value })}
          className="bg-card border border-border rounded-lg px-2.5 py-1.5 text-xs"
        />
        <input
          placeholder="Sample account type (e.g. SAVINGS)"
          value={sample.sampleAccountType}
          onChange={(e) => setSample({ ...sample, sampleAccountType: e.target.value })}
          className="bg-card border border-border rounded-lg px-2.5 py-1.5 text-xs"
        />
      </div>
      <div className="flex items-center gap-2.5 mt-2.5">
        <button
          type="button"
          disabled={!comparisonValue.trim() || testMutation.isPending}
          onClick={() => testMutation.mutate()}
          className="text-xs font-semibold text-primary bg-card border border-border hover:bg-bg rounded-lg px-3 py-1.5 disabled:opacity-50"
        >
          {testMutation.isPending ? 'Testing…' : 'Test match'}
        </button>
        {testMutation.data && (
          testMutation.data.matches ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-success"><Check size={13} /> Matches</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted"><XIcon size={13} /> No match</span>
          )
        )}
        {testMutation.isError && (
          <span className="text-xs text-danger">{errorMessage(testMutation.error, 'Could not run the test.')}</span>
        )}
      </div>
    </div>
  );
}

/** "What would this rule have caught?" over customers' real transactions -- counts only, nothing
 *  saved (AdminRuleController /preview). The same matching code as the engine, so it never
 *  disagrees with what the rule will do. A new rule only sorts transactions imported after it is
 *  saved, so this says what it would have caught, not what it will change. Remounted (cleared)
 *  whenever the rule's text changes, so a result never describes a different rule. */
function PreviewRulePanel({ field, operator, comparisonValue, amountMin, amountMax }: {
  field: string; operator: string; comparisonValue: string; amountMin?: number | null; amountMax?: number | null;
}) {
  const previewMutation = useMutation({
    mutationFn: () => adminRulesApi.preview({
      field, operator, comparisonValue,
      ...(amountMin != null ? { amountMin } : {}),
      ...(amountMax != null ? { amountMax } : {}),
    }),
  });
  const r = previewMutation.data;
  const atLeast = r?.capped ? 'at least ' : '';
  return (
    <div className="bg-bg border border-border rounded-lg p-3.5 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Eye size={13} className="text-primary" />
        <h4 className="text-xs font-semibold text-ink">Preview on real transactions</h4>
        <button
          type="button"
          disabled={!comparisonValue.trim() || previewMutation.isPending}
          onClick={() => previewMutation.mutate()}
          className="ml-auto text-xs font-semibold text-ink border border-border rounded-lg px-2.5 py-1 bg-card hover:bg-bg disabled:opacity-50"
        >
          {previewMutation.isPending ? 'Counting…' : 'Preview'}
        </button>
      </div>
      {r && (
        <p className="text-xs text-ink" role="status">
          {r.transactions === 0
            ? 'Would have matched no customer transaction.'
            : `Would have matched ${atLeast}${r.transactions.toLocaleString('en-IN')} transactions from ${
              r.fewCustomers ? 'fewer than 3' : `${atLeast}${(r.customers ?? 0).toLocaleString('en-IN')}`} customers: ${
              r.toSort.toLocaleString('en-IN')} still to sort, ${r.chosenByCustomers.toLocaleString('en-IN')} with a category the customer chose.`}
        </p>
      )}
      {previewMutation.isError && (
        <p className="text-xs text-danger">{errorMessage(previewMutation.error, 'Could not count the matches.')}</p>
      )}
      <p className="text-[11px] text-muted">
        A new rule sorts transactions imported after it is saved; it does not change these. A customer&apos;s own
        rules and choices still come first.
      </p>
    </div>
  );
}

/** Create/edit form for a single GLOBAL-scope rule -- applies to every user's auto-categorization,
 *  not just one account's (see RuleService's class comment on why this is a separate admin path
 *  from the self-service USER-scope rules every account already manages for itself). */
function RuleForm({
  initial, editing, onCancel, onSubmit, submitting, error, amountMin, amountMax,
}: {
  initial: CreateRuleRequest;
  editing: boolean;
  /** An existing rule's amount range (set outside this form), so its preview counts what it really matches. */
  amountMin?: number | null;
  amountMax?: number | null;
  onCancel: () => void;
  onSubmit: (values: CreateRuleRequest) => void;
  submitting: boolean;
  error: string | null;
}) {
  const [form, setForm] = useState<CreateRuleRequest>(initial);
  // Bug fix: every label below was an unassociated sibling of its input/select, not linked via
  // htmlFor/id -- a real axe "label" violation, same class fixed on Login.tsx.
  const id = useId();

  return (
    <FormPanel
      title={editing ? 'Edit global rule' : 'New global rule'}
      onCancel={onCancel}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(form);
      }}
      error={error}
      submitting={submitting}
      submitLabel={editing ? 'Save changes' : 'Create rule'}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label htmlFor={`${id}-field`} className="text-xs font-medium text-muted mb-1 block">Field</label>
          <select
            id={`${id}-field`}
            value={form.field}
            onChange={(e) => setForm({ ...form, field: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          >
            {FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-operator`} className="text-xs font-medium text-muted mb-1 block">Operator</label>
          <select
            id={`${id}-operator`}
            value={form.operator}
            onChange={(e) => setForm({ ...form, operator: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          >
            {OPERATORS.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div className="md:col-span-2">
          <label htmlFor={`${id}-comparisonValue`} className="text-xs font-medium text-muted mb-1 block">Comparison value</label>
          <input
            id={`${id}-comparisonValue`}
            required
            placeholder="e.g. Swiggy"
            value={form.comparisonValue}
            onChange={(e) => setForm({ ...form, comparisonValue: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor={`${id}-actionType`} className="text-xs font-medium text-muted mb-1 block">Action type</label>
          <select
            id={`${id}-actionType`}
            value={form.actionType}
            onChange={(e) => setForm({ ...form, actionType: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          >
            {ACTION_TYPES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-actionValue`} className="text-xs font-medium text-muted mb-1 block">
            Action value {form.actionType === 'ASSIGN_CATEGORY' && '(category name, required)'}
          </label>
          <input
            id={`${id}-actionValue`}
            required={form.actionType === 'ASSIGN_CATEGORY'}
            placeholder={form.actionType === 'ASSIGN_CATEGORY' ? 'e.g. Dining' : 'optional'}
            value={form.actionValue ?? ''}
            onChange={(e) => setForm({ ...form, actionValue: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor={`${id}-priority`} className="text-xs font-medium text-muted mb-1 block">Priority</label>
          <input
            id={`${id}-priority`}
            type="number"
            value={form.priority ?? 100}
            onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          />
          <p className="text-[11px] text-muted mt-1">Lower runs first.</p>
        </div>
      </div>

      <TestRulePanel field={form.field} operator={form.operator} comparisonValue={form.comparisonValue} />
      <PreviewRulePanel
        key={`${form.field}|${form.operator}|${form.comparisonValue}`}
        field={form.field}
        operator={form.operator}
        comparisonValue={form.comparisonValue}
        amountMin={amountMin}
        amountMax={amountMax}
      />
    </FormPanel>
  );
}

const SEARCH_DELAY_MS = 300;

const FILTERS: { value: RuleOverviewFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'ON', label: 'On' },
  { value: 'OFF', label: 'Off' },
  { value: 'SETS_NOTHING', label: 'Sets nothing' },
  { value: 'CLASHES', label: 'Clashes' },
];

const SORTS: { value: RuleOverviewSort; label: string }[] = [
  { value: 'ORDER', label: 'Order checked' },
  { value: 'TRANSACTIONS', label: 'Transactions set' },
  { value: 'LAST_MATCHED', label: 'Last matched' },
];

const UNTRACKED_NOTE = "This kind of rule doesn't record which transactions it changed.";

const NEEDS_A_RULE_SIZE = 10;

/** The merchant names customers still sort by hand most (Merchant Intelligence's "Needs sorting"
 *  list), each a click away from a rule. Only for admins who may see that list (MERCHANT_MANAGE). */
function NeedsARulePanel({ ruleTexts, onCreate }: { ruleTexts: RuleTextDto[]; onCreate: (name: string) => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-rules-needs-a-rule'],
    queryFn: () => adminMerchantsApi.catalog({ filter: 'NEEDS_SORTING', sort: 'CUSTOMERS', page: 0, size: NEEDS_A_RULE_SIZE }),
  });
  const rows = data?.rows.content ?? [];
  return (
    <section aria-labelledby="needs-a-rule" className="bg-card border border-border rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="needs-a-rule" className="text-sm font-semibold text-ink">Needs a rule</h2>
        <Link to="/merchants" className="text-xs text-muted underline hover:text-ink">All in Merchant Intelligence</Link>
      </div>
      <p className="text-xs text-muted">
        Merchants where {data?.needsSortingPct ?? 20}% or more of purchases are still sorted by hand, bought from by{' '}
        {data?.minCustomers ?? 3} or more customers, most customers first.
      </p>
      {isLoading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : error && !data ? (
        <p className="text-sm text-danger">Couldn&apos;t load the merchants that need a rule.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">No merchant needs a rule right now.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((m) => {
            const mentioned = ruleMentionsName(ruleTexts, m.name);
            return (
              <li key={m.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="font-medium text-ink min-w-0 break-words">{m.name}</span>
                <span className="text-xs text-muted">
                  {m.customers} customers · {toSortLabel(m.toSortPurchases, m.purchases)} still to sort
                </span>
                {mentioned && (
                  <span
                    className="text-[11px] rounded-md px-1.5 py-0.5 bg-bg text-muted border border-border"
                    title="An enabled global rule already has this name in its text. Customers' own rules and choices come first, so another rule may not help."
                  >
                    a rule mentions this name
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onCreate(m.name)}
                  className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-ink border border-border rounded-lg px-2.5 py-1 hover:bg-bg"
                >
                  <Plus size={12} /> Create rule
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function GlobalRulesContent() {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const { hasPermission } = useAdminAuth();
  const [createInitial, setCreateInitial] = useState<CreateRuleRequest | null>(null);
  const [editing, setEditing] = useState<RuleDto | null>(null);
  const [confirmDeleteRule, setConfirmDeleteRule] = useState<RuleDto | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<RuleOverviewFilter>('ALL');
  const [sort, setSort] = useState<RuleOverviewSort>('ORDER');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const today = useMemo(() => new Date(), []);

  // Search waits for a pause in typing, then starts from the first page -- only when the text
  // really changed, so opening the page never undoes a page the admin moved to.
  useEffect(() => {
    const next = search.trim();
    if (next === q) return;
    const id = setTimeout(() => { setQ(next); setPage(0); }, SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [search, q]);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['admin-rules', 'overview', filter, sort, q, page],
    queryFn: () => adminRulesApi.overview({ q: q || undefined, filter, sort, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  // The list can shrink between loads (a filter, a delete); a page past its end moves to the last page.
  const lastPage = data ? data.rows.totalPages - 1 : 0;
  useEffect(() => {
    if (data && !isFetching && lastPage >= 0 && page > lastPage) setPage(lastPage);
  }, [data, isFetching, lastPage, page]);
  // A failed refresh keeps what is on screen; only a load with nothing to show is an error.
  const loadError = data ? null : error;
  const summary = data?.summary;
  const min = data?.minCustomers ?? 3;

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['admin-rules'] });
  }

  function openCreate(initial: CreateRuleRequest) {
    setEditing(null);
    setCreateInitial(initial);
    setFormError(null);
  }

  const createMutation = useMutation({
    mutationFn: (values: CreateRuleRequest) => adminRulesApi.create(values),
    onSuccess: () => {
      setCreateInitial(null);
      setFormError(null);
      invalidate();
      notify.success('Rule created.');
    },
    onError: (err: any) => {
      const msg = errorMessage(err, 'Failed to create rule.');
      setFormError(msg);
      notify.error(msg);
    },
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: CreateRuleRequest }) => adminRulesApi.update(id, values),
    onSuccess: () => {
      setEditing(null);
      setFormError(null);
      invalidate();
      notify.success('Rule updated.');
    },
    onError: (err: any) => {
      const msg = errorMessage(err, 'Failed to update rule.');
      setFormError(msg);
      notify.error(msg);
    },
  });
  const toggleEnabledMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => adminRulesApi.update(id, { enabled }),
    onSuccess: invalidate,
    onError: (err: any) => notify.error(errorMessage(err, 'Failed to change this rule.')),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminRulesApi.delete(id),
    onSuccess: () => {
      invalidate();
      notify.success('Rule deleted.');
    },
    onError: (err: any) => notify.error(errorMessage(err, 'Failed to delete this rule.')),
  });

  const untracked = <span title={UNTRACKED_NOTE} aria-label={UNTRACKED_NOTE}>—</span>;

  const columns: DataTableColumn<RuleOverviewRowDto>[] = [
    {
      header: 'Rule',
      render: ({ rule, clashes }) => (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ListFilter size={13} className="text-primary flex-shrink-0" />
            <span className="text-ink">
              {rule.field} {rule.operator.replace('_', ' ').toLowerCase()} "{rule.comparisonValue}"
              {ruleAmountRange(rule.amountMin, rule.amountMax) && (
                <span className="text-muted"> · amount {ruleAmountRange(rule.amountMin, rule.amountMax)}</span>
              )}
            </span>
          </div>
          {clashes.map((c) => (
            <p
              key={c.otherRule}
              className="flex items-start gap-1 text-xs text-warning pl-5"
              title={`Every transaction one of these rules matches, the other matches too, and they set different categories. The rule checked first sets them.`}
            >
              <Split size={12} className="flex-shrink-0 mt-0.5" />
              <span>
                Clashes with {c.otherRule}{c.otherCategory ? ` → ${c.otherCategory}` : ''}.{' '}
                {c.wins ? 'This one wins.' : 'That one wins.'}
              </span>
            </p>
          ))}
        </div>
      ),
    },
    {
      header: 'Action',
      cellClassName: 'text-muted',
      render: ({ rule }) => `${rule.actionType}${rule.actionValue ? `: ${rule.actionValue}` : ''}`,
    },
    { header: 'Priority', render: ({ rule }) => rule.priority, cellClassName: 'text-muted' },
    {
      header: 'Sets now',
      cellClassName: 'text-ink',
      render: (r) => (r.tracked ? (r.transactions ?? 0).toLocaleString('en-IN') : untracked),
    },
    {
      header: 'Customers',
      cellClassName: 'text-muted',
      render: (r) => (!r.tracked ? untracked : r.fewCustomers ? `fewer than ${min}` : (r.customers ?? 0).toLocaleString('en-IN')),
    },
    {
      header: 'Last 30 days',
      cellClassName: 'text-muted',
      render: (r) => (r.tracked ? (r.last30 ?? 0).toLocaleString('en-IN') : untracked),
    },
    {
      header: 'Last matched',
      cellClassName: 'text-muted',
      render: ({ rule }) => (rule.lastMatchedAt ? lastSeenLabel(localDay(rule.lastMatchedAt), today) : 'never'),
    },
    {
      header: 'All time',
      cellClassName: 'text-muted',
      render: ({ rule }) => (
        <span title="Every match since the rule was made, including transactions since changed or deleted">
          {rule.matchCount.toLocaleString('en-IN')}
        </span>
      ),
    },
    {
      header: 'Changed by customers',
      cellClassName: 'text-muted',
      render: (r) => (r.tracked ? (r.overrides ?? 0).toLocaleString('en-IN') : untracked),
    },
    {
      header: 'Status',
      render: ({ rule }) => (
        <button
          type="button"
          disabled={toggleEnabledMutation.isPending}
          onClick={() => toggleEnabledMutation.mutate({ id: rule.id, enabled: !rule.enabled })}
          className={`text-xs font-semibold rounded-full px-2.5 py-1 ${
            rule.enabled ? 'bg-success-bg text-success' : 'bg-bg text-muted border border-border'
          }`}
        >
          {rule.enabled ? 'Enabled' : 'Disabled'}
        </button>
      ),
    },
    {
      header: 'Actions',
      headerClassName: 'text-right',
      cellClassName: 'text-right',
      render: ({ rule }) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            title="Edit"
            onClick={() => {
              setCreateInitial(null);
              setEditing(rule);
              setFormError(null);
            }}
            className="w-8 h-8 rounded-lg hover:bg-bg text-muted hover:text-ink inline-flex items-center justify-center"
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            title="Delete"
            disabled={deleteMutation.isPending}
            onClick={() => setConfirmDeleteRule(rule)}
            className="w-8 h-8 rounded-lg hover:bg-danger-bg text-muted hover:text-danger inline-flex items-center justify-center"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ),
    },
  ];

  const share = summary ? shareLabel(summary.setByRulesLast30, summary.allLast30) : null;
  const loadingValue = '…';
  const empty = q
    ? `No global rule matches "${q}".`
    : filter === 'SETS_NOTHING' ? 'Every rule that is on sets at least one transaction.'
      : filter === 'CLASHES' ? 'No two rules clash.'
      : filter === 'OFF' ? 'No rule is switched off.' : 'No global rules yet.';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={ListFilter}
          label="Rules on"
          value={isLoading ? loadingValue : summary ? summary.on : '—'}
          hint={summary ? `${summary.off} switched off` : undefined}
        />
        <StatCard
          icon={Sparkles}
          label="Set by rules, last 30 days"
          value={isLoading ? loadingValue : summary ? summary.setByRulesLast30.toLocaleString('en-IN') : '—'}
          hint={summary ? `${share ?? '—'} of ${summary.allLast30.toLocaleString('en-IN')} customer transactions` : undefined}
        />
        <StatCard
          icon={CircleSlash}
          label="Rules that set nothing"
          tone={summary && summary.setsNothing > 0 ? 'warning' : 'default'}
          value={isLoading ? loadingValue : summary ? summary.setsNothing : '—'}
          hint="On, but no customer transaction has its category from them today"
        />
        <StatCard
          icon={Split}
          label="Clashing rules"
          tone={summary && summary.clashing > 0 ? 'warning' : 'default'}
          value={isLoading ? loadingValue : summary ? summary.clashing : '—'}
          hint="Overlap with another rule that sets a different category"
        />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <button
            type="button"
            aria-expanded={showHelp}
            aria-controls="how-rules-work"
            onClick={() => setShowHelp((v) => !v)}
            className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
          >
            <ChevronRight size={14} className={`transition-transform ${showHelp ? 'rotate-90' : ''}`} />
            How rules work
          </button>
          {showHelp && (
            <p id="how-rules-work" className="text-sm text-muted mt-2">
              Global rules apply to every user, in priority order, after that user's own personal
              rules, and a user's own matching rule wins. A global ASSIGN_CATEGORY rule sets the
              category only when none of theirs match -- and then it takes precedence over what the app
              has learned from that user's past corrections. A global MARK_INVESTMENT rule never
              replaces a category the user chose or one their own rule set. MARK_TRANSFER, ADD_TAG and
              MARK_SUBSCRIPTION apply from every matching rule, personal and global, and record no
              per-transaction decision, so they show only their all-time count. Use sparingly -- these
              affect everyone.
            </p>
          )}
        </div>
        {!createInitial && (
          <button
            type="button"
            onClick={() => openCreate(BLANK_FORM)}
            className="inline-flex items-center gap-1.5 bg-primary hover:bg-primary-dark text-on-primary text-sm font-semibold rounded-lg px-4 py-2.5 flex-shrink-0"
          >
            <Plus size={15} /> New rule
          </button>
        )}
      </div>

      {createInitial && (
        <RuleForm
          key={createInitial.comparisonValue}
          initial={createInitial}
          editing={false}
          submitting={createMutation.isPending}
          error={formError}
          onCancel={() => {
            setCreateInitial(null);
            setFormError(null);
          }}
          onSubmit={(values) => createMutation.mutate(values)}
        />
      )}

      {editing && (
        <RuleForm
          key={editing.id}
          initial={{
            field: editing.field,
            operator: editing.operator,
            comparisonValue: editing.comparisonValue,
            actionType: editing.actionType,
            actionValue: editing.actionValue ?? '',
            priority: editing.priority,
          }}
          editing
          amountMin={editing.amountMin}
          amountMax={editing.amountMax}
          submitting={updateMutation.isPending}
          error={formError}
          onCancel={() => {
            setEditing(null);
            setFormError(null);
          }}
          onSubmit={(values) => updateMutation.mutate({ id: editing.id, values })}
        />
      )}

      {hasPermission('MERCHANT_MANAGE') && (
        <NeedsARulePanel
          ruleTexts={data?.categoryRuleTexts ?? []}
          onCreate={(name) => openCreate({ ...BLANK_FORM, comparisonValue: name })}
        />
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted flex flex-col gap-1">
          Search
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rule text or category"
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
        <label className="text-xs text-muted flex flex-col gap-1 sm:ml-auto">
          Sort by
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value as RuleOverviewSort); setPage(0); }}
            className="border border-border rounded-lg px-2 py-1 text-sm text-ink bg-card"
          >
            {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      </div>

      <div className="space-y-3">
        <DataTable
          columns={columns}
          rows={data?.rows.content}
          keyFor={(r) => r.rule.id}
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
          Sets now: customer transactions whose category comes from the rule today, leaving out duplicates,
          replaced statements, deleted accounts and staff accounts. A transaction a customer re-categorised
          no longer counts. Changed by customers: categories a rule set that the customer then changed
          {data?.overridesCountedSince ? `, counted since ${formatDay(data.overridesCountedSince)}` : ''}; earlier changes
          were not recorded.
        </p>
      </div>

      {confirmDeleteRule && (
        <ConfirmDialog
          title="Delete this global rule?"
          message="It stops applying to every user immediately."
          confirmLabel="Delete"
          danger
          onConfirm={() => {
            const id = confirmDeleteRule.id;
            setConfirmDeleteRule(null);
            deleteMutation.mutate(id);
          }}
          onCancel={() => setConfirmDeleteRule(null)}
        />
      )}
    </div>
  );
}

export default function GlobalRules() {
  return (
    <AdminLayout title="Global Rules" subtitle="Auto-categorization rules that apply to every user">
      <RequirePermission permission="RULE_MANAGE">
        <GlobalRulesContent />
      </RequirePermission>
    </AdminLayout>
  );
}
