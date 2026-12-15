package com.finora.imports;

import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import java.sql.SQLException;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link ImportSessionService#isLiveContentClash} recognises only a save refused by the
 * one-live-session-per-file index (V79). Every other refusal must keep failing the upload as
 * before, so a stage never answers with someone else's -- or no -- statement by mistake.
 */
class ImportSessionLiveContentClashTest {

    private static final String UNIQUE_VIOLATION = "23505";

    private static SQLException uniqueViolationOn(String index) {
        return new SQLException("ERROR: duplicate key value violates unique constraint \"" + index + "\"",
                UNIQUE_VIOLATION);
    }

    private static DataIntegrityViolationException refusedBy(ConstraintViolationException cause) {
        return new DataIntegrityViolationException("could not execute batch", cause);
    }

    @Test
    void theLiveContentIndex_namedByHibernate_isAClash() {
        var refused = refusedBy(new ConstraintViolationException("could not execute batch",
                uniqueViolationOn("idx_import_sessions_live_content"), "idx_import_sessions_live_content"));

        assertThat(ImportSessionService.isLiveContentClash(refused)).isTrue();
    }

    @Test
    void theLiveContentIndex_namedOnlyByTheDriver_isAClash() {
        var refused = new DataIntegrityViolationException("could not execute batch",
                uniqueViolationOn("idx_import_sessions_live_content"));

        assertThat(ImportSessionService.isLiveContentClash(refused)).isTrue();
    }

    @Test
    void anotherUniqueIndex_isNotAClash() {
        var refused = refusedBy(new ConstraintViolationException("could not execute batch",
                uniqueViolationOn("idx_some_other_index"), "idx_some_other_index"));

        assertThat(ImportSessionService.isLiveContentClash(refused)).isFalse();
    }

    @Test
    void aNameThatOnlyStartsLikeTheIndex_isNotAClash() {
        var refused = new DataIntegrityViolationException("could not execute batch",
                uniqueViolationOn("idx_import_sessions_live_content_v2"));

        assertThat(ImportSessionService.isLiveContentClash(refused)).isFalse();
    }

    @Test
    void aValueTheColumnCannotHold_isNotAClash() {
        // SQLSTATE 22001: text too long for its column. Names no index at all.
        var refused = new DataIntegrityViolationException("could not execute batch",
                new SQLException("ERROR: value too long for type character varying(255)", "22001"));

        assertThat(ImportSessionService.isLiveContentClash(refused)).isFalse();
    }

    @Test
    void aMessageNamingTheIndexWithoutAUniqueViolation_isNotAClash() {
        var refused = new DataIntegrityViolationException("could not execute batch",
                new SQLException("ERROR: something about \"idx_import_sessions_live_content\"", "23503"));

        assertThat(ImportSessionService.isLiveContentClash(refused)).isFalse();
    }

    @Test
    void noCauseAtAll_isNotAClash() {
        assertThat(ImportSessionService.isLiveContentClash(new DataIntegrityViolationException("refused"))).isFalse();
        assertThat(ImportSessionService.isLiveContentClash(null)).isFalse();
    }
}
