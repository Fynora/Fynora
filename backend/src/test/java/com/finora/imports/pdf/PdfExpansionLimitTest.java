package com.finora.imports.pdf;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.ParseDeadline;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.filter.Filter;
import org.apache.pdfbox.filter.FilterFactory;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.concurrent.Callable;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PdfExpansionLimitTest {

    private static final long MB = 1024 * 1024;

    private static Object within(long total, long parsed, Callable<Object> work) throws Exception {
        return PdfExpansionLimit.within(total, parsed, work);
    }

    private static Callable<Object> read(byte[] pdf, String password) {
        return () -> new PdfTextExtractor().extract(pdf, password);
    }

    private static void assertStopped(long total, long parsed, Callable<Object> work) {
        assertThatThrownBy(() -> within(total, parsed, work)).isInstanceOfSatisfying(ApiException.class,
                e -> assertThat(e.getCode()).isEqualTo(ErrorCode.CONVERT_FAILED));
    }

    /** Fails if a PDFBox upgrade moves the map the filters are wrapped in: without it nothing is counted. */
    @Test
    void everyFilterIsWrapped_andTwoNamesForOneFilterStayOne() throws Exception {
        within(MB, MB, () -> null);
        Filter flate = FilterFactory.INSTANCE.getFilter(COSName.FLATE_DECODE);
        assertThat(flate.getClass().getName()).contains("PdfExpansionLimit");
        assertThat(FilterFactory.INSTANCE.getFilter(COSName.FLATE_DECODE_ABBREVIATION)).isSameAs(flate);
        assertThat(FilterFactory.INSTANCE.getFilter(COSName.LZW_DECODE).getClass().getName()).contains("PdfExpansionLimit");
    }

    @Test
    void pageContent_isStoppedAtTheLimit_lockedOrNot() throws Exception {
        assertStopped(50 * MB, 2 * MB, read(HostilePdfs.page(4, HostilePdfs.TEXT, null), null));
        assertStopped(50 * MB, 2 * MB, read(HostilePdfs.page(4, HostilePdfs.TEXT, "sample"), "sample"));
        assertThat((java.util.List<?>) within(50 * MB, 5 * MB, read(HostilePdfs.page(4, HostilePdfs.TEXT, null), null)))
                .as("under the limit it is read").isNotEmpty();
    }

    @Test
    void aFormDrawnManyTimes_countsEachTime() throws Exception {
        assertThat((java.util.List<?>) within(50 * MB, 2 * MB, read(HostilePdfs.form(1, HostilePdfs.TEXT, 1), null))).isNotEmpty();
        assertStopped(50 * MB, 2 * MB, read(HostilePdfs.form(1, HostilePdfs.TEXT, 5), null));
    }

    @Test
    void anObjectStream_isStoppedWhileTheFileIsStillBeingOpened() throws Exception {
        byte[] pdf = HostilePdfs.objectStream(4, "[]");
        assertStopped(50 * MB, 2 * MB, () -> org.apache.pdfbox.Loader.loadPDF(pdf));
        assertStopped(3 * MB, 50 * MB, () -> org.apache.pdfbox.Loader.loadPDF(pdf));
    }

    @Test
    void outsideALimit_nothingIsCounted_andALimitEndsWithItsWork() throws Exception {
        byte[] pdf = HostilePdfs.page(4, HostilePdfs.TEXT, null);
        assertStopped(MB, MB, read(pdf, null));
        assertThat(new PdfTextExtractor().extract(pdf, null)).isNotEmpty();
    }

    /** One page used to be read to its end whatever the clock said: it was looked at between pages only. */
    @Test
    void aLongPage_isStoppedByTheDeadline_partWay() throws Exception {
        byte[] pdf = HostilePdfs.page(64, HostilePdfs.TEXT, null);
        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofMillis(600));
        assertThatThrownBy(() -> ParseDeadline.run(scope, read(pdf, null))).isInstanceOfSatisfying(ApiException.class,
                e -> assertThat(e.getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT));
    }
}
