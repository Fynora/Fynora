package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.StatementImportDto.Summary;
import com.finora.dto.StatementRefreshOutcome;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.StatementRefreshRun;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.ImportService;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * "Import again" on one account of a PDF that holds two keeps reading that account.
 *
 * <p>The copy used to be saved without its section number, and a missing number reads as section 0.
 * So "Import again" on the copy offered the file's FIRST account's transactions to this account,
 * and Statement History could not tell that the copy was the same file.
 */
class ReimportKeepsSectionIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private StatementImportService statementImportService;
    @Autowired private com.finora.imports.refresh.StatementRefreshService statementRefreshService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private UserRepository userRepository;

    private byte[] file;
    private UUID userId;
    private UUID first;
    private UUID second;

    @BeforeEach
    void twoAccountsFromOneFile() throws Exception {
        file = PdfFixtureBuilder.buildTwoSavingsAccountsSample();
        User user = new User();
        user.setEmail("reimport-section-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Reimport Section User");
        user.setPhoneVerified(true);
        userId = userRepository.save(user).getId();
        first = importSection(0, account("First"));
        second = importSection(1, account("Second"));
        assertThat(descriptions(section(0))).as("the two accounts hold different payments")
                .isNotEmpty().doesNotContainAnyElementsOf(descriptions(section(1)));
    }

    @Test
    void aCopyOfTheSecondAccountStillReadsTheSecondAccount() throws Exception {
        UUID copy = importAgain(second);

        assertThat(statement(copy).getSourceSectionIndex()).isEqualTo(1);
        assertThat(descriptions(statementImportService.reimport(userId, copy, null).staging()))
                .isEqualTo(descriptions(section(1)));
        assertThat(sameFileAs(copy)).isEqualTo(second);
        assertThat(sameFileAs(first)).isNull();
    }

    @Test
    void aCopySavedBeforeTheFixReadsItsAccountFromTheOriginal() throws Exception {
        UUID copy = importAgain(second);
        forgetSection(copy);

        assertThat(descriptions(statementImportService.reimport(userId, copy, null).staging()))
                .isEqualTo(descriptions(section(1)));
        assertThat(sameFileAs(copy)).isEqualTo(second);
        assertThat(statement(importAgain(copy)).getSourceSectionIndex()).isEqualTo(1);
    }

    @Test
    void anOldCopyIsStillReadRightAfterItReplacedTheOriginal() throws Exception {
        UUID copy = importAgain(second);
        forgetSection(copy);
        statementImportService.supersede(userId, second, copy);

        assertThat(descriptions(statementImportService.reimport(userId, copy, null).staging()))
                .isEqualTo(descriptions(section(1)));
    }

    @Test
    void anOldCopyWhoseAccountCannotBeToldIsRefusedNotGuessed() throws Exception {
        UUID copy = importAgain(second);
        forgetSection(copy);
        statementImportService.delete(userId, second, userId);

        Throwable refused = catchThrowable(() -> statementImportService.reimport(userId, copy, null));

        assertThat(refused).isInstanceOf(ApiException.class);
        assertThat(((ApiException) refused).getStatus()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(refused.getMessage()).contains("re-upload the file");
    }

    /** Before the fix this compared the copy with the first account's payments. */
    @Test
    void updatingAnOldCopyReadsItsOwnAccountToo() throws Exception {
        UUID copy = importAgain(second);
        forgetSection(copy);

        // Off by default in tests; the bean is shared, so the switch goes back as it was.
        Object enabled = ReflectionTestUtils.getField(statementRefreshService, "enabled");
        ReflectionTestUtils.setField(statementRefreshService, "enabled", true);
        StatementRefreshOutcome outcome;
        try {
            outcome = statementRefreshService.refresh(userId, copy, null);
        } finally {
            ReflectionTestUtils.setField(statementRefreshService, "enabled", enabled);
        }

        assertThat(outcome.status()).isIn(StatementRefreshRun.Status.NO_CHANGES, StatementRefreshRun.Status.APPLIED);
        assertThat(outcome).extracting("rowsAdded", "rowsRemoved").containsExactly(0, 0);
    }

    private UUID importSection(int index, UUID accountId) throws Exception {
        return importService.confirm(userId, "two-accounts.pdf", file, request(section(index), accountId), index)
                .statementImportId();
    }

    private UUID importAgain(UUID statementId) throws Exception {
        StagingResponse staged = statementImportService.reimport(userId, statementId, null).staging();
        return statementImportService.confirmReimport(userId, statementId, request(staged, null)).statementImportId();
    }

    private StagingResponse section(int index) throws Exception {
        return importService.parseAndStageAnyFormat(userId, "PDF", "two-accounts.pdf", file, index);
    }

    private static ConfirmRequest request(StagingResponse staged, UUID accountId) {
        return new ConfirmRequest(null, staged.rows().stream().map(ReimportKeepsSectionIT::confirmed).toList(),
                accountId, null, null, null, null,
                java.time.LocalDate.of(2026, 7, 1), java.time.LocalDate.of(2026, 7, 31), null, null);
    }

    private static ConfirmedRow confirmed(StagedRow r) {
        return new ConfirmedRow(r.date(), r.description(), r.amount(), r.type(), r.suggestedCategory(), true,
                r.categorySource(), r.ruleId(), r.likelyDuplicate(), r.referenceNumber(), r.balanceAfter(),
                true, r.categoryConfidence(), r.rowPosition());
    }

    private static List<String> descriptions(StagingResponse staged) {
        return staged.rows().stream().map(StagedRow::description).toList();
    }

    private StatementImport statement(UUID id) {
        return statementImportRepository.findById(id).orElseThrow();
    }

    private void forgetSection(UUID id) {
        StatementImport s = statement(id);
        s.setSourceSectionIndex(null);
        statementImportRepository.save(s);
    }

    private UUID sameFileAs(UUID id) {
        return statementImportService.listGroupedByAccount(userId).stream().flatMap(g -> g.statements().stream())
                .filter(s -> s.id().equals(id)).findFirst().map(Summary::sameFileAs).orElse(null);
    }

    private UUID account(String name) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName(name);
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        return accountRepository.save(account).getId();
    }
}
