package com.finora.support;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.ClientPlatform;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.SubscriptionExitSurvey.Reason;
import com.finora.entity.User;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionExitSurveyStore;
import com.finora.repository.SubscriptionExitSurveyStore.Filter;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.SubscriptionService;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyReasonCount;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyYearTotals;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.stream.IntStream;

import static com.finora.support.SubscriptionExitSurveyTestData.daysAgo;
import static org.assertj.core.api.Assertions.assertThat;

/** What the Privacy Policy promises about the exit survey, checked just before and just after each limit. */
class SubscriptionExitSurveyRetentionSweepIT extends AbstractIntegrationTest {

    private static final LocalDate IN_2003 = LocalDate.of(2003, 3, 1);
    private static final LocalDate IN_2004 = LocalDate.of(2004, 12, 31);
    private static final Duration MINUTE = Duration.ofMinutes(1);

    @Autowired private SubscriptionExitSurveyStore surveys;
    @Autowired private SubscriptionExitSurveyRetentionSweep sweep;
    @Autowired private SubscriptionExitSurveyFinder finder;
    @Autowired private SubscriptionExitSurveyService service;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private PlanRepository planRepository;
    @Autowired private JdbcTemplate jdbc;

    private SubscriptionExitSurveyTestData data;
    private final Instant now = Instant.now();
    private final Instant commentLimit = now.minus(Duration.ofDays(180));
    private final Instant recordLimit = OffsetDateTime.ofInstant(now, ZoneOffset.UTC).minusMonths(12).toInstant();

    @BeforeEach
    void setUp() {
        data = new SubscriptionExitSurveyTestData(userRepository, subscriptionRepository, subscriptionService,
                planRepository, jdbc);
        clearTotals();
    }

    @AfterEach
    void cleanUp() {
        data.removeAll();
        clearTotals();
    }

    private void clearTotals() {
        jdbc.update("DELETE FROM subscription_exit_survey_totals");
    }

    private User survey(LocalDate paidUntil, Instant createdAt) {
        User user = data.customer();
        surveys.insertIfAbsent(user.getId(), paidUntil, "PLUS", "MONTHLY", Provider.RAZORPAY, EndedReason.UNKNOWN);
        jdbc.update("UPDATE subscription_exit_surveys SET created_at = ? WHERE user_id = ?",
                createdAt.atOffset(ZoneOffset.UTC), user.getId());
        return user;
    }

    private void answer(User user, Reason reason, String comment, Instant at) {
        assertThat(surveys.answer(only(user).id(), user.getId(), reason, comment, ClientPlatform.WEB, null, at)).isTrue();
    }

    private SubscriptionExitSurvey only(User user) {
        return surveys.findByUserId(user.getId()).get(0);
    }

    private List<ExitSurveyYearTotals> totals() {
        return service.summary(new Filter(null, null, null, null, null, null)).olderYears();
    }

    @Test
    void aCommentGoesAfter180Days_andTheReasonStays() {
        User before = survey(IN_2003, now);
        User after = survey(IN_2003, now);
        answer(before, Reason.TOO_EXPENSIVE, "Still inside the limit", commentLimit.plus(MINUTE));
        answer(after, Reason.OTHER, "Past the limit", commentLimit.minus(MINUTE));

        sweep.sweep(now);

        assertThat(only(before).comment()).isEqualTo("Still inside the limit");
        assertThat(only(after).comment()).isNull();
        assertThat(only(after).reason()).isEqualTo(Reason.OTHER);
        assertThat(only(after).answeredAt()).isNotNull();
        assertThat(totals()).isEmpty();
    }

    @Test
    void aRecordGoesAfterTwelveMonths_andOnlyYearlyCountsStay() {
        User kept = survey(IN_2003, recordLimit.plus(MINUTE));
        User expensive = survey(IN_2003, recordLimit.minus(MINUTE));
        User alsoExpensive = survey(IN_2003, recordLimit.minus(MINUTE));
        User failed = survey(IN_2003, recordLimit.minus(MINUTE));
        User seenOnly = survey(IN_2003, recordLimit.minus(MINUTE));
        User neverSeen = survey(IN_2004, recordLimit.minus(MINUTE));
        // Answered late: still inside its own 180 days, but the record's limit wins.
        answer(expensive, Reason.TOO_EXPENSIVE, "Words", now.minus(Duration.ofDays(170)));
        answer(alsoExpensive, Reason.TOO_EXPENSIVE, null, recordLimit);
        answer(failed, Reason.PAYMENT_FAILED, null, recordLimit);
        jdbc.update("UPDATE subscription_exit_surveys SET first_shown_at = now(), shown_count = 1 WHERE user_id = ?",
                seenOnly.getId());

        sweep.sweep(now);

        assertThat(surveys.findByUserId(kept.getId())).hasSize(1);
        for (User gone : List.of(expensive, alsoExpensive, failed, seenOnly, neverSeen)) {
            assertThat(surveys.findByUserId(gone.getId())).isEmpty();
        }
        assertThat(totals()).containsExactly(
                new ExitSurveyYearTotals(2004, 1, 0, 0, List.of()),
                new ExitSurveyYearTotals(2003, 4, 4, 3, List.of(
                        new ExitSurveyReasonCount(Reason.TOO_EXPENSIVE, 2),
                        new ExitSurveyReasonCount(Reason.PAYMENT_FAILED, 1))));
    }

