package com.finora.imports.pdf;

import java.nio.charset.StandardCharsets;

/**
 * Whether bytes are a PDF, asked in one place so the upload guard, the converter, the text readers
 * and support attachments cannot answer it differently.
 *
 * <p>The header does not have to be the first thing in the file. Some banks' mailing systems write
 * their own delivery lines ahead of it (an HSBC e-statement, seen 2026-12-24, carries 146 bytes of
 * them), and PDF viewers accept that: Acrobat looks for the header anywhere in the first 1024 bytes.
 * PDFBox opens such a file too. A check for {@code %PDF-} at byte 0 refused it as "not a PDF"
 * and told the user to download it again, which could never help.
 */
public final class PdfHeader {

    private static final byte[] MAGIC = "%PDF-".getBytes(StandardCharsets.US_ASCII);

    /** How much of the start of a file is searched; the header has to lie wholly inside it. */
    public static final int SEARCH_BYTES = 1024;

    private PdfHeader() {}

    /** True when a PDF header lies within the first {@link #SEARCH_BYTES} bytes. Callers may pass a
     *  whole file or only its first {@link #SEARCH_BYTES} bytes; the answer is the same. */
    public static boolean isPresent(byte[] content) {
        if (content == null) return false;
        int last = Math.min(content.length, SEARCH_BYTES) - MAGIC.length;
        for (int offset = 0; offset <= last; offset++) {
            if (isAt(content, offset)) return true;
        }
        return false;
    }

    /** True when the very first bytes are a PDF header. For callers deciding that a file is NOT some
     *  other format, where text that merely mentions {@code %PDF-} must not count. */
    public static boolean isAtStart(byte[] content) {
        return content != null && content.length >= MAGIC.length && isAt(content, 0);
    }

    private static boolean isAt(byte[] content, int offset) {
        for (int i = 0; i < MAGIC.length; i++) {
            if (content[offset + i] != MAGIC[i]) return false;
        }
        return true;
    }
}
