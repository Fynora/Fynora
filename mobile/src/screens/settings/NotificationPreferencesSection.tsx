import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppSwitch } from '../../components/AppSwitch';
import { LoadFailed } from '../../components/LoadFailed';
import { NotificationPreferencesRowsSkeleton } from '../../components/skeletons/ScreenSkeletons';
import { SkeletonGroup } from '../../components/skeletons/Skeletons';
import { notificationPreferencesApi, type NotificationPreference } from '../../api/endpoints';
import { openWebUrl } from '../../lib/webUrl';
import { spacing, useTheme } from '../../theme';

type PrefKey = `${NotificationPreference['category']}:${NotificationPreference['channel']}`;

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

const keyOf = (pref: NotificationPreference): PrefKey => `${pref.category}:${pref.channel}`;

/**
 * Mobile counterpart to web's settings/NotificationsPane -- the switch a FINANCIAL email's "Turn
 * them off in your notification settings" line is about. Self-contained like AppLockSection: its
 * own fetch, loading and error state, dropped into SettingsGeneralScreen. Security messages are not
 * listed because the backend always sends them.
 */
export function NotificationPreferencesSection() {
  const c = useTheme();
  const [prefs, setPrefs] = useState<NotificationPreference[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Bumped by "Try again" to run the load below once more.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    notificationPreferencesApi.list()
      .then((p) => { if (!cancelled) setPrefs(p); })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [attempt]);

  function retryLoad() {
    setLoadError(false);
    setPrefs(null);
    setAttempt((a) => a + 1);
  }

  async function toggle(pref: NotificationPreference, next: boolean) {
    setSaving(true);
    setSaveError(null);
    try {
      setPrefs(await notificationPreferencesApi.set(pref.category, pref.channel, next,
        PREF_COPY[keyOf(pref)]?.noticeVersion));
    } catch {
      setSaveError("We couldn't save that change. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={[styles.section, { borderTopColor: c.border }]}>
      <Text style={[styles.heading, { color: c.ink }]}>Notifications</Text>
      {loadError ? (
        <LoadFailed message="We couldn't load your notification settings. Please try again." tone="danger" onRetry={retryLoad} />
      ) : prefs === null ? (
        <SkeletonGroup>
          <NotificationPreferencesRowsSkeleton />
        </SkeletonGroup>
      ) : (
        <>
          {/* A preference this build has no copy for (a newer backend) is skipped, not rendered blank --
              matters more here than on web, since an installed app can lag the backend for months. */}
          {prefs.filter((pref) => PREF_COPY[keyOf(pref)]).map((pref) => {
            const copy = PREF_COPY[keyOf(pref)]!;
            return (
              <View key={keyOf(pref)} style={[styles.row, { borderBottomColor: c.border }]}>
                <View style={styles.rowMain}>
                  <Text style={[styles.rowTitle, { color: c.ink }]}>{copy.label}</Text>
                  <Text style={[styles.meta, { color: c.mutedInk }]}>{copy.description}</Text>
                  {copy.policyAnchor ? (
                    <Text
                      accessibilityRole="link"
                      onPress={() => openWebUrl(`/privacy#${copy.policyAnchor}`)}
                      style={[styles.meta, { color: c.primary }]}
                    >
                      How Fynora uses this
                    </Text>
                  ) : null}
                </View>
                <AppSwitch
                  value={pref.enabled}
                  onValueChange={(next) => void toggle(pref, next)}
                  disabled={saving}
                  trackColor={{ true: c.primary, false: c.border }}
                  // Same reason as AppLockSection: a white thumb vanishes on dark mode's light track.
                  thumbColor={pref.enabled ? c.onPrimary : undefined}
                  accessibilityLabel={copy.label}
                />
              </View>
            );
          })}
          {saveError ? <Text style={[styles.meta, { color: c.dangerInk }]}>{saveError}</Text> : null}
          <Text style={[styles.meta, { color: c.mutedInk, marginTop: spacing.sm }]}>
            Security messages — sign-in codes, password changes and account changes — are always sent, whatever you choose here.
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.lg, paddingTop: spacing.md },
  heading: { fontSize: 14, fontWeight: '700', marginBottom: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, marginRight: spacing.sm },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  meta: { fontSize: 12, marginTop: 2 },
});
