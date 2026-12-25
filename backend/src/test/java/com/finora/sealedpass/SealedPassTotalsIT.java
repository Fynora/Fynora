package com.finora.sealedpass;

import com.fasterxml.jackson.databind.JsonNode;
import com.finora.entity.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The admin totals. Passes are cleared before each test and every date is in 2020, away from most rows
 * other tests leave in the shared tables. Users are not cleared, and another class may leave some in the
 * same weeks, so a count of ordinary sign-ups is compared with the count before the test added its own.
 */
class SealedPassTotalsIT extends SealedPassTestBase {

    /** A Wednesday, noon in India. */
    private static final Instant CLAIMED = Instant.parse("2020-03-04T06:30:00Z");
    private static final Duration WEEK = Duration.ofDays(7);
    private static final Duration MONTH = Duration.ofDays(30);

    @BeforeEach
    void noPasses() {
        jdbc.update("DELETE FROM sealed_passes");
        pinTo(CLAIMED.plus(Duration.ofDays(100)));
    }

    private static OffsetDateTime at(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }

    /** A pass made two days before it was claimed; {@code friend} and {@code used} may be null. */
    private void row(User sender, User friend, Instant claimed, Instant used) {
        Instant made = (claimed == null ? CLAIMED : claimed).minus(Duration.ofDays(2));
        jdbc.update("INSERT INTO sealed_passes (sender_user_id, code, question, friend_days, sender_days, created_at, "
                        + "expires_at, claimed_by, claimed_at, used_at, content_hash) VALUES (?, ?, 'EATING_OUT', 30, 30, ?, ?, ?, ?, ?, ?)",
                sender == null ? null : sender.getId(), SealedPassCodes.next(), at(made), at(made.plus(MONTH)),
                friend == null ? null : friend.getId(), at(claimed), at(used), used == null ? null : "f".repeat(64));
    }

    private User joined(Instant when) {
        User user = friend();
        jdbc.update("UPDATE users SET created_at = ? WHERE id = ?", at(when), user.getId());
        return user;
    }

    private void file(User user, Instant when, String hash) {
        UUID id = statementImport(user, 3, false, hash);
        jdbc.update("UPDATE statement_imports SET imported_at = ?, created_at = ? WHERE id = ?", at(when), at(when), id);
    }

    private User admin() {
        User admin = user("Totals Admin", true);
        admin.setRole("ADMIN");
        admin.setAccountScope(User.SCOPE_ADMIN);
        return userRepository.save(admin);
    }

    private JsonNode totals() {
        var response = call(HttpMethod.GET, "/api/v1/admin/referrals/sealed-passes", admin(), null);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return data(response);
    }

    private static void counts(JsonNode totals, Object... namesAndValues) {
        for (int i = 0; i < namesAndValues.length; i += 2) {
            String name = (String) namesAndValues[i];
            assertThat(totals.get(name).asInt()).as(name).isEqualTo((int) namesAndValues[i + 1]);
        }
    }

