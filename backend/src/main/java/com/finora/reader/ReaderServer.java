package com.finora.reader;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.ParseDeadline;
import com.finora.imports.pdf.PdfExpansionLimit;
import com.finora.imports.pdf.PdfPageRenderer;
import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.acquisition.DocumentTextAcquirer;
import com.finora.imports.pdf.acquisition.NativePdfAcquirer;
import com.finora.imports.pdf.acquisition.RoutingTextAcquirer;
import com.finora.imports.pdf.ocr.TesseractRecogniser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The statement reader service (FYN-04): untrusted PDF bytes in, positioned text out.
 *
 * <h2>Why it is not a Spring application</h2>
 *
 * <p>The point of this process is what it cannot reach. A Spring context built from this codebase
 * wires the database, Redis, the encryption key, JWT signing, payment clients and every scheduled
 * job, and each of those wants its secret at startup. This class starts none of them: it is a plain
 * {@code main} on the JDK's own HTTP server, constructing only the text acquirers the API already
 * uses ({@link NativePdfAcquirer}, {@link TesseractRecogniser}, {@link RoutingTextAcquirer}) by hand.
 * It also refuses to start if it can see any of the API's secrets ({@link #FORBIDDEN_VARIABLES}),
 * so a misconfigured Railway service fails loudly instead of quietly holding a key.
 *
 * <h2>Limits</h2>
 *
 * <ul>
 *   <li>A bearer token on every request but {@code /health}.</li>
 *   <li>A body cap, a concurrency cap (busy answers 503 at once rather than queueing), and a
 *       deadline per request.</li>
 *   <li>A read past its deadline gets 504. If it is still running a grace period later, the process
 *       halts on purpose and Railway starts a fresh one. A thread in Java cannot be killed, and PDFBox
 *       ignores interrupts (measured 2026-12-11), so ending the process is the only real way to stop
 *       a parse that will not stop. Other reads in flight die with it; the API retries them.</li>
 * </ul>
 *
 * <h2>What it logs</h2>
 *
 * <p>Path, outcome, size in bytes and milliseconds. Never text, file names, passwords or exception
 * messages: a parser's message can quote the input that failed.
 */
public final class ReaderServer {

    private static final Logger log = LoggerFactory.getLogger(ReaderServer.class);

    /**
     * The API's secrets. If the reader can see any of them, someone attached the wrong variables to
     * this service, and the isolation is gone: refuse to start. Names from application.yml's
     * placeholders; extend it when a new secret is added there.
     */
    static final List<String> FORBIDDEN_VARIABLES = List.of(
            "JWT_SECRET", "FINORA_ENCRYPTION_KEY", "FINORA_SETUP_KEY", "APP_TRACE_RETENTION_KEY",
            "DB_PASSWORD", "DB_HOST", "DATABASE_URL", "PGPASSWORD", "SPRING_DATASOURCE_PASSWORD",
            "REDISPASSWORD", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
            "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "REVENUECAT_WEBHOOK_SIGNING_SECRET",
            "RESEND_API_KEY", "ANTHROPIC_API_KEY", "TWO_FACTOR_API_KEY", "GOOGLE_OAUTH_CLIENT_SECRET",
            "GOOGLE_APPLICATION_CREDENTIALS_BASE64", "APP_CLAUDE_FIX_GITHUB_TOKEN", "TURNSTILE_SECRET",
            "FINORA_KMS_CREDENTIALS_BASE64", "FINORA_ENCRYPTION_KEY_WRAPPED");

    static final int MIN_TOKEN_LENGTH = 32;

    /** Exit status when the watchdog ends the process, so the restart is recognisable in logs. */
    static final int HALT_STATUS = 70;

