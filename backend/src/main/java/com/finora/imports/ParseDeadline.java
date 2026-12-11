package com.finora.imports;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;

import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicReference;

/**
 * A wall-clock limit on reading one statement, checked by the parser itself (FYN-04).
 *
 * <h2>Why the parser has to check it</h2>
 *
 * <p>A thread cannot be stopped from outside in Java, and PDFBox does not stop when its thread is
 * interrupted: measured 2026-12-11 on a synthetic 200-page statement, an extraction interrupted
 * 300 ms in ran to the end and returned every text run. So a timer around the parse can give up
 * <b>waiting</b>, but the parse goes on, holding its thread and its memory. The only way to make a
 * long parse actually stop is for the parse to look at the clock, which is what {@link #check()} is
 * for: the PDF reader calls it before every page, and the OCR loop before every page it renders.
 *
 * <h2>Scope</h2>
 *
 * <p>A deadline belongs to the thread that runs {@link #run}. Code that is not inside one (every
 * synchronous endpoint, every test that calls the parser directly) sees no deadline, and
 * {@link #check()} and {@link #enterPersistence()} do nothing there.
 *
 * <h2>Nothing is written after the deadline</h2>
 *
 * <p>The one caller today ({@code ImportJobWorker}) also stops waiting after the deadline plus a
 * grace period and fails the job, in case a single page holds PDFBox for longer than that and no
 * check is reached. A parse that is still running at that point must not go on to create a staging
 * session for a job that has already been failed. {@link #enterPersistence()} is the gate: the
 * staging code calls it once, after parsing and before its first write. It and {@link #abandon}
 * race on one state change, so exactly one of them wins: either the parse is allowed to write and
 * the waiter waits for it to finish, or the waiter gives up and the parse throws at the gate.
 */
public final class ParseDeadline {

    private static final ThreadLocal<Scope> CURRENT = new ThreadLocal<>();

    private ParseDeadline() {}

    /** Where one scoped parse is. Moves forward only, and only once out of {@link #PARSING}. */
    public enum State { PARSING, PERSISTING, ABANDONED }

    /**
     * One parse's deadline, shared between the thread that parses and the thread that waits for
     * it. Created by the waiter, so it can call {@link #abandon} without reaching into a
     * thread-local it cannot see.
     */
    public static final class Scope {
        private final long deadlineNanos;
        private final Duration budget;
        private final AtomicReference<State> state = new AtomicReference<>(State.PARSING);

        private Scope(long deadlineNanos, Duration budget) {
            this.deadlineNanos = deadlineNanos;
            this.budget = budget;
        }

        public State state() {
            return state.get();
        }

        boolean expired() {
            return System.nanoTime() - deadlineNanos >= 0;
        }

        /**
         * Called by the waiter when it stops waiting. Returns {@code true} if the parse had not yet
         * started writing, so the waiter may fail the job knowing nothing will be written; returns
         * {@code false} if the parse is already writing, so the waiter must wait for it to finish
         * rather than fail a job whose session is being created.
         */
        public boolean abandon() {
            return state.compareAndSet(State.PARSING, State.ABANDONED)
                    || state.get() == State.ABANDONED;
        }

        private void check() {
            State now = state.get();
            if (now == State.PERSISTING) return;
            if (now == State.ABANDONED || expired()) throw timedOut(budget);
        }

        private void enterPersistence() {
            if (expired()) {
                // Losing the race to the waiter is the expected outcome here, not an error.
                state.compareAndSet(State.PARSING, State.ABANDONED);
                throw timedOut(budget);
            }
            if (!state.compareAndSet(State.PARSING, State.PERSISTING)
                    && state.get() != State.PERSISTING) {
                throw timedOut(budget);
            }
        }
    }

    /** A deadline {@code budget} from now. Call before handing the work to another thread, so the
     *  clock starts when the waiter starts waiting. */
    public static Scope startingNow(Duration budget) {
        if (budget == null || budget.isNegative() || budget.isZero()) {
            throw new IllegalArgumentException("A parse deadline needs a positive budget, got " + budget);
        }
        return new Scope(System.nanoTime() + budget.toNanos(), budget);
    }

    /** Runs {@code work} on this thread with {@code scope} as its deadline, and clears it after,
     *  whatever happens, so a pooled thread never carries one parse's deadline into the next. */
    public static <T> T run(Scope scope, Callable<T> work) throws Exception {
        Scope previous = CURRENT.get();
        CURRENT.set(scope);
        try {
            return work.call();
        } finally {
            if (previous == null) CURRENT.remove();
            else CURRENT.set(previous);
        }
    }

    /**
     * Throws {@link ErrorCode#IMPORT_PARSE_TIMED_OUT} if this thread's parse has passed its
     * deadline or been abandoned. Cheap enough for once per page: one thread-local read and one
     * clock read. Does nothing outside a scope, and nothing once the parse has started writing.
     */
    public static void check() {
        Scope scope = CURRENT.get();
        if (scope != null) scope.check();
    }

    /**
     * The gate between parsing and the first write. Throws {@link ErrorCode#IMPORT_PARSE_TIMED_OUT}
     * if the deadline has passed or the waiter has given up; otherwise records that writing has
     * begun, after which the waiter will wait for it. Does nothing outside a scope.
     */
    public static void enterPersistence() {
        Scope scope = CURRENT.get();
        if (scope != null) scope.enterPersistence();
    }

    public static ApiException timedOut(Duration budget) {
        return new ApiException(ErrorCode.IMPORT_PARSE_TIMED_OUT,
                "Reading this statement took longer than " + budget.toSeconds() + " seconds and was stopped.");
    }
}
