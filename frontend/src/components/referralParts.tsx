import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { referralsApi, type MyReferralEntry, type ReferralGrantEntry } from '../api/endpoints';
import { FinoraCard } from '../design-system';
import { visiblePlanCode } from '../lib/planDisplay';
import { formatDate } from '../utils/date';

/** The pieces of the seven-friend program: the whole Refer and earn page while the sealed pass is
 *  switched off, and its "Earlier referrals" part while it is on. */

export function fmt(amount: number) {
  return '₹' + Math.round(amount).toLocaleString('en-IN');
}

function statusLabel(status: string) {
  switch (status) {
    case 'REWARDED': return { text: 'Rewarded', className: 'text-success bg-success-bg' };
    case 'SUBSCRIBED': return { text: 'Subscribed', className: 'text-primary bg-primary-light' };
    default: return { text: 'Registered', className: 'text-muted bg-bg' };
  }
}

const REFERRAL_TEXT = "Enter your friend's referral code so they get credit. You can only use one code, and only before you first pay for a plan.";

/**
 * "Enter a friend's code" -- for someone who signed up without one (Google/Apple sign-up has no code
 * field, and the one-time ReferralCodePrompt can be skipped). Shown only while the server says
 * canApplyCode: not already referred, never subscribed. After a code is added the refetched
 * canApplyCode is false and this card is gone -- one code per person, ever. Mirrors mobile.
 */
export function FriendCodeCard({ title = 'Were you invited by a friend?', text = REFERRAL_TEXT, label = "Friend's referral code" }: {
  title?: string; text?: string; label?: string;
}) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const apply = useMutation({
    mutationFn: (value: string) => referralsApi.applyCode(value),
    onMutate: () => setError(null),
    onSuccess: () => {
      // The box takes a pass code too.
      void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
      return queryClient.invalidateQueries({ queryKey: ['referrals-mine'] });
    },
    onError: (e: any) => setError(e?.response?.data?.message ?? "We couldn't add this code. Please try again."),
  });
  const trimmed = code.trim();
  const canSubmit = trimmed.length > 0 && !apply.isPending;

  return (
    <section data-testid="friend-code-card">
    <FinoraCard padding="lg">
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="text-xs text-muted mb-3">{text}</p>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) apply.mutate(trimmed);
        }}
      >
        <label htmlFor="friend-code-input" className="sr-only">{label}</label>
        <input
          id="friend-code-input"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          autoComplete="off"
          placeholder={label}
          className="flex-1 min-w-0 border border-border rounded-lg px-3 py-2 text-sm bg-bg text-ink tracking-wider"
        />
        <button
          type="submit"
          disabled={!canSubmit}
          className="bg-primary text-on-primary text-xs font-semibold rounded-lg px-3 py-2 flex-shrink-0 disabled:opacity-50"
        >
          {apply.isPending ? 'Adding…' : 'Add code'}
        </button>
      </form>
      {error && <p className="text-xs text-danger mt-2" role="alert">{error}</p>}
    </FinoraCard>
    </section>
  );
}

/** Mirrors ReferralService.MILESTONE_REFERRALS on the backend. */
export const REFERRAL_MILESTONE = 7;

/** The referral reward row -- either a progress bar (below threshold) or a redeem card (at/above
 *  threshold). There is one milestone: 7 referrals earn a free month of Plus. */
/** "N refunded referrals to make up": a friend was refunded after the reward they helped earn
 *  was redeemed. The month is kept; the next referrals repay the refunded ones first (the API's
 *  referralsOwed -- premiumMilestoneCounter itself never goes below 0). */
export function owedText(owed: number): string {
  return `${owed} refunded ${owed === 1 ? 'payment' : 'payments'} to make up before your count goes up again.`;
}

