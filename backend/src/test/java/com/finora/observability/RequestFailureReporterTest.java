package com.finora.observability;

import io.sentry.Sentry;
import io.sentry.SentryEvent;
import io.sentry.SentryOptions;
import io.sentry.protocol.SentryException;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.catalina.connector.ClientAbortException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Isolated;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.servlet.HandlerMapping;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** What a request failure looks like by the time {@code beforeSend} has finished with it. Isolated:
 *  Sentry is process-wide. {@code UnexpectedFailureReachesSentryIT} covers the whole route. */
@Isolated
class RequestFailureReporterTest {

    private final List<SentryEvent> sent = new CopyOnWriteArrayList<>();

    @BeforeEach
    void startSentryKeepingEventsHere() {
        Sentry.init(options -> {
            options.setDsn("http://testkey@127.0.0.1:1/1");
            new MonitoringConfig(options.getDsn(), "test", "").finoraSentryOptions().configure(options);
            SentryOptions.BeforeSendCallback real = options.getBeforeSend();
            options.setBeforeSend((event, hint) -> {
                sent.add(real.execute(event, hint));
                return null;
            });
        });
    }

    @AfterEach
    void stopSentry() {
        Sentry.close();
    }

    private static MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/people/asha-verma");
        request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/v1/people/{name}");
        return request;
    }

    private List<String> messages() {
        return sent.get(0).getExceptions().stream().map(SentryException::getValue).toList();
    }

    @Test
    void theEndpointIsTheRoutePattern_neverThePathAsRequested() {
        RequestFailureReporter.report(new IllegalStateException("x"), request(), "INTERNAL_ERROR");

        assertThat(sent).hasSize(1);
        assertThat(sent.get(0).getTransaction()).isEqualTo("GET /api/v1/people/{name}");
        assertThat(sent.get(0).getRequest()).isNull();
        assertThat(sent.get(0).getBreadcrumbs()).isNullOrEmpty();
    }

    @Test
    void aMissingClassWrappedBySpringKeepsItsName_andTheWrapperLosesItsMessage() {
        RequestFailureReporter.report(new ServletException("Handler dispatch failed for Asha",
                new NoClassDefFoundError("okhttp3/OkHttpClient")), request(), "INTERNAL_ERROR");

        assertThat(messages()).contains("okhttp3/OkHttpClient").noneMatch(m -> m.contains("Asha"));
    }

    @Test
    void theSameFailureReportedTwiceIsSentOnce() {
        IllegalStateException failure = new IllegalStateException("x");
        RequestFailureReporter.report(failure, request(), "INTERNAL_ERROR");
        RequestFailureReporter.report(failure, request(), "INTERNAL_ERROR");

        assertThat(sent).hasSize(1);
    }

    @Test
    void onlyOurOwnCallerHangingUpIsLeftOut_notABrokenCallFromHere() {
        RequestFailureReporter.report(new IllegalStateException(new ClientAbortException(new IOException("Broken pipe"))),
                request(), "INTERNAL_ERROR");
        assertThat(sent).isEmpty();

        RequestFailureReporter.report(new IllegalStateException("Razorpay fetchSubscription failed.",
                new IOException("Broken pipe")), request(), "INTERNAL_ERROR");
        assertThat(sent).hasSize(1);
    }

    @Test
    void eventsFromWorkersKeepTheirOwnScrubbedMessage() {
        Sentry.captureException(new IllegalStateException("no device registered"));

        assertThat(messages()).containsExactly("no device registered");
    }

    @Test
    void aProblemWhileReportingNeverReplacesTheAnswer() {
        HttpServletRequest broken = mock(HttpServletRequest.class);
        when(broken.getMethod()).thenThrow(new IllegalStateException("recycled request"));

        assertThatCode(() -> RequestFailureReporter.report(new RuntimeException("x"), broken, "INTERNAL_ERROR"))
                .doesNotThrowAnyException();
    }

    @Test
    void aFailureThatIsItsOwnCauseDoesNotHang() {
        RuntimeException loop = new RuntimeException("a");
        loop.initCause(new RuntimeException("b", loop));

        RequestFailureReporter.report(loop, request(), "INTERNAL_ERROR");

        assertThat(sent).hasSize(1);
    }

    /** The JVM quotes the whole method in this message, and the scrubber blanks everything quoted. */
    @Test
    void aMissingMethodKeepsItsName() {
        RequestFailureReporter.report(new NoSuchMethodError("'void okhttp3.OkHttpClient.newCall(okhttp3.Request)'"),
                request(), "INTERNAL_ERROR");

        assertThat(messages()).containsExactly("void okhttp3.OkHttpClient.newCall(okhttp3.Request)");
    }

    /** During an outage every request fails the same way. Sending them all would use up the monthly
     *  allowance, and the next, different failure would then reach nobody. */
    @Test
    void oneFaultRepeatedByManyRequestsIsSentOnce_andADifferentOneStillGetsThrough() {
        for (int i = 0; i < 50; i++) {
            RequestFailureReporter.report(new IllegalStateException("database down"), request(), "INTERNAL_ERROR");
        }
        assertThat(sent).hasSize(1);

        RequestFailureReporter.report(new IllegalStateException("something else"), request(), "INTERNAL_ERROR");
        assertThat(sent).hasSize(2);
    }
}
