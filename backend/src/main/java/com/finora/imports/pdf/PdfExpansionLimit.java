package com.finora.imports.pdf;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.ParseDeadline;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.filter.DecodeOptions;
import org.apache.pdfbox.filter.DecodeResult;
import org.apache.pdfbox.filter.Filter;
import org.apache.pdfbox.filter.FilterFactory;

import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.zip.Inflater;
import java.util.zip.InflaterInputStream;

/**
 * A limit on how much one PDF may unpack to while it is read, for a file sent by somebody nobody
 * knows (the free converter).
 *
 * <h2>Why the upload's size is not enough</h2>
 * A PDF's parts are compressed, and compression has no useful upper bound: measured 2026-12-29, a
 * 3 MB file unpacked until a 1,536 MB heap (production's) ran out, and PDFBox has no setting that
 * stops it. Its {@code StreamCacheCreateFunction} covers what is written to a document, not what is
 * unpacked from one.
 *
 * <h2>How</h2>
 * Every unpacking goes through one of the filters {@link FilterFactory} holds, whatever the
 * compression and whether or not the file is encrypted. Each is wrapped once, at class load, by one
 * that counts what comes out and stops at the limit. PDFBox offers no public way to replace a
 * filter, so the map is reached by reflection; {@code PdfExpansionLimitTest} fails if an upgrade
 * moves it, and {@link #within} refuses to run without it.
 *
 * <p>The count belongs to the thread that runs {@link #within}. Elsewhere (imports, the page
 * renderer) nothing is counted and a filter behaves as PDFBox wrote it.
 *
 * <p>What PDFBox reads as PDF language (object and cross-reference streams, page and form content)
 * has a much smaller limit of its own: it builds a Java object for each token there, so 48 MB of
 * page content holding nothing but empty arrays took 1.4 GB (measured 2026-12-29). Page content is
 * also read past the filters, straight from the compressed bytes, so {@link #countContent} is called
 * for it before it is read.
 */
public final class PdfExpansionLimit {

    private static final ThreadLocal<Budget> CURRENT = new ThreadLocal<>();
    private static final boolean INSTALLED = install();

    private PdfExpansionLimit() {}

    /** What is left of one read's allowance. Used by one thread only. */
    private static final class Budget {
        private long total;
        private long parsed;

        private Budget(long total, long parsed) {
            this.total = total;
            this.parsed = parsed;
        }

        private void spend(long bytes, boolean isParsed) {
            total -= bytes;
            if (isParsed) parsed -= bytes;
            if (total < 0 || parsed < 0) throw new ApiException(ErrorCode.CONVERT_FAILED);
        }
    }

    /** What one conversion's PDF may unpack to, counted each time a part is unpacked. The most any
     *  local real statement came to, over 39 pages, was 1.9 MB (measured 2026-12-29). */
    static final long MAX_UNPACKED_BYTES = 50L * 1024 * 1024;
    /** And the part of it read as PDF language, page content above all: 0.6 MB for that statement. */
    static final long MAX_UNPACKED_PARSED_BYTES = 8L * 1024 * 1024;

    /** {@link #within} at the free converter's limits: in the API, and in the reader service when that
     *  opens the converter's files, so both refuse the same ones. */
    public static <T> T forConverter(Callable<T> work) throws Exception {
        return within(MAX_UNPACKED_BYTES, MAX_UNPACKED_PARSED_BYTES, work);
    }

    /**
     * Runs {@code work} on this thread; {@link ErrorCode#CONVERT_FAILED} once the PDFs it opens have
     * unpacked to more than {@code maxBytes} in all, or what is read as PDF language to more than
     * {@code maxParsedBytes}.
     */
    public static <T> T within(long maxBytes, long maxParsedBytes, Callable<T> work) throws Exception {
        if (!INSTALLED) throw new IllegalStateException("PDFBox's filters could not be wrapped");
        Budget previous = CURRENT.get();
        CURRENT.set(new Budget(maxBytes, maxParsedBytes));
        try {
            return work.call();
        } finally {
            if (previous == null) CURRENT.remove();
            else CURRENT.set(previous);
        }
    }