    record Settings(int port, String token, long maxBytes, int maxConcurrent, Duration deadline, Duration grace,
                    int converterMaxConcurrent, Duration converterDeadline,
                    int checksMaxConcurrent, Duration checksDeadline) {
        Settings {
            if (token == null || token.length() < MIN_TOKEN_LENGTH) {
                throw new IllegalStateException("READER_TOKEN must be set, at least " + MIN_TOKEN_LENGTH
                        + " characters");
            }
            if (maxBytes <= 0 || maxConcurrent <= 0 || deadline.isNegative() || deadline.isZero()
                    || grace.isNegative() || converterMaxConcurrent <= 0 || converterDeadline.isNegative()
                    || converterDeadline.isZero() || checksMaxConcurrent <= 0 || checksDeadline.isNegative()
                    || checksDeadline.isZero()) {
                throw new IllegalStateException("Reader limits must be positive");
            }
        }

        /** The import lane's limits with the converter lane's defaults: two at a time, 60 s (the
         *  converter's own deadline, app.converter.deadline-seconds). */
        Settings(int port, String token, long maxBytes, int maxConcurrent, Duration deadline, Duration grace) {
            this(port, token, maxBytes, maxConcurrent, deadline, grace, 2, Duration.ofSeconds(60));
        }

        /** With the checks lane's defaults: four at a time, 60 s. */
        Settings(int port, String token, long maxBytes, int maxConcurrent, Duration deadline, Duration grace,
                 int converterMaxConcurrent, Duration converterDeadline) {
            this(port, token, maxBytes, maxConcurrent, deadline, grace, converterMaxConcurrent, converterDeadline,
                    4, Duration.ofSeconds(60));
        }

        /**
         * From the environment. Defaults: 11 MB (the API's 10 MB upload cap plus room), two import
         * reads at a time, a 300 s deadline (above OCR's 240 s document budget) and 30 s grace; and
         * for the converter lane two at a time with a 60 s deadline; for the checks lane (phase 2: the
         * API's "needs a password?", unlocked copies and original-view pages) four at a time, 60 s.
         */
        static Settings fromEnvironment(Map<String, String> env) {
            return new Settings(
                    intOr(env, "PORT", intOr(env, "READER_PORT", 8090)),
                    env.get("READER_TOKEN"),
                    longOr(env, "READER_MAX_BYTES", 11L * 1024 * 1024),
                    intOr(env, "READER_MAX_CONCURRENT", 2),
                    Duration.ofSeconds(longOr(env, "READER_DEADLINE_SECONDS", 300)),
                    Duration.ofSeconds(longOr(env, "READER_GRACE_SECONDS", 30)),
                    intOr(env, "READER_CONVERTER_MAX_CONCURRENT", 2),
                    Duration.ofSeconds(longOr(env, "READER_CONVERTER_DEADLINE_SECONDS", 60)),
                    intOr(env, "READER_CHECKS_MAX_CONCURRENT", 4),
                    Duration.ofSeconds(longOr(env, "READER_CHECKS_DEADLINE_SECONDS", 60)));
        }

        private static int intOr(Map<String, String> env, String name, int fallback) {
            String value = env.get(name);
            return value == null || value.isBlank() ? fallback : intSetting(name, value);
        }

        private static long longOr(Map<String, String> env, String name, long fallback) {
            String value = env.get(name);
            return value == null || value.isBlank() ? fallback : longSetting(name, value);
        }
    }

