package com.finora.security.crypto;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.auth.oauth2.GoogleCredentials;
import com.google.auth.oauth2.ServiceAccountCredentials;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.zip.CRC32C;

/**
 * Unwraps data keys with Google Cloud KMS's REST {@code cryptoKeys.decrypt} (FYN-06).
 *
 * <h2>Why REST and not the Cloud KMS client library</h2>
 *
 * The client library brings gRPC and its Netty stack; this is one call per key at startup. The
 * Google auth library is already on the classpath (Firebase Admin, Sign in with Google), so a JDK
 * {@link HttpClient} plus a service-account access token is the whole of it.
 *
 * <h2>Integrity</h2>
 *
 * The request carries {@code ciphertextCrc32c} and the response's {@code plaintextCrc32c} is
 * checked, as Google's API reference recommends, so a key corrupted in transit is refused rather than
 * used. The 32-byte length check stays in {@link EnvironmentKeyProvider}.
 *
 * <h2>What is logged</h2>
 *
 * The key id, the round-trip time and the HTTP status. Never the ciphertext, the plaintext, the
 * access token or the credential JSON.
 */
public class GoogleCloudKmsKeyUnwrapper implements KeyUnwrapper {

    private static final Logger log = LoggerFactory.getLogger(GoogleCloudKmsKeyUnwrapper.class);

    /** Narrower than cloud-platform; IAM still decides what the account may do with the key. */
    static final String KMS_SCOPE = "https://www.googleapis.com/auth/cloudkms";

    /** A CryptoKey, not a CryptoKeyVersion: decrypt picks the version that wrapped the data itself. */
    private static final Pattern KEY_NAME =
            Pattern.compile("^projects/[^/]+/locations/[^/]+/keyRings/[^/]+/cryptoKeys/[^/]+$");

    static final int MAX_ATTEMPTS = 3;

    /** No retry starts after this long. backend/railway.json gives a deploy 100 s to answer /health and
     *  the rest of startup needs some of that, so retrying stops early. An attempt already under way is
     *  not cut short: its KMS call is bounded by the connect and request timeouts. */
    static final Duration DEFAULT_TOTAL_BUDGET = Duration.ofSeconds(45);

    private final String decryptUrl;
    private final Supplier<String> accessToken;
    private final HttpClient http;
    private final Duration requestTimeout;
    private final Duration retryDelay;
    private final Duration totalBudget;
    private final ObjectMapper json = new ObjectMapper();

    /** Production wiring: credentials from the base64 service-account JSON in configuration. */
    public static GoogleCloudKmsKeyUnwrapper fromProperties(CryptoProperties.Kms kms) {
        String keyName = requireKeyName(kms.getKeyName());
        requireSafeEndpoint(kms.getEndpoint());
        GoogleCredentials credentials = loadCredentials(kms.getCredentialsBase64());
        return new GoogleCloudKmsKeyUnwrapper(kms.getEndpoint(), keyName, () -> tokenFrom(credentials),
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
                Duration.ofSeconds(15), Duration.ofSeconds(1));
    }

    GoogleCloudKmsKeyUnwrapper(String endpoint, String keyName, Supplier<String> accessToken, HttpClient http,
                               Duration requestTimeout, Duration retryDelay) {
        this(endpoint, keyName, accessToken, http, requestTimeout, retryDelay, DEFAULT_TOTAL_BUDGET);
    }

    GoogleCloudKmsKeyUnwrapper(String endpoint, String keyName, Supplier<String> accessToken, HttpClient http,
                               Duration requestTimeout, Duration retryDelay, Duration totalBudget) {
        String base = endpoint == null || endpoint.isBlank() ? "https://cloudkms.googleapis.com" : endpoint.trim();
        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        this.decryptUrl = base + "/v1/" + requireKeyName(keyName) + ":decrypt";
        this.accessToken = accessToken;
        this.http = http;
        this.requestTimeout = requestTimeout;
        this.retryDelay = retryDelay;
        this.totalBudget = totalBudget;
    }

