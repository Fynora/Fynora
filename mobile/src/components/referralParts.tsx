import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card } from './Card';
import { TextInput } from './TextInput';
import { referralsApi, type MyReferralEntry, type ReferralGrantEntry } from '../api/endpoints';
import { fmtCurrency, fmtDate } from '../lib/format';
import { toUserMessage } from '../lib/apiError';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { reportTransportFailure } from '../lib/monitoring';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { visiblePlanCode } from '../lib/planDisplay';
import { radius, spacing, useTheme } from '../theme';

// The cards both versions of Refer and earn show: ReferralsScreen's own, and the sealed pass's
// (sealed-pass/SealedPassScreen.tsx), which still owes people what they built up before it.

/** Mirrors ReferralService.MILESTONE_REFERRALS on the backend. */
export const REFERRAL_MILESTONE = 7;

function statusLabel(status: string): { text: string; color: (c: ReturnType<typeof useTheme>) => string } {
  switch (status) {
    case 'REWARDED': return { text: 'Rewarded', color: (c) => c.successInk };
    case 'SUBSCRIBED': return { text: 'Subscribed', color: (c) => c.primary };
    default: return { text: 'Registered', color: (c) => c.muted };
  }
}

/** Redeeming the earned month, for both versions of Refer and earn. */
export function useRedeem() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const redeemMutation = useMutation({
    mutationFn: (tier: 'PLUS' | 'PREMIUM') => referralsApi.redeem(tier),
    onMutate: () => setError(null),
    onSuccess: () => {
      hapticSuccess();
      return queryClient.invalidateQueries({ queryKey: ['referrals-mine'] });
    },
    onError: (err) => {
      hapticError();
      // No startedAt -- react-query owns this mutation's lifecycle, same reasoning as
      // TransactionSourceModal/TransactionExplanationModal's identical query-error reporting.
      reportTransportFailure(err, 'referrals:redeem');
      setError(toUserMessage(err, "We couldn't redeem this reward. Please try again."));
    },
  });
  return { onRedeem: () => redeemMutation.mutate('PLUS'), redeeming: redeemMutation.isPending, error };
}

/** The referral reward row -- either a progress readout (below threshold) or a redeem card
 *  (at/above threshold). There is one milestone: 7 referrals earn a free month of Plus
 *  (ReferralService.MILESTONE_REFERRALS). Mirrors web's own MilestoneRow. */
export function MilestoneRow({
  label, counter, threshold, owed, onRedeem, redeeming, error,
}: {
  label: string; counter: number; threshold: number; owed: number;
  onRedeem: () => void; redeeming: boolean; error?: string | null;
}) {
  const c = useTheme();
  if (counter >= threshold) {
    return (
      <Card style={styles.codeCard}>
        <Text style={[styles.cardLabel, { color: c.ink }]}>Your reward is ready.</Text>
        <Text style={[styles.emptyDesc, { color: c.muted }]}>Redeem one free month of {label}.</Text>
        <Pressable
          onPress={onRedeem}
          disabled={redeeming}
          style={[styles.shareButton, { backgroundColor: c.primary, opacity: redeeming ? 0.5 : 1 }]}
          accessibilityRole="button"
        >
          <Text style={[styles.shareButtonText, { color: c.onPrimary }]}>Redeem {label}</Text>
        </Pressable>
        {error && <Text style={[styles.redeemErrorText, { color: c.dangerInk }]}>{error}</Text>}
      </Card>
    );
  }
  return (
    <Card style={styles.codeCard}>
      <Text style={[styles.cardLabel, { color: c.ink }]}>
        {counter} / {threshold} referrals — 1 month of {label} free
      </Text>
      {/* A friend was refunded after the reward they helped earn was redeemed: the month is
          kept, the next referrals repay the refunded ones first (API referralsOwed; the counter
          itself never goes below 0). Mirrors web's owedText. */}
      {owed > 0 && (
        <Text style={[styles.emptyDesc, { color: c.muted }]}>
          {owed} refunded {owed === 1 ? 'payment' : 'payments'} to make up before your count goes up again.
        </Text>
      )}
    </Card>
  );
}

/**
 * "Enter a friend's code" -- for someone who signed up without one (the Google/Apple sign-up screens
 * never had the field, and the one-time ReferralCodePrompt can be skipped). Rendered only while the
 * server says canApplyCode: not already referred, never subscribed. Once a code is added the
 * refetched canApplyCode is false and this card is gone -- one code per person, ever.
 */
