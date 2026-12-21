package com.finora.transactions;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Quick sort: a few payee questions in place of every waiting row. See QuickSortService. */
public final class QuickSortDto {

    private QuickSortDto() {}

    /** What a question asks, which decides its copy and its first answers. */
    public enum Kind {
        /** Money paid to a person: nothing in the narration says what for. */
        PERSON_PAID,
        /** Money paid to a shop or business nothing recognised. */
        SHOP,
        /** A rule, the shared corpus or the AI already guessed a category: confirm or change it. */
        GUESS,
        /** Money received. */
        MONEY_IN
    }

    /**
     * Where a question was asked: the full Quick sort (Ledger on web, Category review and Import on
     * mobile), or the few questions on the Dashboard. Only a tag on the usage counters, so the
     * Dashboard's use can be told apart from the full run's; nothing behaves differently by it.
     */
    public enum Source { QUICK_SORT, DASHBOARD }

    /**
     * One batch of questions.
     *
     * @param waitingTotal all money still waiting for review, including this batch and the questions
     *                     the customer skipped
     * @param sortedTotal  the money Quick sort already filed, on the same accounts: the client shows
     *                     progress as sortedTotal / (sortedTotal + waitingTotal), so a visit picks up
     *                     where the last one ended rather than starting again at 0%
     * @param rest         what is left after this batch, for "Stop asking about these"
     * @param skipped      questions still waiting that are left out because the customer skipped them
     *                     (QuickSortService.skip); "Ask the skipped ones again" brings them back
     */
    public record Batch(List<Question> questions, BigDecimal waitingTotal, BigDecimal sortedTotal, Rest rest,
                        int skipped) {}

    /**
     * A skipped question.
     *
     * @param questionId the question's {@link Question#id()}
     * @param source     where it was skipped; absent counts as {@link Source#QUICK_SORT}
     */
    public record SkipRequest(@jakarta.validation.constraints.NotBlank
                              @jakarta.validation.constraints.Size(max = 300)
                              // A question's id as a batch sends it: a payee and direction, or one row.
                              @jakarta.validation.constraints.Pattern(
                                      regexp = "\\s*(row:[0-9a-fA-F-]{36}|\\S.*\\|(EXPENSE|INCOME))\\s*")
                              String questionId,
                              Source source) {

        /** {@link #source()}, with an absent one counted as the full Quick sort. */
        public Source sourceOrDefault() {
            return source == null ? Source.QUICK_SORT : source;
        }
    }

    /** @param askAgainAt when the question may be asked again; null: not until "Ask the skipped ones again" */
    public record SkipResult(java.time.Instant askAgainAt) {}

    /** @param cleared how many skipped questions will be asked again */
    public record AskSkippedAgainResult(int cleared) {}

    /**
     * One payee (or one row, when its key names no single payee).
     *
     * @param id                  stable for the payee: its key and direction, or "row:" and the row's id
     * @param anchorTransactionId the payee's latest waiting row; answering files from it
     * @param payee               the name the user gave this person, else the readable one (PayeeLabel); never the key
     * @param largeOneOff         a single payment of at least Rs 5,000
     * @param currentCategory     the anchor's category now ("Other", "Personal Transfer" or a guess)
     * @param answers             up to five likely categories, best first; the client adds "More..."
     * @param samples             up to three waiting rows; kept for app builds older than {@code recent}
     * @param allPayments         every live payment to this payee in this direction, waiting or not; null
     *                            for a "row:" question (spec 2026-11-14-smarter-person-question-design.md)
     * @param firstDate           the earliest of those payments; null with allPayments
     * @param typicalLow          "usually" low end in whole rupees (see PayeePattern); null for one payment
     * @param typicalHigh         "usually" high end in whole rupees; null for one payment
     * @param recent              the latest of those payments, newest first, at most 10; empty for "row:"
     * @param askWho              true when the client asks "Who is this?" first: nothing says who the
     *                            payee is and the customer has not said (who-is-this design, 8.1)
     * @param answersByWho        the answer list to show once a who is picked, keyed PERSON, BUSINESS and
     *                            FINANCIAL_INSTITUTION; {@code answers} stays the list for "Not sure".
     *                            Empty when {@code askWho} is false or the question is money received.
     * @param canTag              true when the client may ask "Who is X to you?" under the question and
     *                            send the answer to {@code POST /quick-sort/tag}: money paid out, to a key
     *                            that names one person, who has no tag yet (people relationships spec, 6).
     *                            On an {@code askWho} question the line belongs after "Person" is picked.
     */
    public record Question(String id, UUID anchorTransactionId, Kind kind, String payee, int payments,
                           BigDecimal total, LocalDate latestDate, boolean largeOneOff, String currentCategory,
                           List<String> answers, List<Sample> samples, Integer allPayments, LocalDate firstDate,
                           BigDecimal typicalLow, BigDecimal typicalHigh, List<Sample> recent,
                           boolean askWho, java.util.Map<String, List<String>> answersByWho, boolean canTag) {}

