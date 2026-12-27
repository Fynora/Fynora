import { Link } from 'react-router-dom';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import type { FreePlanLimitNotice } from '../../api/endpoints';
import { trackNavigation } from '../../lib/trackNavigation';

/** "October 2026" from a yyyy-mm-dd date. */
export function monthName(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

/** Why a re-import offers one month of a longer file: it was imported as only its latest month, and
 *  the Free plan imports one month per statement. The server sends only that month's rows. */
export function ReimportOnlyMonthNotice({ month }: { month: string }) {
  return (
    <div data-testid="reimport-only-month" role="status" className="mt-3 pt-3 border-t border-border space-y-1.5">
      <p className="text-sm text-ink">Only {month} can be re-imported.</p>
      <p className="text-xs text-muted">
        You imported only {month} from this statement. The Free plan imports one month per statement, so the other months
        in this file are left out. With Plus, you can re-import the whole statement.
      </p>
      <Link
        to="/app/billing"
        onClick={() => trackNavigation('subscription', 'contextual')}
        className="inline-block text-xs font-semibold underline text-ink"
      >
        See Plus
      </Link>
    </div>
  );
}

/**
 * The Free one-month limit, told at the top of the review step as soon as a statement is staged
 * (FreePlanLimitNotice) instead of only when Import is pressed after a full review. The message is
 * the backend's own refusal text, dates included, so this and the refusal can never disagree.
 *
 * "I've upgraded" exists for someone who upgraded in another tab: the notice was judged on the plan
 * when this review opened, and reloading the page would lose their review. It only re-enables the
 * button -- the backend checks the plan again at Import and refuses if it still applies.
 */
export function FreePlanLimitBanner({
  notice,
  overridden,
  onOverride,
  latestMonthOnly,
  onLatestMonthOnly,
  onUndoLatestMonthOnly,
}: {
  notice: FreePlanLimitNotice;
  overridden: boolean;
  onOverride: () => void;
  latestMonthOnly: boolean;
  onLatestMonthOnly: () => void;
  onUndoLatestMonthOnly: () => void;
}) {
  const month = notice.latestMonthFrom ? monthName(notice.latestMonthFrom) : null;
  const monthRows = notice.latestMonthRows ?? 0;
  const transactions = `${monthRows} ${monthRows === 1 ? 'transaction' : 'transactions'}`;
  const plans = (
    <Link
      to="/app/billing"
      onClick={() => trackNavigation('subscription', 'contextual')}
      className="font-semibold underline text-ink"
    >
      See Plus
    </Link>
  );

  // Chosen: say what is being imported, why the rest is left out, and what Plus would do instead.
  if (latestMonthOnly && month) {
    return (
      <div
        data-testid="free-plan-limit-notice"
        role="status"
        className="bg-card border border-border rounded-xl2 px-5 py-3.5 flex items-start gap-2.5"
      >
        <CheckCircle2 size={16} className="text-success flex-shrink-0 mt-0.5" />
        <div className="space-y-1.5">
          <p className="text-sm text-ink">
            Selected for import: {month} ({transactions}).
          </p>
          <p className="text-xs text-muted">
            The Free plan imports one month per statement, so the other months in this file are left out. With Plus,
            you can import the whole statement in one go.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {plans}
            <button type="button" onClick={onUndoLatestMonthOnly} className="underline text-muted">
              Undo
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="free-plan-limit-notice"
      role="alert"
      className="bg-warning-bg border border-warning/30 rounded-xl2 px-5 py-3.5 flex items-start gap-2.5"
    >
      <AlertTriangle size={16} className="text-warning flex-shrink-0 mt-0.5" />
      <div className="space-y-1.5">
        <p className="text-sm text-ink">{notice.message}</p>
        <p className="text-xs text-muted">
          {month
            ? `The Free plan imports one month per statement. Import just ${month} now, or upgrade to Plus to import the whole statement.`
            : 'On the Free plan you can import a statement covering up to one month. Upload a shorter statement or upgrade to Plus.'}
          {' '}Your upload stays under "Unfinished imports" for 48 hours.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {month && monthRows > 0 && (
            <button
              type="button"
              onClick={onLatestMonthOnly}
              data-testid="import-latest-month"
              className="font-semibold rounded-lg px-3 py-1.5 bg-primary text-on-primary"
            >
              Import only {month} ({transactions})
            </button>
          )}
          {plans}
          {!overridden && (
            <button type="button" onClick={onOverride} className="underline text-muted">
              I've already upgraded
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