    @Test
    void aLaterNightAddsToTheSameYear_andNothingIsCountedTwice() {
        survey(IN_2003, recordLimit.minus(MINUTE));
        sweep.sweep(now);
        sweep.sweep(now);
        assertThat(totals()).containsExactly(new ExitSurveyYearTotals(2003, 1, 0, 0, List.of()));

        survey(IN_2003, recordLimit.minus(MINUTE));
        sweep.sweep(now);
        assertThat(totals()).containsExactly(new ExitSurveyYearTotals(2003, 2, 0, 0, List.of()));
    }

    @Test
    void severalServersAtOnce_countEachRecordOnce() {
        for (int i = 0; i < 12; i++) survey(IN_2003, recordLimit.minus(MINUTE));

        CompletableFuture.allOf(IntStream.range(0, 6)
                .mapToObj(i -> CompletableFuture.runAsync(() -> sweep.sweep(now)))
                .toArray(CompletableFuture[]::new)).join();

        assertThat(totals()).containsExactly(new ExitSurveyYearTotals(2003, 12, 0, 0, List.of()));
    }

    /** The admin page leaves our own accounts out, so the totals it shows later must too. */
    @Test
    void ourOwnAccounts_areDeletedButNotCounted() {
        User internal = survey(IN_2003, recordLimit.minus(MINUTE));
        jdbc.update("UPDATE users SET internal_account = true WHERE id = ?", internal.getId());

        sweep.sweep(now);

        assertThat(surveys.findByUserId(internal.getId())).isEmpty();
        assertThat(totals()).isEmpty();
    }

    /** The oldest ending the finder takes is 90 days; a record old enough to be deleted ended at least 12 months ago. */
    @Test
    void deletingARecord_neverBringsTheQuestionBack() {
        User user = data.customer();
        LocalDate ended = now.atOffset(ZoneOffset.UTC).toLocalDate().minusMonths(12).minusDays(1);
        data.razorpayPayment(user.getId(), "SUCCESS", "149", 400);
        data.ended(user.getId(), ended);
        surveys.insertIfAbsent(user.getId(), ended, "PLUS", "MONTHLY", Provider.RAZORPAY, EndedReason.UNKNOWN);
        jdbc.update("UPDATE subscription_exit_surveys SET created_at = ? WHERE user_id = ?",
                recordLimit.minus(MINUTE).atOffset(ZoneOffset.UTC), user.getId());

        sweep.sweep(now);
        finder.sweep();

        assertThat(surveys.findByUserId(user.getId())).isEmpty();
    }

    /** The same customer, with a plan that ended recently, is found: the test above is not passing for another reason. */
    @Test
    void theSameCustomerWithARecentEnding_isFound() {
        User user = data.customer();
        data.razorpayPayment(user.getId(), "SUCCESS", "149", 40);
        data.ended(user.getId(), daysAgo(10));

        finder.sweep();

        assertThat(surveys.findByUserId(user.getId())).hasSize(1);
    }

    @Test
    void theYearlyTotals_holdNothingThatPointsAtACustomer() {
        assertThat(jdbc.queryForList("SELECT column_name FROM information_schema.columns "
                + "WHERE table_name = 'subscription_exit_survey_totals'", String.class))
                .containsExactlyInAnyOrder("ended_year", "measure", "total");
    }

    /** Off stops us asking, never deleting: the job looks at no switch, which ships off in this database. */
    @Test
    void itRunsWhileTheSurveyIsSwitchedOff() {
        assertThat(jdbc.queryForObject("SELECT enabled FROM feature_flags WHERE key = ?", Boolean.class,
                SubscriptionExitSurveyService.FLAG)).isFalse();
        User user = survey(IN_2003, recordLimit.minus(MINUTE));

        sweep.scheduledSweep();

        assertThat(surveys.findByUserId(user.getId())).isEmpty();
    }
}
