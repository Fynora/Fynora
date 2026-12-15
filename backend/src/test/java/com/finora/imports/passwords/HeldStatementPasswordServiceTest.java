package com.finora.imports.passwords;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.StatementPdfChecks;
import com.finora.reader.StatementReaderUnavailableException;
import com.finora.service.HeldStatementService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Which tries count against the 5-in-15-minutes budget: only a password that does not open the
 * file. Redis is stubbed to fail, so the real limiter counts in process -- its own fallback.
 * Synthetic passwords only.
 */
class HeldStatementPasswordServiceTest {

    private static final String RIGHT = "SYNTH-RIGHT-1";
    private static final byte[] FILE = {1, 2, 3};

    private HeldStatementService holds;
    private StatementPdfChecks pdf;
    private HeldStatementPasswordService service;
    private final UUID user = UUID.randomUUID();
    private final UUID job = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        holds = mock(HeldStatementService.class);
        pdf = mock(StatementPdfChecks.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class, invocation -> {
            throw new QueryTimeoutException("no redis in this test");
        });
        service = new HeldStatementPasswordService(holds, pdf, redis, 5, 900);
        when(holds.passwordTargetFor(user, job)).thenReturn(new HeldStatementService.PasswordTarget("HLD-T-1", FILE));
        when(pdf.opensWith(eq(FILE), anyString())).thenAnswer(inv -> RIGHT.equals(inv.getArgument(1)));
        when(holds.keepCustomerPassword(eq(user), eq("HLD-T-1"), anyString()))
                .thenReturn(HeldStatementService.PasswordOutcome.ADDED);
    }

    private ErrorCode codeOf(String password) {
        Throwable thrown = catchThrowable(() -> service.add(user, job, password));
        return thrown instanceof ApiException api ? api.getCode() : null;
    }

    @Test
    void fivePasswordsThatDoNotOpenItBlockTheSixth_evenTheRightOne() {
        for (int i = 0; i < 5; i++) assertThat(codeOf("SYNTH-WRONG-" + i)).isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_INVALID);

        assertThat(codeOf(RIGHT)).isEqualTo(ErrorCode.IMPORT_HELD_PASSWORD_BLOCKED);
        verify(holds, never()).keepCustomerPassword(any(), any(), any());
    }

    @Test
    void aWorkingPasswordIsNeverCounted() {
        for (int i = 0; i < 10; i++) {
            assertThat(service.add(user, job, RIGHT)).isEqualTo(HeldStatementService.PasswordOutcome.ADDED);
        }
    }

    @Test
    void aStorageFailureIsNotCountedAsAGuess() {
        when(holds.passwordTargetFor(user, job)).thenThrow(new IllegalStateException("storage down"));
        for (int i = 0; i < 7; i++) {
            assertThatThrownBy(() -> service.add(user, job, RIGHT)).isInstanceOf(IllegalStateException.class);
        }
    }

    @Test
    void theReaderBeingDownIsBusy_andNotCounted() {
        when(pdf.opensWith(eq(FILE), anyString())).thenThrow(new StatementReaderUnavailableException("down"));
        for (int i = 0; i < 7; i++) assertThat(codeOf(RIGHT)).isEqualTo(ErrorCode.IMPORT_SYSTEM_BUSY);
    }

    @Test
    void aStatementNotWaitingOrAJobNotTheirsIsNotCounted() {
        when(holds.passwordTargetFor(user, job)).thenThrow(new ApiException(HttpStatus.CONFLICT, "not waiting"));
        for (int i = 0; i < 7; i++) {
            assertThat(((ApiException) catchThrowable(() -> service.add(user, job, RIGHT))).getStatus())
                    .isEqualTo(HttpStatus.CONFLICT);
        }
    }

    @Test
    void anEmptyOrOverlongPasswordNeverReachesTheReader() {
        assertThat(codeOf("")).isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_REQUIRED);
        assertThat(codeOf(null)).isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_REQUIRED);
        assertThat(codeOf("x".repeat(HeldStatementPasswordService.MAX_LENGTH + 1)))
                .isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_INVALID);
        verify(pdf, never()).opensWith(any(), anyString());
    }
}
