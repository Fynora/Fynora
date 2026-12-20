import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationPreferencesApi, type NotificationPreferenceDto } from '../../api/endpoints';
import { Skeleton } from '../../design-system/Skeleton';
import { FinoraCard } from '../../design-system/FinoraCard';
import { SectionHeader } from '../../design-system/SectionHeader';

type PrefKey = `${NotificationPreferenceDto['category']}:${NotificationPreferenceDto['channel']}`;

/** noticeVersion: the wording's version, sent with each change (V306). policyAnchor: the privacy
 *  policy section a "How Fynora uses this" link under the switch opens. */
const PREF_COPY: Partial<Record<PrefKey, { label: string; description: string; noticeVersion?: string; policyAnchor?: string }>> = {
  'FINANCIAL:EMAIL': {
    label: 'Email',
    description: 'Statement and referral updates by email: a statement is ready, being checked or resolved, and referral rewards. Also one email after you sign up, if you haven\'t added a statement yet.',
  },
  'FINANCIAL:PUSH': {
    label: 'Push notifications',
    description: 'The same updates as notifications on each phone where you use the Fynora app.',
  },
  // Gate 2b (spec §6, Sid's decision (b)): reminders have their own switch, so turning them off
  // never silences "your statement is ready".
  'REMINDERS:PUSH': {
    label: 'Statement reminders',
    description: 'A push at the start of the month when a new statement has probably arrived.',
  },
  // People Part 17 (Sid, 2026-12-10): its own switch, on for everyone, so someone tired of these keeps
  // statement news and statement reminders. Lock-screen wording never names anyone or shows an amount.
  'PEOPLE:PUSH': {
    label: 'Money with people',
    description: 'Shares that came in, payments still to come, and reminders. These notifications never include names or amounts.',
  },
  // People Part 17 PR 3 (Sid, 2026-12-11): the monthly email, off until the user turns it on (D11). The
  // server lists it only for a verified address.
  'PEOPLE:EMAIL': {
    label: 'Monthly email',
    description: 'A summary of money with people at the start of each month, with names and amounts, sent to your email address. Off unless you turn it on.',
  },
  // V305: off until the user turns it on. Promotional campaigns reach only people who did.
  // V306: noticeVersion is stored with every change as the record of the wording the user agreed
  // to, and notification_notice_versions holds each version's exact words. Change the label or
  // description and you need a new version here and a new row there (NotificationNoticeVersionsIT).
  'MARKETING:PUSH': {
    label: 'Offers and news',
    description: 'Occasional push notifications about offers, discounts and new features. Off unless you turn it on.',
    noticeVersion: 'offers-news-2026-11',
    policyAnchor: 'offers-and-news',
  },
};

const keyOf = (pref: NotificationPreferenceDto): PrefKey => `${pref.category}:${pref.channel}`;

/**
 * The switch every FINANCIAL email's "Turn them off in your notification settings" line points to
 * (/app/settings?tab=notifications). Security messages -- sign-in codes, password changes, account
 * changes -- are always sent and are not listed, because the backend forces them on.
 */
export function NotificationsPane() {
  const [prefs, setPrefs] = useState<NotificationPreferenceDto[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState<PrefKey | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    notificationPreferencesApi.list().then(setPrefs).catch(() => setLoadError(true));
  }, []);

  async function toggle(pref: NotificationPreferenceDto) {
    setSaving(keyOf(pref));
    setSaveError(null);
    try {
      setPrefs(await notificationPreferencesApi.set(pref.category, pref.channel, !pref.enabled,
        PREF_COPY[keyOf(pref)]?.noticeVersion));
    } catch {
      setSaveError("We couldn't save that change. Please try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <FinoraCard>
      <SectionHeader title="Notifications" />
      {loadError ? (
        <p className="text-xs text-danger">We couldn't load your notification settings. Please try again.</p>
      ) : prefs === null ? (
        <Skeleton.Region label="Loading your notification settings">
          <Skeleton.Row className="py-3" />
          <Skeleton.Row className="py-3" />
        </Skeleton.Region>
      ) : (
        <>
          {/* A preference this build has no copy for (a newer backend) is skipped, not rendered blank. */}
          {prefs.filter((pref) => PREF_COPY[keyOf(pref)]).map((pref) => {
            const copy = PREF_COPY[keyOf(pref)]!;
            return (
              <div key={keyOf(pref)} className="flex items-center justify-between gap-4 py-3 border-b border-border">
                <div>
                  <p className="text-sm text-ink font-medium">{copy.label}</p>
                  <p className="text-xs text-muted mt-0.5">{copy.description}</p>
                  {copy.policyAnchor && (
                    <Link to={`/privacy#${copy.policyAnchor}`} className="text-xs text-primary hover:underline">
                      How Fynora uses this
                    </Link>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pref.enabled}
                  aria-label={copy.label}
                  disabled={saving !== null}
                  onClick={() => void toggle(pref)}
                  className={`w-11 h-6 rounded-full transition-colors relative flex-shrink-0 disabled:opacity-40 ${pref.enabled ? 'bg-primary' : 'bg-border'}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-card transition-transform ${pref.enabled ? 'translate-x-5' : ''}`} />
                </button>
              </div>
            );
          })}
          {saveError && <p role="alert" className="text-xs text-danger mt-3">{saveError}</p>}
          <p className="text-xs text-muted mt-3">
            Security messages — sign-in codes, password changes and account changes — are always sent,
            whatever you choose here.
          </p>
        </>
      )}
    </FinoraCard>
  );
}
