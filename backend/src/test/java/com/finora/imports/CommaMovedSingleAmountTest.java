package com.finora.imports;

import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.UUID;

import static com.finora.imports.CsvReadings.csv;
import static com.finora.imports.CsvReadings.hold;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link CommaMovedRowsTest} for tables with a single amount column, whose direction is in a column of its own
 * ("Type", "Dr/Cr"), in the amount's sign, or nowhere. A comma the bank did not quote puts a piece of the
 * narration under "Amount" and the amount under the next heading.
 *
 * <p>All data is synthetic.
 */
class CommaMovedSingleAmountTest {

    private static final String HEADINGS = "Date,Narration,Amount,Type,Balance\n";
    private static final String RENT = "13-01-2026,SYNTHETIC RENT,1000.00,DR,9000.00\n";
    private static final String REFUND = "14-01-2026,SYNTHETIC REFUND,250.00,CR,9250.00\n";
    private static final String RENT_READ = "EXPENSE 1000.00 9000.00";
    private static final String REFUND_READ = "INCOME 250.00 9250.00";

    private static void assertRead(String file, String... rows) throws Exception {
        StagingResponse result = csv(file);
        assertThat(result.rows()).extracting(r -> r.type() + " " + r.amount() + " " + r.balanceAfter()).containsExactly(rows);
        assertThat(result.unparseableRows()).isEmpty();
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    private static void assertHeld(String file) throws Exception {
        assertThat(hold(csv(file).verification()).hold()).isTrue();
    }

    @ParameterizedTest
    @CsvSource(delimiter = ';', value = {
            "Date,Narration,Amount,Type,Balance; #,1000.00,DR,9000.00; #,250.00,CR,9250.00; #,75.00,CR,9325.00",
            "Date,Narration,Amount,Type,Balance; #,1000.00,Debit,9000.00; #,250.00,Credit,9250.00; #,75.00,Credit,9325.00",
            "Date,Narration,Amount,Type,Balance; #,1000.00,EXPENSE,9000.00; #,250.00,INCOME,9250.00; #,75.00,INCOME,9325.00",
            "Date,Narration,Type,Amount,Balance; #,DR,1000.00,9000.00; #,CR,250.00,9250.00; #,CR,75.00,9325.00",
            "Date,Narration,Ref No,Amount,Dr / Cr,Balance; #,R1,1000.00,DR,9000.00; #,R2,250.00,CR,9250.00; #,R3,75.00,CR,9325.00",
            "Date,Narration,Amount,Cr/Dr,Ref No,Balance,Branch; #,1000.00,DR,R1,9000.00,001; #,250.00,CR,,9250.00,001; #,75.00,CR,550012,9325.00,001",
            "Date,Dr/Cr,Narration,Amount,Ref No,Balance; DR,#,1000.00,R1,9000.00; CR,#,250.00,R2,9250.00; CR,#,75.00,R3,9325.00",
            "Date,Balance,Narration,Amount,Type; 9000.00,#,1000.00,DR; 9250.00,#,250.00,CR; 9325.00,#,75.00,CR",
            "Date,Balance,Narration,Type,Amount; 9000.00,#,DR,1000.00; 9250.00,#,CR,250.00; 9325.00,#,CR,75.00",
            "Date,Narration,Amount,Dr / Cr,Balance,Dr / Cr; #,1000.00,DR,9000.00,CR; #,250.00,CR,9250.00,CR; #,75.00,CR,9325.00,CR",
            "Date,Narration,Amount,Balance; #,1000.00 Dr,9000.00; #,250.00 Cr,9250.00; #,75.00 Cr,9325.00",
            "Date,Narration,Amount,Ref No,Balance; #,1000.00 Dr,R1,9000.00; #,250.00 Cr,R2,9250.00; #,75.00 Cr,R3,9325.00",
            "Date,Narration,Amount,Category,Balance; #,1000.00 Dr,Rent,9000.00; #,250.00 Cr,Other,9250.00; #,75.00 Cr,Food,9325.00"})
    void aLastRowMovedByItsNarrationIsReadUnderItsOwnHeadings(String headings, String rent, String refund, String last) throws Exception {
        for (String narration : List.of("SHOP, CITY", "SHOP,CITY,ROAD", "SHOP,", "SHOP,,CITY", "SHOP NO,12", "UPI,1234567", "SHOP NO,12,CITY",
                "PAID,DR", "SHOP,12,CR", "SHOP, 1,500", "SHOP,-", "NO,0.00", "FEE,2.50")) {
            assertRead(headings + "\n13-01-2026," + rent.replace("#", "RENT") + "\n14-01-2026," + refund.replace("#", "REFUND")
                    + "\n15-01-2026," + last.replace("#", narration) + "\n", RENT_READ, REFUND_READ, "INCOME 75.00 9325.00");
        }
    }

    @Test
    void theNarrationIsPutBackWhole() throws Exception {
        assertThat(csv(HEADINGS + RENT + REFUND + "15-01-2026,SHOP NO,12,75.00,CR,9325.00\n").rows().getLast().description())
                .isEqualTo("SHOP NO,12");
    }

    /** Some banks mark only the money that came in. Whether the oldest payment then went out is for another check to hold. */
    @Test
    void aBlankTypeIsMoneyOut() throws Exception {
        StagingResponse result = csv(HEADINGS + "13-01-2026,RENT,1000.00,,9000.00\n14-01-2026,REFUND,250.00,CR,9250.00\n15-01-2026,SHOP NO,12,75.00,,9175.00\n");

        assertThat(result.rows()).extracting(r -> r.type() + " " + r.amount()).containsExactly("EXPENSE 1000.00", "INCOME 250.00", "EXPENSE 75.00");
    }

    @Test
    void anOverdrawnBalanceMarkedInItsOwnColumnIsFollowed() throws Exception {
        assertRead("""
                Date,Narration,Amount,Dr / Cr,Balance,Dr / Cr
                13-01-2026,RENT,1000.00,DR,100.00,DR
                14-01-2026,SHOP NO,12,75.00,DR,175.00,DR
                """, "EXPENSE 1000.00 -100.00", "EXPENSE 75.00 -175.00");
    }

    @Test
    void everyRowMayHaveBeenMoved() throws Exception {
        assertRead(HEADINGS + "13-01-2026,FLAT,2,1000.00,DR,9000.00\n14-01-2026,SHOP,CITY,250.00,CR,9250.00\n15-01-2026,SHOP NO,12,75.00,DR,9175.00\n",
                RENT_READ, REFUND_READ, "EXPENSE 75.00 9175.00");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "13-01-2026,SHOP NO,12,75.00,CR,9075.00;14-01-2026,SHOP,75.00,CR,9150.00;15-01-2026,RENT,75.00,DR,9075.00",
            "15-01-2026,RENT,75.00,DR,9075.00;14-01-2026,SHOP,75.00,CR,9150.00;13-01-2026,SHOP NO,12,75.00,CR,9075.00",
            "13-01-2026,RENT,75.00,CR,9075.00;14-01-2026,SHOP NO,12,75.00,CR,9150.00;15-01-2026,SHOP,75.00,DR,9075.00"})
    void equalPaymentsBesideAMovedRowDoNotTurnItRound(String rows) throws Exception {
        StagingResponse result = csv(HEADINGS + rows.replace(';', '\n') + "\n");

        assertThat(result.rows()).extracting(StagedRow::amount).allMatch(a -> a.compareTo(new BigDecimal("75")) == 0).hasSize(3);
        assertThat(result.rows()).filteredOn(r -> r.description().equals("SHOP NO,12")).extracting(StagedRow::type).containsExactly("INCOME");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            // Only a blank cell more than the other rows says that it was moved.
            "15-01-2026,SHOP NO,12,75.00,CR,", "15-01-2026,SHOP,CITY,75.00,CR,",
            // The last cells left out.
            "15-01-2026,SHOP NO,12,75.00,CR", "15-01-2026,SHOP NO,12,75.00", "15-01-2026,SHOP,,75.00,CR",
            // Damaged, with and without a zero beside it.
            "15-01-2026,SHOP NO,12,7S.00,CR,9325.00", "15-01-2026,NO,0.00,7S.00,CR,9325.00", "15-01-2026,NO,0.00,7S.00,CR,,",
            "15-01-2026,SHOP,,,7S.00,CR,", "15-01-2026,SHOP NO,12,75.00,CR,9E25.0O",
            // Neither reading agrees with the row above.
            "15-01-2026,SHOP NO,12,75.00,CR,9999.00"})
    void aRowNothingSettlesHoldsTheFile(String last) throws Exception {
        assertHeld(HEADINGS + RENT + REFUND + last + "\n");
    }

    @Test
    void theOldestRowIsHeldWhenItsAmountMayHaveBeenSplit() throws Exception {
        assertHeld(HEADINGS + "13-01-2026,RENT,1,500.00,DR,8500.00\n14-01-2026,REFUND,250.00,CR,8750.00\n");
    }

    @ParameterizedTest
    @ValueSource(strings = {"SHOP NO,12,75.00 Cr,,", "SHOP NO,12,75.00 Cr,R3,"})
    void aSignedAmountFurtherOnIsNotMissed(String last) throws Exception {
        assertHeld("Date,Narration,Amount,Ref No,Balance\n13-01-2026,RENT,1000.00 Dr,R1,9000.00\n14-01-2026,REFUND,250.00 Cr,R2,9250.00\n15-01-2026,"
                + last + "\n");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            HEADINGS + RENT + REFUND + "15-01-2026,\"SHOP NO,12\",75.00,DR,9175.00\n",
            // A comma after every row, a column under no heading, and a row that ends early.
            HEADINGS + "13-01-2026,RENT,1000.00,DR,9000.00,\n14-01-2026,REFUND,250.00,CR,9250.00,\n15-01-2026,SHOP,75.00,DR,9175.00,\n",
            HEADINGS + "13-01-2026,RENT,1000.00,DR,9000.00,001\n14-01-2026,REFUND,250.00,CR,9250.00,001\n15-01-2026,SHOP,75.00,DR,9175.00,001\n",
            // Other figures beside the amount.
            "Date,Narration,Amount,Type,Charges,Balance\n13-01-2026,RENT,1000.00,DR,1.50,9000.00\n14-01-2026,REFUND,250.00,CR,1.50,9250.00\n15-01-2026,SHOP,75.00,DR,1.50,9175.00\n",
            "Date,Narration,Amount,Type,Balance,Available Balance\n13-01-2026,RENT,1000.00,DR,9000.00,9000.00\n14-01-2026,REFUND,250.00,CR,9250.00,9250.00\n15-01-2026,SHOP,75.00,DR,9175.00,9175.00\n",
            "Date,Narration,Amount,Ref No,Balance\n13-01-2026,RENT,1000.00 Dr,550011,9000.00\n14-01-2026,REFUND,250.00 Cr,550012,9250.00\n15-01-2026,SHOP,75.00 Dr,550013,9175.00\n",
            // A "Type" that says how, not which way.
            "Date,Narration,Amount,Type,Balance\n13-01-2026,RENT,1000.00 Dr,NEFT,9000.00\n14-01-2026,REFUND,250.00 Cr,UPI,9250.00\n15-01-2026,SHOP,75.00 Dr,UPI,9175.00\n"})
    void rowsThatWereNotMovedAreReadAsPrinted(String file) throws Exception {
        assertRead(file, RENT_READ, REFUND_READ, "EXPENSE 75.00 9175.00");
    }

    /** The bank's own row for the balance the table opens with often ends sooner than the others. */
    @ParameterizedTest
    @ValueSource(strings = {"", "NOTE", "001"})
    void anOpeningBalanceRowDoesNotMakeTheOthersLookMoved(String underNoHeading) throws Exception {
        StagingResponse result = csv("""
                Date,Narration,Amount,Ref No,Balance
                13-01-2026,OPENING BALANCE,,,10000.00
                13-01-2026,RENT,1000.00 Dr,550012,,#
                14-01-2026,REFUND,250.00 Cr,,9250.00,#
                """.replace("#", underNoHeading));

        assertThat(result.rows()).extracting(r -> r.type() + " " + r.amount()).containsExactly("EXPENSE 1000.00", "INCOME 250.00");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** One card export prints the amount again, signed, where others print "CR". */
    @Test
    void anAmountPrintedAgainUnderTheTypeHeadingIsNotAMovedOne() throws Exception {
        StagingResponse result = csv("""
                Date,Sr.No.,Transaction Details,Reward Point Header,Intl.Amount,Amount(in Rs),BillingAmountSign
                13-01-2026,1,SYNTHETIC SHOP,2,0.00,120.50,120.50
                14-01-2026,2,SYNTHETIC PAYMENT,0,0.00,-99.00,-99.00
                """);

        assertThat(result.rows()).extracting(r -> r.type() + " " + r.amount()).containsExactly("EXPENSE 120.50", "INCOME 99.00");
    }

    /** Whether or not the balances settle which way each row is read. How long it takes is tested in
     *  {@link CommaMovedRowsTest}, for tables of both kinds: each row is compared with its neighbours in one place. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void everyRowOfALongFileIsPutBackOrReported(boolean balancesAgree) {
        StringBuilder file = new StringBuilder(HEADINGS);
        long balance = 5_000_000;
        for (int i = 0; i < 2_000; i++) {
            int amount = i % 90 + 1;
            balance -= balancesAgree ? amount : amount + 1;
            file.append("13-01-2026,SHOP NO,12,").append(amount).append(".00,DR,").append(balance).append(".00\n");
        }
        List<String[]> rows = file.toString().lines().map(line -> line.split(",")).toList();

        List<String[]> read = CommaMovedRows.putBack(rows.getFirst(), rows, 0);

        assertThat(read.subList(1, read.size())).extracting(cells -> cells[2].contains("|")).containsOnly(!balancesAgree);
        assertThat(read.get(2_000)[2]).isEqualTo(balancesAgree ? "20.00" : "12 | 20.00 | DR | " + balance + ".00");
    }

    private record Payment(LocalDate date, BigDecimal amount, boolean moneyIn, String narration, BigDecimal balance) {
        String read() {
            return date + " " + (moneyIn ? "INCOME" : "EXPENSE") + " " + amount.stripTrailingZeros().toPlainString();
        }
    }

    /** Statements whose contents are known, each with commas somewhere, every balance printed and nothing damaged:
     *  a file that is not held has every payment, with its amount and direction. */
    @ParameterizedTest
    @ValueSource(longs = {1, 2, 3, 4})
    void noRandomStatementIsConfirmedWithAWrongPayment(long seed) throws Exception {
        PreviewGenerator generator = CsvReadings.generator();
        Random random = new Random(seed);
        int confirmed = 0;
        for (int file = 0; file < 150; file++) {
            List<Payment> payments = payments(random);
            String text = printed(payments, random);
            StagingResponse result = generator.generateWithContext(UUID.randomUUID(), "statement.csv",
                    new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8))).response();
            if (hold(result.verification()).hold()) continue;
            confirmed++;
            assertThat(result.rows()).as(text)
                    .extracting(r -> r.date() + " " + r.type() + " " + r.amount().stripTrailingZeros().toPlainString())
                    .containsExactlyElementsOf(payments.stream().map(Payment::read).toList());
        }
        assertThat(confirmed).isGreaterThan(105);
    }

    private static List<Payment> payments(Random random) {
        String[] narrations = {"RENT", "SHOP, CITY", "SHOP,", "SHOP,,CITY", "SHOP NO,12", "UPI,1234567", "PAID,DR", "PAID,12,CR", "SHOP, 1,500", "FEE,2.50"};
        boolean allEqual = random.nextInt(4) == 0;
        BigDecimal balance = BigDecimal.valueOf(10_000_000 + random.nextInt(90_000_000), 2);
        LocalDate date = LocalDate.of(2026, 1, 13);
        List<Payment> payments = new ArrayList<>();
        for (int i = 2 + random.nextInt(5); i > 0; i--) {
            BigDecimal amount = allEqual ? new BigDecimal("75.00") : BigDecimal.valueOf(100 + random.nextInt(500_000), 2);
            boolean moneyIn = random.nextBoolean();
            balance = moneyIn ? balance.add(amount) : balance.subtract(amount);
            date = date.plusDays(random.nextInt(3));
            payments.add(new Payment(date, amount, moneyIn, narrations[random.nextInt(narrations.length)], balance));
        }
        if (random.nextInt(3) == 0) Collections.reverse(payments);
        return payments;
    }

    /** "n" narration, "a" amount, "s" signed amount, "t" type, "r" reference, "b" balance. */
    private static String printed(List<Payment> payments, Random random) {
        String[][] layouts = {{"Date,Narration,Amount,Type,Balance", "natb"}, {"Date,Narration,Type,Amount,Balance", "ntab"},
                {"Date,Narration,Amount,Dr/Cr,Ref No,Balance", "natrb"}, {"Date,Type,Narration,Amount,Ref No,Balance", "tnarb"},
                {"Date,Balance,Narration,Amount,Type", "bnat"}, {"Date,Narration,Amount,Balance", "nsb"}, {"Date,Narration,Amount,Ref No,Balance", "nsrb"}};
        String[] layout = layouts[random.nextInt(layouts.length)];
        StringBuilder file = new StringBuilder(layout[0]).append('\n');
        for (Payment p : payments) {
            file.append(p.date().format(DateTimeFormatter.ofPattern("dd-MM-yyyy")));
            for (char cell : layout[1].toCharArray()) {
                file.append(',').append(switch (cell) {
                    case 'n' -> p.narration();
                    case 'a' -> p.amount();
                    case 's' -> p.amount() + (p.moneyIn() ? " Cr" : " Dr");
                    case 't' -> p.moneyIn() ? "CR" : "DR";
                    case 'r' -> new String[]{"", "R12", "0004001", "550012"}[random.nextInt(4)];
                    default -> p.balance();
                });
            }
            file.append('\n');
        }
        return file.toString();
    }
}
