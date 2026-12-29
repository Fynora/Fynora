package com.finora.reader;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.acquisition.AcquiredDocument;
import com.finora.imports.pdf.acquisition.DocumentTextAcquirer;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The reader service's own rules (FYN-04), over real HTTP against a server on a free port. */
class ReaderServerTest {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private static HttpResponse<String> post(LocalReader reader, String path, byte[] body, String token,
                                             Map<String, String> headers) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + reader.port + path))
                .POST(HttpRequest.BodyPublishers.ofByteArray(body));
        if (token != null) request.header("Authorization", "Bearer " + token);
        headers.forEach(request::header);
        return HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static DocumentTextAcquirer answering(AcquiredDocument document) {
        return new DocumentTextAcquirer() {
            @Override public AcquiredDocument acquire(byte[] b, String p) { return document; }
            @Override public boolean supports(byte[] b) { return true; }
        };
    }

    private static DocumentTextAcquirer refusing(ApiException refusal) {
        return new DocumentTextAcquirer() {
            @Override public AcquiredDocument acquire(byte[] b, String p) { throw refusal; }
            @Override public boolean supports(byte[] b) { return true; }
        };
    }

    private static LocalReader start(DocumentTextAcquirer acquirer) throws Exception {
        return LocalReader.start(new ReaderServer.Readers(acquirer, acquirer), 2, Duration.ofSeconds(30),
                Duration.ofSeconds(5), () -> {});
    }

    @Test
    void healthNeedsNoTokenButEveryReadDoes() throws Exception {
        try (LocalReader reader = start(answering(AcquiredDocument.of(List.of())))) {
            HttpResponse<String> health = HTTP.send(HttpRequest.newBuilder(
                    URI.create("http://127.0.0.1:" + reader.port + "/health")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(health.statusCode()).isEqualTo(200);
            assertThat(health.body()).isEqualTo("ok");

            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1}, null, Map.of()).statusCode())
                    .isEqualTo(401);
            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1},
                    LocalReader.TOKEN + "x", Map.of()).statusCode()).isEqualTo(401);
            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1},
                    LocalReader.TOKEN, Map.of()).statusCode()).isEqualTo(200);
        }
    }

    @Test
    void onlyKnownPathsAndModesAreServed() throws Exception {
        try (LocalReader reader = start(answering(AcquiredDocument.of(List.of())))) {
            assertThat(post(reader, "/v1/other", new byte[] {1}, LocalReader.TOKEN, Map.of()).statusCode()).isEqualTo(404);
            assertThat(post(reader, ReaderProtocol.READ, new byte[] {1}, LocalReader.TOKEN, Map.of()).statusCode())
                    .as("no mode").isEqualTo(404);
            assertThat(post(reader, ReaderProtocol.READ + "?mode=everything", new byte[] {1}, LocalReader.TOKEN,
                    Map.of()).statusCode()).isEqualTo(404);
            HttpResponse<String> get = HTTP.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + reader.port
                    + ReaderProtocol.READ + "?mode=routed")).header("Authorization", "Bearer " + LocalReader.TOKEN)
                    .GET().build(), HttpResponse.BodyHandlers.ofString());
            assertThat(get.statusCode()).isEqualTo(405);
        }
    }

    @Test
    void aBodyOverTheCapIsRefused_oneAtTheCapIsNot() throws Exception {
        AtomicInteger reads = new AtomicInteger();
        DocumentTextAcquirer counting = new DocumentTextAcquirer() {
            @Override public AcquiredDocument acquire(byte[] b, String p) {
                reads.incrementAndGet();
                return AcquiredDocument.of(List.of());
            }
            @Override public boolean supports(byte[] b) { return true; }
        };
        ReaderServer server = new ReaderServer(new ReaderServer.Settings(0, LocalReader.TOKEN, 1000, 1,
                Duration.ofSeconds(10), Duration.ofSeconds(1)), new ReaderServer.Readers(counting, counting), () -> {}, java.net.InetAddress.getLoopbackAddress());
        int port = server.start();
        try {
            HttpRequest.Builder base = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port
                    + ReaderProtocol.READ + "?mode=native")).header("Authorization", "Bearer " + LocalReader.TOKEN);
            assertThat(HTTP.send(base.copy().POST(HttpRequest.BodyPublishers.ofByteArray(new byte[1001])).build(),
                    HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(413);
            assertThat(reads.get()).isZero();
            assertThat(HTTP.send(base.copy().POST(HttpRequest.BodyPublishers.ofByteArray(new byte[1000])).build(),
                    HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(200);
            assertThat(reads.get()).isEqualTo(1);
        } finally {
            server.stop();
        }
    }

    @Test
    void aPasswordHeaderThatIsNotBase64IsABadRequest() throws Exception {
        try (LocalReader reader = start(answering(AcquiredDocument.of(List.of())))) {
            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1}, LocalReader.TOKEN,
                    Map.of(ReaderProtocol.PASSWORD_HEADER, "not base64 !!")).statusCode()).isEqualTo(400);
        }
    }

    @Test
    void aRefusalCarriesItsCodeAndNumbers_neverStringDetails() throws Exception {
        Map<String, Object> details = new HashMap<>();
        details.put("recoveredLines", 3);
        details.put("looksLikeAStatement", true);
        details.put("quoted", "text from the statement");
        // BAD_REQUEST, not the code's default: the status a refusal carried in-process survives too.
        ApiException refusal = new ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                ErrorCode.IMPORT_NO_HEADER_DETECTED, "No header", details);
        try (LocalReader reader = start(refusing(refusal))) {
            HttpResponse<String> response = post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1},
                    LocalReader.TOKEN, Map.of());
            assertThat(response.statusCode()).isEqualTo(422);
            assertThat(response.body()).contains("IMPORT_NO_HEADER_DETECTED").contains("recoveredLines")
                    .doesNotContain("text from the statement");

            ApiException rethrown = org.assertj.core.api.Assertions.catchThrowableOfType(ApiException.class,
                    () -> reader.client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED));
            assertThat(rethrown.getCode()).isEqualTo(ErrorCode.IMPORT_NO_HEADER_DETECTED);
            assertThat(rethrown.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST);
            assertThat(rethrown.getMessage()).isEqualTo("No header");
            assertThat(rethrown.getDetails()).containsEntry("recoveredLines", 3)
                    .containsEntry("looksLikeAStatement", true).doesNotContainKey("quoted");
        }
    }

    @Test
    void aCrashIsA500WithNothingFromTheException() throws Exception {
        DocumentTextAcquirer crashing = new DocumentTextAcquirer() {
            @Override public AcquiredDocument acquire(byte[] b, String p) {
                throw new IllegalStateException("secret text from the page");
            }
            @Override public boolean supports(byte[] b) { return true; }
        };
        try (LocalReader reader = start(crashing)) {
            HttpResponse<String> response = post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1},
                    LocalReader.TOKEN, Map.of());
            assertThat(response.statusCode()).isEqualTo(500);
            assertThat(response.body()).doesNotContain("secret");
            assertThatThrownBy(() -> reader.client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED))
                    .isInstanceOf(StatementReaderUnavailableException.class);
        }
    }

    /** The real kill: a read still running a grace period after its deadline ends the process. */
    @Test
    void aReadStuckPastItsDeadlineAndGraceHaltsTheProcess() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(1);
        CountDownLatch halted = new CountDownLatch(1);
        DocumentTextAcquirer stuck = ReaderClientTest.blocking(inside, release);
        try (LocalReader reader = LocalReader.start(new ReaderServer.Readers(stuck, stuck), 1,
                Duration.ofSeconds(1), Duration.ofMillis(500), halted::countDown)) {
            long start = System.nanoTime();
            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1}, LocalReader.TOKEN,
                    Map.of()).statusCode()).isEqualTo(504);
            assertThat(halted.await(5, TimeUnit.SECONDS)).as("halted").isTrue();
            assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)).isBetween(1_400L, 5_000L);
        } finally {
            release.countDown();
        }
    }

    @Test
    void aReadThatEndsWithinTheGraceDoesNotHalt() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(1);
        AtomicInteger halts = new AtomicInteger();
        DocumentTextAcquirer stuck = ReaderClientTest.blocking(inside, release);
        try (LocalReader reader = LocalReader.start(new ReaderServer.Readers(stuck, stuck), 1,
                Duration.ofSeconds(1), Duration.ofSeconds(2), halts::incrementAndGet)) {
            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1}, LocalReader.TOKEN,
                    Map.of()).statusCode()).isEqualTo(504);
            release.countDown();
            Thread.sleep(2_500);
            assertThat(halts.get()).isZero();
            assertThat(reader.server().freeSlots()).as("its slot is back").isEqualTo(1);
        }
    }

    @Test
    void itRefusesToStartBesideAnyOfTheApisSecrets() {
        assertThat(ReaderServer.forbiddenVariablesPresent(Map.of("READER_TOKEN", "x", "PORT", "8090"))).isEmpty();
        assertThat(ReaderServer.forbiddenVariablesPresent(Map.of("JWT_SECRET", "x", "DB_PASSWORD", "y",
                "FINORA_ENCRYPTION_KEY", " "))).containsExactly("JWT_SECRET", "DB_PASSWORD");
        for (String name : ReaderServer.FORBIDDEN_VARIABLES) {
            assertThat(ReaderServer.forbiddenVariablesPresent(Map.of(name, "value"))).containsExactly(name);
        }
    }

    @Test
    void itNeedsALongEnoughTokenAndPositiveLimits() {
        Map<String, String> env = new HashMap<>();
        assertThatThrownBy(() -> ReaderServer.Settings.fromEnvironment(env)).isInstanceOf(IllegalStateException.class);
        env.put("READER_TOKEN", "x".repeat(ReaderServer.MIN_TOKEN_LENGTH - 1));
        assertThatThrownBy(() -> ReaderServer.Settings.fromEnvironment(env)).isInstanceOf(IllegalStateException.class);
        env.put("READER_TOKEN", "x".repeat(ReaderServer.MIN_TOKEN_LENGTH));
        ReaderServer.Settings defaults = ReaderServer.Settings.fromEnvironment(env);
        assertThat(defaults.port()).isEqualTo(8090);
        assertThat(defaults.maxConcurrent()).isEqualTo(2);
        assertThat(defaults.deadline()).isEqualTo(Duration.ofSeconds(300));
        env.put("PORT", "9000");
        assertThat(ReaderServer.Settings.fromEnvironment(env).port()).isEqualTo(9000);
        env.put("READER_MAX_CONCURRENT", "0");
        assertThatThrownBy(() -> ReaderServer.Settings.fromEnvironment(env)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aSettingThatIsNotANumberIsNamed() {
        for (String name : new String[] {"READER_MAX_CONCURRENT", "READER_DEADLINE_SECONDS"}) {
            Map<String, String> env = new HashMap<>();
            env.put("READER_TOKEN", "x".repeat(ReaderServer.MIN_TOKEN_LENGTH));
            env.put(name, "five");
            assertThatThrownBy(() -> ReaderServer.Settings.fromEnvironment(env))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage(name + " must be a whole number");
        }
    }

    @Test
    void readCappedStopsOneBytePastTheCap() throws Exception {
        assertThat(ReaderServer.readCapped(new ByteArrayInputStream(new byte[10]), 10)).hasSize(10);
        assertThat(ReaderServer.readCapped(new ByteArrayInputStream(new byte[11]), 10)).isNull();
        assertThat(ReaderServer.readCapped(new ByteArrayInputStream(new byte[0]), 10)).isEmpty();
    }

    /**
     * The anonymous converter cannot take the slots customers' imports need: with the import lane
     * full, the converter lane still reads, and with the converter lane full, imports still read.
     */
    @Test
    void theConverterAndImportsHaveSeparateSlots() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(1);
        AtomicInteger quickReads = new AtomicInteger();
        DocumentTextAcquirer stuckUnlessQuick = new DocumentTextAcquirer() {
            @Override public AcquiredDocument acquire(byte[] b, String p) throws java.io.IOException {
                if (b.length == 1 && b[0] == 9) {
                    quickReads.incrementAndGet();
                    return AcquiredDocument.of(List.of());
                }
                return ReaderClientTest.blocking(inside, release).acquire(b, p);
            }
            @Override public boolean supports(byte[] b) { return true; }
        };
        ReaderServer.Settings settings = new ReaderServer.Settings(0, LocalReader.TOKEN, 1000, 1,
                Duration.ofSeconds(30), Duration.ofSeconds(5), 1, Duration.ofSeconds(30));
        try (LocalReader reader = LocalReader.start(settings,
                new ReaderServer.Readers(stuckUnlessQuick, stuckUnlessQuick), () -> {})) {
            Thread importHog = new Thread(() -> {
                try { post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1}, LocalReader.TOKEN, Map.of()); }
                catch (Exception ignored) { }
            });
            importHog.start();
            assertThat(inside.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(reader.server().freeSlots()).isZero();

            assertThat(post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {9}, LocalReader.TOKEN,
                    Map.of()).statusCode()).as("imports full").isEqualTo(503);
            assertThat(post(reader, ReaderProtocol.READ + "?mode=native", new byte[] {9}, LocalReader.TOKEN,
                    Map.of(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CONVERTER)).statusCode())
                    .as("the converter still reads").isEqualTo(200);
            assertThat(reader.server().freeConverterSlots()).isEqualTo(1);
            assertThat(quickReads.get()).isEqualTo(1);
            release.countDown();
            importHog.join(10_000);
        } finally {
            release.countDown();
        }
    }

    /**
     * FYN-04 phase 2: an upload's password check, a staff unlock and an original-view page have their
     * own slots. With two long imports holding every import slot, the check still runs at once --
     * never "busy", which would refuse the customer's upload.
     */
    @Test
    void theApisChecksHaveTheirOwnSlots() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(1);
        DocumentTextAcquirer stuck = ReaderClientTest.blocking(inside, release);
        ReaderServer.Settings settings = new ReaderServer.Settings(0, LocalReader.TOKEN, 1_000_000, 1,
                Duration.ofSeconds(30), Duration.ofSeconds(5), 1, Duration.ofSeconds(30), 1, Duration.ofSeconds(30));
        try (LocalReader reader = LocalReader.start(settings, new ReaderServer.Readers(stuck, stuck), () -> {})) {
            Thread importHog = new Thread(() -> {
                try { post(reader, ReaderProtocol.READ + "?mode=routed", new byte[] {1}, LocalReader.TOKEN, Map.of()); }
                catch (Exception ignored) { }
            });
            importHog.start();
            assertThat(inside.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(reader.server().freeSlots()).isZero();

            HttpResponse<String> check = post(reader, ReaderProtocol.INSPECT,
                    com.finora.imports.pdf.fixtures.PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(),
                    LocalReader.TOKEN, Map.of(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CHECKS));
            assertThat(check.statusCode()).as("the check runs with imports full").isEqualTo(200);
            assertThat(check.body()).contains("\"needsPassword\":false");
            assertThat(reader.server().freeChecksSlots()).isEqualTo(1);
            assertThat(reader.server().freeSlots()).as("the import is still running").isZero();
            release.countDown();
            importHog.join(10_000);
        } finally {
            release.countDown();
        }
    }

    @Test
    void checksLaneSettingsComeFromTheEnvironment() {
        Map<String, String> env = new HashMap<>();
        env.put("READER_TOKEN", "x".repeat(ReaderServer.MIN_TOKEN_LENGTH));
        ReaderServer.Settings defaults = ReaderServer.Settings.fromEnvironment(env);
        assertThat(defaults.checksMaxConcurrent()).isEqualTo(4);
        assertThat(defaults.checksDeadline()).isEqualTo(Duration.ofSeconds(60));
        env.put("READER_CHECKS_MAX_CONCURRENT", "6");
        env.put("READER_CHECKS_DEADLINE_SECONDS", "20");
        ReaderServer.Settings set = ReaderServer.Settings.fromEnvironment(env);
        assertThat(set.checksMaxConcurrent()).isEqualTo(6);
        assertThat(set.checksDeadline()).isEqualTo(Duration.ofSeconds(20));
        env.put("READER_CHECKS_MAX_CONCURRENT", "0");
        assertThatThrownBy(() -> ReaderServer.Settings.fromEnvironment(env)).isInstanceOf(IllegalStateException.class);
    }

    /** No password header is the empty password, as in-process: an open file is copied, a locked one refused. */
    @Test
    void unlockWithoutAPasswordIsTheEmptyPassword() throws Exception {
        byte[] open = com.finora.imports.pdf.fixtures.PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample();
        byte[] locked = com.finora.imports.pdf.fixtures.PdfFixtureBuilder.encrypt(open, "synthetic-pw");
        try (LocalReader reader = LocalReader.start()) {
            assertThat(post(reader, ReaderProtocol.UNLOCK, open, LocalReader.TOKEN,
                    Map.of(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CHECKS)).statusCode()).isEqualTo(200);
            HttpResponse<String> refused = post(reader, ReaderProtocol.UNLOCK, locked, LocalReader.TOKEN,
                    Map.of(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CHECKS));
            assertThat(refused.statusCode()).isEqualTo(422);
            assertThat(refused.body()).contains("IMPORT_PDF_PASSWORD_INVALID");
        }
    }

    @Test
    void onlyAWholePageNumberIsServed() {
        assertThat(ReaderServer.pageOf("page=3")).isEqualTo(3);
        assertThat(ReaderServer.pageOf("page=0")).isZero();
        assertThat(ReaderServer.pageOf("page=-1")).isNull();
        assertThat(ReaderServer.pageOf("page=")).isNull();
        assertThat(ReaderServer.pageOf("page=1&x=2")).isNull();
        assertThat(ReaderServer.pageOf("page=1234567")).isNull();
        assertThat(ReaderServer.pageOf(null)).isNull();
    }

    /** The converter's deadline is its own (60 s by default), not the import lane's five minutes. */
    @Test
    void theConverterLaneHasItsOwnShorterDeadline() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(1);
        DocumentTextAcquirer stuck = ReaderClientTest.blocking(inside, release);
        AtomicInteger halts = new AtomicInteger();
        ReaderServer.Settings settings = new ReaderServer.Settings(0, LocalReader.TOKEN, 1000, 1,
                Duration.ofSeconds(60), Duration.ofSeconds(30), 1, Duration.ofSeconds(1));
        try (LocalReader reader = LocalReader.start(settings, new ReaderServer.Readers(stuck, stuck),
                halts::incrementAndGet)) {
            long start = System.nanoTime();
            assertThat(post(reader, ReaderProtocol.READ + "?mode=native", new byte[] {1}, LocalReader.TOKEN,
                    Map.of(ReaderProtocol.LANE_HEADER, ReaderProtocol.LANE_CONVERTER)).statusCode()).isEqualTo(504);
            assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)).isBetween(900L, 5_000L);
            assertThat(reader.server().freeConverterSlots()).as("held until the read really ends").isZero();
            assertThat(reader.server().freeSlots()).as("the import lane is untouched").isEqualTo(1);
        } finally {
            release.countDown();
        }
    }

    @Test
    void converterLaneSettingsComeFromTheEnvironment() {
        Map<String, String> env = new HashMap<>();
        env.put("READER_TOKEN", "x".repeat(ReaderServer.MIN_TOKEN_LENGTH));
        ReaderServer.Settings defaults = ReaderServer.Settings.fromEnvironment(env);
        assertThat(defaults.converterMaxConcurrent()).isEqualTo(2);
        assertThat(defaults.converterDeadline()).isEqualTo(Duration.ofSeconds(60));
        env.put("READER_CONVERTER_MAX_CONCURRENT", "3");
        env.put("READER_CONVERTER_DEADLINE_SECONDS", "45");
        ReaderServer.Settings set = ReaderServer.Settings.fromEnvironment(env);
        assertThat(set.converterMaxConcurrent()).isEqualTo(3);
        assertThat(set.converterDeadline()).isEqualTo(Duration.ofSeconds(45));
        env.put("READER_CONVERTER_MAX_CONCURRENT", "0");
        assertThatThrownBy(() -> ReaderServer.Settings.fromEnvironment(env)).isInstanceOf(IllegalStateException.class);
    }

    // ---- the converter lane's own limits -------------------------------------------------------

    /** A stranger's file is stopped by its size in the converter lane; a customer's import is not
     *  counted at all. */
    @Test
    void theConverterLaneRefusesAFileThatUnpacksToALot_andTheImportLaneDoesNotCount() throws Exception {
        byte[] opening = com.finora.imports.pdf.HostilePdfs.objectStream(12, "[]");
        byte[] page = com.finora.imports.pdf.HostilePdfs.page(12, com.finora.imports.pdf.HostilePdfs.TEXT, null);
        try (LocalReader reader = LocalReader.start()) {
            assertThat(refusalCode(() -> reader.client.inspect(opening, null, ReaderClient.Lane.CONVERTER)))
                    .isEqualTo(com.finora.exception.ErrorCode.CONVERT_FAILED);
            assertThat(refusalCode(() -> reader.client.read(page, null, ReaderProtocol.MODE_NATIVE,
                    ReaderClient.Lane.CONVERTER))).isEqualTo(com.finora.exception.ErrorCode.CONVERT_FAILED);
            assertThat(reader.client.read(page, null, ReaderProtocol.MODE_NATIVE)).isNotNull();
        }
    }

    /** Halting is for a read that will not stop. One long page used to be such a read: it was only
     *  looked at between pages, and the halt takes customers' imports in flight with it. */
    @Test
    void aLongPageInTheConverterLaneStopsItself_soTheReaderIsNotHalted() throws Exception {
        java.util.concurrent.atomic.AtomicInteger halts = new java.util.concurrent.atomic.AtomicInteger();
        byte[] page = com.finora.imports.pdf.HostilePdfs.page(7, "BT /F1 9 Tf 40 700 Td (A) Tj ET\n", null);
        ReaderServer.Settings settings = new ReaderServer.Settings(0, LocalReader.TOKEN, 11L * 1024 * 1024, 2,
                java.time.Duration.ofSeconds(120), java.time.Duration.ofSeconds(1), 1, java.time.Duration.ofMillis(300));
        try (LocalReader reader = LocalReader.start(settings, ReaderServer.productionReaders(), halts::incrementAndGet)) {
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> reader.client.read(page, null,
                    ReaderProtocol.MODE_NATIVE, ReaderClient.Lane.CONVERTER)).isInstanceOf(RuntimeException.class);
            Thread.sleep(1500);
            assertThat(halts).hasValue(0);
            assertThat(reader.server().freeConverterSlots()).isEqualTo(1);
        }
    }

    private static com.finora.exception.ErrorCode refusalCode(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        return org.assertj.core.api.Assertions.catchThrowableOfType(com.finora.exception.ApiException.class, call).getCode();
    }
}
