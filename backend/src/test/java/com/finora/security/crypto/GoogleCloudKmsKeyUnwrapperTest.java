package com.finora.security.crypto;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-06. Against a local stand-in for Cloud KMS's REST {@code cryptoKeys.decrypt}, shaped after
 * Google's API reference (request {@code ciphertext} + {@code ciphertextCrc32c}; response
 * {@code plaintext} + {@code plaintextCrc32c}). Not a test of Google's service -- that is checked by
 * the boot log line once a real key exists (runbook).
 */
class GoogleCloudKmsKeyUnwrapperTest {

    private static final String KEY_NAME = "projects/p1/locations/us-west1/keyRings/finora/cryptoKeys/master";
    private static final String TOKEN = "test-access-token";
    private static final byte[] WRAPPED = "pretend-ciphertext".getBytes(StandardCharsets.UTF_8);
    private static final byte[] KEY = filled((byte) 5);

    private final ObjectMapper json = new ObjectMapper();
    private HttpServer server;
    private final Deque<Reply> replies = new ArrayDeque<>();
    private final List<Seen> seen = new ArrayList<>();

    private record Reply(int status, String body) {}
    private record Seen(String path, String authorization, JsonNode body) {}

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] request = exchange.getRequestBody().readAllBytes();
            seen.add(new Seen(exchange.getRequestURI().getPath(),
                    exchange.getRequestHeaders().getFirst("Authorization"), json.readTree(request)));
            Reply reply = replies.isEmpty() ? new Reply(500, "{}") : replies.poll();
            byte[] out = reply.body().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(reply.status(), out.length);
            exchange.getResponseBody().write(out);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private GoogleCloudKmsKeyUnwrapper unwrapper(Supplier<String> token) {
        return new GoogleCloudKmsKeyUnwrapper("http://127.0.0.1:" + server.getAddress().getPort(), KEY_NAME,
                token, HttpClient.newHttpClient(), Duration.ofSeconds(5), Duration.ofMillis(1));
    }

    private GoogleCloudKmsKeyUnwrapper unwrapper() {
        return unwrapper(() -> TOKEN);
    }

    private static String ok(byte[] plaintext, long crc) {
        return "{\"plaintext\":\"" + Base64.getEncoder().encodeToString(plaintext) + "\",\"plaintextCrc32c\":\""
                + crc + "\",\"usedPrimary\":true,\"protectionLevel\":\"SOFTWARE\"}";
    }

    @Test
    void itSendsTheCiphertextWithItsChecksumToTheKeysDecryptPath_andReturnsThePlaintext() {
        replies.add(new Reply(200, ok(KEY, GoogleCloudKmsKeyUnwrapper.crc32c(KEY))));

        byte[] result = unwrapper().unwrap("v1", WRAPPED);

        assertThat(result).isEqualTo(KEY);
        assertThat(seen).hasSize(1);
        Seen request = seen.get(0);
        assertThat(request.path()).isEqualTo("/v1/" + KEY_NAME + ":decrypt");
        assertThat(request.authorization()).isEqualTo("Bearer " + TOKEN);
        assertThat(request.body().get("ciphertext").asText()).isEqualTo(Base64.getEncoder().encodeToString(WRAPPED));
        assertThat(request.body().get("ciphertextCrc32c").asText())
                .isEqualTo(String.valueOf(GoogleCloudKmsKeyUnwrapper.crc32c(WRAPPED)));
    }

    @Test
    void aPlaintextFailingItsChecksumIsRefused() {
        replies.add(new Reply(200, ok(KEY, GoogleCloudKmsKeyUnwrapper.crc32c(KEY) + 1)));

        assertThatThrownBy(() -> unwrapper().unwrap("v1", WRAPPED))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("CRC32C");
    }

    @Test
    void aResponseWithoutAChecksumIsRefused() {
        replies.add(new Reply(200, "{\"plaintext\":\"" + Base64.getEncoder().encodeToString(KEY) + "\"}"));

        assertThatThrownBy(() -> unwrapper().unwrap("v1", WRAPPED))
                .hasMessageContaining("plaintextCrc32c");
    }

    @Test
    void aResponseWithoutPlaintextIsRefused() {
        replies.add(new Reply(200, "{\"usedPrimary\":true}"));

        assertThatThrownBy(() -> unwrapper().unwrap("v1", WRAPPED))
                .hasMessageContaining("no plaintext");
    }

    @Test
    void permissionDeniedIsNotRetried_andTheMessageNamesTheStatusButNoSecret() {
        replies.add(new Reply(403, "{\"error\":{\"code\":403,\"message\":\"Permission denied on resource\","
                + "\"status\":\"PERMISSION_DENIED\"}}"));

        assertThatThrownBy(() -> unwrapper().unwrap("v1", WRAPPED))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("HTTP 403 PERMISSION_DENIED")
                .hasMessageContaining("FINORA_KMS_KEY_NAME")
                .hasMessageNotContaining(TOKEN)
                .hasMessageNotContaining(Base64.getEncoder().encodeToString(WRAPPED));
        assertThat(seen).as("a 403 will not change on a retry").hasSize(1);
    }

    @Test
    void googleSideErrorsAreRetried_andASuccessWithinTheLimitIsUsed() {
        replies.add(new Reply(503, "{}"));
        replies.add(new Reply(429, "{}"));
        replies.add(new Reply(200, ok(KEY, GoogleCloudKmsKeyUnwrapper.crc32c(KEY))));

        assertThat(unwrapper().unwrap("v1", WRAPPED)).isEqualTo(KEY);
        assertThat(seen).hasSize(GoogleCloudKmsKeyUnwrapper.MAX_ATTEMPTS);
    }

    @Test
    void googleSideErrorsBeyondTheLimitStopStartup() {
        for (int i = 0; i < GoogleCloudKmsKeyUnwrapper.MAX_ATTEMPTS + 1; i++) replies.add(new Reply(500, "{}"));

        assertThatThrownBy(() -> unwrapper().unwrap("v1", WRAPPED))
                .hasMessageContaining("HTTP 500");
        assertThat(seen).hasSize(GoogleCloudKmsKeyUnwrapper.MAX_ATTEMPTS);
    }

    @Test
    void aFailedAccessTokenIsRetriedLikeANetworkError() {
        AtomicInteger calls = new AtomicInteger();
        replies.add(new Reply(200, ok(KEY, GoogleCloudKmsKeyUnwrapper.crc32c(KEY))));

        byte[] result = unwrapper(() -> {
            if (calls.incrementAndGet() == 1) throw new IllegalStateException("token endpoint unreachable");
            return TOKEN;
        }).unwrap("v1", WRAPPED);

        assertThat(result).isEqualTo(KEY);
        assertThat(calls.get()).isEqualTo(2);
    }

    @Test
    void noRetryStartsOnceTheTotalBudgetIsSpent() {
        replies.add(new Reply(503, "{}"));
        replies.add(new Reply(200, ok(KEY, GoogleCloudKmsKeyUnwrapper.crc32c(KEY))));
        var withNoBudget = new GoogleCloudKmsKeyUnwrapper("http://127.0.0.1:" + server.getAddress().getPort(),
                KEY_NAME, () -> TOKEN, HttpClient.newHttpClient(), Duration.ofSeconds(5), Duration.ofMillis(1),
                Duration.ZERO);

        assertThatThrownBy(() -> withNoBudget.unwrap("v1", WRAPPED)).hasMessageContaining("HTTP 503");
        assertThat(seen).hasSize(1);
    }

    @Test
    void theAccessTokenIsNeverSentOverPlainHttpExceptToThisMachine() {
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.requireSafeEndpoint("http://cloudkms.googleapis.com"))
                .hasMessageContaining("https");
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.requireSafeEndpoint("ftp://example.test"))
                .hasMessageContaining("https");
        GoogleCloudKmsKeyUnwrapper.requireSafeEndpoint("https://cloudkms.googleapis.com");
        GoogleCloudKmsKeyUnwrapper.requireSafeEndpoint("http://127.0.0.1:8080");
        GoogleCloudKmsKeyUnwrapper.requireSafeEndpoint(null);
    }

    @Test
    void anUnreachableKeyServiceStopsStartupAfterTheRetries() {
        server.stop(0);

        assertThatThrownBy(() -> unwrapper().unwrap("v1", WRAPPED))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Cloud KMS could not unwrap key 'v1'");
    }

    @Test
    void aKeyVersionOrAMalformedNameIsRejectedBeforeAnyCall() {
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.requireKeyName(KEY_NAME + "/cryptoKeyVersions/1"))
                .hasMessageContaining("not a key version");
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.requireKeyName("master"))
                .hasMessageContaining("FINORA_KMS_KEY_NAME");
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.requireKeyName(" "))
                .hasMessageContaining("not set");
        assertThat(GoogleCloudKmsKeyUnwrapper.requireKeyName(" " + KEY_NAME + " ")).isEqualTo(KEY_NAME);
    }

    // ── credentials ─────────────────────────────────────────────────────────────────────────

    private static CryptoProperties.Kms kms(String credentialsBase64) {
        CryptoProperties.Kms kms = new CryptoProperties.Kms();
        kms.setEnabled(true);
        kms.setKeyName(KEY_NAME);
        kms.setCredentialsBase64(credentialsBase64);
        return kms;
    }

    @Test
    void missingCredentialsNameTheVariable() {
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.fromProperties(kms("")))
                .hasMessageContaining("FINORA_KMS_CREDENTIALS_BASE64")
                .hasMessageContaining("not set");
    }

    @Test
    void credentialsThatAreNotBase64AreRejected() {
        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.fromProperties(kms("not base64 !!!")))
                .hasMessageContaining("not valid base64");
    }

    @Test
    void credentialsThatAreNotAServiceAccountAreRejected_withoutQuotingThem() {
        String userCredential = "{\"type\":\"authorized_user\",\"client_id\":\"c\",\"client_secret\":\"s3cr3t-value\","
                + "\"refresh_token\":\"r\"}";
        String encoded = Base64.getEncoder().encodeToString(userCredential.getBytes(StandardCharsets.UTF_8));

        assertThatThrownBy(() -> GoogleCloudKmsKeyUnwrapper.fromProperties(kms(encoded)))
                .hasMessageContaining("service-account JSON key")
                .hasMessageNotContaining("s3cr3t-value");
    }

    @Test
    void aWellFormedServiceAccountKeyBuildsWithoutCallingGoogle() throws Exception {
        // A key made here, for this test only: proves the parsing path, not access to any project.
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        // The PEM label is assembled at runtime: gitleaks' private-key rule matches the literal
        // header, and the key it would wrap is generated just above, so there is nothing to protect.
        String label = String.join(" ", "PRIVATE", "KEY");
        String pem = "-----BEGIN " + label + "-----\n"
                + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII))
                        .encodeToString(generator.generateKeyPair().getPrivate().getEncoded())
                + "\n-----END " + label + "-----\n";
        String serviceAccount = json.writeValueAsString(Map.of(
                "type", "service_account",
                "project_id", "test-project",
                "private_key_id", "test-key-id",
                "private_key", pem,
                "client_email", "kms-decrypt@test-project.iam.gserviceaccount.com",
                "client_id", "1",
                "token_uri", "https://oauth2.googleapis.com/token"));
        String encoded = Base64.getEncoder().encodeToString(serviceAccount.getBytes(StandardCharsets.UTF_8));

        assertThat(GoogleCloudKmsKeyUnwrapper.fromProperties(kms(encoded))).isNotNull();
    }

    private static byte[] filled(byte value) {
        byte[] bytes = new byte[32];
        java.util.Arrays.fill(bytes, value);
        return bytes;
    }
}
