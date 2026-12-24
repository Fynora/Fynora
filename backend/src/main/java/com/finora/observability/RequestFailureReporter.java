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

import java.time.Duration;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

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

    /** One fault failing every request, such as the database being down, is sent once in this long. */
    private static final long REPEAT_AFTER_NANOS = Duration.ofMinutes(10).toNanos();
    /** When each fault was last sent. Bounded: a key is a place in the code and a route, nothing a caller picks. */
    private static final Map<String, Long> LAST_SENT = new ConcurrentHashMap<>();

    /** What {@link #withoutCustomerData} needs and cannot read back from the event. */
    private record RequestFailure(String endpoint, Set<String> typesKeepingTheirMessage) {}

    /** Carries {@link #needsAPerson}'s own fixed text, the one message of ours that is sent. */
    static final class NeedsAPerson extends RuntimeException {
        private NeedsAPerson(String what, Throwable cause) {
            super(what, cause);
        }
    }

    private RequestFailureReporter() {}

    /**
     * Reports {@code failure} once. Never throws: this runs while a failure is being answered.
     * The same fault again within {@link #REPEAT_AFTER_NANOS} is not sent: an outage would otherwise
     * use up the Sentry allowance, and the next, different failure would reach nobody.
     *
     * @param errorCode the code the caller is answered with, for example {@code INTERNAL_ERROR}
     */
    public static void report(Throwable failure, HttpServletRequest request, String errorCode) {
        try {
            if (!Sentry.isEnabled() || callerHungUp(failure)) return;
            String endpoint = request.getMethod() + " " + routePattern(request);
            if (sentRecently(placeOf(failure) + " " + endpoint + " " + errorCode)) return;
            Hint hint = new Hint();
            hint.set(HINT_KEY, new RequestFailure(endpoint, linkageTypesIn(failure)));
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
     * Tells the owner about something that did not fail outright but that nothing will put right by
     * itself, such as a customer who paid and got no plan. Every call is its own problem in Sentry, so
     * a second customer hit by the same thing is not hidden behind the first. Never throws.
     *
     * @param what  fixed text, never customer data: it is sent as it stands
     * @param cause what went wrong, or null; its message is not sent
     */
    public static void needsAPerson(String what, Throwable cause) {
        try {
            NeedsAPerson problem = new NeedsAPerson(what, cause);
            Set<String> keep = linkageTypesIn(problem);
            keep.add(NeedsAPerson.class.getName());
            Hint hint = new Hint();
            hint.set(HINT_KEY, new RequestFailure("needs a person", keep));
            Sentry.withScope(scope -> {
                scope.setLevel(SentryLevel.ERROR);
                scope.setTag("outcome", "needs-a-person");
                scope.setFingerprint(List.of(UUID.randomUUID().toString()));
                String requestId = MDC.get(WorkerObservability.MDC_KEY);
                if (requestId != null) scope.setTag("correlationId", requestId);
                Sentry.captureException(problem, hint);
            });
        } catch (RuntimeException | LinkageError e) {
            log.warn("Could not report to Sentry: {}", what, e);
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
                if (!failure.typesKeepingTheirMessage().contains(exception.getModule() + "." + exception.getType())) {
                    exception.setValue(MESSAGE_WITHHELD);
                } else if (exception.getValue() != null) {
                    // The JVM quotes a missing method's name, and SentryScrubber blanks quoted text.
                    exception.setValue(exception.getValue().replace("'", ""));
                }
            }
        }
        return event;
    }

    /** True when {@code fault} was sent within {@link #REPEAT_AFTER_NANOS}; otherwise notes that it is being sent now. */
    private static boolean sentRecently(String fault) {
        long now = System.nanoTime();
        boolean[] recent = {false};
        LAST_SENT.compute(fault, (key, last) -> {
            recent[0] = last != null && now - last < REPEAT_AFTER_NANOS;
            return recent[0] ? last : Long.valueOf(now);
        });
        return recent[0];
    }

    /** The type and the line of code the failure started from. */
    private static String placeOf(Throwable failure) {
        Throwable root = failure;
        for (int depth = 0; root.getCause() != null && depth < MAX_CHAIN; depth++) root = root.getCause();
        StackTraceElement[] stack = root.getStackTrace();
        return root.getClass().getName() + (stack.length == 0 ? "" : " at " + stack[0]);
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