    /** A setting that must be a whole number. The failure names the setting. */
    private static int intSetting(String name, String value) {
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException(name + " must be a whole number", e);
        }
    }

    private static long longSetting(String name, String value) {
        try {
            return Long.parseLong(value.trim());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException(name + " must be a whole number", e);
        }
    }

    /** What reads the bytes. A seam so tests can make a read slow or stuck; production uses
     *  {@link #productionReaders()}. */
    record Readers(DocumentTextAcquirer routed, DocumentTextAcquirer nativeOnly) {}

    static Readers productionReaders() {
        NativePdfAcquirer nativeAcquirer = new NativePdfAcquirer(extractorFromEnvironment());
        return new Readers(new RoutingTextAcquirer(nativeAcquirer, List.of(new TesseractRecogniser())),
                nativeAcquirer);
    }

    /** The same page cap the API applies (app.import.pdf.max-pages, IMPORT_PDF_MAX_PAGES). */
    private static PdfTextExtractor extractorFromEnvironment() {
        String value = System.getenv("IMPORT_PDF_MAX_PAGES");
        return value == null || value.isBlank() ? new PdfTextExtractor()
                : new PdfTextExtractor(intSetting("IMPORT_PDF_MAX_PAGES", value));
    }

    private final Settings settings;
    private final Readers readers;
    private final Runnable halt;
    private final ObjectMapper mapper = ReaderProtocol.mapper();
    private final byte[] expectedAuthorization;
    private final Semaphore permits;
    private final Semaphore converterPermits;
    /** Phase 2's short checks: their own slots, so an upload's password check never waits behind
     *  two long imports and is never refused "busy" because of them. */
    private final Semaphore checksPermits;
    private final AtomicInteger threadNumber = new AtomicInteger();
    private final ExecutorService work = Executors.newCachedThreadPool(runnable -> {
        Thread thread = new Thread(runnable, "reader-work-" + threadNumber.incrementAndGet());
        thread.setDaemon(true);
        return thread;
    });
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor(runnable -> {
        Thread thread = new Thread(runnable, "reader-watchdog");
        thread.setDaemon(true);
        return thread;
    });
    private HttpServer server;
    /** Null: the wildcard address (production). Tests pass loopback -- see {@link #start()}. */
    private final java.net.InetAddress bindAddress;

    ReaderServer(Settings settings, Readers readers, Runnable halt) {
        this(settings, readers, halt, null);
    }

    ReaderServer(Settings settings, Readers readers, Runnable halt, java.net.InetAddress bindAddress) {
        this.bindAddress = bindAddress;
        this.settings = settings;
        this.readers = readers;
        this.halt = halt;
        this.expectedAuthorization = ("Bearer " + settings.token()).getBytes(StandardCharsets.UTF_8);
        this.permits = new Semaphore(settings.maxConcurrent());
        this.converterPermits = new Semaphore(settings.converterMaxConcurrent());
        this.checksPermits = new Semaphore(settings.checksMaxConcurrent());
    }

    public static void main(String[] args) throws IOException {
        quietLogging();
        Map<String, String> env = System.getenv();
        List<String> forbidden = forbiddenVariablesPresent(env);
        if (!forbidden.isEmpty()) {
            // Names only, never values.
            log.error("Refusing to start: the statement reader must not hold the API's secrets, and "
                    + "these variables are set: {}", forbidden);
            System.exit(78);
        }
        ReaderServer reader = new ReaderServer(Settings.fromEnvironment(env), productionReaders(), () -> {
            log.error("A read is still running past its deadline and grace; halting so a fresh reader starts");
            Runtime.getRuntime().halt(HALT_STATUS);
        });
        int port = reader.start();
        log.info("Statement reader listening on port {} (imports: {} at a time, deadline {}; converter: {} at "
                        + "a time, deadline {}; checks: {} at a time, deadline {}; grace {})", port,
                reader.settings.maxConcurrent(), reader.settings.deadline(),
                reader.settings.converterMaxConcurrent(), reader.settings.converterDeadline(),
                reader.settings.checksMaxConcurrent(), reader.settings.checksDeadline(), reader.settings.grace());
    }

    static List<String> forbiddenVariablesPresent(Map<String, String> env) {
        List<String> present = new ArrayList<>();
        for (String name : FORBIDDEN_VARIABLES) {
            String value = env.get(name);
            if (value != null && !value.isBlank()) present.add(name);
        }
        return present;
    }

    /**
     * Logback with no configuration logs everything at DEBUG, PDFBox included. Spring Boot's own
     * logging setup does not run here, so set INFO directly rather than adding a logback.xml that the
     * API would also pick up.
     */
    private static void quietLogging() {
        org.slf4j.Logger root = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        if (root instanceof ch.qos.logback.classic.Logger logback) {
            logback.setLevel(ch.qos.logback.classic.Level.INFO);
        }
    }

    /** Starts listening; returns the bound port (useful when {@code port} is 0). */
    int start() throws IOException {
        // The wildcard address: on Linux that is the dual-stack "::", which Railway's private
        // network (IPv6) needs. Tests bind loopback instead: measured on macOS, a second server can
        // bind 127.0.0.1 on the same port as a wildcard one and then receives every loopback request,
        // which made a parallel test run reach some other test's server.
        server = HttpServer.create(bindAddress == null ? new InetSocketAddress(settings.port())
                : new InetSocketAddress(bindAddress, settings.port()), 0);
        // Room beyond the read slots so /health and "busy" still answer while every slot is taken.
        server.setExecutor(Executors.newFixedThreadPool(settings.maxConcurrent() + settings.converterMaxConcurrent()
                + settings.checksMaxConcurrent() + 4, runnable -> {
            Thread thread = new Thread(runnable, "reader-http-" + threadNumber.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        }));
        server.createContext("/", this::handle);
        server.start();
        return server.getAddress().getPort();
    }

    void stop() {
        if (server != null) server.stop(0);
        work.shutdownNow();
        watchdog.shutdownNow();
    }

    private void handle(HttpExchange exchange) throws IOException {
        long started = System.nanoTime();
        String path = exchange.getRequestURI().getPath();
        int status = 500;
        long size = -1;
        try {
            if (ReaderProtocol.HEALTH.equals(path)) {
                status = respond(exchange, 200, "ok".getBytes(StandardCharsets.UTF_8), "text/plain");
                return;
            }
            if (!"POST".equals(exchange.getRequestMethod())) {
                status = respond(exchange, 405, new byte[0], "text/plain");
                return;
            }
            if (!authorised(exchange)) {
                status = respond(exchange, 401, new byte[0], "text/plain");
                return;
            }
            byte[] pdf = readCapped(exchange.getRequestBody(), settings.maxBytes());
            if (pdf == null) {
                status = respond(exchange, 413, new byte[0], "text/plain");
                return;
            }
            size = pdf.length;
            String password;
            try {
                password = decodePassword(exchange.getRequestHeaders().getFirst(ReaderProtocol.PASSWORD_HEADER));
            } catch (IllegalArgumentException e) {
                status = respond(exchange, 400, new byte[0], "text/plain");
                return;
            }
            Callable<Object> read = readFor(path, exchange.getRequestURI().getQuery(), pdf, password);
            if (read == null) {
                status = respond(exchange, 404, new byte[0], "text/plain");
                return;
            }
            String lane = exchange.getRequestHeaders().getFirst(ReaderProtocol.LANE_HEADER);
            if (ReaderProtocol.LANE_CONVERTER.equals(lane)) {
                status = run(exchange, limitedForConverter(read), converterPermits, settings.converterDeadline());
            } else if (ReaderProtocol.LANE_CHECKS.equals(lane)) {
                status = run(exchange, read, checksPermits, settings.checksDeadline());
            } else {
                status = run(exchange, read, permits, settings.deadline());
            }
        } catch (RuntimeException | IOException e) {
            log.warn("Reader request failed outside the read: {}", e.getClass().getName());
            status = respondQuietly(exchange, 500);
        } finally {
            exchange.close();
            log.info("reader {} status={} bytes={} ms={}", path, status, size,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        }
    }

    /**
     * A stranger's file: the converter's own size limits, and a read that stops itself at the lane's
     * deadline. Without them one such file ran past the deadline and the grace, which halts this
     * process, customers' imports in flight included.
     */
    private Callable<Object> limitedForConverter(Callable<Object> read) {
        return () -> ParseDeadline.run(ParseDeadline.startingNow(settings.converterDeadline()),
                () -> PdfExpansionLimit.forConverter(read));
    }

    private Callable<Object> readFor(String path, String query, byte[] pdf, String password) {
        return switch (path) {
            case ReaderProtocol.READ -> {
                String mode = query == null ? "" : query;
                if (("mode=" + ReaderProtocol.MODE_ROUTED).equals(mode)) {
                    yield () -> readers.routed().acquire(pdf, password);
                }
                if (("mode=" + ReaderProtocol.MODE_NATIVE).equals(mode)) {
                    yield () -> readers.nativeOnly().acquire(pdf, password);
                }
                yield null;
            }
            case ReaderProtocol.SECOND_LOOK -> () -> readers.routed().secondLook(pdf, password).orElse(null);
            case ReaderProtocol.INSPECT -> () -> inspect(pdf, password);
            // No password header is the empty password, as PDFTextExtractor.unlockedCopy would be given.
            case ReaderProtocol.UNLOCK -> () -> unlock(pdf, password == null ? "" : password);
            case ReaderProtocol.PAGES -> () -> forViewing(() -> PdfPageRenderer.pageCount(pdf));
            case ReaderProtocol.RENDER -> {
                Integer page = pageOf(query);
                yield page == null ? null : () -> forViewing(() -> PdfPageRenderer.renderPage(pdf, page));
            }
            default -> null;
        };
    }

    private int run(HttpExchange exchange, Callable<Object> read, Semaphore permits, Duration deadline)
            throws IOException {
        if (!permits.tryAcquire()) {
            return respond(exchange, 503, new byte[0], "text/plain");
        }
        // Set when the read really ends. Not Future.isDone(): that turns true the moment the future is
        // cancelled, while the thread under it, inside PDFBox, keeps going.
        java.util.concurrent.atomic.AtomicBoolean ended = new java.util.concurrent.atomic.AtomicBoolean();
        Future<Object> running;
        try {
            running = work.submit(() -> {
                try {
                    return read.call();
                } finally {
                    ended.set(true);
                    // When the read really ends, not at the deadline: a read that ignores its
                    // deadline still holds its memory, so it still holds its slot.
                    permits.release();
                }
            });
        } catch (RuntimeException e) {
            permits.release();
            throw e;
        }
        try {
            Object result = running.get(deadline.toMillis(), TimeUnit.MILLISECONDS);
            if (result instanceof byte[] bytes) return respond(exchange, 200, bytes, "application/octet-stream");
            return respondJson(exchange, result);
        } catch (TimeoutException e) {
            running.cancel(true);
            watchdog.schedule(() -> {
                if (!ended.get()) halt.run();
            }, Math.max(0, settings.grace().toMillis()), TimeUnit.MILLISECONDS);
            return respond(exchange, 504, new byte[0], "text/plain");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return respond(exchange, 500, new byte[0], "text/plain");
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof ApiException refused && refused.getCode() != null) {
                ReaderProtocol.ErrorBody body = new ReaderProtocol.ErrorBody(refused.getCode().name(),
                        refused.getStatus() == null ? null : refused.getStatus().value(),
                        refused.getMessage(), plainDetails(refused.getDetails()));
                return respond(exchange, 422, mapper.writeValueAsBytes(body), "application/json");
            }
            log.warn("Read failed: {}", cause == null ? "unknown" : cause.getClass().getName());
            return respond(exchange, 500, new byte[0], "text/plain");
        }
    }

    /** Only numbers and flags: a string detail could carry text read from the document. */
    private static Map<String, Object> plainDetails(Map<String, Object> details) {
        if (details == null || details.isEmpty()) return null;
        Map<String, Object> plain = new LinkedHashMap<>();
        details.forEach((key, value) -> {
            if (value instanceof Number || value instanceof Boolean) plain.put(key, value);
        });
        return plain.isEmpty() ? null : plain;
    }

    /**
     * The converter's pre-checks, moved here so the API opens no PDF itself. Same calls and same
     * order as {@code StatementConversionService} made in-process.
     */
    static ReaderProtocol.Inspection inspect(byte[] pdf, String password) {
        boolean needsPassword = PdfTextExtractor.needsPassword(new ByteArrayInputStream(pdf));
        boolean passwordGiven = password != null && !password.isEmpty();
        Boolean opens = needsPassword && passwordGiven
                ? PdfTextExtractor.opensWith(new ByteArrayInputStream(pdf), password)
                : null;
        if (needsPassword && !Boolean.TRUE.equals(opens)) {
            return new ReaderProtocol.Inspection(true, opens, null, false);
        }
        try (PDDocument document = needsPassword ? Loader.loadPDF(pdf, password) : Loader.loadPDF(pdf)) {
            return new ReaderProtocol.Inspection(needsPassword, opens, document.getNumberOfPages(), false);
        } catch (ApiException refused) {
            // Over the converter's limits, or out of time: not the same as a file that will not open.
            throw refused;
        } catch (IOException | RuntimeException e) {
            return new ReaderProtocol.Inspection(needsPassword, opens, null, true);
        }
    }

    /** An unlocked copy (phase 2). A wrong password is a coded refusal; so is a file that will not open. */
    static byte[] unlock(byte[] pdf, String password) {
        try {
            return PdfTextExtractor.unlockedCopy(pdf, password);
        } catch (IOException e) {
            throw new ApiException(ErrorCode.IMPORT_CORRUPT_PDF);
        }
    }

    /** {@code page=N}, N a whole number, and nothing else; anything else is not served. A number not
     *  in the document (0 included) is the renderer's own 404 refusal, as in-process. */
    static Integer pageOf(String query) {
        if (query == null || !query.startsWith("page=")) return null;
        String digits = query.substring("page=".length());
        if (digits.isEmpty() || digits.length() > 6 || !digits.chars().allMatch(Character::isDigit)) return null;
        return Integer.parseInt(digits);
    }

    /**
     * The original view's refusals, which carry a status and a message but no code in-process, given
     * codes so they cross as 422 bodies; the API turns them back into the same status and message.
     */
    static <T> T forViewing(Callable<T> view) throws Exception {
        try {
            return view.call();
        } catch (ApiException refused) {
            if (refused.getCode() != null || refused.getStatus() == null) throw refused;
            ErrorCode code = switch (refused.getStatus()) {
                case NOT_FOUND -> ErrorCode.NOT_FOUND;
                case CONFLICT -> PdfPageRenderer.LOCKED.equals(refused.getMessage())
                        ? ErrorCode.IMPORT_PDF_PASSWORD_REQUIRED : ErrorCode.IMPORT_CORRUPT_PDF;
                default -> ErrorCode.IMPORT_CORRUPT_PDF;
            };
            throw new ApiException(refused.getStatus(), code, refused.getMessage());
        }
    }

    private boolean authorised(HttpExchange exchange) {
        String header = exchange.getRequestHeaders().getFirst("Authorization");
        if (header == null) return false;
        return MessageDigest.isEqual(expectedAuthorization, header.getBytes(StandardCharsets.UTF_8));
    }

    static String decodePassword(String header) {
        if (header == null || header.isEmpty()) return null;
        return new String(Base64.getDecoder().decode(header), StandardCharsets.UTF_8);
    }

    /** The body, or null when it is larger than {@code max}. Never reads more than one byte past it. */
    static byte[] readCapped(InputStream in, long max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        int n;
        while ((n = in.read(buffer, 0, (int) Math.min(buffer.length, max + 1 - total))) > 0) {
            total += n;
            if (total > max) return null;
            out.write(buffer, 0, n);
        }
        return out.toByteArray();
    }

    private static int respond(HttpExchange exchange, int status, byte[] body, String contentType) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", contentType);
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
        if (body.length > 0) {
            exchange.getResponseBody().write(body);
        }
        return status;
    }

    /**
     * Streamed, not built in memory first: a 500-page document can be tens of megabytes of JSON,
     * and holding a second copy of it as bytes would double the reader's peak for no reason.
     * Chunked, so the length need not be known up front.
     */
    private int respondJson(HttpExchange exchange, Object result) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(200, 0);
        try (java.io.OutputStream out = exchange.getResponseBody()) {
            mapper.writeValue(out, result);
        }
        return 200;
    }

    private static int respondQuietly(HttpExchange exchange, int status) {
        try {
            return respond(exchange, status, new byte[0], "text/plain");
        } catch (IOException | RuntimeException ignored) {
            return status;
        }
    }

    /** For tests: free import-lane slots. */
    int freeSlots() {
        return permits.availablePermits();
    }

    /** For tests: free converter-lane slots. */
    int freeChecksSlots() {
        return checksPermits.availablePermits();
    }

    /** For tests: free converter-lane slots. */
    int freeConverterSlots() {
        return converterPermits.availablePermits();
    }

}