    /** The access token travels in the request: never over plain HTTP, except to this machine (tests). */
    static void requireSafeEndpoint(String endpoint) {
        if (endpoint == null || endpoint.isBlank()) return; // the default, https://cloudkms.googleapis.com
        URI uri;
        try {
            uri = URI.create(endpoint.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("finora.security.encryption.kms.endpoint is not a valid URL.", null);
        }
        String host = uri.getHost() == null ? "" : uri.getHost();
        boolean loopback = host.equals("localhost") || host.equals("127.0.0.1") || host.equals("[::1]");
        if (!"https".equalsIgnoreCase(uri.getScheme()) && !("http".equalsIgnoreCase(uri.getScheme()) && loopback)) {
            throw new IllegalStateException("finora.security.encryption.kms.endpoint must be an https URL; leave it "
                    + "unset for Google's own endpoint.");
        }
    }

    static String requireKeyName(String keyName) {
        if (keyName == null || keyName.isBlank()) {
            throw new IllegalStateException("FINORA_KMS_KEY_NAME is not set. With the key service switched on, "
                    + "it must name the Cloud KMS key: projects/<project>/locations/<location>/keyRings/<ring>/cryptoKeys/<key>.");
        }
        String trimmed = keyName.trim();
        if (!KEY_NAME.matcher(trimmed).matches()) {
            throw new IllegalStateException("FINORA_KMS_KEY_NAME must have the form "
                    + "projects/<project>/locations/<location>/keyRings/<ring>/cryptoKeys/<key> "
                    + "(a key, not a key version).");
        }
        return trimmed;
    }

    private static GoogleCredentials loadCredentials(String base64) {
        if (base64 == null || base64.isBlank()) {
            throw new IllegalStateException("FINORA_KMS_CREDENTIALS_BASE64 is not set. With the key service "
                    + "switched on, it must hold the base64 of the decrypt-only service account's JSON key.");
        }
        byte[] jsonBytes;
        try {
            jsonBytes = Base64.getDecoder().decode(base64.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("FINORA_KMS_CREDENTIALS_BASE64 is not valid base64.", e);
        }
        try {
            // Service-account specific loader: GoogleCredentials.fromStream would accept any
            // credential type, which Google's own docs mark as a risk.
            return ServiceAccountCredentials.fromStream(new ByteArrayInputStream(jsonBytes))
                    .createScoped(List.of(KMS_SCOPE));
        } catch (IOException | RuntimeException e) {
            // Not the exception's message: it can quote the JSON it failed on.
            throw new IllegalStateException("FINORA_KMS_CREDENTIALS_BASE64 does not decode to a service-account "
                    + "JSON key (" + e.getClass().getSimpleName() + ").", null);
        }
    }

    private static String tokenFrom(GoogleCredentials credentials) {
        try {
            return credentials.refreshAccessToken().getTokenValue();
        } catch (IOException | RuntimeException e) {
            throw new IllegalStateException("Could not get an access token for Cloud KMS with the configured "
                    + "service account (" + e.getClass().getSimpleName() + ").", null);
        }
    }

    @Override
    public byte[] unwrap(String keyId, byte[] wrapped) {
        if (wrapped == null || wrapped.length == 0) {
            throw new IllegalStateException("Wrapped key '" + keyId + "' is empty.");
        }
        String body;
        try {
            body = json.writeValueAsString(Map.of(
                    "ciphertext", Base64.getEncoder().encodeToString(wrapped),
                    "ciphertextCrc32c", String.valueOf(crc32c(wrapped))));
        } catch (IOException e) {
            throw new IllegalStateException("Could not build the Cloud KMS request for key '" + keyId + "'.", e);
        }

        long started = System.nanoTime();
        String failure = null;
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            HttpResponse<String> response;
            String token;
            try {
                token = accessToken.get();
            } catch (IllegalStateException e) {
                // Getting a token is itself a network call to Google; treated like one.
                failure = e.getMessage();
                if (!mayRetry(attempt, started)) break;
                pause(attempt);
                continue;
            }
            try {
                HttpRequest request = HttpRequest.newBuilder(URI.create(decryptUrl))
                        .timeout(requestTimeout)
                        .header("Authorization", "Bearer " + token)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                        .build();
                response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            } catch (IOException e) {
                failure = e.getClass().getSimpleName();
                if (!mayRetry(attempt, started)) break;
                pause(attempt);
                continue;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted while unwrapping key '" + keyId + "' with Cloud KMS.", e);
            }

            int status = response.statusCode();
            if (status == 200) {
                byte[] plaintext = readPlaintext(keyId, response.body());
                log.info("Unwrapped encryption key '{}' with Cloud KMS in {} ms (attempt {}).",
                        keyId, (System.nanoTime() - started) / 1_000_000, attempt);
                return plaintext;
            }
            failure = "HTTP " + status + errorStatus(response.body());
            // 429 and 5xx are Google's to recover from; anything else (bad key name, no permission,
            // ciphertext from another key) will not change on a retry.
            if (status != 429 && status < 500) break;
            if (!mayRetry(attempt, started)) break;
            pause(attempt);
        }
        throw new IllegalStateException("Cloud KMS could not unwrap key '" + keyId + "': " + failure + ". Check "
                + "FINORA_KMS_KEY_NAME, that the service account may decrypt with that key, and that the wrapped "
                + "value was made with that key. See docs/security/encryption-key-management.md.");
    }

    private byte[] readPlaintext(String keyId, String responseBody) {
        JsonNode node;
        try {
            node = json.readTree(responseBody);
        } catch (IOException e) {
            throw new IllegalStateException("Cloud KMS returned an unreadable response for key '" + keyId + "'.", null);
        }
        JsonNode plaintextNode = node == null ? null : node.get("plaintext");
        if (plaintextNode == null || !plaintextNode.isTextual()) {
            throw new IllegalStateException("Cloud KMS response for key '" + keyId + "' has no plaintext.");
        }
        byte[] plaintext;
        try {
            plaintext = Base64.getDecoder().decode(plaintextNode.asText());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("Cloud KMS response for key '" + keyId + "' is not base64.", null);
        }
        JsonNode crcNode = node.get("plaintextCrc32c");
        if (crcNode == null) {
            throw new IllegalStateException("Cloud KMS response for key '" + keyId + "' has no plaintextCrc32c, "
                    + "so its integrity cannot be checked.");
        }
        long expected;
        try {
            expected = Long.parseLong(crcNode.asText());
        } catch (NumberFormatException e) {
            throw new IllegalStateException("Cloud KMS response for key '" + keyId + "' has an unreadable "
                    + "plaintextCrc32c.", null);
        }
        if (expected != crc32c(plaintext)) {
            throw new IllegalStateException("Cloud KMS response for key '" + keyId + "' failed its CRC32C check; "
                    + "refusing to use it.");
        }
        return plaintext;
    }

    /** Google's error body carries a status word such as PERMISSION_DENIED; that and nothing more. */
    private String errorStatus(String body) {
        try {
            JsonNode status = json.readTree(body).path("error").path("status");
            return status.isTextual() ? " " + status.asText() : "";
        } catch (IOException | RuntimeException e) {
            return "";
        }
    }

    /** Another attempt only if one is left and its wait still fits in the total budget. */
    private boolean mayRetry(int attempt, long startedNanos) {
        if (attempt >= MAX_ATTEMPTS) return false;
        Duration elapsed = Duration.ofNanos(System.nanoTime() - startedNanos);
        return elapsed.plus(retryDelay.multipliedBy(attempt)).compareTo(totalBudget) < 0;
    }

    private void pause(int attempt) {
        try {
            Thread.sleep(retryDelay.multipliedBy(attempt).toMillis());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    static long crc32c(byte[] data) {
        CRC32C crc = new CRC32C();
        crc.update(data);
        return crc.getValue();
    }
}