export function MilestoneRow({
  label, counter, threshold, owed, onRedeem, redeeming, error,
}: {
  label: string; counter: number; threshold: number; owed: number;
  onRedeem: () => void; redeeming: boolean; error?: string | null;
}) {
  if (counter >= threshold) {
    return (
      <FinoraCard padding="lg">
        <p className="text-sm font-semibold text-ink mb-2">Your reward is ready.</p>
        <p className="text-xs text-muted mb-3">Redeem one free month of {label}.</p>
        <button
          type="button"
          className="text-sm font-semibold px-4 py-2 rounded-lg bg-primary text-on-primary disabled:opacity-50"
          disabled={redeeming}
          onClick={onRedeem}
        >
          Redeem {label}
        </button>
        {error && <p className="text-xs text-danger mt-2">{error}</p>}
      </FinoraCard>
    );
  }
  const pct = Math.min(100, Math.round((counter / threshold) * 100));
  return (
    <FinoraCard padding="lg">
      <p className="text-sm font-semibold text-ink mb-2">
        {counter} / {threshold} referrals — 1 month of {label} free
      </p>
      <div className="h-2 rounded-full bg-bg overflow-hidden">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      {owed > 0 && <p className="text-xs text-muted mt-2">{owedText(owed)}</p>}
    </FinoraCard>
  );
}


/** Free months earned: running now, or waiting for the plan they are already on to end. */
export function GrantsCard({ grants }: { grants: ReferralGrantEntry[] }) {
  if (!grants.some((g) => g.status === 'ACTIVE' || g.status === 'PENDING')) return null;
  return (
    <FinoraCard padding="lg">
      <p className="text-xs uppercase text-muted mb-2">Your rewards</p>
      <div className="space-y-2">
        {grants
          .filter((g) => g.status === 'ACTIVE')
          .map((g) => (
            <div key={g.id} className="flex items-center justify-between text-sm">
              <span className="text-ink font-medium">{visiblePlanCode(g.tier) === 'PREMIUM' ? 'Premium' : 'Plus'} active</span>
              {g.expiresAt && <span className="text-xs text-muted">until {formatDate(g.expiresAt)}</span>}
            </div>
          ))}
        {/* Oldest-first among PENDING grants -- grants itself comes back newest-first,
            but the sweep activates queued grants FIFO (oldest first), so this order matches
            which one actually activates next. */}
        {[...grants].filter((g) => g.status === 'PENDING').reverse().map((g) => (
          <div key={g.id} className="flex items-center justify-between text-sm">
            <span className="text-ink font-medium">{visiblePlanCode(g.tier) === 'PREMIUM' ? 'Premium' : 'Plus'} queued</span>
            {/* A grant queues while the user is already on that plan -- paying for it, or on
                another free month -- and the hourly sweep starts it once they are not. For a
                paying subscriber that can be never, so "activates automatically" misled. */}
            <span className="text-xs text-muted">
              starts once you&apos;re no longer on {visiblePlanCode(g.tier) === 'PREMIUM' ? 'Premium' : 'Plus'}
            </span>
          </div>
        ))}
      </div>
    </FinoraCard>
  );
}

export function ReferralList({ referrals }: { referrals: MyReferralEntry[] }) {
  return (
    <div className="bg-card rounded-xl2 shadow-card border border-border overflow-hidden">
      <div className="divide-y divide-border">
        {referrals.map((r) => {
          const status = statusLabel(r.status);
          return (
            <div key={r.referralId} className="px-5 py-3.5 flex items-center justify-between gap-4 flex-wrap">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink truncate">{r.referredUserFullName ?? 'A new user'}</p>
                <p className="text-xs text-muted">
                  Joined {formatDate(r.createdAt)}{r.reward != null ? ` · Earned ${fmt(r.reward)}` : ''}
                </p>
              </div>
              <span className={`text-2xs uppercase font-semibold rounded px-2 py-1 ${status.className}`}>
                {status.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Redeeming the earned month: what MilestoneRow needs. */
export function useRedeem() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => referralsApi.redeem('PLUS'),
    onMutate: () => setError(null),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['referrals-mine'] }),
    onError: (e: any) => setError(e.response?.data?.message ?? "We couldn't redeem this reward. Please try again."),
  });
  return { onRedeem: () => mutation.mutate(), redeeming: mutation.isPending, error };
}
