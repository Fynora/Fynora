package com.finora.security.crossuser;

import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.test.context.TestPropertySource;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;

/**
 * FYN-16: {@code StatementRefreshController}, {@code POST /api/v1/statement-imports/{id}/refresh}.
 *
 * <p>The feature switch is turned on here because with it off the endpoint answers 404 to everyone,
 * owner included ({@code StatementRefreshService.requireEnabled}). A refusal test run with the switch
 * off would pass without reaching the ownership check.
 */
@TestPropertySource(properties = "app.statement-refresh.apply.enabled=true")
class StatementRefreshCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private AccountRepository accounts;
    @Autowired private StatementImportRepository statements;

    private StatementImport ownersStatement;
    private final String ownersFileName = "owner-refresh-" + UUID.randomUUID() + ".csv";

    @BeforeEach
    void storeTheOwnersStatement() {
        Account account = new Account();
        account.setUserId(owner.getId());
        account.setName("Refresh account " + UUID.randomUUID());
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);

        StatementImport statement = new StatementImport();
        statement.setUserId(owner.getId());
        statement.setAccountId(accounts.save(account).getId());
        statement.setFileName(ownersFileName);
        statement.setSourceFormat("CSV");
        statement.setFileContent("Date,Description,Amount,Type\n2026-07-10,SAMPLE,486.00,DEBIT\n"
                .getBytes(StandardCharsets.UTF_8));
        statement.setContentHash("cross-user-refresh-" + UUID.randomUUID());
        ownersStatement = statements.save(statement);
    }

    @Test
    void anotherCustomerCannotRefreshTheStatement() {
        String path = "/api/v1/statement-imports/" + ownersStatement.getId() + "/refresh";

        assertRefused(call(intruder, HttpMethod.POST, path, Map.of()), ownersFileName);

        assertReached(call(owner, HttpMethod.POST, path, Map.of()));
    }
}
