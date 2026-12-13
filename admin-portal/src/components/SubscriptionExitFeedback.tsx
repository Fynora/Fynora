import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, MessageSquare, Percent, UserMinus } from 'lucide-react';
import { adminExitSurveyApi } from '../api/endpoints';
import { formatWhen } from '../lib/formatWhen';
import { formatIstDate } from '../lib/istTime';
import type { ExitSurveyAnswerRow, ExitSurveyEndedReason, ExitSurveyFilter, ExitSurveyProvider, ExitSurveyReason, ExitSurveyYearTotals } from '../types';
import { DataTable, type DataTableColumn } from './DataTable';
import { EntityDrawer } from './EntityDrawer';
import { FilterBar } from './FilterBar';
import { LoadError } from './LoadError';
import { Pagination } from './Pagination';
import { StatCard } from './StatCard';

const PAGE_SIZE = 25;

// The customer's own wording (frontend/src/lib/exitSurvey.ts), so this page reads as they read it.
const REASONS: Record<ExitSurveyReason, string> = {
  TOO_EXPENSIVE: 'It was too expensive',
  NOT_USED_ENOUGH: "I didn't use it enough",
  MISSING_FEATURE: 'A feature I needed was missing',
  TECHNICAL_ISSUES: 'I experienced technical issues',
  PAYMENT_FAILED: "My payment didn't go through",
  SHORT_TERM_NEED: 'I only needed it for a short time',
  SWITCHED_APP: 'I switched to another app',
  OTHER: 'Other',
};
const PROVIDERS: Record<ExitSurveyProvider, string> = {
  RAZORPAY: 'Razorpay', GOOGLE_PLAY: 'Google Play', APP_STORE: 'App Store',
};
const ENDED: Record<ExitSurveyEndedReason, string> = {
  RENEWAL_TURNED_OFF: 'Renewal turned off', PAYMENT_FAILED: 'Payment failed', REFUNDED: 'Refunded', UNKNOWN: 'Not known',
};
const PLANS: Record<string, string> = { PLUS: 'Plus', PREMIUM: 'Premium' };
const CYCLES: Record<string, string> = { MONTHLY: 'Monthly', YEARLY: 'Yearly' };

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

