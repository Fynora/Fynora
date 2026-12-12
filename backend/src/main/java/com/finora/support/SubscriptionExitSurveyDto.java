package com.finora.support;

import com.finora.entity.ClientPlatform;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.SubscriptionExitSurvey.Reason;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Shapes for the subscription exit survey. Names are spelled out because the API schema uses the simple name. */
public final class SubscriptionExitSurveyDto {

    public static final int MAX_COMMENT = 1000;

    private SubscriptionExitSurveyDto() {}

    /** The card to show now. {@code planCode} is null when the plan is not known; {@code showing} is 1 or 2 and goes
     *  back with "shown" and "not now". */
    public record ExitSurveyCard(UUID id, String planCode, int showing) {}

    public record ExitSurveyShowingRequest(@Min(1) @Max(2) int showing) {}

    public record ExitSurveyAnswerRequest(@NotNull Reason reason, @Size(max = MAX_COMMENT) String comment) {}

    public record ExitSurveyReasonCount(Reason reason, long total) {}

    public record ExitSurveyEndedReasonCount(EndedReason endedReason, long total) {}

    /** What is kept of records deleted after 12 months: one year's counts, with nothing that points at a customer. */
    public record ExitSurveyYearTotals(int year, long eligible, long seen, long responses,
                                       List<ExitSurveyReasonCount> reasons) {}

    /** {@code seen} is how many have had the card on screen: someone who has not opened the app could not answer.
     *  {@code olderYears} is about records already deleted, so no filter applies to it. */
    public record ExitSurveySummary(long eligible, long seen, long responses, List<ExitSurveyReasonCount> reasons,
                                    List<ExitSurveyEndedReasonCount> endedReasons,
                                    List<ExitSurveyYearTotals> olderYears) {}

    /** One answer, with nothing in it that names the customer. */
    public record ExitSurveyAnswerRow(UUID id, Instant answeredAt, LocalDate paidUntil, String planCode,
                                      String billingCycle, Provider provider, EndedReason endedReason, Reason reason,
                                      String comment, ClientPlatform platform) {
        static ExitSurveyAnswerRow from(SubscriptionExitSurvey s) {
            return new ExitSurveyAnswerRow(s.id(), s.answeredAt(), s.paidUntil(), s.planCode(), s.billingCycle(),
                    s.provider(), s.endedReason(), s.reason(), s.comment(), s.answerPlatform());
        }
    }

    /** Who sent one answer, asked for separately so opening it is recorded against that customer. */
    public record ExitSurveyCustomer(UUID userId, String name, String email) {}
}
