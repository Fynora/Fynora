package com.finora.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.service.MoneyFlowMath.MoneyFlowResult;
import com.finora.service.MoneyFlowMath.Shown;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.io.InputStream;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Random;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * money-flow-cases.json is read here and by the web and phone tests, so the server's figures and both apps'
 * sentences are held to the same months.
 */
class MoneyFlowMathTest {

    record Case(String name, BigDecimal income, BigDecimal expense, BigDecimal uncounted, BigDecimal invested,
                boolean answerCouldMoveCounted, List<BigDecimal> categories, MoneyFlowResult result, Shown shown,
                List<Long> shownCategories) {
        @Override public String toString() { return name; }
    }

    static Stream<Case> cases() throws Exception {
        try (InputStream in = MoneyFlowMathTest.class.getResourceAsStream("/money-flow-cases.json")) {
            JsonNode all = new ObjectMapper().readTree(in);
            return StreamSupport.stream(all.spliterator(), false).map(MoneyFlowMathTest::read).toList().stream();
        }
    }

    private static Case read(JsonNode n) {
        List<BigDecimal> categories = new ArrayList<>();
        n.get("categories").forEach(c -> categories.add(bd(c.asText())));
        List<Long> shownCategories = new ArrayList<>();
        n.get("shownCategories").forEach(c -> shownCategories.add(c.asLong()));
        JsonNode s = n.get("shown");
        return new Case(n.get("name").asText(), bd(n.get("income").asText()), bd(n.get("expense").asText()),
                bd(n.get("uncounted").asText()), bd(n.get("invested").asText()), n.get("answerCouldMoveCounted").asBoolean(),
                categories, MoneyFlowResult.valueOf(n.get("result").asText()),
                new Shown(s.get("income").asLong(), s.get("expense").asLong(), s.get("uncounted").asLong(),
                        s.get("invested").asLong(), s.get("kept").asLong(), s.get("leftOver").asLong()),
                shownCategories);
    }

    private static BigDecimal bd(String v) { return new BigDecimal(v); }

    @ParameterizedTest
    @MethodSource("cases")
    void matchesTheSharedCases(Case c) {
        Shown s = MoneyFlowMath.shown(c.income(), c.expense(), c.uncounted(), c.invested());

        assertThat(s).isEqualTo(c.shown());
        assertThat(MoneyFlowMath.result(s, c.answerCouldMoveCounted())).isEqualTo(c.result());
        assertThat(MoneyFlowMath.shownParts(c.categories(), s.expense())).isEqualTo(c.shownCategories());
    }

    @Test
    void theSharedCasesCoverEveryResult() throws Exception {
        assertThat(cases().map(Case::result).distinct()).containsExactlyInAnyOrder(MoneyFlowResult.values());
    }

    @Test
    @DisplayName("over 20,000 random months the parts add up and stay within a rupee of the exact amounts")
    void partsAlwaysAddUpAndStayWithinARupee() {
        Random r = new Random(7);
        for (int month = 0; month < 20_000; month++) {
            List<BigDecimal> exact = new ArrayList<>();
            int count = r.nextInt(16);
            for (int i = 0; i < count; i++) {
                exact.add(BigDecimal.valueOf(r.nextInt(10) < 3 ? r.nextInt(300) : r.nextInt(4_000_000), 2));
            }
            exact.sort(Comparator.reverseOrder());
            BigDecimal total = exact.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
            long shownTotal = MoneyFlowMath.shown(BigDecimal.ZERO, total, BigDecimal.ZERO, BigDecimal.ZERO).expense();

            List<Long> parts = MoneyFlowMath.shownParts(exact, shownTotal);

            assertThat(parts.stream().mapToLong(Long::longValue).sum()).isEqualTo(shownTotal);
            for (int i = 0; i < count; i++) {
                assertThat(parts.get(i)).isNotNegative();
                assertThat(exact.get(i).subtract(BigDecimal.valueOf(parts.get(i))).abs()).isLessThan(BigDecimal.ONE);
            }
        }
    }

    @Test
    void spareRupeesGoToTheLargestFractionsEarlierRowsFirst() {
        assertThat(MoneyFlowMath.shownParts(List.of(bd("10.60"), bd("10.60"), bd("10.60")), 32))
                .containsExactly(11L, 11L, 10L);
        assertThat(MoneyFlowMath.shownParts(List.of(bd("10.20"), bd("9.90"), bd("9.90")), 30))
                .containsExactly(10L, 10L, 10L);
    }

    @Test
    void halfARupeeRoundsUp() {
        assertThat(MoneyFlowMath.shown(bd("10.50"), bd("2.49"), bd("0.50"), bd("1.00")))
                .isEqualTo(new Shown(11, 2, 1, 1, 9, 8));
    }
}
