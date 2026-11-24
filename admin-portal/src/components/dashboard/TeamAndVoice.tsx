import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { adminAuditApi, adminFeedbackApi } from '../../api/endpoints';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { istStartOfDayIso } from '../../lib/istTime';
import { formatWhen } from '../../lib/formatWhen';
import type { FeedbackBreakdown } from '../../types';

/**
 * The admin home's "Team and voice" band (admin home redesign PR 3, spec
 * docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md): this week's feedback by
 * type, and the last things staff did. Counts and staff names only; no customer, no message text.
 * Each panel asks only when the admin can open the page it links to; the band is hidden when
 * neither applies.
 */

const FEEDBACK_TYPES: { type: string; label: string }[] = [
  { type: 'BUG', label: 'Bug' },
  { type: 'FEATURE_REQUEST', label: 'Feature request' },
  { type: 'IMPROVEMENT', label: 'Improvement' },
  { type: 'GENERAL', label: 'General' },
];

const MAX_ACTIONS = 8;

/** "USER_INTERNAL_ACCOUNT_SET" -> "User internal account set". */
export function actionInWords(action: string): string {
  const words = action.toLowerCase().split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function feedbackLine(breakdown: FeedbackBreakdown): string | null {
  const parts = FEEDBACK_TYPES
    .map(({ type, label }) => ({ label, total: breakdown.byType.find((c) => c.label === type)?.total ?? 0 }))
    .filter((p) => p.total > 0)
    .map((p) => `${p.label} ${p.total}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function PanelHeading({ title, to, label }: { title: string; to: string; label: string }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h3 className="text-sm font-semibold text-muted uppercase tracking-wide">{title}</h3>
      <Link to={to} className="text-xs text-primary font-medium">{label} →</Link>
    </div>
  );
}

function Note({ children }: { children: string }) {
  return <p className="text-sm text-muted bg-card border border-border rounded-xl2 px-4 py-4">{children}</p>;
}

export function TeamAndVoice() {
  const { hasPermission } = useAdminAuth();
  const canSeeFeedback = hasPermission('SUPPORT_MANAGE');
  const canSeeActions = hasPermission('AUDIT_VIEW');
  const feedback = useQuery({
    queryKey: ['home-feedback-this-week'],
    queryFn: () => adminFeedbackApi.breakdown(istStartOfDayIso(6)),
    enabled: canSeeFeedback,
  });
  const actions = useQuery({
    queryKey: ['home-recent-staff-actions'],
    queryFn: () => adminAuditApi.recentStaffActions(),
    enabled: canSeeActions,
  });
  if (!canSeeFeedback && !canSeeActions) return null;

  const line = feedback.data ? feedbackLine(feedback.data) : null;
  return (
    <section>
      <h2 className="text-base font-semibold text-ink mb-3">Team and voice</h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {canSeeFeedback && (
          <div>
            <PanelHeading title="Feedback this week" to="/feedback" label="Feedback" />
            {feedback.data && (line
              ? <p className="text-sm text-ink bg-card border border-border rounded-xl2 shadow-card px-4 py-4">{line}</p>
              : <Note>No feedback this week.</Note>)}
            {!feedback.data && feedback.isError && <Note>Couldn't load feedback.</Note>}
          </div>
        )}
        {canSeeActions && (
          <div>
            <PanelHeading title="Recent admin actions" to="/audit" label="Audit Log" />
            {actions.data && actions.data.length > 0 && (
              <div className="bg-card border border-border rounded-xl2 shadow-card divide-y divide-border">
                {actions.data.slice(0, MAX_ACTIONS).map((a) => (
                  <div key={a.id} className="flex flex-wrap items-baseline gap-x-2 px-4 py-2.5 text-sm">
                    <span className="font-medium text-ink">{a.actorName}</span>
                    <span className="text-ink flex-1">
                      {actionInWords(a.action)}
                      {a.count > 1 && <span className="ml-1.5 text-xs font-medium text-muted">×{a.count}</span>}
                    </span>
                    <span className="text-xs text-muted">{formatWhen(a.at)}</span>
                  </div>
                ))}
              </div>
            )}
            {actions.data && actions.data.length === 0 && <Note>No admin actions yet.</Note>}
            {!actions.data && actions.isError && <Note>Couldn't load admin actions.</Note>}
          </div>
        )}
      </div>
    </section>
  );
}
