package com.finora.imports;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ParseDeadlineTest {

    private static void assertTimedOut(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,
                e -> assertThat(e.getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT));
    }

    @Test
    void outsideAScopeNothingIsChecked() {
        ParseDeadline.check();
        ParseDeadline.enterPersistence();
    }

    @Test
    void withinItsBudgetAParseRunsAndMayWrite() throws Exception {
        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofMinutes(1));
        String result = ParseDeadline.run(scope, () -> {
            ParseDeadline.check();
            ParseDeadline.enterPersistence();
            ParseDeadline.check();
            return "staged";
        });
        assertThat(result).isEqualTo("staged");
        assertThat(scope.state()).isEqualTo(ParseDeadline.State.PERSISTING);
        assertThat(scope.abandon()).as("too late to abandon a parse that is writing").isFalse();
    }

    @Test
    void pastItsDeadlineAParseIsStoppedAtTheNextCheckAndAtTheGate() throws Exception {
        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofMillis(1));
        Thread.sleep(20);
        ParseDeadline.run(scope, () -> {
            assertTimedOut(ParseDeadline::check);
            assertTimedOut(ParseDeadline::enterPersistence);
            return null;
        });
        assertThat(scope.state()).isEqualTo(ParseDeadline.State.ABANDONED);
    }

    @Test
    void anAbandonedParseIsStoppedEvenBeforeItsDeadline() throws Exception {
        ParseDeadline.Scope scope = ParseDeadline.startingNow(Duration.ofMinutes(1));
        assertThat(scope.abandon()).isTrue();
        assertThat(scope.abandon()).as("abandoning twice is still abandoned").isTrue();
        ParseDeadline.run(scope, () -> {
            assertTimedOut(ParseDeadline::check);
            assertTimedOut(ParseDeadline::enterPersistence);
            return null;
        });
    }

    @Test
    void theDeadlineIsClearedAfterTheRunWhateverHappens() {
        ParseDeadline.Scope expired = ParseDeadline.startingNow(Duration.ofNanos(1));
        assertThatThrownBy(() -> ParseDeadline.run(expired, () -> {
            throw new IllegalStateException("parse failed");
        })).hasMessage("parse failed");
        // A pooled thread must not carry one job's expired deadline into the next job.
        ParseDeadline.check();
        ParseDeadline.enterPersistence();
    }

    @Test
    void aNestedRunRestoresTheOuterDeadline() throws Exception {
        ParseDeadline.Scope outer = ParseDeadline.startingNow(Duration.ofNanos(1));
        ParseDeadline.Scope inner = ParseDeadline.startingNow(Duration.ofMinutes(1));
        Thread.sleep(5);
        ParseDeadline.run(outer, () -> {
            ParseDeadline.run(inner, () -> {
                ParseDeadline.check();
                return null;
            });
            assertTimedOut(ParseDeadline::check);
            return null;
        });
    }

    @Test
    void aBudgetMustBePositive() {
        assertThatThrownBy(() -> ParseDeadline.startingNow(Duration.ZERO)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ParseDeadline.startingNow(Duration.ofSeconds(-1))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ParseDeadline.startingNow(null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void theRefusalNamesTheBudgetAndCarriesTheTimeoutCode() {
        ApiException e = ParseDeadline.timedOut(Duration.ofSeconds(600));
        assertThat(e.getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT);
        assertThat(e.getMessage()).contains("600 seconds");
        assertThat(ErrorCode.IMPORT_PARSE_TIMED_OUT.retryPolicy()).isEqualTo(ErrorCode.RetryPolicy.FAIL_FAST);
    }
}
