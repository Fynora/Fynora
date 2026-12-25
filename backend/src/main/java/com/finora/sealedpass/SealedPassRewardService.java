package com.finora.sealedpass;

import com.finora.activation.ReportingDay;
import com.finora.entity.ReferralGrant;
import com.finora.entity.User;
import com.finora.imports.FirstStatementPass;
import com.finora.notification.api.NotificationRequest;
import com.finora.notification.api.NotificationService;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.domain.NotificationType;
import com.finora.repository.ReferralGrantRepository;
import com.finora.repository.UserRepository;
import com.finora.service.EntitlementService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Uses a claimed pass once its friend has saved a statement: gives both people their Plus and tells
 * the sender. Everything is one transaction, so a failure leaves the pass unused and
 * {@link SealedPassSweep} tries again within the hour.
 *
 * <p>Does not look at the SEALED_PASS switch: a claimed pass is a promise already made.
 */
@Service
public class SealedPassRewardService implements FirstStatementPass {

    private final SealedPassRepository passes;
    private final SealedPassService passService;
    private final ReferralGrantRepository grants;
    private final EntitlementService entitlements;
    private final UserRepository users;
    private final NotificationService notifications;
    private final ReportingDay reportingDay;

    public SealedPassRewardService(SealedPassRepository passes, SealedPassService passService,
                                   ReferralGrantRepository grants, EntitlementService entitlements,
                                   UserRepository users, NotificationService notifications, ReportingDay reportingDay) {
        this.passes = passes;
        this.passService = passService;
        this.grants = grants;
        this.entitlements = entitlements;
        this.users = users;
        this.notifications = notifications;
        this.reportingDay = reportingDay;
    }

    @Override
    @Transactional(readOnly = true)
    public boolean liftsLengthLimit(UUID userId) {
        return passes.existsByClaimedByAndUsedAtIsNull(userId) && !passService.hasSavedAStatement(userId);
    }

    /** A new transaction: this runs after a confirm's commit, while that one is still attached. */
    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void statementSaved(UUID userId) {
        use(userId);
    }

    /** @return true when this call used the pass; false when there is none waiting, or nothing saved yet. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean useIfReady(UUID userId) {
        return use(userId);
    }

    /**
     * Locks, in this order everywhere: the pass row (one use of this pass), the file (one reward per
     * file), then the sender (one count of their yearly rewards).
     */
    private boolean use(UUID friendId) {
        SealedPass pass = passes.findWaitingForUpdate(friendId).orElse(null);
        if (pass == null) return false;
        SealedPassRepository.FirstStatement statement = passes.firstSavedStatement(friendId).orElse(null);
        if (statement == null) return false;

        Instant now = reportingDay.now();
        passes.lock("sealed-pass-file:" + statement.getContentHash());
        boolean fileAlreadyRewarded = passes.existsByContentHashAndFriendRewardedAtIsNotNull(statement.getContentHash());
        pass.use(statement.getId(), statement.getContentHash(), now);
        if (!fileAlreadyRewarded) {
            giveFriend(pass, now);
            pass.rewardFriend(now);
        }

        User sender = pass.getSenderUserId() == null ? null : users.findById(pass.getSenderUserId())
                .filter(u -> User.STATUS_ACTIVE.equals(u.getStatus())).orElse(null);
        if (sender != null) tell(sender.getId(), pass, rewardSender(sender.getId(), pass, fileAlreadyRewarded, now));
        passes.save(pass);
        return true;
    }

    /** @return the sentence that tells the sender what they got. */
    private String rewardSender(UUID senderId, SealedPass pass, boolean fileAlreadyRewarded, Instant now) {
        if (fileAlreadyRewarded) return "Thank you for sharing Fynora.";
        if (pass.getSenderDays() == 0 && pass.getFriendDays() > 30) {
            return "Your friend has " + pass.getFriendDays() + " days of Plus.";
        }
        passes.lock(SealedPassService.senderKey(senderId));
        if (pass.getSenderDays() == 0 || passService.rewardsInTheLastYear(senderId, now) >= SealedPassService.REWARDS_PER_YEAR) {
            return "You've earned your " + SealedPassService.REWARDS_PER_YEAR + " free months this year.";
        }
        boolean hasPlusNow = hasPlus(senderId);
        // Always waiting: ReferralGrantSweepService starts it within the hour, or when the Plus they
        // have now ends.
        grants.save(grant(senderId, pass.getSenderDays(), now));
        pass.rewardSender(now);
        return hasPlusNow
                ? "Your " + pass.getSenderDays() + " days of Plus will start when your current Plus ends."
                : pass.getSenderDays() + " days of Plus are being added to your account.";
    }

    /** Starts at once, so the friend sees Plus with their answer; waits only behind Plus they already have. */
    private void giveFriend(SealedPass pass, Instant now) {
        UUID friendId = pass.getClaimedBy();
        ReferralGrant grant = grant(friendId, pass.getFriendDays(), now);
        if (!hasPlus(friendId)) {
            // A grant that has ended keeps ACTIVE until the hourly sweep, and only one may be ACTIVE.
            grants.findByUserIdAndStatus(friendId, ReferralGrant.STATUS_ACTIVE).ifPresent(ended -> {
                ended.setStatus(ReferralGrant.STATUS_EXPIRED);
                ended.setUpdatedAt(now);
                grants.saveAndFlush(ended);
            });
            grant.setStatus(ReferralGrant.STATUS_ACTIVE);
            grant.setActivatedAt(now);
            grant.setExpiresAt(now.plus(pass.getFriendDays(), ChronoUnit.DAYS));
        }
        grants.save(grant);
    }

    private static ReferralGrant grant(UUID userId, int days, Instant now) {
        ReferralGrant grant = new ReferralGrant();
        grant.setUserId(userId);
        grant.setTier(ReferralGrant.TIER_PLUS);
        grant.setStatus(ReferralGrant.STATUS_PENDING);
        grant.setSource(ReferralGrant.SOURCE_SEALED_PASS);
        grant.setDays(days);
        grant.setUpdatedAt(now);
        return grant;
    }

    /** Plus or better today, paid, on trial or free. */
    private boolean hasPlus(UUID userId) {
        return ReferralGrant.tierRank(entitlements.planCodeFor(userId)) > 0;
    }

    private void tell(UUID senderId, SealedPass pass, String detail) {
        notifications.request(NotificationRequest.of(senderId, NotificationType.SEALED_PASS_USED,
                NotificationCategory.FINANCIAL, NotificationPriority.NORMAL, "SEALED_PASS_USED_" + pass.getId(),
                Set.of(NotificationChannel.PUSH, NotificationChannel.EMAIL), Map.of("detail", detail)));
    }
}
