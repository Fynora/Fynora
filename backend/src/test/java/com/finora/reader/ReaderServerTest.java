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
                Duration.ofSeconds(10), Duration.ofSeconds(1)), new ReaderServer.Readers(counting, counting), () -> {});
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
        ApiException refusal = new ApiException(org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY,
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
    void readCappedStopsOneBytePastTheCap() throws Exception {
        assertThat(ReaderServer.readCapped(new ByteArrayInputStream(new byte[10]), 10)).hasSize(10);
        assertThat(ReaderServer.readCapped(new ByteArrayInputStream(new byte[11]), 10)).isNull();
        assertThat(ReaderServer.readCapped(new ByteArrayInputStream(new byte[0]), 10)).isEmpty();
    }
}
