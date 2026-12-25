package com.finora.imports.pdf;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Where a row's narration ends, on a ledger whose figures have no decimal point. The narration column's
 * width is measured from the text before a row's first figure, and a whole number is a figure only when
 * it stands in an amount column: it may as well be a reference. Coordinates and values are invented.
 */
class WholeRupeeColumnSpanPdfTableLocatorTest {

    private static final String LONG_ID = "000000000000000000000001"; // synthetic-ok: invented placeholder digits

    private static PositionedText run(String text, float x, float endX, float y) {
        return new PositionedText(text, x, y, 0, endX - x);
    }

    private static List<Map<String, String>> locate(List<PositionedText> runs) {
        return new PdfTableLocator().locate(runs, null).rows();
    }

    /** Short figures printed against the right edge of a wide Amount column start nearer the Dr/Cr
     *  heading than their own, so only their right edge says which column they are in. */
    @Test
    void rightAlignedFiguresEndTheNarrationAndLeaveTheMarkerInItsColumn() {
        List<PositionedText> runs = new ArrayList<>(List.of(run("Date", 36f, 56f, 100f), run("Narration", 110f, 150f, 100f),
                run("Amount", 300f, 380f, 100f), run("Dr/Cr", 392f, 415f, 100f), run("Balance", 450f, 490f, 100f)));
        for (int i = 0; i < 4; i++) {
            float y = 120f + 20f * i;
            runs.addAll(List.of(run("0" + (i + 1) + "/03/2026", 36f, 80f, y), run("SYNTHETIC SHOP", 110f, 190f, y),
                    run("7" + i, 371f, 380f, y), run("CR", 392f, 404f, y), run("9,00" + i, 466f, 490f, y)));
        }

        assertThat(locate(runs)).hasSize(4).allSatisfy(row -> {
            assertThat(row.get("Narration")).isEqualTo("SYNTHETIC SHOP");
            assertThat(row.get("Amount")).matches("7\\d");
            assertThat(row.get("Dr/Cr")).isEqualTo("CR");
            assertThat(row.get("Balance")).matches("9,00\\d");
        });
    }

    /** A long figure under a short, left-aligned heading ends nearer the Dr/Cr heading's end, which is
     *  not an amount column, so its left edge decides. */
    @Test
    void aLongFigureUnderAShortHeadingEndsTheNarrationToo() {
        List<PositionedText> runs = new ArrayList<>(List.of(run("Date", 36f, 56f, 100f), run("Narration", 110f, 150f, 100f),
                run("Amount", 300f, 330f, 100f), run("Dr/Cr", 362f, 384f, 100f), run("Balance", 450f, 490f, 100f)));
        for (int i = 0; i < 4; i++) {
            float y = 120f + 20f * i;
            runs.addAll(List.of(run("0" + (i + 1) + "/03/2026", 36f, 80f, y), run("SYNTHETIC SHOP", 110f, 190f, y),
                    run("1,23,45,60" + i, 300f, 358f, y), run("CR", 362f, 374f, y), run("9,00,00,00" + i, 450f, 508f, y)));
        }

        assertThat(locate(runs)).hasSize(4).allSatisfy(row -> {
            assertThat(row.get("Narration")).isEqualTo("SYNTHETIC SHOP");
            assertThat(row.get("Amount")).startsWith("1,23,45,60");
            assertThat(row.get("Dr/Cr")).isEqualTo("CR");
        });
    }

    private static List<PositionedText> ledgerWithIds(String idHeading, String paise, String[] ids, boolean deposits) {
        List<PositionedText> runs = new ArrayList<>(List.of(run("Date", 30f, 64f, 100f), run("Narration", 144f, 204f, 100f),
                run(idHeading, 283f, 353f, 100f), run("Withdrawal", 380f, 440f, 100f), run("Deposit", 455f, 500f, 100f),
                run("Balance", 520f, 570f, 100f)));
        for (int i = 0; i < ids.length; i++) {
            float y = 120f + 20f * i;
            // The last word of the narration starts nearer the next heading than its own.
            runs.addAll(List.of(run("0" + (i + 1) + "/03/2026", 30f, 64f, y), run("SYNTHETIC SHOP IN A", 72f, 228f, y),
                    run("MARKET", 230f, 260f, y), run(ids[i], 283f, 283f + 5f * ids[i].length(), y),
                    deposits ? run("5" + i + paise, 470f, 500f, y) : run("5" + i + paise, 410f, 440f, y),
                    run("9,00" + i + paise, 540f, 570f, y)));
        }
        return runs;
    }

    /** Digits in a text column are not a figure, so the narration is measured up to them and its last
     *  word stays in it. */
    @ParameterizedTest
    @ValueSource(strings = {"", ".00"})
    void digitsInAReferenceColumnDoNotCountAsAFigure(String paise) {
        String[] ids = {"000000000001", "000000000002", "000000000003", "000000000004"}; // synthetic-ok: invented placeholder digits

        List<Map<String, String>> rows = locate(ledgerWithIds("Chq./Ref.No.", paise, ids, false));

        assertThat(rows).hasSize(4);
        for (int i = 0; i < 4; i++) {
            assertThat(rows.get(i).get("Narration")).isEqualTo("SYNTHETIC SHOP IN A MARKET");
            assertThat(rows.get(i).get("Chq./Ref.No.")).isEqualTo(ids[i]);
            assertThat(rows.get(i).get("Withdrawal")).isEqualTo("5" + i + paise);
        }
    }

    /** One identifier long enough to end nearer the amount heading must not be taken for that row's
     *  figure: the narration would then be measured wrongly for every other row as well. It is told by
     *  its reference heading, or by the amount printed after it in the same column. */
    @ParameterizedTest
    @CsvSource({"Chq./Ref.No.,'',true", "Chq./Ref.No.,.00,true", "Transaction ID,'',false", "Transaction ID,.00,false"})
    void oneOverlongIdentifierDoesNotDisturbTheOtherRows(String idHeading, String paise, boolean deposits) {
        String[] ids = {"000000000001", LONG_ID, "000000000003", "000000000004", "000000000005"}; // synthetic-ok: invented placeholder digits

        List<Map<String, String>> rows = locate(ledgerWithIds(idHeading, paise, ids, deposits));

        assertThat(rows).hasSize(5);
        for (int i : new int[] {0, 2, 3, 4}) {
            assertThat(rows.get(i).get("Narration")).isEqualTo("SYNTHETIC SHOP IN A MARKET");
            assertThat(rows.get(i).get(idHeading)).isEqualTo(ids[i]);
            assertThat(rows.get(i).get(deposits ? "Deposit" : "Withdrawal")).isEqualTo("5" + i + paise);
        }
    }
}
