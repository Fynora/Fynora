package com.finora.imports;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.dto.ImportDto.DuplicateMatch;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ReviewAnswersDto.NewAccountAnswers;
import com.finora.dto.ReviewAnswersDto.ReviewAnswers;
import com.finora.dto.ReviewAnswersDto.RowAnswer;
import com.finora.dto.ReviewAnswersDto.SectionAnswers;
import com.finora.entity.ImportSession;
import com.finora.exception.ApiException;
import com.finora.repository.ImportSessionRepository;
import com.finora.security.crypto.RowEncryptor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** What {@link ImportAnswersService} refuses to store: anything that does not fit the statement. */
class ImportAnswersServiceTest {

    private final UUID userId = UUID.randomUUID();
    private final UUID sessionId = UUID.randomUUID();
    private final ImportSessionService sessions = mock(ImportSessionService.class);
    private final ImportSessionRepository repository = mock(ImportSessionRepository.class);
    private final RowEncryptor encryptor = mock(RowEncryptor.class);
    private final ImportSession session = mock(ImportSession.class);
    private final ImportAnswersService service = new ImportAnswersService(sessions, repository, encryptor,
            mock(ImportService.class), new ObjectMapper().findAndRegisterModules());

    /** Row 0 is an ordinary payment, row 1 a possible duplicate. */
    @BeforeEach
    void aStatementOfTwoRows() {
        rows(List.of(row(false), row(true)));
        when(sessions.getOwnedSession(userId, sessionId)).thenReturn(session);
        when(sessions.sessionsBlockedByTrustReview(any())).thenReturn(Set.of());
        when(encryptor.encrypt(any(), anyString(), anyString())).thenReturn("r1:1:x");
        when(repository.saveAnswers(any(), any(), anyString(), anyInt())).thenReturn(1);
    }

    private void rows(List<StagedRow> rows) {
        when(session.getSessionKind()).thenReturn(ImportSession.KIND_SINGLE_ACCOUNT);
        when(sessions.readStagedRows(session)).thenReturn(rows);
    }

    private static StagedRow row(boolean duplicate) {
        LocalDate day = LocalDate.of(2026, 11, 14);
        DuplicateMatch match = !duplicate ? null : new DuplicateMatch(UUID.randomUUID(), UUID.randomUUID(), day,
                "ZORBIC TEAHOUSE", new BigDecimal("100.00"), "EXPENSE", null, 1, "EXACT", "Same date and amount");
        return new StagedRow(day, "ZORBIC TEAHOUSE", new BigDecimal("100.00"), "EXPENSE", "Other", "default",
                null, duplicate, null, null, match);
    }

    private static SectionAnswers section(RowAnswer... rows) {
        return new SectionAnswers(Arrays.asList(rows), "new", null, null, null, null, false);
    }

    private static ReviewAnswers answers(SectionAnswers... sections) {
        return new ReviewAnswers(0, false, false, Arrays.asList(sections));
    }

    static Stream<ReviewAnswers> doNotFitTheStatement() {
        String tooLong = "x".repeat(201);
        return Stream.of(
                new ReviewAnswers(0, false, false, null),
                answers(),
                answers(section(), section()),
                answers((SectionAnswers) null),
                answers(section((RowAnswer) null)),
                answers(section(new RowAnswer(-1, true, null, null))),
                answers(section(new RowAnswer(2, true, null, null))),
                answers(section(new RowAnswer(0, true, null, null), new RowAnswer(0, false, null, null))),
                answers(section(new RowAnswer(1, true, "maybe", null))),
                answers(section(new RowAnswer(0, true, "import", null))),
                answers(section(new RowAnswer(0, null, null, tooLong))),
                answers(new SectionAnswers(List.of(), "other", null, null, null, null, false)),
                answers(new SectionAnswers(List.of(), null, null, null, null, null, false)),
                answers(new SectionAnswers(List.of(), "new", null, null, null, tooLong, false)),
                answers(new SectionAnswers(List.of(), "new", null, null,
                        new NewAccountAnswers("ok", "SAVINGS", tooLong, null, null, null, false), null, false)));
    }

    @ParameterizedTest
    @MethodSource("doNotFitTheStatement")
    void answersThatDoNotFitTheStatementAreRefused(ReviewAnswers wrong) {
        assertThatThrownBy(() -> service.save(userId, sessionId, wrong))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        verify(repository, never()).saveAnswers(any(), any(), anyString(), anyInt());
    }

    @Test
    void theEdgesOfWhatFitsAreKept() {
        ReviewAnswers fits = answers(section(
                new RowAnswer(0, false, null, "x".repeat(200)), new RowAnswer(1, null, "skip", null)));

        assertThat(service.save(userId, sessionId, fits)).isEqualTo(1);
    }

    @Test
    void answersOverTheSizeLimitAreRefused() {
        rows(Collections.nCopies(10_000, row(false)));
        RowAnswer[] all = IntStream.range(0, 10_000)
                .mapToObj(i -> new RowAnswer(i, false, null, "x".repeat(200))).toArray(RowAnswer[]::new);

        assertThatThrownBy(() -> service.save(userId, sessionId, answers(section(all))))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        verify(repository, never()).saveAnswers(any(), any(), anyString(), anyInt());
    }

    @Test
    void theNewRevisionIsOneMoreThanTheOneSent() {
        assertThat(service.save(userId, sessionId, new ReviewAnswers(7, false, false, List.of(section())))).isEqualTo(8);
        verify(repository).saveAnswers(eq(sessionId), eq(userId), eq("r1:1:x"), eq(7));
    }
}
