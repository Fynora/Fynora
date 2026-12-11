package com.finora.reader;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.acquisition.AcquiredDocument;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.io.IOException;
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

    private final URI base;
    private final String authorization;
    private final Duration requestTimeout;
    private final HttpClient http;
    private final ObjectMapper mapper = ReaderProtocol.mapper();

    public ReaderClient(@Value("${app.reader.url:}") String url,
                        @Value("${app.reader.token:}") String token,
                        @Value("${app.reader.connect-timeout-seconds:3}") long connectTimeoutSeconds,
                        @Value("${app.reader.request-timeout-seconds:360}") long requestTimeoutSeconds) {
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
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(connectTimeoutSeconds))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /** {@code mode} is {@link ReaderProtocol#MODE_ROUTED} or {@link ReaderProtocol#MODE_NATIVE}. */
    public AcquiredDocument read(byte[] pdf, String password, String mode) {
        AcquiredDocument document = call(ReaderProtocol.READ + "?mode=" + mode, pdf, password,
                new TypeReference<AcquiredDocument>() {});
        if (document == null) throw new StatementReaderUnavailableException("The reader returned no document");
        return document;
    }

    public Optional<AcquiredDocument> secondLook(byte[] pdf, String password) {
        return Optional.ofNullable(call(ReaderProtocol.SECOND_LOOK, pdf, password,
                new TypeReference<AcquiredDocument>() {}));
    }

    public ReaderProtocol.Inspection inspect(byte[] pdf, String password) {
        ReaderProtocol.Inspection inspection = call(ReaderProtocol.INSPECT, pdf, password,
                new TypeReference<ReaderProtocol.Inspection>() {});
        if (inspection == null) throw new StatementReaderUnavailableException("The reader returned no inspection");
        return inspection;
    }

    private <T> T call(String pathAndQuery, byte[] pdf, String password, TypeReference<T> type) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(base + pathAndQuery))
                .timeout(requestTimeout)
                .header("Authorization", authorization)
                .header("Content-Type", "application/pdf")
                .POST(HttpRequest.BodyPublishers.ofByteArray(pdf));
        if (password != null && !password.isEmpty()) {
            request.header(ReaderProtocol.PASSWORD_HEADER,
                    Base64.getEncoder().encodeToString(password.getBytes(StandardCharsets.UTF_8)));
        }
        HttpResponse<byte[]> response;
        try {
            response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException e) {
            // Includes the request timeout: a reader that has not answered past its own deadline
            // and grace has most likely halted itself and is restarting.
            throw new StatementReaderUnavailableException("The statement reader could not be reached: "
                    + e.getClass().getSimpleName(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new StatementReaderUnavailableException("Interrupted while waiting for the statement reader", e);
        }
        return switch (response.statusCode()) {
            case 200 -> parse(response.body(), type);
            case 422 -> throw refusal(response.body());
            case 504 -> throw new StatementReaderTimeoutException("The statement reader stopped reading this "
                    + "document at its deadline");
            default -> throw new StatementReaderUnavailableException("The statement reader answered HTTP "
                    + response.statusCode());
        };
    }

    private <T> T parse(byte[] body, TypeReference<T> type) {
        try {
            return mapper.readValue(body, type);
        } catch (IOException e) {
            throw new StatementReaderUnavailableException("The statement reader's answer could not be read", e);
        }
    }

    private RuntimeException refusal(byte[] body) {
        ReaderProtocol.ErrorBody error;
        try {
            error = mapper.readValue(body, ReaderProtocol.ErrorBody.class);
        } catch (IOException e) {
            return new StatementReaderUnavailableException("The statement reader's refusal could not be read", e);
        }
        ErrorCode code;
        try {
            code = ErrorCode.valueOf(error.code());
        } catch (IllegalArgumentException | NullPointerException e) {
            // A reader one deploy ahead naming a code this API does not have yet.
            return new StatementReaderUnavailableException("The statement reader refused with an unknown code");
        }
        return new ApiException(code.defaultStatus(), code, error.message(), error.details());
    }
}
