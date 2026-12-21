package com.finora.testsupport;

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;
import java.util.function.Predicate;
import java.util.function.Supplier;

/**
 * Runs a batch sweep until its candidate set is empty, for integration tests that share one
 * database.
 *
 * <p>Bounded by progress, not by a pass count. A sweep's discovery query is table-wide (correct in
 * production), so a test's first drain also works through every candidate the classes before it
 * left behind, and how many that is depends on which classes ran first. Measured on 2026-12-21: a
 * full local verify left 10,004 counterparty-backfill candidates in front of
 * {@code CounterpartyBackfillSweepIT}, whose drain was capped at 20 passes of 500. Every pass typed
 * 500 rows with none skipped or failed, and the last 4 rows were never reached. A fixed cap cannot
 * be right for a backlog of unknown size.
 *
 * <p>So the drain fails the moment a pass leaves the candidate set no smaller, which still catches
 * a sweep that spins, and it ends because the count strictly decreases. It also checks rather than
 * trusts the sweep's own "drained": a sweep calls itself drained on a short page, and a row it read
 * but left unwritten would still be a candidate.
 */
public final class SweepDrain {

    /** Sweeps whose first drain in this JVM has already been reported. */
    private static final Set<String> REPORTED = ConcurrentHashMap.newKeySet();

    private SweepDrain() {
    }

    /**
     * @param what      names the sweep in a failure
     * @param pass      runs one pass and returns its result
     * @param drained   whether that result says the sweep has caught up
     * @param remaining counts the candidate set independently of the pass
     * @param stuck     describes what is left, for a failure: whose rows, and what they look like
     */
    public static <R> void untilEmpty(String what, Supplier<R> pass, Predicate<R> drained,
                                      LongSupplier remaining, Supplier<String> stuck) {
        long before = remaining.getAsLong();
        // One line per sweep per JVM: how big the backlog in front of the first drain was. In a full
        // run that is what other classes left behind, and it is the number a pass cap would have
        // had to outgrow.
        if (REPORTED.add(what)) {
            System.err.println("SweepDrain: first drain of " + what + " started with " + before + " candidate(s).");
        }
        for (int n = 0; ; n++) {
            R result = pass.get();
            long after = remaining.getAsLong();
            if (drained.test(result)) {
                if (after != 0) {
                    throw new AssertionError(what + " reported drained on pass " + n + " with " + after
                            + " candidate(s) left, " + result + ".\n" + stuck.get());
                }
                return;
            }
            if (after >= before) {
                throw new AssertionError(what + " made no progress on pass " + n + ": " + before
                        + " candidate(s) before, " + after + " after, " + result + ".\n" + stuck.get());
            }
            before = after;
        }
    }
}
