package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.StatementImportDto.Summary;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * What Statement History needs to describe a statement honestly: which statement replaced it, and
 * whether the same file was already imported into the same account.
 */
class StatementHistoryFactsIT extends AbstractIntegrationTest {

    private static final Instant START = Instant.parse("2026-11-01T10:00:00Z");

    @Autowired private StatementImportService statementImportService;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private UserRepository userRepository;

    private UUID userId;
    private UUID accountId;
    private int imported;

    @BeforeEach
    void person() {
        imported = 0;
        userId = user();
        accountId = account(userId);
    }

    private UUID user() {
        User user = new User();
        user.setEmail("statement-facts-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Statement Facts User");
        user.setPhoneVerified(true);
        return userRepository.save(user).getId();
    }

    private UUID account(UUID owner) {
        Account account = new Account();
        account.setUserId(owner);
        account.setName("Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        return accountRepository.save(account).getId();
    }

    /** Each call is imported a minute after the one before it. */
    private UUID statement(UUID owner, UUID account, String hash, Integer section) {
        StatementImport s = new StatementImport();
        s.setUserId(owner);
        s.setAccountId(account);
        s.setFileName("statement.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent("made up".getBytes(StandardCharsets.UTF_8));
        s.setContentHash(hash);
        s.setSourceSectionIndex(section);
        s.setImportedAt(START.plus(imported++, ChronoUnit.MINUTES));
        return statementImportRepository.save(s).getId();
    }

    private UUID statement(String hash) {
        return statement(userId, accountId, hash, null);
    }

    private void replace(UUID original, UUID replacement) {
        StatementImport s = statementImportRepository.findById(original).orElseThrow();
        s.setSupersededBy(replacement);
        statementImportRepository.save(s);
    }

    private Map<UUID, Summary> listed() {
        return statementImportService.listGroupedByAccount(userId).stream()
                .flatMap(g -> g.statements().stream())
                .collect(Collectors.toMap(Summary::id, s -> s));
    }

    private static String hash() {
        return (UUID.randomUUID().toString() + UUID.randomUUID()).replace("-", "");
    }

    /** The list reads a projection and one statement reads the entity, so both are asked. */
    @Test
    void aStatementCutToItsLatestMonthSaysSo() {
        UUID cut = statement(hash());
        UUID whole = statement(hash());
        StatementImport s = statementImportRepository.findById(cut).orElseThrow();
        s.setLatestMonthOnly(true);
        statementImportRepository.save(s);

        assertThat(listed().get(cut).latestMonthOnly()).isTrue();
        assertThat(listed().get(whole).latestMonthOnly()).isFalse();
        assertThat(statementImportService.getDetail(userId, cut).latestMonthOnly()).isTrue();
        assertThat(statementImportService.getDetail(userId, whole).latestMonthOnly()).isFalse();
    }

    @Test
    void aReplacedStatementNamesItsReplacement() {
        UUID old = statement(hash());
        UUID newer = statement(hash());
        replace(old, newer);

        assertThat(listed().get(old).supersededBy()).isEqualTo(newer);
        assertThat(listed().get(newer).supersededBy()).isNull();
        assertThat(statementImportService.getDetail(userId, old).supersededBy()).isEqualTo(newer);
    }

    @Test
    void theSecondAndThirdImportOfAFileNameTheFirst() {
        String hash = hash();
        UUID first = statement(hash);
        UUID second = statement(hash);
        UUID third = statement(hash);

        assertThat(listed().get(first).sameFileAs()).isNull();
        assertThat(listed().get(second).sameFileAs()).isEqualTo(first);
        assertThat(listed().get(third).sameFileAs()).isEqualTo(first);
    }

    @Test
    void twoImportedAtTheSameMomentStillPickOneFirst() {
        String hash = hash();
        UUID a = statement(hash);
        imported = 0;
        UUID b = statement(hash);

        UUID ofA = listed().get(a).sameFileAs();
        UUID ofB = listed().get(b).sameFileAs();
        assertThat(ofA == null ? ofB : ofA).isEqualTo(ofA == null ? a : b);
        assertThat(ofA == null || ofB == null).isTrue();
    }

    @Test
    void theTwoAccountsInOneFileAreNotTheSameFileTwice() {
        String hash = hash();
        UUID one = statement(userId, accountId, hash, 0);
        UUID two = statement(userId, account(userId), hash, 1);
        UUID sameAccountOtherSection = statement(userId, accountId, hash, 2);

        assertThat(listed().get(one).sameFileAs()).isNull();
        assertThat(listed().get(two).sameFileAs()).isNull();
        assertThat(listed().get(sameAccountOtherSection).sameFileAs()).isNull();
    }

    @Test
    void theSameFileInAnotherAccountIsNotACopy() {
        String hash = hash();
        statement(hash);
        UUID elsewhere = statement(userId, account(userId), hash, null);

        assertThat(listed().get(elsewhere).sameFileAs()).isNull();
    }

    @Test
    void anotherPersonsSameFileIsNeverNamed() {
        String hash = hash();
        UUID other = user();
        statement(other, account(other), hash, null);
        UUID mine = statement(hash);

        assertThat(listed()).containsOnlyKeys(mine);
        assertThat(listed().get(mine).sameFileAs()).isNull();
    }

    @Test
    void aDeletedFirstImportIsNotNamed() {
        String hash = hash();
        UUID first = statement(hash);
        UUID second = statement(hash);

        statementImportService.delete(userId, first, userId);

        assertThat(listed()).containsOnlyKeys(second);
        assertThat(listed().get(second).sameFileAs()).isNull();
    }

    @Test
    void aReplacedStatementIsNeitherACopyNorTheFirst() {
        String hash = hash();
        UUID replaced = statement(hash);
        UUID replacement = statement(hash);
        UUID later = statement(hash);
        replace(replaced, replacement);

        assertThat(listed().get(replaced).sameFileAs()).isNull();
        assertThat(listed().get(replacement).sameFileAs()).isNull();
        assertThat(listed().get(later).sameFileAs()).isEqualTo(replacement);
    }

    @Test
    void oldRowsWithoutAHashHaveNone() {
        statement(null);
        UUID second = statement(null);

        assertThat(listed().get(second).sameFileAs()).isNull();
    }

    @Test
    void deletingTheMiddleOfAChainMovesTheLink() {
        UUID a = statement(hash());
        UUID b = statement(hash());
        UUID c = statement(hash());
        replace(a, b);
        replace(b, c);

        statementImportService.delete(userId, b, userId);

        assertThat(listed().get(a).supersededBy()).isEqualTo(c);
    }
}
