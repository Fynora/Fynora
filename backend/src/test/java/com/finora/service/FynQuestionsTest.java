package com.finora.service;

import com.finora.dto.FynAskDtos.Lookup;
import org.junit.jupiter.api.Test;

import java.time.YearMonth;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** The words of a tapped question are the server's own. */
class FynQuestionsTest {

    private static final YearMonth AUG = YearMonth.of(2026, 8);
    private static final YearMonth OCT = YearMonth.of(2026, 10);

    @Test
    void theWords() {
        assertThat(FynQuestions.of(Lookup.SPENDING, List.of(), OCT, OCT).text())
                .isEqualTo("How much did I spend in October 2026?");
        assertThat(FynQuestions.of(Lookup.SPENDING, List.of("Transport"), OCT, OCT).text())
                .isEqualTo("How much went to Transport in October 2026?");
        assertThat(FynQuestions.of(Lookup.SPENDING, List.of("Transport", "Groceries"), OCT, OCT).text())
                .isEqualTo("How much went to Transport and Groceries in October 2026?");
        assertThat(FynQuestions.of(Lookup.SPENDING, List.of("Groceries"), AUG, OCT).text())
                .isEqualTo("How much went to Groceries from August to October 2026?");
        assertThat(FynQuestions.of(Lookup.BUDGETS, List.of(), null, null).text()).isEqualTo("Am I over any budget?");
        assertThat(FynQuestions.of(Lookup.BALANCE, List.of(), null, null).text()).isEqualTo("What is my balance?");
    }

    @Test
    void whatAnAppSendsBack() {
        var question = FynQuestions.of(Lookup.SPENDING, List.of("Transport"), OCT, OCT);

        assertThat(question.lookup()).isEqualTo(Lookup.SPENDING);
        assertThat(question.categories()).containsExactly("Transport");
        assertThat(question.from()).isEqualTo("2026-10");
        assertThat(question.to()).isEqualTo("2026-10");
        assertThat(FynQuestions.of(Lookup.BALANCE, List.of(), null, null).from()).isNull();
    }
}