    /**
     * "Who is X to you?" answered in Quick sort: tag the anchor's person as the person page does, and,
     * for a tag that names a category, answer the question with it.
     *
     * @param who the customer's "Who is this?" answer, saved first as {@link AnswerRequest#who()} is
     */
    public record TagRequest(@jakarta.validation.constraints.NotNull UUID anchorTransactionId,
                             @jakarta.validation.constraints.NotNull com.finora.people.PersonRelationship relationship,
                             Source source,
                             com.finora.util.CounterpartyType who) {

        public Source sourceOrDefault() {
            return source == null ? Source.QUICK_SORT : source;
        }
    }

    /**
     * What a tag from Quick sort did.
     *
     * @param filed        payments now in the tag's category because of it: the person's earlier ones the
     *                     tag re-filed and the question's waiting ones; 0 for a tag that names no category
     * @param amount       the money those payments add up to, as a positive number
     * @param categoryName the tag's category; null when the tag files nothing
     * @param undoId       for {@code POST /people/person/relationship-undo}; null when nothing was re-filed
     * @param personKey    the person tagged, for that undo
     * @param answered     true when the question is done: the tag named a category
     * @param previousRelationship the tag the person had before, null for none: Undo puts it back. A
     *                     person tagged elsewhere since the batch was loaded still shows the line.
     */
    public record TagResult(int filed, BigDecimal amount, String categoryName, UUID undoId, String personKey,
                            boolean answered, com.finora.people.PersonRelationship previousRelationship) {}

    public record Sample(UUID id, LocalDate date, String description, BigDecimal amount, String type) {}

    /** @param transactionIds every waiting row in the groups after this batch */
    public record Rest(int questions, int payments, BigDecimal amount, List<UUID> transactionIds) {}

    /**
     * An answer to one question: file the payee (or the one row) from its anchor.
     *
     * @param source where it was asked; absent from an app build older than the Dashboard questions,
     *               which counts as {@link Source#QUICK_SORT}
     * @param who    the customer's "Who is this?" answer, saved before the category is filed; absent
     *               for "Not sure" and from app builds older than the who step
     */
    public record AnswerRequest(@jakarta.validation.constraints.NotNull UUID anchorTransactionId,
                                @jakarta.validation.constraints.NotBlank String category,
                                @jakarta.validation.constraints.NotNull Kind kind,
                                Source source,
                                com.finora.util.CounterpartyType who) {

        /** {@link #source()}, with an absent one counted as the full Quick sort. */
        public Source sourceOrDefault() {
            return source == null ? Source.QUICK_SORT : source;
        }
    }

    /**
     * What one answer did, for the line the client shows after it (spec
     * 2026-11-15-quick-sort-answer-payoff-design.md).
     *
     * @param filed      how many rows the answer filed: the anchor, and for a key that names one payee
     *                   the payee's other rows still waiting that the user had not chosen by hand
     * @param amount     the money those rows add up to, as a positive number
     * @param remembered true when the answer was saved for the payee, so later imports can file it:
     *                   exactly when the key names one payee. A "row:" question remembers nothing.
     */
    public record AnswerResult(int filed, java.math.BigDecimal amount, boolean remembered) {}

    /**
     * "Tell us who": one page of payees nothing says who they are (who-is-this design, 8.2).
     *
     * @param total   how many such payees the month has to ask about in all, not just this page; the
     *                skipped ones are not counted
     * @param skipped such payees left out because the customer skipped them (QuickSortService.whoSkip);
     *                "Ask the skipped ones again" brings them back. Always 0 for an app build from
     *                before saved skips, which is sent them as before
     */
    public record WhoBatch(List<WhoQuestion> questions, int total, int skipped) {}

    /**
     * "Not sure" in "Tell us who".
     *
     * @param questionId the question's {@link WhoQuestion#id()}
     */
    public record WhoSkipRequest(@jakarta.validation.constraints.NotBlank
                                 @jakarta.validation.constraints.Size(max = 300)
                                 // "who:" and a payee key, which may hold spaces ("name:" keys do).
                                 @jakarta.validation.constraints.Pattern(regexp = "\\s*who:\\S.*")
                                 String questionId) {}

    /**
     * One payee to ask "Who is this?" about, with no category question after it. The answer is sent
     * to {@code PUT /transactions/{anchorTransactionId}/counterparty}.
     *
     * @param total money paid to the payee in the month
     * @param id    the question's own id ("who:" and the payee's main key), sent back with a skip
     */
    public record WhoQuestion(UUID anchorTransactionId, String payee, int payments, BigDecimal total,
                              LocalDate latestDate, List<Sample> samples, Integer allPayments, LocalDate firstDate,
                              BigDecimal typicalLow, BigDecimal typicalHigh, List<Sample> recent, String id) {}

    /** "Stop asking about these": the rest's ids from the batch. Capped so one request stays bounded. */
    public record KeepRestRequest(@jakarta.validation.constraints.NotNull
                                  @jakarta.validation.constraints.Size(max = 2000) List<UUID> transactionIds) {}

    /** @param cleared how many rows left the review queue */
    public record KeepRestResult(int cleared) {}
}
