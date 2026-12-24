package com.finora.observability;

import com.finora.AbstractIntegrationTest;
import io.sentry.Sentry;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assumptions.assumeThat;

/**
 * An upload the sender got wrong is refused as a bad request and tells nobody; an upload this server
 * could not store is a server error and reaches Sentry. Spring answers both with the same
 * {@code MultipartException}. Written straight to a socket: no HTTP client would send most of these.
 */
class BrokenUploadIT extends AbstractIntegrationTest {

    private static final FakeSentry SENTRY = new FakeSentry();
    /** Tomcat writes every uploaded part here before the app sees it. */
    private static final Path UPLOADS = newFolder();
    private static final String FORM = "multipart/form-data; boundary=B";
    private static final String PART = "--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"asha.csv\"\r\n";
    private static final String NESTED = "--B\r\nContent-Disposition: form-data; name=\"n\"\r\nContent-Type: multipart/mixed";
    private static final String END = "\r\n\r\nx\r\n--B--\r\n";

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("sentry.dsn", SENTRY::dsn);
        registry.add("sentry.environment", () -> "production");
        registry.add("spring.servlet.multipart.location", UPLOADS::toString);
        registry.add("app.rate-limit.convert-request.max", () -> 1000);
    }

    @LocalServerPort private int port;

    private static Path newFolder() {
        try {
            return Files.createTempDirectory("broken-upload-it");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @BeforeEach
    void clear() {
        Sentry.flush(5_000);
        SENTRY.clear();
    }

    /** Sentry is process-wide: left on, later test classes would send to a closed port. */
    @AfterAll
    static void tidyUp() throws IOException {
        Sentry.close();
        SENTRY.close();
        UPLOADS.toFile().setWritable(true);
        try (Stream<Path> left = Files.walk(UPLOADS)) {
            left.sorted(java.util.Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        }
    }

    private String upload(String contentType, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        try (Socket socket = new Socket("localhost", port)) {
            socket.setSoTimeout(20_000);
            socket.getOutputStream().write(("POST /api/v1/convert HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                    + "Content-Type: " + contentType + "\r\nContent-Length: " + bytes.length + "\r\n\r\n")
                    .getBytes(StandardCharsets.UTF_8));
            socket.getOutputStream().write(bytes);
            socket.getOutputStream().flush();
            return new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static List<String> reported() {
        Sentry.flush(5_000);
        return SENTRY.events();
    }

    static Stream<Arguments> uploadsTheSenderGotWrong() {
        return Stream.of(
                Arguments.of("no boundary, the 2026-12-24 test request", "multipart/form-data", ""),
                Arguments.of("a boundary too long to use", "multipart/form-data; boundary=" + "b".repeat(5000), ""),
                Arguments.of("cut off inside the file", FORM, PART + "\r\nhalf a fi"),
                Arguments.of("cut off inside a part's headers", FORM, "--B\r\nContent-Disp"),
                Arguments.of("a nested list with no boundary", FORM, NESTED + END),
                Arguments.of("a nested list with another boundary length", FORM, NESTED + "; boundary=LONGER" + END),
                Arguments.of("a file name holding a null character", FORM,
                        "--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a\0b\"" + END),
                Arguments.of("a file name in an unknown character set", FORM,
                        "--B\r\nContent-Disposition: form-data; name=\"file\"; filename*=nope''%41" + END));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("uploadsTheSenderGotWrong")
    void isRefusedAndReportedToNobody(String what, String contentType, String body) throws IOException {
        String answer = upload(contentType, body);

        assertThat(answer).startsWith("HTTP/1.1 400").contains("MALFORMED_UPLOAD").doesNotContain("asha");
        assertThat(reported()).isEmpty();
    }

    @Test
    void aFolderThatCannotBeWrittenToIsAServerErrorAndIsReported() throws IOException {
        UPLOADS.toFile().setWritable(false);
        try {
            assumeThat(Files.isWritable(UPLOADS)).as("root may write anywhere").isFalse();
            assertServerErrorReported(upload(FORM, PART + END), "FileNotFoundException");
        } finally {
            UPLOADS.toFile().setWritable(true);
        }
    }

    @Test
    void aMissingUploadFolderIsAServerErrorAndIsReported() throws IOException {
        Path aside = UPLOADS.resolveSibling(UPLOADS.getFileName() + "-aside");
        Files.move(UPLOADS, aside);
        Files.writeString(UPLOADS, "a file where the folder should be, so it cannot be created again");
        try {
            assertServerErrorReported(upload(FORM, PART + END), "IOException");
        } finally {
            Files.delete(UPLOADS);
            Files.move(aside, UPLOADS);
        }
    }

    private static void assertServerErrorReported(String answer, String type) {
        assertThat(answer).startsWith("HTTP/1.1 500").contains("INTERNAL_ERROR");
        assertThat(reported()).singleElement().satisfies(event ->
                assertThat(event).contains("\"" + type + "\"").doesNotContain("asha"));
    }
}
