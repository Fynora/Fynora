package com.finora.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record ReportDto(
        String month,
        BigDecimal income,
        BigDecimal expense,
        List<CategoryAmount> categories,
        /* Credits Fynora cannot yet call income (money from a person, an unexplained credit-card
         * credit). Excluded from income, reported beside it so it is never silently dropped. */
        BigDecimal unresolvedInflow,
        /* Income split by what it was: the user's kind (Family support, their own kinds) or the
         * automatic reading (Salary, Interest, ...). Sums to income. Largest first. */
        List<IncomeLine> incomeByKind,
        /* How many transactions the income and expense totals above were built from (refund-netted,
         * investment transfers excluded) -- not a count of every row the ledger lists for the month. */
        int transactionCount,
        /* How many credits make up unresolvedInflow. */
        int unresolvedInflowCount,
        /* This month against the month before, or null when the user has no live account. Always
         * present otherwise: when the comparison cannot be trusted, reliable is false and gateReason
         * says why, so a client can explain the absence instead of showing nothing. */
        MonthComparison comparison,
        /* False when this month is only part of a month: the ragged edge of the user's imported
         * history, a hole between two statements, or an account whose statements (or Account
         * Aggregator sync) stop short of it. The figures above are still real; a chart marks the
         * month rather than plotting it as an ordinary point. True for a user with no history. */
        boolean complete,
        /* The share of this month's income the user kept, (income - expense) / income as a percent,
         * by the same rule the Dashboard applies (SavingsRate). Null exactly when
         * savingsRateGateReason is not: a rate that unclassified money decides is withheld. */
        BigDecimal savingsRatePct,
        /* Why savingsRatePct is null (NO_INCOME, UNRESOLVED_EXCEEDS_INCOME), or null when it is not.
         * Same values and meaning as DashboardSummaryDto.savingsRateGateReason. */
        String savingsRateGateReason,
        /* The month's largest single purchases, biggest first, at most three. They come from the
         * same rows and refund netting as the category list, so each is something the report
         * counted as spend (a transfer or a card-bill payment the report leaves out is never here).
         * Empty when nothing was spent. */
        List<BiggestSpend> biggestSpends,
        /* Spending per day, oldest first, for the days that have any. Same rows and refund netting
         * as the category list. A day whose refunds cancel its purchases has no entry. A category
         * whose refunds exceed its purchases is floored at zero in the category list but not here,
         * so in that one case the days can add to slightly less than the category total. */
        List<DailySpend> dailySpend,
        /* The month's spending by how it was paid, largest first, from the same rows and refund
         * netting as the category list. The method is worked out from the account type and the
         * words at the front of the statement narration (PaymentMethodClassifier), never stored.
         * UNIDENTIFIED is the spending whose wording names no method; it is listed, not hidden, so
         * a client can say how much of the month the other rows cover. Empty when nothing was spent.
         * A method whose refunds exceed its purchases is dropped, as a category is. */
        List<PaymentMethodAmount> paymentMethods,
        /* "Who you paid" (who-is-this design, section 9.1): the category list's total, split by who was
         * on the other side. Each category the list shows shares its amount across counterparty types
         * in proportion to its purchases, so the parts always add up to the category list's total and
         * none is negative. Order: PERSON, BUSINESS, FINANCIAL_INSTITUTION, GOVERNMENT, UNKNOWN; a type
         * with nothing is left out. Empty when nothing was spent. */
        List<WhoAmount> whoYouPaid,
        /* How many payees "Tell us who" would list for this month (UnknownPayees). */
        int unknownPayees,
        /* "With people" (people spec Part 14), or null in a month with nothing involving people.
         * Optional: an app that does not know it ignores it. */
        WithPeople withPeople,
        /* What the month comes to, the same answer the Dashboard gives for it. Added last and optional. */
        MoneyFlowDto moneyFlow,
        /* What changed most since the month before, at most three, by the Dashboard's own rule
         * (CategoryMovers). Investments are left out, as they are from expense. Empty while
         * comparison.expenseDeltaPct is null: there is no change shown to explain. */
        List<DashboardSummaryDto.CategoryMover> expenseCategoryMovers
) {
    /** Older callers, built before the money flow. */
    public ReportDto(String month, BigDecimal income, BigDecimal expense, List<CategoryAmount> categories,
                     BigDecimal unresolvedInflow, List<IncomeLine> incomeByKind, int transactionCount,
                     int unresolvedInflowCount, MonthComparison comparison, boolean complete, BigDecimal savingsRatePct,
                     String savingsRateGateReason, List<BiggestSpend> biggestSpends, List<DailySpend> dailySpend,
                     List<PaymentMethodAmount> paymentMethods, List<WhoAmount> whoYouPaid, int unknownPayees,
                     WithPeople withPeople) {
        this(month, income, expense, categories, unresolvedInflow, incomeByKind, transactionCount, unresolvedInflowCount,
                comparison, complete, savingsRatePct, savingsRateGateReason, biggestSpends, dailySpend, paymentMethods,
                whoYouPaid, unknownPayees, withPeople, null, List.of());
    }

    /** Older callers, built before Part 14: no "With people" section. */
    public ReportDto(String month, BigDecimal income, BigDecimal expense, List<CategoryAmount> categories,
                     BigDecimal unresolvedInflow, List<IncomeLine> incomeByKind, int transactionCount,
                     int unresolvedInflowCount, MonthComparison comparison, boolean complete, BigDecimal savingsRatePct,
                     String savingsRateGateReason, List<BiggestSpend> biggestSpends, List<DailySpend> dailySpend,
                     List<PaymentMethodAmount> paymentMethods, List<WhoAmount> whoYouPaid, int unknownPayees) {
        this(month, income, expense, categories, unresolvedInflow, incomeByKind, transactionCount, unresolvedInflowCount,
                comparison, complete, savingsRatePct, savingsRateGateReason, biggestSpends, dailySpend, paymentMethods,
                whoYouPaid, unknownPayees, null, null, List.of());
    }

    /**
     * Money with people in this month, in two groups that tie to the figures above.
     *
     * <p>{@code notSpending}: lines dated by the bill, saying why part of this month's payments out is not
     * the user's spending. They add up to exactly what Reports takes off the month's spending for money
     * with people: this month's spending with no People answers at all, less their sum, is {@code expense}
     * (exact while no category's refunds come to more than what is left of its bills, where the category
     * floors at zero). A card-bill payment, in no figure, is in no line.
     *
     * <p>{@code cameBack}: lines dated by when the money came in, saying why part of this month's money in
     * is not income. With no People answers this month's {@code income + unresolvedInflow} is that much
     * higher.
     *
     * <p>{@code letGo}: of lent payments on this month's bills let go, what is counted as spending (inside
     * {@code expense}, outside both groups). {@code settledInCash}: cash marked as settled this month, in no
     * bank figure. Either is null when there is none.
     *
     * <p>{@code friendBills} (people spec Part 16, D5): the user's parts of bills friends paid that were
     * covered this month -- paid back, paid in cash, or cancelled out by what the friend owed -- counted as
     * spending in each bill's category on the day it was covered. No bank row carries it, so with it the
     * section still ties: this month's spending with no People answers, less the sum of {@code notSpending},
     * plus {@code friendBills}, is {@code expense}. Its items have no {@code txnId}. Null when there is none.
     *
     * @param notSpending kinds in order: LENT, REPAID, SHARE_OF_BILL, SPLIT_SETTLED, SPLIT_OWED, OFFICE_PART
     * @param cameBack    kinds in order: PAID_BACK, PART_PAID, SHARE_RECEIVED, OFFICE_PAID, BORROWED, NOT_ANSWERED
     */
    public record WithPeople(List<PeopleLine> notSpending, List<PeopleLine> cameBack, PeopleLine letGo,
                             PeopleLine settledInCash, PeopleLine friendBills) {}

    /** @param kind  a PeopleLedger.Line name, or LET_GO / CASH / FRIEND_BILL; a client shows a kind it does not know generically
     *  @param items the payments behind the line, oldest first; their amounts add up to {@code amount} */
    public record PeopleLine(String kind, BigDecimal amount, List<PeopleItem> items) {}

    /** @param txnId  the payment, or null for cash (no payment to open)
     *  @param label  what to call it: the person, or for a bill the payee, by the name the user gave
     *  @param amount what of the payment this line counts
     *  @param fromUser for cash: the user paid them; null otherwise
     *  @param categoryId for a friend's bill (FRIEND_BILL): the category it counts in, null when it has none;
     *                    null for every other line */
    public record PeopleItem(UUID txnId, LocalDate date, String label, BigDecimal amount, Boolean fromUser,
                             UUID categoryId) {
        public PeopleItem(UUID txnId, LocalDate date, String label, BigDecimal amount, Boolean fromUser) {
            this(txnId, date, label, amount, fromUser, null);
        }
    }

    public record CategoryAmount(String category, BigDecimal amount) {}
    /** @param type a CounterpartyType name. A client shows a type it does not know under "Not sure". */
    public record WhoAmount(String type, BigDecimal amount) {}
    /** @param method a PaymentMethod name: UPI, CARD, BANK_TRANSFER, CASH, CHEQUE, AUTO_DEBIT, WALLET
     *                or UNIDENTIFIED. A client shows a code it does not know under a generic label. */
    public record PaymentMethodAmount(String method, BigDecimal amount) {}
    /** @param label the merchant, or the description when there is none */
    public record BiggestSpend(UUID id, LocalDate date, String label, String category, BigDecimal amount) {}
    public record DailySpend(LocalDate date, BigDecimal amount) {}
    public record IncomeLine(String label, BigDecimal amount) {}

    /**
     * @param previousMonth    the calendar month before the report's month, "yyyy-MM"
     * @param reliable         false when the comparison must not be shown as a figure
     * @param gateReason       why it is not reliable (see MonthComparisonGate), null when reliable
     * @param previousIncome   the prior month's income; null unless reliable
     * @param previousExpense  the prior month's expense; null unless reliable
     * @param incomeDeltaPct   percent change in income; null unless reliable and the prior is non-zero,
     *                         and while money in either month is not counted yet
     * @param expenseDeltaPct  percent change in expense; same rule
     * @param netDelta         (income - expense) this month minus the same for the prior month, as an
     *                         amount, not a percent -- a percent of a negative or near-zero net misleads.
     *                         Null unless reliable, and while money in either month is not counted yet.
     */
    public record MonthComparison(String previousMonth, boolean reliable, String gateReason,
                                  BigDecimal previousIncome, BigDecimal previousExpense,
                                  Double incomeDeltaPct, Double expenseDeltaPct, BigDecimal netDelta) {}
}
