package com.finora.service;

import com.finora.dto.FynAskDtos.FynAnswer;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import com.finora.service.FynCoverage.CoverageStatus;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** A tapped answer as it is kept with the chat. */
class FynAnswerJsonTest {

    static final FynAnswer ANSWER = new FynAnswer("₹1,234 went to Transport in October 2025, in 2 payments.",
            "Your Sample Savings statement stops at 8 October.", true,
            List.of(new FynCard("SPENDING", "Transport in October 2025", "October 2025", Shape.MONTHS,
                    List.of(Row.of("Sample Metro", new BigDecimal("1234.10"), 2)),
                    List.of(new Row("September 2025", null, null, null, null, true),
                            new Row("October 2025", new BigDecimal("0.05"), new BigDecimal("1234567.25"), null, "x", false)),
                    Row.of("Total", new BigDecimal("1234.10"), 2), List.of("A note."),
                    new FynCoverage(CoverageStatus.STOPS_EARLY, "Your Sample Savings statement stops at 8 October.",
                            LocalDate.of(2025, 10, 8), true),
                    LocalDate.of(2025, 12, 25))));

    @Test
    void anAnswerReadsBackExactly() {
        assertThat(FynAnswerJson.read(FynAnswerJson.write(ANSWER))).isEqualTo(ANSWER);
    }

    @Test
    void datesAreWrittenAsDates() {
        assertThat(FynAnswerJson.write(ANSWER)).contains("\"asOf\":\"2025-12-25\"").contains("1234.10");
    }

    @Test
    void anAnswerThatCannotBeReadIsNoAnswer() {
        assertThat(FynAnswerJson.read(null)).isNull();
        assertThat(FynAnswerJson.read("not json")).isNull();
        assertThat(FynAnswerJson.read("{\"sentence\":\"x\",\"cards\":[{\"shape\":\"PIE\"}]}")).isNull();
        assertThat(FynAnswerJson.read("{\"cards\":[]}")).as("no sentence").isNull();
    }

    @Test
    void aFieldThatIsGoneOrNotThereYetDoesNotLoseTheAnswer() {
        FynAnswer read = FynAnswerJson.read("{\"sentence\":\"x\",\"later\":1}");

        assertThat(read.sentence()).isEqualTo("x");
        assertThat(read.cards()).isEmpty();
    }
}