export function FriendCodeCard({
  title = 'Were you invited by a friend?',
  label = "Friend's referral code",
  text = "Enter your friend's referral code so they get credit. You can only use one code, and only before you first pay for a plan.",
}: { title?: string; label?: string; text?: string }) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const apply = useMutation({
    mutationFn: (value: string) => referralsApi.applyCode(value),
    onMutate: () => setError(null),
    onSuccess: () => {
      hapticSuccess();
      // The same box takes a sealed pass's code.
      void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
      return queryClient.invalidateQueries({ queryKey: ['referrals-mine'] });
    },
    onError: (err) => {
      hapticError();
      reportTransportFailure(err, 'referrals:apply-code');
      setError(toUserMessage(err, "We couldn't add this code. Please try again."));
    },
  });
  const trimmed = code.trim();
  const canSubmit = trimmed.length > 0 && !apply.isPending;

  return (
    <Card style={styles.codeCard} testID="friend-code-card">
      <Text style={[styles.cardLabel, { color: c.ink }]}>{title}</Text>
      <Text style={[styles.emptyDesc, { color: c.muted }]}>
        {text}
      </Text>
      <View style={[styles.codeRow, { backgroundColor: c.bg /* glass-exempt: code row / step icon / channel icon inside a glass card; opaque bg is its contrast */, borderColor: error ? c.danger : c.border }]}>
        <TextInput
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder={label}
          placeholderTextColor={c.muted}
          style={[styles.friendCodeInput, { color: c.ink }]}
          accessibilityLabel={label}
          onSubmitEditing={() => { if (canSubmit) apply.mutate(trimmed); }}
          returnKeyType="done"
        />
      </View>
      {error ? <Text style={[styles.redeemErrorText, { color: c.dangerInk }]}>{error}</Text> : null}
      <Pressable
        onPress={() => { if (canSubmit) apply.mutate(trimmed); }}
        disabled={!canSubmit}
        style={[styles.shareButton, { backgroundColor: c.primary, opacity: canSubmit ? 1 : 0.5 }]}
        accessibilityRole="button"
        accessibilityState={{ disabled: !canSubmit, busy: apply.isPending }}
      >
        <Text style={[styles.shareButtonText, { color: c.onPrimary }]}>{apply.isPending ? 'Adding…' : 'Add code'}</Text>
      </Pressable>
    </Card>
  );
}

/** Free months earned: running now, or waiting. Nothing when there are none. */
export function GrantsCard({ grants }: { grants: ReferralGrantEntry[] }) {
  const c = useTheme();
  if (!grants.some((g) => g.status === 'ACTIVE' || g.status === 'PENDING')) return null;
  return (
    <Card style={styles.codeCard}>
      <Text style={[styles.cardLabel, { color: c.ink }]}>Your rewards</Text>
      {grants.filter((g) => g.status === 'ACTIVE').map((g) => (
        <View key={g.id} style={styles.rewardRow}>
          <Text style={[styles.rewardLabel, { color: c.ink }]}>{visiblePlanCode(g.tier) === 'PREMIUM' ? 'Premium' : 'Plus'} active</Text>
          {g.expiresAt && <Text style={[styles.rewardMeta, { color: c.muted }]}>until {fmtDate(g.expiresAt)}</Text>}
        </View>
      ))}
      {/* Oldest-first among PENDING grants -- grants comes back newest-first, but the
          sweep activates queued grants FIFO (oldest first), so this order matches which one
          actually activates next. */}
      {[...grants].filter((g) => g.status === 'PENDING').reverse().map((g) => (
        <View key={g.id} style={styles.rewardRow}>
          <Text style={[styles.rewardLabel, { color: c.ink }]}>{visiblePlanCode(g.tier) === 'PREMIUM' ? 'Premium' : 'Plus'} queued</Text>
          {/* A grant queues while the user is already on that plan -- paying for it, or on
              another free month -- and the hourly sweep starts it once they are not. For a
              paying subscriber that can be never, so "activates automatically" misled. */}
          <Text style={[styles.rewardMeta, { color: c.muted }]}>
            starts once you&apos;re no longer on {visiblePlanCode(g.tier) === 'PREMIUM' ? 'Premium' : 'Plus'}
          </Text>
        </View>
      ))}
    </Card>
  );
}

export function ReferralList({ referrals }: { referrals: MyReferralEntry[] }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  return (
    <Card style={styles.referralListCard}>
      {referrals.map((r: MyReferralEntry, i: number) => {
        const status = statusLabel(r.status);
        return (
          <View
            key={r.referralId}
            style={[styles.referralRow, i > 0 && { borderTopWidth: 1, borderTopColor: c.border }]}
          >
            <View style={styles.referralInfo}>
              <Text style={[styles.referralName, { color: c.ink }]} numberOfLines={largeText ? 2 : 1}>
                {r.referredUserFullName ?? 'A new user'}
              </Text>
              <Text style={[styles.referralMeta, { color: c.muted }]}>
                Joined {fmtDate(r.createdAt)}{r.reward != null ? ` · Earned ${fmtCurrency(r.reward)}` : ''}
              </Text>
            </View>
            <Text style={[styles.referralStatus, { color: status.color(c) }]}>{status.text}</Text>
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  codeCard: { gap: spacing.sm },
  cardLabel: { fontSize: 13, fontWeight: '600' },
  codeRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1, borderRadius: radius.md, paddingLeft: spacing.md, paddingRight: spacing.xs, minHeight: 52,
  },
  friendCodeInput: { flex: 1, fontSize: 16, letterSpacing: 1, minHeight: 48 },
  shareButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: radius.md, minHeight: 48,
  },
  shareButtonText: { fontSize: 14, fontWeight: '600' },
  emptyDesc: { fontSize: 12.5, lineHeight: 17 },
  referralListCard: { padding: 0 },
  referralRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  referralInfo: { flex: 1, minWidth: 0 },
  referralName: { fontSize: 13.5, fontWeight: '600' },
  referralMeta: { fontSize: 11.5, marginTop: 2 },
  referralStatus: { fontSize: 10.5, fontWeight: '700', textTransform: 'uppercase' },
  redeemErrorText: { fontSize: 12, marginTop: 4 },
  rewardRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 2 },
  rewardLabel: { fontSize: 13, fontWeight: '600' },
  rewardMeta: { fontSize: 11.5 },
});
