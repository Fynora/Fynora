package com.finora.reader;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.acquisition.AcquiredDocument;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.Optional;

/**
 * The API's side of the statement reader (FYN-04): sends PDF bytes to the reader service and turns
 * its answer back into exactly what an in-process read would have produced or thrown.
 *
 * <p>Exists only when {@code app.reader.enabled} is true. Off, nothing changes: the API reads PDFs
 * itself, as before. See {@link ReaderProtocol} for the wire contract and {@link ReaderServer} for
 * the other end.
 *
 * <ul>
 *   <li>A refusal the pipeline knows (422) is rethrown as the same {@link ApiException}, code,
 *       message and numeric details included, so every caller's existing handling still applies.</li>
 *   <li>Unreachable, busy, restarting, or an answer that cannot be read:
 *       {@link StatementReaderUnavailableException}. Nothing about the document is known.</li>
 *   <li>The reader's own deadline passed: {@link StatementReaderTimeoutException}.</li>
 * </ul>
 */
@Component
@ConditionalOnProperty(prefix = "app.reader", name = "enabled", havingValue = "true")
public class ReaderClient {

    private static final Logger log = LoggerFactory.getLogger(ReaderClient.class);

    /** Which reader lane a call uses: see {@link ReaderProtocol#LANE_HEADER}. */
    public enum Lane { IMPORT, CONVERTER, CHECKS }

    /**
     * The largest answer accepted. The reader caps pages, not text, so a crafted PDF could ask for an
     * answer large enough to exhaust this process's memory -- the process FYN-04 exists to protect.
     * 256 MB is about 1.4 million text runs at the ~190 bytes a run measured (80,000 runs came to 15
     * MB on a synthetic 200-page document).
     */
    static final long DEFAULT_MAX_ANSWER_BYTES = 256L * 1024 * 1024;

    private final URI base;
    private final long maxAnswerBytes;
    private final String authorization;
    private final Duration requestTimeout;
    private final HttpClient http;
    private final ObjectMapper mapper = ReaderProtocol.mapper();

    @org.springframework.beans.factory.annotation.Autowired
    public ReaderClient(@Value("${app.reader.url:}") String url,
                        @Value("${app.reader.token:}") String token,
                        @Value("${app.reader.connect-timeout-seconds:3}") long connectTimeoutSeconds,
                        @Value("${app.reader.request-timeout-seconds:360}") long requestTimeoutSeconds) {
        this(url, token, connectTimeoutSeconds, requestTimeoutSeconds, DEFAULT_MAX_ANSWER_BYTES);
    }

    ReaderClient(String url, String token, long connectTimeoutSeconds, long requestTimeoutSeconds,
                 long maxAnswerBytes) {
        if (url == null || url.isBlank()) {
            throw new IllegalStateException("app.reader.enabled is true but app.reader.url (READER_URL) is not set");
        }
        if (token == null || token.length() < ReaderServer.MIN_TOKEN_LENGTH) {
            throw new IllegalStateException("app.reader.enabled is true but app.reader.token (READER_TOKEN) "
                    + "is missing or shorter than " + ReaderServer.MIN_TOKEN_LENGTH + " characters");
        }
        this.base = URI.create(url.endsWith("/") ? url.substring(0, url.length() - 1) : url);
        this.authorization = "Bearer " + token;
        this.requestTimeout = Duration.ofSeconds(requestTimeoutSeconds);
        this.maxAnswerBytes = maxAnswerBytes;
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(connectTimeoutSeconds))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /** {@code mode} is {@link ReaderProtocol#MODE_ROUTED} or {@link ReaderProtocol#MODE_NATIVE}. */
    public AcquiredDocument read(byte[] pdf, String password, String mode) {
        return read(pdf, password, mode, Lane.IMPORT);
    }

    public AcquiredDocument read(byte[] pdf, String password, String mode, Lane lane) {
        AcquiredDocument document = call(ReaderProtocol.READ + "?mode=" + mode, pdf, password, lane,
                new TypeReference<AcquiredDocument>() {});
        if (document == null) throw new StatementReaderUnavailableException("The reader returned no document");
        return document;
    }

    public Optional<AcquiredDocument> secondLook(byte[] pdf, String password) {
        return Optional.ofNullable(call(ReaderProtocol.SECOND_LOOK, pdf, password, Lane.IMPORT,
                new TypeReference<AcquiredDocument>() {}));
    }

    /** The converter's pre-checks, on the converter's lane. */
    public ReaderProtocol.Inspection inspect(byte[] pdf, String password) {
        return inspect(pdf, password, Lane.CONVERTER);
    }

    public ReaderProtocol.Inspection inspect(byte[] pdf, String password, Lane lane) {
        ReaderProtocol.Inspection inspection = call(ReaderProtocol.INSPECT, pdf, password, lane,
                new TypeReference<ReaderProtocol.Inspection>() {});
        if (inspection == null) throw new StatementReaderUnavailableException("The reader returned no inspection");
        return inspection;
    }

    /** Phase 2: an unlocked copy, for staff. Checks lane. */
    public byte[] unlock(byte[] pdf, String password) {
        return callForBytes(ReaderProtocol.UNLOCK, pdf, password);
    }

    /** Phase 2: the original view's page count. Checks lane. */
    public int pageCount(byte[] pdf) {
        Integer pages = call(ReaderProtocol.PAGES, pdf, null, Lane.CHECKS, new TypeReference<Integer>() {});
        if (pages == null) throw new StatementReaderUnavailableException("The reader returned no page count");
        return pages;
    }

