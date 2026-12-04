import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  adminDecisionQueueApi, adminHeldImportApi, adminImportHealthApi, adminLayoutRegistryApi,
  adminLearningQueueApi, adminMerchantReviewApi, adminSubscriptionsApi, adminSupportTicketApi,
} from '../../api/endpoints';
import { useAdminAuth } from '../../context/AdminAuthContext';
import type { WaitingExtras } from '../../lib/needsAttentionItems';
import { STUCK_LIST_LIMIT, stuckCustomersQuery } from '../../lib/stuckCustomersQuery';

/**
 * The parts of the admin home's "Waiting on us" band that do not come from the overview (admin
 * home redesign PR 2, docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md). Each
 * source is its own query, asked only when the admin holds the permission its endpoint needs, and
 * a source that fails is named rather than read as "nothing waiting". Counts only: no customer is
 * named here.
 */

const DECISION_PERMISSIONS = ['IMPORT_TRIAGE_MANAGE', 'TRUST_REVIEW_MANAGE'];

/** Rows that join the overview's waiting rows: tickets nobody has picked up, payments failing,
 *  customers stuck on an upload. */
export function useWaitingRowExtras(): { extras: WaitingExtras; failures: string[]; refetch: () => void } {
  const { hasPermission } = useAdminAuth();
  // v1 tickets have no reply thread, so OPEN -- not yet picked up -- is the honest "waiting".
  const tickets = useQuery({
    queryKey: ['home-open-tickets'],
    queryFn: () => adminSupportTicketApi.list({ status: 'OPEN', size: 1 }),
    enabled: hasPermission('SUPPORT_MANAGE'),
  });
  const payments = useQuery({
    queryKey: ['home-subscription-health'],
    queryFn: () => adminSubscriptionsApi.health(),
    enabled: hasPermission('SUBSCRIPTION_MANAGEMENT_VIEW'),
  });
  // The same query as the list on "Needs a decision" (its key, its call, its one-minute poll), so
  // marking one handled there updates this count, and a customer who gets stuck while home is open
  // shows up without a reload.
  const stuck = useQuery({ ...stuckCustomersQuery, enabled: hasPermission('IMPORT_TRIAGE_MANAGE') });
  const failures: string[] = [];
  if (tickets.isError && !tickets.data) failures.push('support tickets');
  if (payments.isError && !payments.data) failures.push('payments');
  if (stuck.isError && !stuck.data) failures.push('customers stuck on an upload');
  return {
    extras: {
      openTickets: tickets.data?.totalElements,
      paymentsFailing: payments.data ? payments.data.paymentFailedCount + payments.data.pastDueCount : undefined,
      stuckCustomers: stuck.data?.length,
      stuckCustomersMore: (stuck.data?.length ?? 0) >= STUCK_LIST_LIMIT,
    },
    failures,
    // Home's Refresh button: these rows as well as the overview. A disabled query is not asked.
    refetch: () => {
      if (tickets.isEnabled) void tickets.refetch();
      if (payments.isEnabled) void payments.refetch();
      if (stuck.isEnabled) void stuck.refetch();
    },
  };
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** "On you: 2 holds, 1 ticket" -- what the signed-in admin holds. Tickets count only unfinished
 *  ones: a claim is never cleared when a ticket is resolved, so claim=MINE alone counts done work. */
export function OnYouLine() {
  const { hasPermission } = useAdminAuth();
  const canSeeHolds = DECISION_PERMISSIONS.some(hasPermission);
  const canSeeTickets = hasPermission('SUPPORT_MANAGE');
  const holds = useQuery({
    queryKey: ['home-decision-queue'],
    queryFn: () => adminDecisionQueueApi.list(),
    enabled: canSeeHolds,
  });
  const openMine = useQuery({
    queryKey: ['home-my-tickets', 'OPEN'],
    queryFn: () => adminSupportTicketApi.list({ claim: 'MINE', status: 'OPEN', size: 1 }),
    enabled: canSeeTickets,
  });
  const inProgressMine = useQuery({
    queryKey: ['home-my-tickets', 'IN_PROGRESS'],
    queryFn: () => adminSupportTicketApi.list({ claim: 'MINE', status: 'IN_PROGRESS', size: 1 }),
    enabled: canSeeTickets,
  });

  const myHolds = holds.data ? holds.data.filter((row) => row.mine).length : 0;
  const myTickets = (openMine.data?.totalElements ?? 0) + (inProgressMine.data?.totalElements ?? 0);
  const parts = [
    myHolds > 0 && <Link key="holds" to="/needs-a-decision" className="font-semibold text-primary underline underline-offset-2">{plural(myHolds, 'hold', 'holds')}</Link>,
    myTickets > 0 && <Link key="tickets" to="/support-tickets?claim=MINE" className="font-semibold text-primary underline underline-offset-2">{plural(myTickets, 'ticket', 'tickets')}</Link>,
  ].filter(Boolean);
  const failed = (holds.isError && !holds.data) || (openMine.isError && !openMine.data)
    || (inProgressMine.isError && !inProgressMine.data);
  if (parts.length === 0) {
    return failed ? <p className="text-sm text-muted mt-3">Couldn't load what's on you.</p> : null;
  }

  return (
    <p className="text-sm text-ink mt-3">
      On you:{' '}
      {parts.map((part, i) => <span key={i}>{i > 0 && ', '}{part}</span>)}
      {failed && <span className="text-muted">{' '}(some of it couldn't load)</span>}
    </p>
  );
}

interface QueueCount {
  key: string;
  count: number | undefined;
  failed: boolean;
  one: string;
  many: string;
  to: string;
  what: string;
}

/** One row of small counts for the work queues, each a link, each only with its permission. */
export function WorkQueuesStrip() {
  const { hasPermission } = useAdminAuth();
  const merchant = useQuery({
    queryKey: ['home-merchant-review-count'],
    queryFn: () => adminMerchantReviewApi.count(),
    enabled: hasPermission('MERCHANT_REVIEW'),
  });
  const learning = useQuery({
    queryKey: ['home-learning-queue-summary'],
    queryFn: () => adminLearningQueueApi.summary(),
    enabled: hasPermission('LEARNING_QUEUE_MANAGE'),
  });
  const layouts = useQuery({
    queryKey: ['home-layout-review-queue'],
    queryFn: () => adminLayoutRegistryApi.reviewQueue(),
    enabled: hasPermission('PLATFORM_DIAGNOSTICS_VIEW') || hasPermission('LAYOUT_REGISTRY_MANAGE'),
  });
  const heldImports = useQuery({
    queryKey: ['home-held-imports-summary'],
    queryFn: () => adminHeldImportApi.summary(),
    enabled: hasPermission('IMPORT_TRIAGE_MANAGE'),
  });
  const refresh = useQuery({
    queryKey: ['home-statement-refresh-summary'],
    queryFn: () => adminImportHealthApi.refresh(),
    enabled: hasPermission('PLATFORM_DIAGNOSTICS_VIEW'),
  });

  const queues: QueueCount[] = [
    { key: 'merchant', count: merchant.data?.outstanding, failed: merchant.isError && !merchant.data,
      one: 'merchant review', many: 'merchant review', to: '/merchant-review', what: 'merchant review' },
    { key: 'learning', count: learning.data ? learning.data.pending + learning.data.failed : undefined,
      failed: learning.isError && !learning.data, one: 'learning queue', many: 'learning queue',
      to: '/learning-queue', what: 'the learning queue' },
    { key: 'layouts', count: layouts.data?.length, failed: layouts.isError && !layouts.data,
      one: 'layout to review', many: 'layouts to review', to: '/layout-intelligence?tab=review', what: 'layouts to review' },
    { key: 'held', count: heldImports.data?.reprocessing, failed: heldImports.isError && !heldImports.data,
      one: 'held import reprocessing', many: 'held imports reprocessing', to: '/held-imports', what: 'held imports' },
    { key: 'refresh',
      count: refresh.data ? refresh.data.byStatus.filter((s) => s.status === 'NEEDS_REVIEW').reduce((n, s) => n + s.statements, 0) : undefined,
      failed: refresh.isError && !refresh.data, one: 'statement to re-check', many: 'statements to re-check',
      to: '/import-health', what: 'statements to re-check' },
  ];
  const shown = queues.filter((q) => (q.count ?? 0) > 0);
  const failed = queues.filter((q) => q.failed);
  if (shown.length === 0 && failed.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <span className="text-muted uppercase tracking-wide font-semibold">Work queues</span>
      {shown.map((q) => (
        <Link key={q.key} to={q.to} className="text-primary font-medium underline underline-offset-2">
          {plural(q.count ?? 0, q.one, q.many)}
        </Link>
      ))}
      {failed.map((q) => <span key={q.key} className="text-muted">{`Couldn't load ${q.what}.`}</span>)}
    </div>
  );
}
