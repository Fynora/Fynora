package com.finora.support;

import com.finora.repository.SubscriptionExitSurveyStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/**
 * Keeps the Privacy Policy's promise about the subscription exit survey (V375): a comment is deleted 180 days after it
 * was sent, and the whole record 12 months after it was made. Only yearly counts that name no one are kept.
 *
 * <p>Runs whatever the SUBSCRIPTION_EXIT_SURVEY switch says. The switch stops us asking; it must not stop us deleting.
 *
 * <p>Deleting a record cannot bring the question back: the finder only looks at plans that ended in the last
 * {@link SubscriptionExitSurveyService#FIRST_SHOWING_WITHIN}, and a record is never made before its plan ended.
 */
@Component
public class SubscriptionExitSurveyRetentionSweep {

    static final int COMMENT_DAYS = 180;
    static final int RECORD_MONTHS = 12;

    private static final Logger log = LoggerFactory.getLogger(SubscriptionExitSurveyRetentionSweep.class);

    private final SubscriptionExitSurveyStore surveys;

    public SubscriptionExitSurveyRetentionSweep(SubscriptionExitSurveyStore surveys) {
        this.surveys = surveys;
    }

    @Scheduled(cron = "0 50 3 * * *")
    public void scheduledSweep() {
        sweep(Instant.now());
    }

    void sweep(Instant now) {
        int comments = surveys.deleteCommentsAnsweredBefore(now.minus(COMMENT_DAYS, ChronoUnit.DAYS));
        int records = surveys.replaceWithTotalsCreatedBefore(
                now.atOffset(ZoneOffset.UTC).minusMonths(RECORD_MONTHS).toInstant());
        if (comments > 0 || records > 0) {
            log.info("Subscription exit survey: {} old comment(s) and {} old record(s) deleted.", comments, records);
        }
    }
}