    /** Phase 2: one page of the original view as a PNG. Checks lane. */
    public byte[] renderPage(byte[] pdf, int pageNumber) {
        return callForBytes(ReaderProtocol.RENDER + "?page=" + pageNumber, pdf, null);
    }

    private byte[] callForBytes(String pathAndQuery, byte[] pdf, String password) {
        byte[] bytes = call(pathAndQuery, pdf, password, Lane.CHECKS, InputStream::readAllBytes);
        if (bytes == null || bytes.length == 0) {
            throw new StatementReaderUnavailableException("The reader returned an empty answer");
        }
        return bytes;
    }

    private <T> T call(String pathAndQuery, byte[] pdf, String password, Lane lane, TypeReference<T> type) {
        return call(pathAndQuery, pdf, password, lane, body -> mapper.readValue(body, type));
    }

    /** Reads a 200 body. An IOException from the capped stream under it is found by cause. */
    @FunctionalInterface
    private interface BodyReader<T> {
        T read(InputStream body) throws IOException;
    }

    private <T> T call(String pathAndQuery, byte[] pdf, String password, Lane lane, BodyReader<T> answer) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(base + pathAndQuery))
                .timeout(requestTimeout)
                .header("Authorization", authorization)
                .header("Content-Type", "application/pdf")
                .POST(HttpRequest.BodyPublishers.ofByteArray(pdf));
        if (lane == Lane.CONVERTER) request.header(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CONVERTER);
        if (lane == Lane.CHECKS) request.header(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CHECKS);
        if (password != null && !password.isEmpty()) {
            request.header(ReaderProtocol.PASSWORD_HEADER,
                    Base64.getEncoder().encodeToString(password.getBytes(StandardCharsets.UTF_8)));
        }
        HttpResponse<InputStream> response;
        try {
            response = http.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
        } catch (IOException e) {
            // Includes the request timeout: a reader that has not answered past its own deadline
            // and grace has most likely halted itself and is restarting.
            throw new StatementReaderUnavailableException("The statement reader could not be reached: "
                    + e.getClass().getSimpleName(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new StatementReaderUnavailableException("Interrupted while waiting for the statement reader", e);
        }
        try (InputStream body = new CappedInputStream(response.body(), maxAnswerBytes)) {
            return switch (response.statusCode()) {
                case 200 -> answer.read(body);
                case 422 -> throw refusal(mapper.readValue(body, ReaderProtocol.ErrorBody.class));
                case 504 -> throw new StatementReaderTimeoutException("The statement reader stopped reading this "
                        + "document at its deadline");
                case 400, 401, 404, 405 -> {
                    // The reader is up and refusing how it is being asked: a token that does not match
                    // or a deploy whose two sides disagree. Every read will fail the same way until a
                    // person fixes the configuration, so say so at error level, not as a retry.
                    log.error("The statement reader refused the request with HTTP {}: check READER_TOKEN and "
                            + "that the API and reader run the same build", response.statusCode());
                    throw new StatementReaderUnavailableException("The statement reader answered HTTP "
                            + response.statusCode());
                }
                default -> throw new StatementReaderUnavailableException("The statement reader answered HTTP "
                        + response.statusCode());
            };
        } catch (IOException e) {
            // Jackson wraps an exception thrown by the stream under it, so the cap is found by cause.
            if (passedTheCap(e)) {
                // About the document, not the reader: the same refusal a PDF past the page cap gets.
                log.warn("The statement reader's answer passed {} bytes; refusing the document", maxAnswerBytes);
                throw new ApiException(ErrorCode.IMPORT_PDF_TOO_LARGE);
            }
            throw new StatementReaderUnavailableException("The statement reader's answer could not be read: "
                    + e.getClass().getSimpleName(), e);
        }
    }

    private RuntimeException refusal(ReaderProtocol.ErrorBody error) {
        if (error == null) {
            return new StatementReaderUnavailableException("The statement reader's refusal was empty");
        }
        ErrorCode code;
        try {
            code = ErrorCode.valueOf(error.code());
        } catch (IllegalArgumentException | NullPointerException e) {
            // A reader one deploy ahead naming a code this API does not have yet.
            return new StatementReaderUnavailableException("The statement reader refused with an unknown code");
        }
        org.springframework.http.HttpStatus status = error.status() == null ? null
                : org.springframework.http.HttpStatus.resolve(error.status());
        return new ApiException(status == null ? code.defaultStatus() : status, code, error.message(),
                error.details());
    }

    private static boolean passedTheCap(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause() == t ? null : t.getCause()) {
            if (t instanceof AnswerTooLargeException) return true;
        }
        return false;
    }

    /** Thrown by {@link CappedInputStream}; an IOException so Jackson passes it through untouched. */
    static final class AnswerTooLargeException extends IOException {
        AnswerTooLargeException() {
            super("answer too large");
        }
    }

    /** Fails once more than {@code max} bytes have been read. */
    static final class CappedInputStream extends FilterInputStream {
        private final long max;
        private long read;

        CappedInputStream(InputStream in, long max) {
            super(in);
            this.max = max;
        }

        @Override
        public int read() throws IOException {
            int b = super.read();
            if (b >= 0) count(1);
            return b;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            int n = super.read(buffer, offset, length);
            if (n > 0) count(n);
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            long skipped = super.skip(n);
            if (skipped > 0) count(skipped);
            return skipped;
        }

        private void count(long n) throws AnswerTooLargeException {
            read += n;
            if (read > max) throw new AnswerTooLargeException();
        }
    }
}
