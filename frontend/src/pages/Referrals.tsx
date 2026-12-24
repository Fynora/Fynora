import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Gift, Copy, Check, Users } from 'lucide-react';
import { passApi, referralsApi } from '../api/endpoints';
import { Button, FinoraCard, EmptyState } from '../design-system';
import {
  FriendCodeCard, GrantsCard, MilestoneRow, REFERRAL_MILESTONE, ReferralList, fmt, useRedeem,
} from '../components/referralParts';
import { SealedPassScreen } from '../sealed-pass/SealedPassScreen';
import { UpgradeCelebration } from '../components/UpgradeCelebration';
import { visiblePlanCode } from '../lib/planDisplay';
import { safeStorage } from '../lib/safeStorage';

// A grant activates asynchronously via the backend's nightly sweep (design spec section 6.4:
// "fires ... at the moment a grant activates ... not at redemption"), so there's no synchronous
// "just redeemed" moment to hang the animation off of -- this page has to notice an ACTIVE grant
// it hasn't shown the celebration for yet, whenever it happens to load. Persisted per-browser (not
// per-account server-side) so a user who checks Refer & Earn from a second device still sees it
// there once, independently -- an acceptable trade-off for a one-time celebratory moment, not
// something requiring cross-device dedup.
const SEEN_ACTIVE_GRANTS_KEY = 'finora_seen_active_referral_grants';

/**
 * Refer & Earn -- a user's own shareable code, their referrals, and their wallet balance. The
 * reward AMOUNT a referral eventually earns is set by an admin (ReferralService.creditReward's
 * own doc comment explains why), so this page shows whatever REWARDED referrals actually earned
 * -- it never predicts or advertises a number up front.
 */
function ReferralLinkScreen() {
  const [copied, setCopied] = useState(false);
  const { data: mine, isLoading } = useQuery({
    queryKey: ['referrals-mine'],
    queryFn: () => referralsApi.mine(),
  });
  const redeem = useRedeem();

  const [celebratingTier, setCelebratingTier] = useState<'PLUS' | 'PREMIUM' | null>(null);
  useEffect(() => {
    if (!mine) return;
    let seen: string[] = [];
    try {
      seen = JSON.parse(safeStorage.getItem(SEEN_ACTIVE_GRANTS_KEY) ?? '[]');
    } catch {
      seen = [];
    }
    const newlyActive = mine.grants.find((g) => g.status === 'ACTIVE' && !seen.includes(g.id));
    if (!newlyActive) return;
    setCelebratingTier(newlyActive.tier);
    safeStorage.setItem(SEEN_ACTIVE_GRANTS_KEY, JSON.stringify([...seen, newlyActive.id]));
    const timer = setTimeout(() => setCelebratingTier(null), 3000);
    return () => clearTimeout(timer);
  }, [mine]);

  const shareLink = mine ? `${window.location.origin}/register?ref=${mine.code}` : '';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable (older browser, insecure context) -- the link is already
      // visible in the field below for a manual select-and-copy, so there's nothing more useful
      // to do than leave it there.
    }
  }

  const referrals = mine?.referrals ?? [];

  return (
    <div className="space-y-4">
      <div className="mb-2">
        <h1 className="text-xl font-bold text-ink">Refer & Earn</h1>
        <p className="text-sm text-muted">
          Share Fynora with friends. When {REFERRAL_MILESTONE} of them subscribe to Plus, you can redeem a month of Plus free.
        </p>
      </div>

      {celebratingTier && (
        <div className="flex justify-center py-2">
          <UpgradeCelebration tier={visiblePlanCode(celebratingTier)} />
        </div>
      )}

      <FinoraCard padding="lg">
        <div className="flex items-center gap-2.5 mb-3">
          <div className="w-9 h-9 rounded-full bg-primary-light flex items-center justify-center">
            <Gift size={16} className="text-primary" />
          </div>
          <div>
            <p className="text-sm font-semibold text-ink">Your referral link</p>
            <p className="text-xs text-muted">Anyone who signs up with this link shows up in your referrals.</p>
          </div>
        </div>
        {isLoading ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={shareLink}
              className="flex-1 min-w-0 border border-border rounded-lg px-3 py-2 text-sm bg-bg text-ink"
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 bg-primary text-on-primary text-xs font-semibold rounded-lg px-3 py-2 flex-shrink-0"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
      </FinoraCard>

      {mine?.canApplyCode && <FriendCodeCard />}

      <FinoraCard padding="lg">
        <p className="text-xs uppercase text-muted mb-1">Earned from referrals</p>
        <p className="text-2xl font-bold text-ink">{isLoading ? '—' : fmt(mine?.walletBalance ?? 0)}</p>
      </FinoraCard>

      {mine && <GrantsCard grants={mine.grants} />}

      {mine && (
        <>
          {/* The one reward: 7 referrals -> a free month of Plus. The API still names this
              counter premiumMilestoneCounter (it used to track a 7-referral Premium reward);
              plusMilestoneCounter is always 0 now. This row must always render: redemption is
              self-service and the backend's "Open Fynora to redeem it now" email/push at the 7th
              referral points here. */}
          <MilestoneRow
            label="Plus" counter={mine.premiumMilestoneCounter} threshold={REFERRAL_MILESTONE}
            owed={mine.referralsOwed ?? 0}
            {...redeem}
          />
        </>
      )}

      {!isLoading && referrals.length === 0 ? (
        <FinoraCard padding="lg">
          <EmptyState
            icon={Users}
            iconBg="bg-accent-blue-bg"
            iconColor="text-accent-blue"
            title="No referrals yet"
            desc="Share your link above — when a friend signs up with it, they'll show up here."
          />
        </FinoraCard>
      ) : (
        <ReferralList referrals={referrals} />
      )}
    </div>
  );
}

/** The sealed pass while its switch is on, the referral link while it is off. */
export default function Referrals() {
  const { data: passes, isError, isFetching, refetch } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  if (passes) return passes.enabled ? <SealedPassScreen passes={passes} /> : <ReferralLinkScreen />;
  if (!isError) return <p className="text-sm text-muted" role="status">Loading…</p>;
  // Not a guess at either screen: the old one would offer a rule new people no longer get.
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">We couldn&apos;t load this page. Please try again.</p>
      <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>Try again</Button>
    </div>
  );
}
