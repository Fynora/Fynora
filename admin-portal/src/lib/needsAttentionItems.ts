import type { LucideIcon } from 'lucide-react';
import { AlarmClock, AlertTriangle, Bot, Clock, Copy, CreditCard, FileX2, LifeBuoy, Lock, ServerCrash, ShieldAlert, Tag } from 'lucide-react';
import type { NeedsAttentionDto, OverdueHolds } from '../types';

export interface NeedsAttentionItem {
  count: number;
  icon: LucideIcon;
  label: string;
  to: string | null;
  linkLabel: string | null;
  /** What opening `to` needs: one permission, or any of several (the Sidebar's own gate for that
   *  page). The link shows only to an admin who holds it; the row itself always shows. */
  linkPermission: string | readonly string[] | null;
  /** A hold past the 48-hour promise: rendered in the danger style so it reads apart from the
   *  ordinary amber rows (Gate 1 spec §4, "shown distinctly"). */
  overdue?: boolean;
  /** The count is a source's limit, and there may be more: shown as "200+". */
  more?: boolean;
}

/**
 * Every field on NeedsAttentionDto turned into a display row, non-zero fields only, plus the home's
 * own waiting rows when `extras` is given (the bell gives none) -- shared by
 * Dashboard.tsx's own NeedsAttentionSection and NotificationBell.tsx (dashboard redesign PR3) so
 * the two surfaces can't silently drift on what "needs attention" means or how many rows are
 * showing. See the backend record's own doc comment for what each field represents.
 */
const DECISIONS = ['IMPORT_TRIAGE_MANAGE', 'TRUST_REVIEW_MANAGE'] as const;

/** Waiting rows from sources other than the overview (the admin home's own queries). The bell
 *  passes none, so its list stays exactly the overview's rows. Undefined means not asked or not
 *  known: no row. */
export interface WaitingExtras {
  openTickets?: number;
  paymentsFailing?: number;
  /** Customers stuck on an upload: the list under the holds on "Needs a decision". */
  stuckCustomers?: number;
  /** The stuck list came back at its limit: there may be more than `stuckCustomers`. */
  stuckCustomersMore?: boolean;
}

/** Whether this admin can open the row's link: a link to a page they cannot open would lead to a
 *  "no access" screen, so it is not shown. */
export function canOpenLink(item: NeedsAttentionItem, hasPermission: (p: string) => boolean): boolean {
  if (!item.to || !item.linkPermission) return false;
  return typeof item.linkPermission === 'string'
    ? hasPermission(item.linkPermission)
    : item.linkPermission.some(hasPermission);
}