/** Counts with their share of `whole`, widest first as the server sorts them. */
function Shares({ title, rows, whole, empty }: {
  title: string; rows: { label: string; total: number }[]; whole: number; empty: string;
}) {
  return (
    <div className="bg-card border border-border rounded-xl2 p-6">
      <h3 className="text-sm font-semibold text-ink mb-3">{title}</h3>
      {rows.length === 0 ? <p className="text-xs text-muted">{empty}</p> : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.label} className="text-xs">
              <div className="flex justify-between gap-3 mb-1">
                <span className="text-ink">{r.label}</span>
                <span className="text-muted font-mono">{r.total} ({percent(r.total, whole)})</span>
              </div>
              <div className="h-1.5 rounded-full bg-bg overflow-hidden" aria-hidden="true">
                <div className="h-full rounded-full bg-primary" style={{ width: `${(r.total / whole) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Records are deleted after 12 months (SubscriptionExitSurveyRetentionSweep); these counts are all that is kept. */
function OlderYears({ years }: { years: ExitSurveyYearTotals[] }) {
  return (
    <div className="bg-card border border-border rounded-xl2 p-6">
      <h3 className="text-sm font-semibold text-ink">Older records</h3>
      <p className="mt-1 mb-3 text-xs text-muted">
        Records are deleted after 12 months. Only these yearly counts are kept, so the filters above do not change them.
      </p>
      <ul className="space-y-3">
        {years.map((y) => (
          <li key={y.year} className="text-xs text-muted">
            <p className="text-ink">
              <span className="font-medium">Plans that ended in {y.year}:</span>{' '}
              {y.eligible} eligible, {y.seen} saw the question, {y.responses} responses ({percent(y.responses, y.eligible)})
            </p>
            {y.reasons.length > 0 && <p className="mt-0.5">{y.reasons.map((r) => `${REASONS[r.reason]}: ${r.total}`).join(' · ')}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted mb-0.5">{label}</p>
      <p className="text-sm text-ink break-words">{value || '—'}</p>
    </div>
  );
}

/** The name is asked for, not shown: most reading here does not need it, and asking is written to the audit log. */
function Sender({ answerId }: { answerId: string }) {
  const [asked, setAsked] = useState(false);
  const customer = useQuery({
    queryKey: ['exit-survey-customer', answerId], queryFn: () => adminExitSurveyApi.customer(answerId), enabled: asked,
  });
  if (customer.data) {
    return <Detail label="Sent by" value={[customer.data.name, customer.data.email].filter(Boolean).join(' · ')} />;
  }
  return (
    <div>
      <LoadError error={customer.error} what="who sent this" />
      <button
        type="button"
        onClick={() => (asked ? customer.refetch() : setAsked(true))}
        disabled={customer.isFetching}
        className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink hover:bg-bg disabled:opacity-50"
      >
        {customer.isFetching ? 'Loading…' : 'Show who sent this'}
      </button>
      <p className="mt-1 text-xs text-muted">Recorded in the audit log.</p>
    </div>
  );
}

/**
 * "Why didn't you continue your paid plan?": how many customers could answer, how many did, and what they said. The
 * dates are the day the paid plan ended, so responses are always a part of the eligible customers counted. No names,
 * except one at a time on request.
 */
export function SubscriptionExitFeedback() {
  const [filter, setFilter] = useState<ExitSurveyFilter>({});
  const [reason, setReason] = useState<ExitSurveyReason | ''>('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ExitSurveyAnswerRow | null>(null);

  const summary = useQuery({
    queryKey: ['exit-survey-summary', filter], queryFn: () => adminExitSurveyApi.summary(filter),
  });
  const answers = useQuery({
    queryKey: ['exit-survey-answers', filter, reason, page],
    queryFn: () => adminExitSurveyApi.answers({ ...filter, reason: reason || undefined, page, size: PAGE_SIZE }),
  });

  const set = (key: keyof ExitSurveyFilter) => (value: string) => {
    setFilter((f) => ({ ...f, [key]: value || undefined }));
    setPage(0);
  };

  const columns: DataTableColumn<ExitSurveyAnswerRow>[] = [
    {
      header: 'Reason',
      render: (row) => (
        <button type="button" onClick={() => setSelected(row)} aria-haspopup="dialog" className="text-left text-sm text-ink hover:text-primary">
          {REASONS[row.reason]}
        </button>
      ),
    },
    {
      header: 'Comment',
      render: (row) => (
        <p className="max-w-[20rem] truncate text-sm text-ink">{row.comment ?? <span className="text-muted">—</span>}</p>
      ),
    },
    { header: 'Our record', render: (row) => <span className="text-xs text-muted">{ENDED[row.endedReason]}</span> },
    {
      header: 'Plan',
      render: (row) => <span className="text-xs text-muted">{planLabel(row)}</span>,
    },
    { header: 'Bought on', render: (row) => <span className="text-xs text-muted">{PROVIDERS[row.provider]}</span> },
    { header: 'Plan ended', render: (row) => <span className="whitespace-nowrap text-xs text-muted">{formatIstDate(row.paidUntil)}</span> },
    { header: 'Answered', render: (row) => formatWhen(row.answeredAt) },
  ];

  const s = summary.data;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        Customers whose paid plan ended, asked why they did not continue. Dates are the day the paid plan ended.
      </p>

      <FilterBar
        fields={[
          { type: 'date', key: 'from', value: filter.from ?? '', onChange: set('from'), label: 'Plan ended from' },
          { type: 'date', key: 'to', value: filter.to ?? '', onChange: set('to'), label: 'Plan ended to' },
          { type: 'select', key: 'plan', value: filter.planCode ?? '', onChange: set('planCode'), placeholder: 'All plans', label: 'Filter by plan', options: options(PLANS) },
          { type: 'select', key: 'cycle', value: filter.billingCycle ?? '', onChange: set('billingCycle'), placeholder: 'Monthly and yearly', label: 'Filter by billing interval', options: options(CYCLES) },
          { type: 'select', key: 'provider', value: filter.provider ?? '', onChange: set('provider'), placeholder: 'Bought anywhere', label: 'Filter by where it was bought', options: options(PROVIDERS) },
          { type: 'select', key: 'ended', value: filter.endedReason ?? '', onChange: set('endedReason'), placeholder: 'Any recorded reason', label: 'Filter by the reason in our records', options: options(ENDED) },
        ]}
      />

      <LoadError error={summary.error} what="the subscription exit counts" />
      {s && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard icon={UserMinus} label="Eligible" value={s.eligible} hint="Paid plans that ended" />
            <StatCard icon={Eye} label="Saw the question" value={s.seen} hint={`${percent(s.seen, s.eligible)} of eligible`} />
            <StatCard icon={MessageSquare} label="Responses" value={s.responses} hint={`${percent(s.responses, s.seen)} of those who saw it`} />
            <StatCard icon={Percent} label="Response rate" value={percent(s.responses, s.eligible)} hint="Responses out of eligible" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Shares title="What customers told us" whole={s.responses} empty="No responses yet."
              rows={s.reasons.map((r) => ({ label: REASONS[r.reason], total: r.total }))} />
            <Shares title="What our records say" whole={s.eligible} empty="No paid plans ended in this range."
              rows={s.endedReasons.map((r) => ({ label: ENDED[r.endedReason], total: r.total }))} />
          </div>
          {s.olderYears.length > 0 && <OlderYears years={s.olderYears} />}
        </>
      )}

      <div>
        <FilterBar
          fields={[{
            type: 'select', key: 'reason', value: reason,
            onChange: (v) => { setReason(v as ExitSurveyReason | ''); setPage(0); },
            placeholder: 'All reasons given', label: 'Filter answers by the reason given', options: options(REASONS),
          }]}
        />
        <DataTable
          columns={columns}
          rows={answers.data?.content ?? []}
          keyFor={(row) => row.id}
          loading={answers.isLoading}
          error={answers.error}
          emptyMessage="No answers match these filters."
        />
      </div>

      <EntityDrawer
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? REASONS[selected.reason] : ''}
        subtitle="Subscription exit feedback"
        tabs={selected ? [{
          id: 'detail', label: 'Detail', content: (
            <div className="space-y-5">
              <div>
                <p className="text-xs font-medium text-muted mb-1">Comment</p>
                <p className="text-sm text-ink whitespace-pre-wrap break-words">{selected.comment ?? 'No comment. Comments are deleted 180 days after the answer.'}</p>
              </div>
              <div className="border-t border-border pt-5 space-y-4">
                <Detail label="Our record of why it ended" value={ENDED[selected.endedReason]} />
                <Detail label="Plan" value={planLabel(selected)} />
                <Detail label="Bought on" value={PROVIDERS[selected.provider]} />
                <Detail label="Plan ended" value={formatIstDate(selected.paidUntil)} />
                <Detail label="Answered" value={formatWhen(selected.answeredAt)} />
                <Detail label="Answered from" value={selected.platform.replace(/_/g, ' ')} />
                <Sender key={selected.id} answerId={selected.id} />
              </div>
            </div>
          ),
        }] : []}
      />

      {answers.data && (
        <Pagination page={page} totalPages={answers.data.totalPages} totalElements={answers.data.totalElements}
          pageSize={PAGE_SIZE} onPageChange={setPage} />
      )}
    </div>
  );
}

function planLabel(row: ExitSurveyAnswerRow): string {
  const plan = row.planCode ? (PLANS[row.planCode] ?? row.planCode) : 'Not known';
  return row.billingCycle ? `${plan}, ${(CYCLES[row.billingCycle] ?? row.billingCycle).toLowerCase()}` : plan;
}
