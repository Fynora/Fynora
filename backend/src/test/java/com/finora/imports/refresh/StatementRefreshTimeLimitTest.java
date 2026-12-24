package com.finora.imports.refresh;

import com.finora.dto.StatementRefreshDtos.RefreshAllResult;
import com.finora.dto.StatementRefreshOutcome;
import com.finora.entity.StatementRefreshRun;
import com.finora.imports.naming.StatementNames;
import com.finora.imports.passwords.StatementPasswordService;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.StatementRefreshPreviewRepository;
import com.finora.repository.StatementRefreshPreviewRepository.PendingStatement;
import com.finora.repository.StatementRefreshRunRepository;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * "Update all" answers before the phone app stops waiting (30 seconds). It used to work through ten
 * statements whatever they took, so the app reported a failure for an update that then finished.
 */
class StatementRefreshTimeLimitTest {

    private final UUID userId = UUID.randomUUID();
    private final List<PendingStatement> pending = new ArrayList<>();
    private long now = 0;

    /** {@code count} statements to update, each taking {@code each} to re-read. */
    private StatementRefreshUserService service(int count, Duration each) {
        StatementRefreshPreviewRepository previews = mock(StatementRefreshPreviewRepository.class);
        StatementRefreshRunRepository runs = mock(StatementRefreshRunRepository.class);
        StatementRefreshService refresh = mock(StatementRefreshService.class);
        for (int i = 0; i < count; i++) {
            PendingStatement p = mock(PendingStatement.class);
            when(p.getStatementImportId()).thenReturn(UUID.randomUUID());
            when(p.getStatus()).thenReturn("CHANGES");
            when(p.getComputedAt()).thenReturn(Instant.now());
            pending.add(p);
        }
        when(previews.pendingForUser(userId)).thenAnswer(call -> List.copyOf(pending));
        when(runs.findFirstByStatementImportIdOrderByCreatedAtDesc(any())).thenReturn(Optional.empty());
        when(refresh.enabled()).thenReturn(true);
        when(refresh.refresh(eq(userId), any(), isNull())).thenAnswer(call -> {
            now += each.toNanos();
            UUID id = call.getArgument(1);
            pending.removeIf(p -> p.getStatementImportId().equals(id));
            return new StatementRefreshOutcome(id, StatementRefreshRun.Status.NO_CHANGES, 0, 0, 0, 0, null, null, null);
        });
        StatementRefreshUserService users = new StatementRefreshUserService(previews, runs,
                mock(StatementImportRepository.class), mock(AccountRepository.class), refresh,
                mock(StatementPasswordService.class), mock(StatementNames.class));
        users.nanoTime = () -> now;
        return users;
    }

    @Test
    void slowStatementsAreLeftForTheNextCall() {
        StatementRefreshUserService users = service(5, Duration.ofSeconds(4));

        RefreshAllResult first = users.refreshAll(userId);
        assertThat(first.results()).hasSize(3);
        assertThat(first.remaining()).isEqualTo(2);

        RefreshAllResult second = users.refreshAll(userId);
        assertThat(second.results()).hasSize(2);
        assertThat(second.remaining()).isZero();
    }

    /** Exactly at the limit counts as over it, and one statement always goes through: a call that did
     *  nothing would make the app stop asking. */
    @Test
    void oneStatementSlowerThanTheLimitStillMakesProgress() {
        StatementRefreshUserService users = service(2, StatementRefreshUserService.MAX_TIME_PER_CALL);

        RefreshAllResult result = users.refreshAll(userId);

        assertThat(result.results()).hasSize(1);
        assertThat(result.remaining()).isEqualTo(1);
    }

    @Test
    void quickStatementsStillGoTenAtATime() {
        RefreshAllResult result = service(12, Duration.ofMillis(200)).refreshAll(userId);

        assertThat(result.results()).hasSize(10);
        assertThat(result.remaining()).isEqualTo(2);
    }
}
