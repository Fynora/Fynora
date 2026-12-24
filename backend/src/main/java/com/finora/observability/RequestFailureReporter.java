package com.finora.observability;

import io.sentry.Hint;
import io.sentry.Sentry;
import io.sentry.SentryEvent;
import io.sentry.SentryLevel;
import io.sentry.protocol.SentryException;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.catalina.connector.ClientAbortException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.HandlerMapping;

import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Set;

/**
 * Tells Sentry about a request this server failed, so the owner is emailed.
 *
 * <p>Needed because nothing else does it. {@code sentry.logging.enabled} is off, and the Sentry
 * starter's own exception resolver runs only for an exception no {@code @ExceptionHandler} dealt
 * with, while {@code GlobalExceptionHandler} deals with every one. From 2026-11-24 to 2026-12-24
 * every Razorpay call failed with a missing class, and the only trace was a log line.
 *
 * <h2>No customer data</h2>
 *
 * <p>Stricter than {@link SentryScrubber}, which still runs afterwards. The scrubber removes
 * digits, quoted text, emails and phone numbers from an exception message, but an unquoted name
 * or merchant passes through it. An exception that reaches here can come from anywhere in the
 * application, so its message is not sent at all: the type, the stack trace, the route pattern and
 * the request id (to find the log line, which has the message) identify the fault. The one message
 * kept is a missing class or method's, because there the message <em>is</em> the class name.
 */
public final class RequestFailureReporter {

    private static final Logger log = LoggerFactory.getLogger(RequestFailureReporter.class);
    private static final String MESSAGE_WITHHELD = "message withheld, see the server log";
    private static final String HINT_KEY = "finora:requestFailure";
    private static final int MAX_CHAIN = 50;

    /** What {@link #withoutCustomerData} needs and cannot read back from the event. */
    private record RequestFailure(String endpoint, Set<String> linkageTypes) {}

    private RequestFailureReporter() {}

    /**
     * Reports {@code failure} once. Never throws: this runs while a failure is being answered.
     *
     * @param errorCode the code the caller is answered with, for example {@code INTERNAL_ERROR}
     */
    public static void report(Throwable failure, HttpServletRequest request, String errorCode) {
        try {
            if (callerHungUp(failure)) return;
            Hint hint = new Hint();
            hint.set(HINT_KEY, new RequestFailure(request.getMethod() + " " + routePattern(request),
                    linkageTypesIn(failure)));
            Sentry.withScope(scope -> {
                scope.setLevel(SentryLevel.ERROR);
                scope.setTag("phase", "request");
                scope.setTag("outcome", errorCode);
                String requestId = MDC.get(WorkerObservability.MDC_KEY);
                if (requestId != null) scope.setTag("correlationId", requestId);
                Sentry.captureException(failure, hint);
            });
        } catch (RuntimeException | LinkageError e) {
            log.warn("Could not report a request failure to Sentry", e);
        }
    }

    /**
     * The part that must run last, from {@code beforeSend} ({@link MonitoringConfig}): Sentry fills in
     * the exception list after a scope's own processors have run, so removing messages any earlier
     * removes nothing. Leaves every event this class did not send as it is.
     */
    static SentryEvent withoutCustomerData(SentryEvent event, Hint hint) {
        RequestFailure failure = hint == null ? null : hint.getAs(HINT_KEY, RequestFailure.class);
        if (failure == null) return event;
        // The real path can hold an identifier or free text, in the request and in the breadcrumb
        // Sentry adds for it. The endpoint, a route pattern, cannot.
        event.setRequest(null);
        event.setBreadcrumbs(null);
        event.setTransaction(failure.endpoint());
        if (event.getExceptions() != null) {
            for (SentryException exception : event.getExceptions()) {
                if (!failure.linkageTypes().contains(exception.getModule() + "." + exception.getType())) {
                    exception.setValue(MESSAGE_WITHHELD);
                }
            }
        }
        return event;
    }

    /** The mapping's own text, such as {@code /api/v1/accounts/{id}}, never the path as requested. */
    private static String routePattern(HttpServletRequest request) {
        Object pattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        return pattern == null ? "(no route)" : pattern.toString();
    }

    /**
     * True when the caller closed the connection before the answer was written. Nothing is broken:
     * on 2026-12-24 it was the only "unhandled exception" in ten days of production logs.
     *
     * <p>Matched on the two types the server itself raises for that, not on the words "broken pipe",
     * which a failed call from here to Razorpay or R2 can say too.
     */
    private static boolean callerHungUp(Throwable failure) {
        Throwable t = failure;
        for (int depth = 0; t != null && depth < MAX_CHAIN; depth++, t = t.getCause()) {
            if (t instanceof AsyncRequestNotUsableException || t instanceof ClientAbortException) return true;
        }
        return false;
    }

    /** Class names, as Sentry spells them, of every missing-class or missing-method failure in the chain. */
    private static Set<String> linkageTypesIn(Throwable failure) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Set<String> types = new HashSet<>();
        for (Throwable t = failure; t != null && seen.add(t); t = t.getCause()) {
            if (t instanceof LinkageError || t instanceof ClassNotFoundException) types.add(t.getClass().getName());
        }
        return types;
    }
}
