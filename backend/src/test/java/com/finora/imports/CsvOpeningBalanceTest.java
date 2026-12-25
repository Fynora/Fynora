package com.finora.imports;

import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.imports.trust.HoldDecision;
import com.finora.imports.trust.TrustPredicate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Random;

import static com.finora.imports.CsvReadings.csv;
import static com.finora.imports.CsvReadings.hold;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * A CSV whose printed opening balance does not lead to its oldest payment is held (Sid, 2026-12-25). It
 * used to be accepted once enough later payments agreed with each other. All data is synthetic.
 */
class CsvOpeningBalanceTest {

    private static final String HEADER = "Date,Narration,Debit,Credit,Balance\n";
    /** 10000 to 9000 printed under Credit; everything after it follows. */
    private static final List<String> OLDEST_WRONG = List.of("13-01-2026,RENT,,1000.00,9000.00",
            "14-01-2026,REFUND,,250.00,9250.00", "15-01-2026,A,50.00,,9200.00", "16-01-2026,B,,20.00,9220.00",
            "17-01-2026,C,10.00,,9210.00", "18-01-2026,D,10.00,,9200.00");
    private static final List<String> RIGHT = with(OLDEST_WRONG, 0, "13-01-2026,RENT,1000.00,,9000.00");

    private static List<String> with(List<String> rows, int at, String row) {
        List<String> copy = new ArrayList<>(rows);
        copy.set(at, row);
        return copy;
    }

    /** The table with its opening line first, or the whole of it the other way up. */
    private static String table(String opening, List<String> rows, boolean newestFirst) {
        List<String> lines = new ArrayList<>(rows);
        lines.add(0, opening);
        if (newestFirst) Collections.reverse(lines);
        return HEADER + String.join("\n", lines) + "\n";
    }

