package com.finora.sealedpass;

import com.finora.sealedpass.SealedPassAnswers.PassAnswer;
import com.finora.service.AnalyticsService.StatementSpendLine;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static com.finora.sealedpass.SealedPassQuestion.EATING_OUT;
import static com.finora.sealedpass.SealedPassQuestion.SMALL_PAYMENTS;
import static com.finora.sealedpass.SealedPassQuestion.WHERE_IT_WENT;
import static org.assertj.core.api.Assertions.assertThat;

class SealedPassAnswersTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 5);

    private final Map<String, UUID> ids = new HashMap<>();
    private final List<StatementSpendLine> lines = new ArrayList<>();

    /** {@code category} null: a payment with no category. */
    private SealedPassAnswersTest paid(String category, String printed, String spend) {
        lines.add(new StatementSpendLine(category == null ? null : ids.computeIfAbsent(category, k -> UUID.randomUUID()),
                category, DAY.plusDays(lines.size()), new BigDecimal(printed), new BigDecimal(spend), true));
        return this;
    }

    private SealedPassAnswersTest paid(String category, String amount) {
        return paid(category, amount, amount);
    }

    private SealedPassAnswersTest refund(String category, String amount) {
        lines.add(new StatementSpendLine(ids.computeIfAbsent(category, k -> UUID.randomUUID()), category, DAY,
                new BigDecimal(amount), new BigDecimal(amount).negate(), false));
        return this;
    }

    private PassAnswer ask(SealedPassQuestion question) {
        return SealedPassAnswers.answer(question, lines);
    }

    @Test
    void smallPaymentsAreUnder200AndNeedFive() {
        paid("Groceries", "199.99").paid("Groceries", "200.00").paid("Dining", "50").paid("Dining", "50").paid("Travel", "0.01");
        assertThat(ask(SMALL_PAYMENTS).certain()).as("four small ones").isFalse();
        assertThat(ask(SMALL_PAYMENTS).amount()).isNull();

        paid("Travel", "100");
        PassAnswer answer = ask(SMALL_PAYMENTS);
        assertThat(answer.certain()).isTrue();
        assertThat(answer.count()).isEqualTo(5);
        assertThat(answer.amount()).isEqualByComparingTo("400.00");
        assertThat(answer.totalSpent()).isEqualByComparingTo("600.00");
        assertThat(answer.sharePct()).isEqualTo(67);
        assertThat(answer.categoryName()).isNull();
    }

    /** 1,000 paid and 850 given back is not a small payment, and a payment fully given back is none. */
    @Test
    void aRefundDoesNotMakeAPaymentSmall() {
        for (int i = 0; i < 4; i++) paid("Dining", "100");
        paid("Shopping", "1000", "150").paid("Dining", "90", "0");

        assertThat(ask(SMALL_PAYMENTS).certain()).isFalse();
    }

    @Test
    void eatingOutIsTheDiningCategoryHoweverItIsSpelled() {
        paid("Dining", "300").paid("dining", "200").paid("Groceries", "500");
        assertThat(ask(EATING_OUT).certain()).as("two are not enough").isFalse();

        paid("Dining", "100");
        PassAnswer answer = ask(EATING_OUT);
        assertThat(answer.certain()).isTrue();
        assertThat(answer.amount()).isEqualByComparingTo("600");
        assertThat(answer.count()).isEqualTo(3);
        assertThat(answer.categoryName()).isEqualTo("Dining");
        assertThat(answer.categoryId()).isEqualTo(ids.get("Dining"));
        assertThat(answer.sharePct()).isEqualTo(55);
    }

    @Test
    void refundsAreTakenOff() {
        paid("Dining", "500").paid("Dining", "300").paid("Dining", "100").refund("Dining", "300");

        PassAnswer answer = ask(EATING_OUT);
        assertThat(answer.amount()).isEqualByComparingTo("600");
        assertThat(answer.count()).isEqualTo(3);
        assertThat(answer.payments()).isEqualTo(3);
        assertThat(answer.totalSpent()).isEqualByComparingTo("600");
    }

    @Test
    void whereItWentIsTheLargestSortedCategory() {
        paid("Rent", "5000").paid("Dining", "1000").paid("Other", "2000").paid("Personal Transfer", "1000").paid(null, "990");

        PassAnswer answer = ask(WHERE_IT_WENT);
        assertThat(answer.certain()).as("3,990 of 9,990 not sorted: 39.9%").isTrue();
        assertThat(answer.categoryName()).isEqualTo("Rent");
        assertThat(answer.amount()).isEqualByComparingTo("5000");
        assertThat(answer.count()).isEqualTo(1);
    }

    @Test
    void whereItWentIsNotCertainOnceFortyPercentIsNotSorted() {
        paid("Rent", "6000").paid(null, "4000");

        assertThat(ask(WHERE_IT_WENT).certain()).isFalse();
        assertThat(ask(WHERE_IT_WENT).categoryName()).isNull();
    }

    @Test
    void anUnsortedPileIsNeverTheAnswer() {
        paid("Other", "390").paid("Rent", "305").paid("Dining", "305");

        assertThat(ask(WHERE_IT_WENT).certain()).isTrue();
        assertThat(ask(WHERE_IT_WENT).categoryName()).isNotEqualTo("Other");
    }

    @Test
    void aStatementWithNoSpendingGivesPlainFacts() {
        for (SealedPassQuestion question : SealedPassQuestion.values()) {
            PassAnswer answer = SealedPassAnswers.answer(question, List.of());
            assertThat(answer.certain()).isFalse();
            assertThat(answer.totalSpent()).isEqualByComparingTo("0");
            assertThat(answer.payments()).isZero();
            assertThat(answer.largest()).isNull();
            assertThat(answer.largestOn()).isNull();
            assertThat(answer.sharePct()).isNull();
        }
    }

    @Test
    void refundsLargerThanSpendingNeverGoBelowZero() {
        paid("Shopping", "100").refund("Shopping", "900").paid("Rent", "50");

        for (SealedPassQuestion question : SealedPassQuestion.values()) {
            assertThat(ask(question).totalSpent()).isEqualByComparingTo("50");
        }
        assertThat(ask(WHERE_IT_WENT).categoryName()).isEqualTo("Rent");
        assertThat(ask(WHERE_IT_WENT).sharePct()).isEqualTo(100);
    }

    /** Small payments whose category was refunded away can add up to more than was spent overall; the
     *  two figures side by side would contradict each other. */
    @Test
    void anAnswerLargerThanEverythingSpentIsNotGiven() {
        for (int i = 0; i < 5; i++) paid("Shopping", "100");
        refund("Shopping", "450");

        assertThat(ask(SMALL_PAYMENTS).certain()).isFalse();
    }

    @Test
    void theLargestPaymentIsWhatItCostInTheEnd() {
        paid("Shopping", "9000", "100").paid("Rent", "5000").paid("Dining", "20");

        assertThat(ask(EATING_OUT).largest()).isEqualByComparingTo("5000");
        assertThat(ask(EATING_OUT).largestOn()).isEqualTo(DAY.plusDays(1));
        assertThat(ask(EATING_OUT).payments()).isEqualTo(3);
    }
}
