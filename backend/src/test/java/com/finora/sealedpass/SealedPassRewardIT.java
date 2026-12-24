package com.finora.sealedpass;

import com.finora.entity.ReferralGrant;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class SealedPassRewardIT extends SealedPassTestBase {

    @Autowired private SealedPassRewardService rewards;
    @Autowired private SealedPassSweep sweep;

    /** A pass from {@code sender}, claimed by someone who then saved a statement with this file hash. */
    private SealedPass claimedAndSaved(User sender, String hash) {
        SealedPass pass = pass(sender);
        User friend = friend();
        service.claim(friend.getId(), pass.getCode());
        statementImport(friend, 3, false, hash);
        return reload(pass);
    }

    private SealedPass claimedAndSaved(User sender) {
        return claimedAndSaved(sender, newHash());
    }

    private static String newHash() {
        return (UUID.randomUUID().toString() + UUID.randomUUID()).replace("-", "");
    }

    private List<ReferralGrant> grantsOf(UUID userId) {
        return grants.findByUserIdOrderByCreatedAtDesc(userId);
    }

    private List<String> messagesTo(User sender) {
        return jdbc.queryForList("SELECT message FROM notifications WHERE user_id = ? "
                + "AND type = 'SEALED_PASS_USED' AND channel = 'PUSH'", String.class, sender.getId());
    }

    @Test
    void bothGetThirtyDays() {
        User sender = sender();
        SealedPass pass = claimedAndSaved(sender);

        assertThat(rewards.useIfReady(pass.getClaimedBy())).isTrue();

        ReferralGrant friends = grantsOf(pass.getClaimedBy()).getFirst();
        assertThat(friends.getStatus()).isEqualTo(ReferralGrant.STATUS_ACTIVE);
        assertThat(friends.getTier()).isEqualTo(ReferralGrant.TIER_PLUS);
        assertThat(friends.getSource()).isEqualTo(ReferralGrant.SOURCE_SEALED_PASS);
        assertThat(friends.getExpiresAt()).isEqualTo(friends.getActivatedAt().plus(30, ChronoUnit.DAYS));
        assertThat(friends.getEarnedFromReferralId()).isNull();
        ReferralGrant senders = grantsOf(sender.getId()).getFirst();
        assertThat(senders.getStatus()).isEqualTo(ReferralGrant.STATUS_PENDING);
        assertThat(senders.getDays()).isEqualTo(30);
        assertThat(senders.getSource()).isEqualTo(ReferralGrant.SOURCE_SEALED_PASS);
        assertThat(senders.getEarnedFromReferralId()).isNull();
        SealedPass used = reload(pass);
        assertThat(used.getUsedAt()).isNotNull();
        assertThat(used.getContentHash()).isEqualTo(jdbc.queryForObject(
                "SELECT content_hash FROM statement_imports WHERE user_id = ?", String.class, pass.getClaimedBy()));
        assertThat(messagesTo(sender)).containsExactly("30 days of Plus are being added to your account.");
    }

    @Test
    void aPayingSendersFriendGetsSixtyAndTheSenderNone() {
        User sender = sender();
        subscription(sender, "PLUS", Subscription.STATUS_ACTIVE);
        SealedPass pass = claimedAndSaved(sender);

        rewards.useIfReady(pass.getClaimedBy());

        ReferralGrant friends = grantsOf(pass.getClaimedBy()).getFirst();
        assertThat(friends.getExpiresAt()).isEqualTo(friends.getActivatedAt().plus(60, ChronoUnit.DAYS));
        assertThat(grantsOf(sender.getId())).isEmpty();
        assertThat(reload(pass).getSenderRewardedAt()).isNull();
        assertThat(messagesTo(sender)).containsExactly("Your friend has 60 days of Plus.");
    }

    @Test
    void usedFourTimesAtOnceGivesOnce() throws Exception {
        User sender = sender();
        SealedPass pass = claimedAndSaved(sender);

        List<Object> results = atOnce(Collections.nCopies(4, () -> rewards.useIfReady(pass.getClaimedBy())));

        assertThat(results).filteredOn(Boolean.TRUE::equals).hasSize(1);
        assertThat(results).filteredOn(Boolean.FALSE::equals).hasSize(3);
        assertThat(grantsOf(pass.getClaimedBy())).hasSize(1);
        assertThat(grantsOf(sender.getId())).hasSize(1);
        assertThat(messagesTo(sender)).hasSize(1);
    }

    @Test
    void nothingHappensWithoutASavedStatementOrAPass() {
        User sender = sender();
        SealedPass pass = pass(sender);
        User friend = friend();
        service.claim(friend.getId(), pass.getCode());
        statementImport(friend, 0, false);

        assertThat(rewards.useIfReady(friend.getId())).isFalse();
        assertThat(rewards.useIfReady(sender.getId())).isFalse();
        assertThat(reload(pass).getUsedAt()).isNull();
    }

    private ReferralGrant running(UUID userId, Instant until) {
        ReferralGrant grant = new ReferralGrant();
        grant.setUserId(userId);
        grant.setTier(ReferralGrant.TIER_PLUS);
        grant.setStatus(ReferralGrant.STATUS_ACTIVE);
        grant.setSource(ReferralGrant.SOURCE_ADMIN_GIFT);
        grant.setExpiresAt(until);
        return grants.save(grant);
    }

    @Test
    void aFriendWithPlusAlreadyRunningGetsTheirsAfterIt() {
        SealedPass gifted = claimedAndSaved(sender());
        running(gifted.getClaimedBy(), Instant.now().plus(5, ChronoUnit.DAYS));
        SealedPass paying = claimedAndSaved(sender());
        subscription(userRepository.findById(paying.getClaimedBy()).orElseThrow(), "PLUS", Subscription.STATUS_ACTIVE);

        rewards.useIfReady(gifted.getClaimedBy());
        rewards.useIfReady(paying.getClaimedBy());

        for (SealedPass pass : List.of(gifted, paying)) {
            assertThat(grantsOf(pass.getClaimedBy())).filteredOn(g -> g.getSource().equals(ReferralGrant.SOURCE_SEALED_PASS))
                    .singleElement().extracting(ReferralGrant::getStatus).isEqualTo(ReferralGrant.STATUS_PENDING);
        }
    }

    @Test
    void plusThatEndedButIsNotYetMarkedEndedDoesNotHoldUpTheNew() {
        SealedPass pass = claimedAndSaved(sender());
        ReferralGrant ended = running(pass.getClaimedBy(), Instant.now().minus(1, ChronoUnit.MINUTES));

        rewards.useIfReady(pass.getClaimedBy());

        assertThat(grants.findById(ended.getId()).orElseThrow().getStatus()).isEqualTo(ReferralGrant.STATUS_EXPIRED);
        assertThat(grants.findByUserIdAndStatus(pass.getClaimedBy(), ReferralGrant.STATUS_ACTIVE).orElseThrow().getSource())
                .isEqualTo(ReferralGrant.SOURCE_SEALED_PASS);
    }

    @Test
    void aSenderWithPlusRunningIsToldTheirDaysWait() {
        User sender = sender();
        SealedPass pass = claimedAndSaved(sender);
        running(sender.getId(), Instant.now().plus(5, ChronoUnit.DAYS));

        rewards.useIfReady(pass.getClaimedBy());

        assertThat(messagesTo(sender)).containsExactly("Your 30 days of Plus will start when your current Plus ends.");
    }

    /** Both passes promised 30 days when they were made; the limit is still 3 a year. */
    @Test
    void twoPassesUsedTogetherAtTheLimitGiveOneMore() throws Exception {
        User sender = sender();
        SealedPass a = claimedAndSaved(sender);
        SealedPass b = claimedAndSaved(sender);
        for (int i = 0; i < 2; i++) {
            jdbc.update("INSERT INTO sealed_passes (sender_user_id, code, question, friend_days, sender_days, created_at, "
                            + "expires_at, claimed_at, used_at, sender_rewarded_at) VALUES (?, ?, 'EATING_OUT', 30, 30, "
                            + "now() - interval '90 days', now() - interval '60 days', now() - interval '80 days', "
                            + "now() - interval '80 days', now() - interval '80 days')",
                    sender.getId(), SealedPassCodes.next());
        }

        atOnce(List.of(() -> rewards.useIfReady(a.getClaimedBy()), () -> rewards.useIfReady(b.getClaimedBy())));

        assertThat(grantsOf(sender.getId())).hasSize(1);
        assertThat(grantsOf(a.getClaimedBy())).hasSize(1);
        assertThat(grantsOf(b.getClaimedBy())).hasSize(1);
        assertThat(messagesTo(sender)).containsExactlyInAnyOrder("30 days of Plus are being added to your account.",
                "You've earned your 3 free months this year.");
    }

    @Test
    void theSameFileOnTwoPassesPaysOnceEvenAtTheSameMoment() throws Exception {
        User first = sender();
        User second = sender();
        String hash = newHash();
        SealedPass a = claimedAndSaved(first, hash);
        SealedPass b = claimedAndSaved(second, hash);

        atOnce(List.of(() -> rewards.useIfReady(a.getClaimedBy()), () -> rewards.useIfReady(b.getClaimedBy())));

        assertThat(reload(a).getUsedAt()).isNotNull();
        assertThat(reload(b).getUsedAt()).isNotNull();
        assertThat(grantsOf(a.getClaimedBy()).size() + grantsOf(b.getClaimedBy()).size()).isEqualTo(1);
        assertThat(grantsOf(first.getId()).size() + grantsOf(second.getId()).size()).isEqualTo(1);
        assertThat(messagesTo(first)).hasSize(1);
        assertThat(messagesTo(second)).hasSize(1);
        assertThat(List.of(messagesTo(first).getFirst(), messagesTo(second).getFirst()))
                .contains("Thank you for sharing Fynora.");
    }

    @Test
    void aSenderWhoIsSuspendedOrGoneGetsNothingButTheFriendDoes() {
        User suspended = sender();
        SealedPass a = claimedAndSaved(suspended);
        jdbc.update("UPDATE users SET status = 'SUSPENDED' WHERE id = ?", suspended.getId());
        User gone = sender();
        SealedPass b = claimedAndSaved(gone);
        jdbc.update("UPDATE sealed_passes SET sender_user_id = NULL WHERE id = ?", b.getId());

        rewards.useIfReady(a.getClaimedBy());
        rewards.useIfReady(b.getClaimedBy());

        assertThat(grantsOf(a.getClaimedBy())).hasSize(1);
        assertThat(grantsOf(b.getClaimedBy())).hasSize(1);
        assertThat(grantsOf(suspended.getId())).isEmpty();
        assertThat(grantsOf(gone.getId())).isEmpty();
        assertThat(messagesTo(suspended)).isEmpty();
    }

    @Test
    void theHourlyCheckFindsAMissedOneEvenSwitchedOff() {
        sweep.sweep(); // other tests share this database and may have left a missed reward behind
        SealedPass pass = claimedAndSaved(sender());
        flag(false);

        assertThat(sweep.sweep()).isEqualTo(1);
        assertThat(sweep.sweep()).isZero();

        assertThat(grantsOf(pass.getClaimedBy())).hasSize(1);
    }

    /** One receipt is not a bank statement: it must not use the pass, nor stop the real first statement. */
    @Test
    void aGmailReceiptIsNotAFirstStatement() {
        SealedPass pass = pass(sender());
        User friend = friend();
        gmailReceipt(friend);
        service.claim(friend.getId(), pass.getCode());

        assertThat(rewards.useIfReady(friend.getId())).isFalse();
        assertThat(rewards.liftsLengthLimit(friend.getId())).isTrue();
        assertThat(passes.friendsWithAMissedReward()).doesNotContain(friend.getId());

        statementImport(friend, 3, false, newHash());
        assertThat(rewards.useIfReady(friend.getId())).isTrue();
        assertThat(reload(pass).getContentHash()).isNotEqualTo("a".repeat(64));
    }
}
