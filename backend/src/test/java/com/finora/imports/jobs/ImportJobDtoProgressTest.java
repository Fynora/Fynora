package com.finora.imports.jobs;

import com.finora.entity.ImportJob;
import com.finora.exception.ErrorCode;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * What the user's own progress endpoint may say about why a job failed.
 *
 * <p>{@code last_error} is {@code ExceptionClass: message} -- written for engineers, and for an
 * infrastructure failure it can name an object key, a storage endpoint or a hash. It used to be
 * returned to the owner verbatim once the job FAILED. No app displays it, but an API is not
 * "whatever the apps happen to render": a person with the token can read it.
 */
class ImportJobDtoProgressTest {

    private ImportJob failedJob(String rawError, String failureCode) {
        ImportJob job = new ImportJob(UUID.randomUUID(), "statement.pdf", "hash", "objects/key", "PDF");
        job.markClaimed("worker", Instant.now());
        job.recordFailure(rawError, failureCode, ErrorCode.RetryPolicy.FAIL_FAST, Instant.now());
        return job;
    }

    @Test
    void anInfrastructureFailureNeverLeaksItsRawErrorToTheUser() {
        ImportJob job = failedJob(
                "StatementStorageException: R2 unavailable at https://acct.r2.cloudflarestorage.com/finora-statements/objects/9f2c",
                "StatementStorageException");

        assertThat(ImportJobDto.Progress.of(job).error())
                .isEqualTo(ImportJobDto.FAILED_WITHOUT_CURATED_REASON)
                .doesNotContain("r2").doesNotContain("objects/");
    }

    @Test
    void anUnclassifiedFailureNeverLeaksItsRawError() {
        ImportJob job = failedJob("NullPointerException: Cannot invoke \"String.length()\" because \"s\" is null", "NullPointerException");

        assertThat(ImportJobDto.Progress.of(job).error())
                .isEqualTo(ImportJobDto.FAILED_WITHOUT_CURATED_REASON)
                .doesNotContain("NullPointerException");
    }

    /** A curated code has curated wording; that, not the engineer's string, is what the user may read. */
    @Test
    void aCuratedFailureCarriesItsCuratedMessageNotTheRawOne() {
        ImportJob job = failedJob(
                "ApiException: This PDF could not be read -- Missing root object specification in trailer. (offset 48211)",
                "IMPORT_CORRUPT_PDF");

        String error = ImportJobDto.Progress.of(job).error();

        assertThat(error).isEqualTo(ErrorCode.IMPORT_CORRUPT_PDF.defaultMessage());
        assertThat(error).doesNotContain("offset").doesNotContain("trailer");
    }

    @Test
    void aJobThatHasNotFailedCarriesNoError() {
        ImportJob job = new ImportJob(UUID.randomUUID(), "statement.pdf", "hash", "objects/key", "PDF");

        assertThat(ImportJobDto.Progress.of(job).error()).isNull();
    }

    /** Gate 1 spec §4: the server's clock decides when the apology replaces the 48-hour copy. */
    @Test
    void aHoldPastTheFortyEightHourPromiseIsReportedOverdue() {
        ImportJob job = new ImportJob(UUID.randomUUID(), "statement.pdf", "hash", "objects/key", "PDF");
        job.holdForReview("IMPORT_NO_HEADER_DETECTED", Instant.now().minus(java.time.Duration.ofHours(49)));

        assertThat(ImportJobDto.Progress.of(job).holdOverdue()).isTrue();
    }

    @Test
    void aHoldWithinThePromiseIsNotOverdue() {
        ImportJob job = new ImportJob(UUID.randomUUID(), "statement.pdf", "hash", "objects/key", "PDF");
        job.holdForTrustReview(UUID.randomUUID(), UUID.randomUUID(), Instant.now().minus(java.time.Duration.ofHours(1)));

        assertThat(ImportJobDto.Progress.of(job).holdOverdue()).isFalse();
    }

    @Test
    void aFailedJobIsNeverOverdueHoweverOld() {
        ImportJob job = failedJob("ApiException: x", "IMPORT_CORRUPT_PDF");

        assertThat(ImportJobDto.Progress.of(job).holdOverdue()).isFalse();
    }

    // --- when a held statement will be done (design 2026-12-27, section 8.3) ---

    private static final Instant HELD_AT = Instant.parse("2026-12-20T10:00:00Z");
    private static final Instant DUE = HELD_AT.plus(java.time.Duration.ofHours(48));

    private static ImportJob heldForTrust() {
        ImportJob job = new ImportJob(UUID.randomUUID(), "statement.pdf", "hash", "objects/key", "PDF");
        job.markClaimed("worker", HELD_AT.minusSeconds(5));
        job.holdForTrustReview(UUID.randomUUID(), null, HELD_AT);
        return job;
    }

    private static ImportJobDto.LockedHold locked(Instant reviewDueAt) {
        return new ImportJobDto.LockedHold(reviewDueAt == null, true, null, reviewDueAt);
    }

    @Test
    void aHeldStatementIsDueFortyEightHoursAfterTheHoldBegan() {
        assertThat(ImportJobDto.Progress.of(heldForTrust()).holdDueAt()).isEqualTo(DUE);
    }

    @Test
    void aLockedHoldIsDueWhenItsReviewIs() {
        Instant later = DUE.plusSeconds(3600);

        assertThat(ImportJobDto.Progress.of(heldForTrust(), null, locked(later)).holdDueAt()).isEqualTo(later);
    }

    @Test
    void aLockedHoldStillWaitingForItsPasswordHasNoTimeAndIsNotOverdue() {
        ImportJobDto.Progress progress = ImportJobDto.Progress.of(heldForTrust(), null, locked(null));

        assertThat(progress.holdDueAt()).isNull();
        assertThat(progress.holdOverdue()).isFalse();
    }

    @Test
    void aStatementNotHeldHasNoTime() {
        ImportJob job = new ImportJob(UUID.randomUUID(), "statement.pdf", "hash", "objects/key", "PDF");

        assertThat(ImportJobDto.Progress.of(job).holdDueAt()).isNull();
        // A review that was rejected can still carry the locked hold; nothing is due any more.
        assertThat(ImportJobDto.Progress.of(failedJob("x", "IMPORT_TRUST_REVIEW_REJECTED"), null, locked(DUE)).holdDueAt())
                .isNull();
    }

    @Test
    void overdueStartsJustAfterTheDueTimeForBothKindsOfHold() {
        for (ImportJobDto.LockedHold hold : new ImportJobDto.LockedHold[] {null, locked(DUE)}) {
            assertThat(ImportJobDto.Progress.of(heldForTrust(), null, hold, DUE).holdOverdue()).isFalse();
            assertThat(ImportJobDto.Progress.of(heldForTrust(), null, hold, DUE.plusMillis(1)).holdOverdue()).isTrue();
        }
    }
}