    @ParameterizedTest
    @ValueSource(strings = {"13-01-2026,OPENING BALANCE,,,10000.00", ",OPENING BALANCE,,,10000.00",
            "12-01-2026,Balance B/F,,,10000.00", ",BROUGHT FORWARD,,,\"10,000.00\"",
            ",Previous Balance,,,10000.00", ",Opening Balance as on 13-01-2026,,,10000.00",
            "13-01-2026,Opening Balance:,0.00,0.00,10000.00"})
    void aPrintedOpeningBalanceThatDoesNotLeadToTheOldestPaymentHoldsTheFile(String opening) throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            for (int payments : new int[] {1, 2, 3, 6}) {
                StagingResponse wrong = csv(table(opening, OLDEST_WRONG.subList(0, payments), newestFirst));
                assertThat(hold(wrong.verification()).categories()).as("%s payments, newest first %s", payments, newestFirst)
                        .contains(TrustPredicate.Category.COLUMN_AMBIGUITY);
            }
            assertThat(hold(csv(table(opening, RIGHT, newestFirst)).verification()).hold()).isFalse();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"Opening Balance,10000.00", "Opening Balance:,,10000", "Opening Balance: Rs. 10000.00"})
    void theOpeningBalanceMayBePrintedAboveTheTable(String line) throws Exception {
        assertThat(hold(csv(line + "\n" + HEADER + String.join("\n", OLDEST_WRONG)).verification()).categories())
                .contains(TrustPredicate.Category.COLUMN_AMBIGUITY);
        assertThat(hold(csv(line + "\n" + HEADER + String.join("\n", RIGHT)).verification()).hold()).isFalse();
    }

    @Test
    void theFindingNamesTheOldestPayment() throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            StagingResponse wrong = csv(table(",OPENING BALANCE,,,10000.00", OLDEST_WRONG, newestFirst));

            VerificationFinding finding = wrong.verification().findings().stream()
                    .filter(f -> f.rule().equals(ColumnAmbiguityValidator.RULE)).findFirst().orElseThrow();
            assertThat(finding.details()).containsEntry("ambiguousRows", 1)
                    .containsEntry(ColumnAmbiguityValidator.ROW_INDEX_BASIS, ColumnAmbiguityValidator.ROWS_SHOWN);
            assertThat(finding.details().get("ambiguities")).asList().singleElement().satisfies(a -> {
                Map<?, ?> named = (Map<?, ?>) a;
                assertThat(named.get("kind")).isEqualTo(ColumnAmbiguityValidator.OPENING_BALANCE_DISAGREES);
                assertThat(wrong.rows().get((Integer) named.get("rowIndex")).description()).isEqualTo("RENT");
            });
        }
    }

    /** The last payment reads 10000 less 1000 leaves 9000, which the opening balance would also explain. */
    @Test
    void aLaterEqualPaymentDoesNotExcuseTheOldest() throws Exception {
        List<String> rows = List.of("13-01-2026,RENT,,1000.00,9000.00", "13-01-2026,REFUND,,1000.00,10000.00",
                "13-01-2026,SHOP,1000.00,,9000.00", "13-01-2026,CAFE,50.00,,8950.00");

        assertThat(hold(csv(table("13-01-2026,OPENING BALANCE,,,10000.00", rows, false)).verification()).hold()).isTrue();
        assertThat(hold(csv(table(",OPENING BALANCE,,,10000.00", rows, false)).verification()).hold()).isTrue();
    }

    /** All on one day the dates do not say which end is oldest; the opening line under the payments does. */
    @Test
    void anOpeningLineUnderTheDaysPaymentsSaysTheNewestIsFirst() throws Exception {
        String right = HEADER + "13-01-2026,B,100.00,,10000.00\n13-01-2026,A,,100.00,10100.00\n12-01-2026,OPENING BALANCE,,,10000.00\n";

        assertThat(hold(csv(right).verification()).hold()).isFalse();
        assertThat(hold(csv(right.replace("A,,100.00,", "A,100.00,,")).verification()).hold()).isTrue();
    }

    /** A page's "brought forward" repeats the balance part way down: not the opening one. */
    @Test
    void aBalanceBroughtForwardBetweenPaymentsIsNotTheOpeningBalance() throws Exception {
        List<String> rows = new ArrayList<>(RIGHT);
        rows.add(3, ",BALANCE BROUGHT FORWARD,,,9200.00");

        assertThat(hold(csv(HEADER + String.join("\n", rows)).verification()).hold()).isFalse();
    }

    /** Oldest day first, newest payment first within each day: the first one listed is not the oldest. */
    @Test
    void aDayListedTheOtherWayUpIsNotADisagreement() throws Exception {
        List<String> rows = List.of("13-01-2026,B,200.00,,8800.00", "13-01-2026,A,1000.00,,9000.00",
                "14-01-2026,C,50.00,,8750.00", "15-01-2026,D,50.00,,8700.00");

        assertThat(csv(table(",OPENING BALANCE,,,10000.00", rows, false)).verification().findings())
                .filteredOn(f -> f.rule().equals(ColumnAmbiguityValidator.RULE))
                .extracting(VerificationFinding::outcome).containsExactly("VERIFIED");
    }

    /**
     * Five hundred files with few different amounts, so equal payments often follow each other: some on one
     * day, both orders, four ways of printing the opening balance. Each is read twice, once as it is and
     * once with its oldest payment under the wrong heading.
     */
    @Test
    void aWrongOldestPaymentIsNeverAcceptedAndARightOneNeverBlamed() throws Exception {
        PreviewGenerator generator = CsvReadings.generator();
        List<String> accepted = new ArrayList<>(), blamed = new ArrayList<>();
        for (int seed = 0; seed < 500; seed++) {
            for (boolean wrong : new boolean[] {false, true}) {
                String text = randomFile(new Random(seed), wrong);
                HoldDecision decision = hold(generator.generateWithContext(java.util.UUID.randomUUID(), "statement.csv",
                        new java.io.ByteArrayInputStream(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                        .response().verification());
                if (wrong && !decision.hold()) accepted.add(text);
                if (!wrong && decision.categories().contains(TrustPredicate.Category.COLUMN_AMBIGUITY)) blamed.add(text);
            }
        }
        assertThat(accepted).as("wrong files accepted").isEmpty();
        assertThat(blamed).as("right files held for their oldest payment").isEmpty();
    }

    private static String randomFile(Random random, boolean oldestWrong) {
        long balance = 10_000;
        LocalDate day = LocalDate.of(2026, 1, 13);
        boolean oneDay = random.nextInt(4) == 0;
        List<String> rows = new ArrayList<>();
        int payments = 3 + random.nextInt(6);
        for (int k = 0; k < payments; k++) {
            long amount = Arrays.asList(50L, 100L, 100L, 200L).get(random.nextInt(4));
            boolean in = random.nextBoolean();
            balance += in ? amount : -amount;
            boolean underCredit = in != (k == 0 && oldestWrong);
            rows.add(day + ",PAYEE " + (char) ('A' + k) + "," + (underCredit ? "," + amount : amount + ",") + "," + balance);
            if (!oneDay && random.nextInt(3) > 0) day = day.plusDays(1);
        }
        int opening = random.nextInt(4);
        if (opening == 0) rows.add(0, "2026-01-13,OPENING BALANCE,,,10000");
        if (opening == 1) rows.add(0, ",OPENING BALANCE,,,10000");
        if (opening == 2) rows.add(0, "2026-01-12,BALANCE BROUGHT FORWARD,,,10000");
        if (random.nextInt(3) == 0) Collections.reverse(rows);
        return (opening == 3 ? "Opening Balance,10000\n" : "") + HEADER + String.join("\n", rows) + "\n";
    }
}
