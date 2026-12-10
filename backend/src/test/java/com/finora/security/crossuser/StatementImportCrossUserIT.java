package com.finora.security.crossuser;

import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-16: {@code StatementImportController}, {@code /api/v1/statement-imports/{id}}: the stored
 * statement, its rows, and the uploaded file itself.
 */
class StatementImportCrossUserIT extends CrossUserRefusalSupport {

    private static final LocalDate PERIOD_START = LocalDate.of(2026, 7, 1);
    private static final LocalDate PERIOD_END = LocalDate.of(2026, 7, 31);

    @Autowired private AccountRepository accounts;
    @Autowired private StatementImportRepository statements;

    private StatementImport ownersStatement;
    private final String ownersFileName = "owner-statement-" + UUID.randomUUID() + ".csv";
    /** Inside the stored file, so a leaked download would show it. */
    private final String ownersFileText = "OWNER-ONLY-NARRATION-" + UUID.randomUUID();

    @BeforeEach
    void storeTheOwnersStatement() {
        ownersStatement = statement(owner.getId(), ownersFileName, ownersFileText);
    }

    private StatementImport statement(UUID userId, String fileName, String narration) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName("Statement account " + UUID.randomUUID());
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        return statement(userId, accounts.save(account).getId(), fileName, narration);
    }

    /** A statement on an existing account: a replacement must be for the same account and period. */
    private StatementImport statement(UUID userId, UUID accountId, String fileName, String narration) {
        StatementImport statement = new StatementImport();
        statement.setUserId(userId);
        statement.setAccountId(accountId);
        statement.setFileName(fileName);
        statement.setSourceFormat("CSV");
        statement.setFileContent(("Date,Description,Amount,Type\n2026-07-10," + narration + ",486.00,DEBIT\n")
                .getBytes(StandardCharsets.UTF_8));
        statement.setContentHash("cross-user-" + UUID.randomUUID());
        statement.setStatementPeriodStart(PERIOD_START);
        statement.setStatementPeriodEnd(PERIOD_END);
        return statements.save(statement);
    }

    private String path(String suffix) {
        return "/api/v1/statement-imports/" + ownersStatement.getId() + suffix;
    }

    @Test
    void anotherCustomerCannotReadTheStatement() {
        assertRefused(call(intruder, HttpMethod.GET, path("")), ownersFileName);

        assertReached(call(owner, HttpMethod.GET, path("")));
    }

    @Test
    void anotherCustomerCannotReadTheStatementsRows() {
        assertRefused(call(intruder, HttpMethod.GET, path("/transactions")), ownersFileName, ownersFileText);

        assertReached(call(owner, HttpMethod.GET, path("/transactions")));
    }

    @Test
    void anotherCustomerCannotDownloadTheFile() {
        assertRefused(call(intruder, HttpMethod.GET, path("/file")), ownersFileName, ownersFileText);

        ResponseEntity<String> own = call(owner, HttpMethod.GET, path("/file"));
        assertReached(own);
        assertThat(own.getBody()).as("control: the owner does get the file").contains(ownersFileText);
    }

    @Test
    void anotherCustomerCannotReimportTheStatement() {
        assertRefused(call(intruder, HttpMethod.POST, path("/reimport"), Map.of()), ownersFileName, ownersFileText);

        assertReached(call(owner, HttpMethod.POST, path("/reimport"), Map.of()));
    }

    @Test
    void anotherCustomerCannotConfirmAReimport() {
        // A body that passes validation, so the request reaches the ownership check.
        Map<String, Object> confirm = Map.of("rows", List.of());

        assertRefused(call(intruder, HttpMethod.POST, path("/reimport/confirm"), confirm), ownersFileName, ownersFileText);

        assertReached(call(owner, HttpMethod.POST, path("/reimport/confirm"), confirm));
    }

    @Test
    void anotherCustomerCannotMarkTheStatementSuperseded() {
        StatementImport intrudersOwn = statement(intruder.getId(), "intruder.csv", "INTRUDER ROW");

        assertRefused(call(intruder, HttpMethod.POST, path("/supersede"),
                Map.of("supersededByStatementId", intrudersOwn.getId())), ownersFileName);

        assertThat(statements.findById(ownersStatement.getId()).orElseThrow().getSupersededBy()).isNull();
        assertOwnerCanSupersede();
    }

    /**
     * Control for both supersede tests: the owner replaces their statement with their own second copy
     * of the same account and period, and that succeeds. Without it, a renamed or removed endpoint
     * would answer 404 to the intruder too, and both tests would pass without testing anything.
     */
    private void assertOwnerCanSupersede() {
        StatementImport ownersReplacement = statement(owner.getId(), ownersStatement.getAccountId(),
                "owner-replacement.csv", "OWNER REPLACEMENT ROW");
        assertReached(call(owner, HttpMethod.POST, path("/supersede"),
                Map.of("supersededByStatementId", ownersReplacement.getId())));
        assertThat(statements.findById(ownersStatement.getId()).orElseThrow().getSupersededBy())
                .as("control: the owner's own supersede is recorded").isEqualTo(ownersReplacement.getId());
    }

    /** The second id, in the body: the intruder supersedes their own statement with the owner's. */
    @Test
    void anotherCustomersStatementCannotBeNamedAsTheReplacement() {
        StatementImport intrudersOwn = statement(intruder.getId(), "intruder.csv", "INTRUDER ROW");

        assertRefused(call(intruder, HttpMethod.POST, "/api/v1/statement-imports/" + intrudersOwn.getId() + "/supersede",
                Map.of("supersededByStatementId", ownersStatement.getId())), ownersFileName);

        assertThat(statements.findById(intrudersOwn.getId()).orElseThrow().getSupersededBy()).isNull();
        assertOwnerCanSupersede();
    }

    @Test
    void anotherCustomerCannotDeleteTheStatement() {
        assertRefused(call(intruder, HttpMethod.DELETE, path("")), ownersFileName);

        assertThat(statements.findById(ownersStatement.getId())).isPresent();
        assertReached(call(owner, HttpMethod.DELETE, path("")));
    }
}