    @Test
    void aCustomerCannotSeeThem() {
        assertThat(call(HttpMethod.GET, "/api/v1/admin/referrals/sealed-passes", friend(), null).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void beforeAnyPassEverythingIsZeroAndTheSwitchIsShown() {
        flag(false);
        JsonNode totals = totals();
        counts(totals, "made", 0, "opened", 0, "claimed", 0, "saved", 0, "othersJoined", 0, "firstSaved", 0);
        assertThat(totals.get("enabled").asBoolean()).isFalse();
        assertThat(totals.get("reviewBy").isNull()).isTrue();
        flag(true);
        assertThat(totals().get("enabled").asBoolean()).isTrue();
    }

    @Test
    void openedAndNotReadyAreCountedPerLink() {
        User sender = sender();
        row(sender, null, null, null);
        row(sender, null, null, null);
        jdbc.update("UPDATE sealed_passes SET opened_at = created_at, not_ready_at = created_at "
                + "WHERE id = (SELECT id FROM sealed_passes LIMIT 1)");
        JsonNode totals = totals();
        counts(totals, "made", 2, "opened", 1, "notReady", 1, "claimed", 0);
        assertThat(totals.get("reviewBy").asText()).isEqualTo("2020-05-01");
    }

    @Test
    void aFirstStatementCountsUpToTheEndOfTheSeventhDay() {
        row(sender(), friend(), CLAIMED, CLAIMED.plus(WEEK));
        row(sender(), friend(), CLAIMED, CLAIMED.plus(WEEK).plusSeconds(1));
        row(sender(), friend(), CLAIMED, null);
        counts(totals(), "claimed", 3, "claimedAWeekAgo", 3, "savedWithinAWeek", 1, "saved", 2, "firstSaved", 2);
    }

    @Test
    void someoneStillInTheirFirstWeekIsNotCountedAgainstThePass() {
        pinTo(CLAIMED.plus(WEEK).minusSeconds(1));
        row(sender(), friend(), CLAIMED, CLAIMED.plusSeconds(60));
        counts(totals(), "claimed", 1, "claimedAWeekAgo", 0, "savedWithinAWeek", 0, "saved", 1, "savedAMonthAgo", 0);
    }

    @Test
    void savingAgainNeedsAnotherFileWithinThirtyDays() {
        Instant used = CLAIMED.plusSeconds(60);
        User again = friend(), sameFile = friend(), tooLate = friend(), receipt = friend();
        for (User friend : new User[] {again, sameFile, tooLate, receipt}) {
            row(sender(), friend, CLAIMED, used);
            file(friend, used, "f".repeat(64));
        }
        file(again, used.plus(MONTH), "a".repeat(64));
        file(sameFile, used.plus(Duration.ofDays(3)), "f".repeat(64));
        file(tooLate, used.plus(MONTH).plusSeconds(1), "b".repeat(64));
        gmailReceipt(receipt);
        jdbc.update("UPDATE statement_imports SET imported_at = ? WHERE user_id = ? AND content_hash = ?",
                at(used.plus(Duration.ofDays(3))), receipt.getId(), "a".repeat(64));
        counts(totals(), "savedAMonthAgo", 4, "savedAgain", 1);
    }

    @Test
    void onlyABoughtPlanCountsAsAPayment() {
        User store = friend(), trial = friend(), gift = friend(), web = friend();
        for (User friend : new User[] {store, trial, gift, web}) row(sender(), friend, CLAIMED, null);
        var bought = subscription(store, "PLUS", "ACTIVE");
        bought.setPaymentProvider("REVENUECAT");
        subscriptions.save(bought);
        var trying = subscription(trial, "PLUS", "TRIAL");
        trying.setPaymentProvider("REVENUECAT");
        subscriptions.save(trying);
        subscription(gift, "PLUS", "ACTIVE");
        jdbc.update("INSERT INTO payments (user_id, amount, currency, provider, status) VALUES (?, 99, 'INR', 'RAZORPAY', 'SUCCESS')",
                web.getId());
        jdbc.update("INSERT INTO payments (user_id, amount, currency, provider, status) VALUES (?, 99, 'INR', 'RAZORPAY', 'FAILED')",
                gift.getId());
        counts(totals(), "bought", 2);
    }

    @Test
    void ordinarySignUpsAreTheOtherCustomersOfTheSameWeeks() {
        row(sender(), null, CLAIMED, null); // opens the week, so users already in it are in the first count
        JsonNode before = totals();
        row(sender(), joined(CLAIMED), CLAIMED, CLAIMED.plusSeconds(60));
        Instant monday = Instant.parse("2020-03-01T18:30:00Z"); // Monday 00:00 in India
        User saved = joined(monday);
        file(saved, monday.plus(WEEK), "c".repeat(64));
        file(joined(monday.plus(WEEK).minusSeconds(1)), monday.plus(WEEK).plus(WEEK), "d".repeat(64));
        joined(monday.minusSeconds(1));
        joined(monday.plus(WEEK));
        User internal = joined(monday);
        jdbc.update("UPDATE users SET internal_account = true WHERE id = ?", internal.getId());
        User gone = joined(monday);
        jdbc.update("UPDATE users SET status = 'DELETED' WHERE id = ?", gone.getId());
        counts(totals(), "othersJoined", before.get("othersJoined").asInt() + 2,
                "othersSavedWithinAWeek", before.get("othersSavedWithinAWeek").asInt() + 1);
    }

    @Test
    void ourOwnTestAccountsAreLeftOutAndADeletedFriendStaysCounted() {
        User ours = friend();
        jdbc.update("UPDATE users SET internal_account = true WHERE id = ?", ours.getId());
        row(sender(), ours, CLAIMED, CLAIMED.plusSeconds(60));
        row(ours, friend(), CLAIMED, CLAIMED.plusSeconds(60));
        row(null, null, CLAIMED, CLAIMED.plusSeconds(60));
        counts(totals(), "made", 1, "claimed", 1, "saved", 1, "savedAMonthAgo", 1, "savedAgain", 0);
    }

    @Test
    void theReviewLooksAtTheFirstTwentyOnly() {
        User sender = sender();
        for (int i = 0; i < 20; i++) row(sender, null, CLAIMED.plusSeconds(i), i < 2 ? CLAIMED.plusSeconds(60) : null);
        row(sender, null, CLAIMED.plusSeconds(30), CLAIMED.plusSeconds(60));
        counts(totals(), "claimed", 21, "saved", 3, "firstSaved", 2);
    }
}