    /** Counts a page's or a form's content before it is read. Does nothing outside {@link #within}. */
    static void countContent(COSStream content) {
        Budget budget = CURRENT.get();
        if (budget == null || content == null) return;
        byte[] buffer = new byte[8192];
        try (InputStream unpacked = unpacked(content)) {
            for (int n = unpacked.read(buffer); n >= 0; n = unpacked.read(buffer)) {
                budget.spend(n, true);
                ParseDeadline.check();
            }
        } catch (IOException e) {
            // Damaged content unpacks no further here than it will when it is read, and saying so is
            // the reader's job (PdfTextExtractor's ContentDamage), not this count's.
        }
    }

    /** The same bytes PDFBox will read, without holding them: its flate reader skips the two header
     *  bytes unread and inflates the rest, whatever the header says. */
    private static InputStream unpacked(COSStream content) throws IOException {
        if (!COSName.FLATE_DECODE.equals(content.getFilters())) return content.createInputStream();
        InputStream raw = content.createRawInputStream();
        raw.skipNBytes(2);
        Inflater inflater = new Inflater(true);
        return new InflaterInputStream(raw, inflater) {
            @Override
            public void close() throws IOException {
                inflater.end();
                super.close();
            }
        };
    }

    @SuppressWarnings("unchecked")
    private static boolean install() {
        try {
            Field field = FilterFactory.class.getDeclaredField("filters");
            field.setAccessible(true);
            Map<COSName, Filter> filters = (Map<COSName, Filter>) field.get(FilterFactory.INSTANCE);
            // One wrapper per filter, not per name: PDFBox compares filters by identity to drop a
            // filter a file lists twice ("FlateDecode" and "Fl" are the same one).
            Map<Filter, Filter> wrapped = new IdentityHashMap<>();
            filters.replaceAll((name, filter) -> wrapped.computeIfAbsent(filter, CountingFilter::new));
            return true;
        } catch (ReflectiveOperationException | RuntimeException e) {
            return false;
        }
    }

    private static final class CountingFilter extends Filter {
        private final Filter delegate;

        private CountingFilter(Filter delegate) {
            this.delegate = delegate;
        }

        @Override
        public DecodeResult decode(InputStream encoded, OutputStream decoded, COSDictionary parameters, int index)
                throws IOException {
            return delegate.decode(encoded, counted(decoded, parameters), parameters, index);
        }

        @Override
        public DecodeResult decode(InputStream encoded, OutputStream decoded, COSDictionary parameters, int index,
                                   DecodeOptions options) throws IOException {
            return delegate.decode(encoded, counted(decoded, parameters), parameters, index, options);
        }

        @Override
        protected void encode(InputStream input, OutputStream encoded, COSDictionary parameters) throws IOException {
            delegate.encode(input, encoded, parameters, 0);
        }

        private static OutputStream counted(OutputStream decoded, COSDictionary parameters) {
            Budget budget = CURRENT.get();
            if (budget == null) return decoded;
            // By the keys PDFBox needs to read one, not by the /Type a file claims.
            boolean parsed = parameters != null && (parameters.containsKey(COSName.W)
                    || (parameters.containsKey(COSName.N) && parameters.containsKey(COSName.FIRST)));
            return new CountingStream(decoded, budget, parsed);
        }
    }

    private static final class CountingStream extends FilterOutputStream {
        private static final int CLOCK_EVERY = 1 << 16;
        private final Budget budget;
        private final boolean parsed;
        private int sinceClock;

        private CountingStream(OutputStream out, Budget budget, boolean parsed) {
            super(out);
            this.budget = budget;
            this.parsed = parsed;
        }

        private void spend(int bytes) {
            budget.spend(bytes, parsed);
            sinceClock += bytes;
            if (sinceClock >= CLOCK_EVERY) {
                sinceClock = 0;
                ParseDeadline.check();
            }
        }

        @Override
        public void write(int b) throws IOException {
            spend(1);
            out.write(b);
        }

        @Override
        public void write(byte[] bytes, int offset, int length) throws IOException {
            spend(length);
            out.write(bytes, offset, length);
        }
    }
}
