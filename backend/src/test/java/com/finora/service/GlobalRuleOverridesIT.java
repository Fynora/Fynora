package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.CategoryRule;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRuleRepository;
import com.finora.repository.UserRepository;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.sql.Date;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** A customer choosing another category for a transaction a global rule had set counts once for that rule. */
class GlobalRuleOverridesIT extends AbstractIntegrationTest {

    @Autowired private TransactionService transactionService;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRuleRepository ruleRepository;
    @Autowired private JdbcTemplate jdbc;

    private User customer() {
        User u = new User();
        u.setEmail("rule-override-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Rule Override IT");
        u.setRole("USER");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID account(User u) {
        Account a = new Account();
        a.setUserId(u.getId());
        a.setName("Rule Override IT");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private UUID globalRule() {
        CategoryRule r = new CategoryRule();
        r.setScope(CategoryRule.Scope.GLOBAL);
        r.setField(CategoryRule.Field.DESCRIPTION);
        r.setOperator(CategoryRule.Operator.CONTAINS);
        r.setComparisonValue("override-it-" + UUID.randomUUID());
        r.setActionType(CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue("Shopping");
        return ruleRepository.save(r).getId();
    }

    private UUID category(User u, String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO categories (id, user_id, name) VALUES (?, ?, ?)", id, u.getId(), name);
        return id;
    }

    /** A transaction whose category {@code rule} set, or that the engine guessed when {@code rule} is null. */
    private UUID row(User u, UUID account, UUID category, UUID rule) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO transactions (id, user_id, account_id, category_id, txn_date, amount, txn_type, description, "
                        + "decision_source, decision_rule_id) VALUES (?, ?, ?, ?, ?, 100, 'EXPENSE', ?, ?, ?)",
                id, u.getId(), account, category, Date.valueOf(LocalDate.now()), "Override IT " + id,
                rule == null ? "KEYWORD_MATCH" : "GLOBAL_RULE", rule);
        return id;
    }

    private long overrides(UUID rule) {
        return jdbc.queryForObject("SELECT override_count FROM category_rules WHERE id = ?", Long.class, rule);
    }

    @Test
    void choosingAnotherCategoryCountsOnceAndConfirmingTheSameOneDoesNot() {
        UUID rule = globalRule();
        User u = customer();
        UUID acc = account(u);
        UUID shopping = category(u, "Shopping");
        category(u, "Dining");
        UUID changed = row(u, acc, shopping, rule);
        UUID confirmed = row(u, acc, shopping, rule);
        UUID guessed = row(u, acc, shopping, null);

        transactionService.updateCategory(u.getId(), changed, "Dining", TransactionDto.CategoryScope.ONLY_THIS);
        transactionService.updateCategory(u.getId(), confirmed, "Shopping", TransactionDto.CategoryScope.ONLY_THIS);
        transactionService.updateCategory(u.getId(), guessed, "Dining", TransactionDto.CategoryScope.ONLY_THIS);

        assertThat(overrides(rule)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT last_overridden_at IS NOT NULL FROM category_rules WHERE id = ?",
                Boolean.class, rule)).isTrue();
        // Changing it again is the customer's own category now, not the rule's.
        transactionService.updateCategory(u.getId(), changed, "Shopping", TransactionDto.CategoryScope.ONLY_THIS);
        assertThat(overrides(rule)).isEqualTo(1);
    }

    @Test
    void quickSortCountsEachRowARuleHadSet() {
        UUID rule = globalRule();
        User u = customer();
        UUID acc = account(u);
        UUID shopping = category(u, "Shopping");
        List<UUID> rows = List.of(row(u, acc, shopping, rule), row(u, acc, shopping, rule), row(u, acc, shopping, null));

        assertThat(transactionService.fileWithChosenCategory(u.getId(), rows, "Dining")).isEqualTo(3);

        assertThat(overrides(rule)).isEqualTo(2);
    }
}
