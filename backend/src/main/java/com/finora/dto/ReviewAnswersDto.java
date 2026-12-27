package com.finora.dto;

import java.util.List;
import java.util.UUID;

/**
 * A person's unfinished answers on the import check screen, as the web page sends and receives them.
 * They are only shown back to that person: what is added comes from the confirm request alone.
 */
public final class ReviewAnswersDto {

    private ReviewAnswersDto() {}

    /**
     * @param revision        the last revision the page saw (0 when none), so a save from an older tab
     *                        is refused instead of overwriting newer answers
     * @param latestMonthOnly "Add only November" on the Free plan
     * @param claimHolder     "This is my account" for a statement that prints no holder name
     * @param sections        one for each account in the statement, in the statement's order
     */
    public record ReviewAnswers(int revision, boolean latestMonthOnly, boolean claimHolder,
                                List<SectionAnswers> sections) {}

    /**
     * @param rows                     only the rows that differ from how the page starts
     * @param accountChoice            {@code existing} or {@code new}
     * @param differentAccountAccepted the account the person said yes to although the statement
     *                                 prints another bank or number
     * @param newAccount               the new-account form as typed
     * @param amountOwed               as typed
     */
    public record SectionAnswers(List<RowAnswer> rows, String accountChoice, UUID selectedAccountId,
                                 UUID differentAccountAccepted, NewAccountAnswers newAccount,
                                 String amountOwed, boolean amountOwedSkipped) {}

    /**
     * @param position the row's place in the section's staged rows, from 0
     * @param include  ticked or not; null when unchanged
     * @param decision {@code import} or {@code skip} for a possible duplicate; null when unanswered
     * @param category null when unchanged
     */
    public record RowAnswer(int position, Boolean include, String decision, String category) {}

    public record NewAccountAnswers(String name, String type, String openingBalance, String creditLimit,
                                    String dueDate, String bankId, boolean nameEdited) {}

    public record SavedAnswers(int revision) {}
}
