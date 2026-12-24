package com.finora.observability;

import com.finora.AbstractIntegrationTest;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.security.JwtService;
import com.finora.security.SessionValidator;
import com.finora.service.BillingOfferService;
import io.sentry.Sentry;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.reset;

/**
 * A request that fails unexpectedly reaches Sentry, through the real server, the real Sentry
 * starter and the real scrubber, and carries no customer data.
 *
 * <p>From 2026-11-24 to 2026-12-24 every Razorpay call failed with {@code NoClassDefFoundError}
 * and nobody was told: the catch-all handler wrote a log line and answered 500, and Sentry's own
 * resolver never runs for an exception a handler has already dealt with.
 */
class UnexpectedFailureReachesSentryIT extends AbstractIntegrationTest {

    private static final FakeSentry SENTRY = new FakeSentry();
    private static final String ROUTE = "/api/v1/billing/offers";

    @DynamicPropertySource
    static void sentry(DynamicPropertyRegistry registry) {
        registry.add("sentry.dsn", SENTRY::dsn);
        registry.add("sentry.environment", () -> "production");
    }

    @MockitoBean private BillingOfferService offers;
    @MockitoBean private SessionValidator sessions;
    @Autowired private JwtService jwt;
    @Autowired private TestRestTemplate rest;

    @BeforeEach
    void clear() {
        reset(offers, sessions);
        Sentry.flush(5_000);
        SENTRY.clear();
    }

    /** Sentry is process-wide: left on, later test classes would send to a closed port. */
    @AfterAll
    static void switchSentryOffAgain() {
        Sentry.close();
        SENTRY.close();
    }

    private ResponseEntity<String> requestThatThrows(Throwable failure) {
        doAnswer(call -> {
            throw failure;
        }).when(offers).liveOffers(any());
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-Request-Id", "it-request-1");
        headers.set("X-Customer-Note", "header-value-of-asha");
        return rest.exchange(ROUTE + "?search=query-value-of-asha", HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    private static List<String> reported() {
        Sentry.flush(5_000);
        return SENTRY.events();
    }

    @Test
    void aMissingLibraryClassIsReportedOnceAndNamesTheClass() {
        ResponseEntity<String> response = requestThatThrows(new NoClassDefFoundError("okhttp3/OkHttpClient"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(mockingDetails(offers).getInvocations()).isNotEmpty();
        List<String> events = reported();
        assertThat(events).hasSize(1);
        assertThat(events.get(0))
                .contains("NoClassDefFoundError")
                .contains("okhttp3/OkHttpClient")
                .contains("GET " + ROUTE)
                .contains("it-request-1")
                .contains("\"environment\":\"production\"");
    }

    @Test
    void anOrdinaryExceptionIsReportedWithoutItsMessageOrAnythingFromTheRequest() {
        IllegalStateException failure = new IllegalStateException("Could not save Asha Verma",
                new RuntimeException("Failing row contains (Asha Verma, Corner Bakery, 42)"));
        failure.addSuppressed(new RuntimeException("rollback for Asha Verma"));

        requestThatThrows(failure);

        List<String> events = reported();
        assertThat(events).hasSize(1);
        assertThat(events.get(0)).contains("IllegalStateException").contains("GET " + ROUTE)
                .doesNotContain("Asha").doesNotContain("Corner Bakery")
                .doesNotContain("query-value-of-asha").doesNotContain("header-value-of-asha");
    }

    @Test
    void aServerErrorAnsweredOnPurposeIsReportedWithItsCode() {
        requestThatThrows(new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Could not reach the bank of Asha"));

        List<String> events = reported();
        assertThat(events).hasSize(1);
        assertThat(events.get(0)).contains("SERVICE_UNAVAILABLE").doesNotContain("Asha");
    }

    @Test
    void ordinaryRefusalsAreNotReported() {
        assertThat(requestThatThrows(new ApiException(HttpStatus.NOT_FOUND, "No such offer")).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(requestThatThrows(new IllegalArgumentException("bad size")).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(rest.getForEntity("/no-such-page", String.class).getStatusCode().is4xxClientError()).isTrue();
        assertThat(rest.getForEntity("/api/v1/auth/login", String.class).getStatusCode())
                .isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);

        assertThat(reported()).isEmpty();
    }

    @Test
    void beingTurnedAwayUnderLoadIsNotReported() {
        assertThat(requestThatThrows(new ApiException(ErrorCode.IMPORT_SYSTEM_BUSY)).getStatusCode())
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);

        assertThat(reported()).isEmpty();
    }

    @Test
    void aCallerThatHungUpIsNotReported() {
        requestThatThrows(new AsyncRequestNotUsableException("ServletOutputStream failed to write",
                new IOException("Broken pipe")));

        assertThat(reported()).isEmpty();
    }

    private ResponseEntity<String> signedInRequestWhoseSessionCheckThrows(Throwable failure) {
        doAnswer(call -> {
            throw failure;
        }).when(sessions).isSessionLive(any());
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(jwt.generateToken(UUID.randomUUID(), "asha@example.com", UUID.randomUUID(), "USER"));
        return rest.exchange(ROUTE, HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    /** The sign-in filter treats this as "not signed in": every customer is signed out at once. */
    @Test
    void aFaultWhileCheckingWhoIsSignedInIsReported() {
        signedInRequestWhoseSessionCheckThrows(new IllegalStateException("connection pool exhausted for Asha"));

        List<String> events = reported();
        assertThat(events).hasSize(1);
        assertThat(events.get(0)).contains("IllegalStateException").doesNotContain("Asha").doesNotContain("asha");
    }

    /** An Error passes that filter's own catch and never reaches a controller or its handlers. */
    @Test
    void aMissingClassInAFilterIsReported() {
        signedInRequestWhoseSessionCheckThrows(new NoClassDefFoundError("io/jsonwebtoken/Jwts"));

        List<String> events = reported();
        assertThat(events).hasSize(1);
        assertThat(events.get(0)).contains("io/jsonwebtoken/Jwts");
    }

    @Test
    void aBadOrOutdatedTokenIsNotReported() {
        signedInRequestWhoseSessionCheckThrows(
                new org.springframework.security.core.userdetails.UsernameNotFoundException("gone"));
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth("not.a.token");
        rest.exchange(ROUTE, HttpMethod.GET, new HttpEntity<>(headers), String.class);

        assertThat(reported()).isEmpty();
    }
}
