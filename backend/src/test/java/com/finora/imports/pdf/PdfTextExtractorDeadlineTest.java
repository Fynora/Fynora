package com.finora.imports.pdf;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.ParseDeadline;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-04. PDFBox ignores thread interrupts, so a read only stops early if the extractor looks at
 * the clock itself. These tests use a synthetic, dense 200-page document (generated here; no real
 * statement) and compare an interrupt with the deadline.
 */
class PdfTextExtractorDeadlineTest {

    private static byte[] heavy;
    private static int fullRuns;
    private final PdfTextExtractor extractor = new PdfTextExtractor();

    @BeforeAll
    static void buildDocument() throws Exception {
        try (PDDocument doc = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            for (int p = 0; p < 200; p++) {
                PDPage page = new PDPage();
                doc.addPage(page);
                try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                    cs.setFont(font, 4);
                    for (int l = 0; l < 400; l++) {
                        cs.beginText();
                        cs.newLineAtOffset(10 + (l % 7), 780 - (l % 190) * 4);
                        cs.showText("01/01/2026 SYNTHETIC ROW " + l + " 1,234.56 9,999.00 Cr");
                        cs.endText();
                    }
                }
            }
            doc.save(out);
            heavy = out.toByteArray();
        }
        fullRuns = new PdfTextExtractor().extract(heavy).size();
    }

    /** The behaviour that makes the deadline necessary, kept as a test so a PDFBox upgrade that
     *  changes it is noticed: an interrupt does not stop the read. */
    @Test
    void anInterruptDoesNotStopPdfBox() throws Exception {
        AtomicReference<Object> outcome = new AtomicReference<>();
        Thread reader = new Thread(() -> {
            try {
                outcome.set(extractor.extract(heavy).size());
            } catch (Throwable t) {
                outcome.set(t);
            }
        });
        reader.start();
        Thread.sleep(100);
        reader.interrupt();
        reader.join(60_000);

        assertThat(outcome.get()).as("ran to the end and returned every run").isEqualTo(fullRuns);
    }

    @Test
    void anExpiredDeadlineStopsTheReadBeforeTheFirstPage() throws Exception {
        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofNanos(1));
        Thread.sleep(5);
        assertThatThrownBy(() -> ParseDeadline.run(scope, () -> extractor.extract(heavy)))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT));
    }

    /** A deadline that runs out part-way through stops the read part-way through, at a page. */
    @Test
    void aDeadlineThatRunsOutMidReadStopsItAtThePageItReached() throws Exception {
        long start = System.nanoTime();
        new PdfTextExtractor().extract(heavy);
        long fullMillis = (System.nanoTime() - start) / 1_000_000;

        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofMillis(Math.max(20, fullMillis / 10)));
        long stoppedStart = System.nanoTime();
        assertThatThrownBy(() -> ParseDeadline.run(scope, () -> extractor.extract(heavy)))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT));
        long stoppedMillis = (System.nanoTime() - stoppedStart) / 1_000_000;

        assertThat(stoppedMillis)
                .as("stopped well before a full read (%d ms)", fullMillis)
                .isLessThan(Math.max(fullMillis / 2, 200));
    }

    @Test
    void withinItsDeadlineTheReadReturnsEverything() throws Exception {
        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofMinutes(5));
        assertThat(ParseDeadline.run(scope, () -> extractor.extract(heavy)).size()).isEqualTo(fullRuns);
    }
}
