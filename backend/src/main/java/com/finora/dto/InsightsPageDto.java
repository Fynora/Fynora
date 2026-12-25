package com.finora.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * The Insights page for one month (docs/superpowers/specs/2026-12-24-insights-redesign-design.md). Every
 * sentence is written here, so the website and the phone app cannot word the same figures differently.
 * "Worth a look" is not here: it stays {@code GET /insights/look-at}.
 *
 * <p>{@code total} is the month's spending to the paisa, the same figure Reports shows. Every other
 * amount is in whole rupees, rounded so that the parts of a list add up to the figure above it.
 *
 * @param month           {@code yyyy-MM}; null only for someone with no spending at all
 * @param headlineReason  the second sentence, or null
 * @param fullMonth       the newest whole month, with {@code fullMonthNote}; only in {@code UNFINISHED}
 * @param coveredFrom     the first and last day the figures cover; null when the month has no payments
 * @param missingStatements the days of the month an account has no statement for, as a sentence; null when none is known
 * @param comparison      only in {@code COMPARE_ONE} and {@code COMPARE}
 * @param smallPayments   null when there are too few to mention
 * @param stoodOut        only in {@code FIRST}
 * @param aiAnswers       whether this customer may have a question's answer reworded by AI ({@code POST
 *                        /insights/page/answer}); the answers here are always the rules' own
 */
public record InsightsPageDto(State state, String month, String headline, String headlineReason, BigDecimal total,
                              String fullMonth, String fullMonthNote, LocalDate coveredFrom, LocalDate coveredThrough,
                              String missingStatements,
                              InsightsComparison comparison, InsightsSmallPayments smallPayments,
                              List<InsightsMoneyBack> moneyBack, List<String> stoodOut, List<InsightsAnswer> questions,
                              boolean aiAnswers) {

    public InsightsPageDto withMissingStatements(String sentence) {
        return new InsightsPageDto(state, month, headline, headlineReason, total, fullMonth, fullMonthNote, coveredFrom,
                coveredThrough, sentence, comparison, smallPayments, moneyBack, stoodOut, questions, aiAnswers);
    }

    public InsightsPageDto withAiAnswers(boolean offered) {
        return new InsightsPageDto(state, month, headline, headlineReason, total, fullMonth, fullMonthNote, coveredFrom,
                coveredThrough, missingStatements, comparison, smallPayments, moneyBack, stoodOut, questions, offered);
    }

    public enum State {
        /** No spending in the month. */
        EMPTY,
        /** No whole month before this one to compare with. */
        FIRST,
        /** The month's statements stop short of it. */
        UNFINISHED,
        /** One earlier whole month to compare with. */
        COMPARE_ONE,
        /** Two or three. */
        COMPARE
    }

    /**
     * This month against its usual. {@code current - average = difference = the steps + everythingElse}.
     *
     * @param months         the whole months behind {@code average}, oldest first
     * @param averageLabel   "3-month average", or the one month's name
     * @param cardBillsNote  why {@code current} is below the month's total, or null
     */
    public record InsightsComparison(List<String> months, String averageLabel, BigDecimal average, BigDecimal current,
                                     BigDecimal difference, String cardBillsNote, List<InsightsStep> steps,
                                     BigDecimal everythingElse) {}

    /**
     * One category that moved. {@code reason} and {@code figures} come together or not at all.
     *
     * @param payees        the payees behind the change, adding up to it with "Everything else"; empty when none stands out
     * @param payments      the newest payments, at most 50 of {@code paymentCount}
     */
    public record InsightsStep(UUID categoryId, String category, BigDecimal change, BigDecimal current, BigDecimal average,
                               boolean newThisMonth, String reason, String figures, List<InsightsAmountRow> payees,
                               int paymentCount, List<InsightsPaymentRow> payments) {}

    public record InsightsAmountRow(String name, BigDecimal amount, Integer count) {}

    /** A refund with no purchase to come off is a negative amount. */
    public record InsightsPaymentRow(UUID id, LocalDate date, String name, BigDecimal amount) {}

    public record InsightsSmallPayments(int count, BigDecimal total, String headline, String detail,
                                        List<InsightsAmountRow> rows) {}

    public record InsightsMoneyBack(String headline, String dates, String effect) {}

    /** @param id which question it is ({@code InsightsQuestion}), to ask for its answer in AI's words */
    public record InsightsAnswer(String id, String question, String answer) {}
}