export function needsAttentionItems(
  data: NeedsAttentionDto, now: number = Date.now(), extras: WaitingExtras = {},
): NeedsAttentionItem[] {
  const trustOverdue = data.trustHoldsOverdue ?? NONE_OVERDUE;
  const importOverdue = data.importHoldsOverdue ?? NONE_OVERDUE;
  return [
    // Holds past the 48-hour promise lead everything (Gate 1 spec §4): the user was given a time
    // and it has passed. Each says how late the oldest is. Every hold row opens "Needs a decision",
    // which lists both kinds in promise order with who is on each and its next step.
    {
      count: trustOverdue.count,
      icon: AlarmClock,
      label: overdueLabel(trustOverdue, 'held statement', now),
      to: '/needs-a-decision',
      linkLabel: 'Open Needs a decision',
      linkPermission: DECISIONS,
      overdue: true,
    },
    {
      count: importOverdue.count,
      icon: AlarmClock,
      label: overdueLabel(importOverdue, 'held import', now),
      to: '/needs-a-decision',
      linkLabel: 'Open Needs a decision',
      linkPermission: DECISIONS,
      overdue: true,
    },
    // The two holds come first: each is a user waiting on a person, after being told they will
    // hear back within 48 hours. In October 2026 holds sat 3-6 days because nothing here pointed
    // at them and the per-hold alert email was missed. Same icons as the Sidebar's links to the
    // two queues, so the row and the place it leads read as one thing.
    {
      count: data.statementsHeldForTrustReview,
      icon: ShieldAlert,
      label: data.statementsHeldForTrustReview === 1
        ? 'statement is waiting for trust review'
        : 'statements are waiting for trust review',
      to: '/needs-a-decision',
      linkLabel: 'Open Needs a decision',
      linkPermission: DECISIONS,
    },
    {
      count: data.importsHeldForReview,
      icon: Clock,
      label: data.importsHeldForReview === 1
        ? 'import is held for review'
        : 'imports are held for review',
      to: '/needs-a-decision',
      linkLabel: 'Open Needs a decision',
      linkPermission: DECISIONS,
    },
    // A customer the same file failed to read for 3 times within 10 minutes, who has imported
    // nothing since (StuckCustomerService). They may still be in the app, so the row sits with the
    // holds. It is not one: no 48-hour promise, so not in the danger style.
    {
      count: extras.stuckCustomers ?? 0,
      icon: FileX2,
      label: (extras.stuckCustomers ?? 0) === 1 ? 'customer is stuck on an upload' : 'customers are stuck on an upload',
      to: '/needs-a-decision',
      linkLabel: 'Open Needs a decision',
      // Needs a decision shows the stuck list only to admins who decide held imports.
      linkPermission: 'IMPORT_TRIAGE_MANAGE',
      more: extras.stuckCustomersMore === true,
    },
    // A scheduled job that crashed, partly failed or missed its schedule fails customers quietly
    // (a deletion not done, a notification not sent), so it reads in the danger style too.
    {
      count: data.backgroundJobsNeedingAttention ?? 0,
      icon: ServerCrash,
      label: (data.backgroundJobsNeedingAttention ?? 0) === 1
        ? 'background job needs attention'
        : 'background jobs need attention',
      to: '/background-jobs',
      linkLabel: 'Open Background jobs',
      linkPermission: 'PLATFORM_DIAGNOSTICS_VIEW',
      overdue: true,
    },
    // A customer wrote in and nobody has picked it up yet (status OPEN; v1 tickets have no reply
    // thread, so "not picked up" is the honest word, not "unanswered").
    {
      count: extras.openTickets ?? 0,
      icon: LifeBuoy,
      label: (extras.openTickets ?? 0) === 1 ? 'support ticket not picked up yet' : 'support tickets not picked up yet',
      to: '/support-tickets?status=OPEN',
      linkLabel: 'Open Support Tickets',
      linkPermission: 'SUPPORT_MANAGE',
    },
    {
      count: extras.paymentsFailing ?? 0,
      icon: CreditCard,
      label: (extras.paymentsFailing ?? 0) === 1 ? 'payment failed or is past due' : 'payments failed or past due',
      to: '/subscriptions',
      linkLabel: 'Open Subscriptions',
      linkPermission: 'SUBSCRIPTION_MANAGEMENT_VIEW',
    },
    {
      count: data.importsWithSkippedRowsToday,
      icon: AlertTriangle,
      label: 'imports had skipped rows today',
      to: '/diagnostics',
      linkLabel: 'View in Diagnostics',
      linkPermission: 'PLATFORM_DIAGNOSTICS_VIEW',
    },
    {
      count: data.lockedAccounts,
      icon: Lock,
      label: 'accounts are currently locked out',
      to: '/users',
      linkLabel: 'Go to Users',
      linkPermission: 'USER_VIEW',
    },
    {
      count: data.transactionsNeedingCategoryReview,
      icon: Tag,
      label: 'transactions still need category review',
      to: null,
      linkLabel: null,
      linkPermission: null,
    },
    {
      count: data.transactionsFlaggedAsDuplicates,
      icon: Copy,
      label: 'transactions are flagged as potential duplicates',
      to: null,
      linkLabel: null,
      linkPermission: null,
    },
    // Accounts app-store review created (StoreReviewRobotRule). Users lists them, and an admin
    // marks them internal there after looking; home shows the count only, never who they are.
    {
      count: data.suspectedStoreReviewRobots ?? 0,
      icon: Bot,
      label: (data.suspectedStoreReviewRobots ?? 0) === 1
        ? 'new account looks like a store-review robot'
        : 'new accounts look like store-review robots',
      to: '/users?storeReviewRobots=true',
      linkLabel: 'Review on Users',
      linkPermission: 'USER_VIEW',
    },
  ].filter((item) => item.count > 0);
}

const NONE_OVERDUE: OverdueHolds = { count: 0, oldestHeldSince: null };

/** "held statements are past the 48-hour promise — oldest waiting 3 days"; the age is left off if
 *  the oldest time is missing or unreadable rather than shown wrong. */
function overdueLabel(overdue: OverdueHolds, noun: string, now: number): string {
  const base = overdue.count === 1
    ? `${noun} is past the 48-hour promise`
    : `${noun}s are past the 48-hour promise`;
  const since = overdue.oldestHeldSince ? Date.parse(overdue.oldestHeldSince) : NaN;
  if (Number.isNaN(since) || since > now) return base;
  const hours = Math.floor((now - since) / 3_600_000);
  const days = Math.floor(hours / 24);
  const age = days >= 1 ? `${days} day${days === 1 ? '' : 's'}` : `${hours} hour${hours === 1 ? '' : 's'}`;
  return `${base} — oldest waiting ${age}`;
}
