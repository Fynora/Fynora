package com.finora.imports.pdf;

import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/** A PDF whose header is not its first byte: a bank's mailing system wrote its own lines before it. */
class PdfHeaderTest {

    /** Same shape as a real HSBC e-statement's: an EBCDIC comment line, then a delivery line. */
    private static final byte[] DELIVERY_LINES = concat(
            new byte[]{'%', '%', 'P', 'D', 'F', ':', ' ', (byte) 0xC3, (byte) 0xE4, (byte) 0xE2, 0x0A},
            "%%PUSHDATA: IN;BANK;000-000000;;sample@example.com;31JAN2026;;#END#%%\n".getBytes(StandardCharsets.US_ASCII));

    static byte[] concat(byte[] a, byte[] b) {
        byte[] out = new byte[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }

    private static byte[] headerAfter(int bytes) {
        return concat("x".repeat(bytes).getBytes(StandardCharsets.US_ASCII), "%PDF-1.6\n".getBytes(StandardCharsets.US_ASCII));
    }

    @Test
    void findsAHeaderAtTheStartAndBehindDeliveryLines() {
        assertThat(PdfHeader.isPresent(headerAfter(0))).isTrue();
        assertThat(PdfHeader.isPresent(concat(DELIVERY_LINES, headerAfter(0)))).isTrue();
    }

    @Test
    void theHeaderMustLieWhollyInsideTheFirst1024Bytes() {
        assertThat(PdfHeader.isPresent(headerAfter(PdfHeader.SEARCH_BYTES - 5))).isTrue();
        assertThat(PdfHeader.isPresent(headerAfter(PdfHeader.SEARCH_BYTES - 4))).isFalse();
    }

    @Test
    void anythingElseIsNotAPdf() {
        assertThat(PdfHeader.isPresent(null)).isFalse();
        assertThat(PdfHeader.isPresent(new byte[0])).isFalse();
        assertThat(PdfHeader.isPresent("%PDF".getBytes(StandardCharsets.US_ASCII))).isFalse();
        assertThat(PdfHeader.isPresent("%%PDF: not a header".getBytes(StandardCharsets.US_ASCII))).isFalse();
    }

    @Test
    void atStartMeansTheFirstByte() {
        assertThat(PdfHeader.isAtStart(headerAfter(0))).isTrue();
        assertThat(PdfHeader.isAtStart(headerAfter(1))).isFalse();
        assertThat(PdfHeader.isAtStart(null)).isFalse();
        assertThat(PdfHeader.isAtStart(new byte[0])).isFalse();
    }

    /** Letting such a file in is only right if it is then read exactly like the file without them. */
    @Test
    void aLockedStatementBehindDeliveryLinesReadsTheSameAsWithoutThem() throws Exception {
        byte[] plain = PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(), "sample-pw");
        byte[] prefixed = concat(DELIVERY_LINES, plain);
        PdfTextExtractor extractor = new PdfTextExtractor();

        assertThat(PdfTextExtractor.needsPassword(new ByteArrayInputStream(prefixed))).isTrue();
        assertThat(PdfTextExtractor.opensWith(new ByteArrayInputStream(prefixed), "sample-pw")).isTrue();
        assertThat(PdfTextExtractor.opensWith(new ByteArrayInputStream(prefixed), "wrong")).isFalse();
        assertThat(extractor.extract(prefixed, "sample-pw"))
                .isNotEmpty()
                .isEqualTo(extractor.extract(plain, "sample-pw"));
    }
}
