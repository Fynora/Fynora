package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.CategoryRule;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRuleRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.sql.Date;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class RuleStatsQueryIT extends AbstractIntegrationTest {

    @Autowired private RuleStatsQuery query;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRuleRepository ruleRepository;
    @Autowired private JdbcTemplate jdbc;

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 26);
    private static final LocalDate SINCE = TODAY.minusDays(29);

    private User user(boolean customer) {
        User u = new User();
        u.setEmail("rule-stats-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Rule Stats IT");
        u.setRole(customer ? "USER" : "ADMIN");
        u.setAccountScope(customer ? User.SCOPE_USER : User.SCOPE_ADMIN);
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID account(User u) {
        Account a = new Account();
        a.setUserId(u.getId());
        a.setName("Rule Stats IT");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private UUID globalRule() {
        CategoryRule r = new CategoryRule();
        r.setScope(CategoryRule.Scope.GLOBAL);
        r.setField(CategoryRule.Field.DESCRIPTION);
        r.setOperator(CategoryRule.Operator.CONTAINS);
        r.setComparisonValue("rule-stats-it-" + UUID.randomUUID());
        r.setActionType(CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue("Shopping");
        return ruleRepository.save(r).getId();
    }

    /** A customer transaction set by {@code rule} with the given source; returns its id. */
    private UUID row(User u, UUID account, UUID rule, String source, LocalDate date) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO transactions (id, user_id, account_id, txn_date, amount, txn_type, decision_source, "
                        + "decision_rule_id) VALUES (?, ?, ?, ?, 100, 'EXPENSE', ?, ?)",
                id, u.getId(), account, Date.valueOf(date), source, rule);
        return id;
    }

    @Test
    void countsOnlyLiveCustomerTransactionsPerRule() {
        UUID rule = globalRule();
        User a = user(true), b = user(true), c = user(true);
        UUID accA = account(a), accB = account(b), accC = account(c);
        UUID kept = row(a, accA, rule, "GLOBAL_RULE", TODAY);
        row(a, accA, rule, "GLOBAL_RULE", TODAY.minusDays(1));
        row(b, accB, rule, "GLOBAL_RULE", TODAY);
        row(c, accC, rule, "GLOBAL_RULE", TODAY);

        // None of these counts.
        jdbc.update("UPDATE transactions SET deleted_at = now() WHERE id = ?", row(a, accA, rule, "GLOBAL_RULE", TODAY));
        jdbc.update("UPDATE transactions SET is_duplicate_of = ? WHERE id = ?", kept, row(a, accA, rule, "GLOBAL_RULE", TODAY));
        jdbc.update("UPDATE transactions SET reconciliation_status = 'SUPERSEDED' WHERE id = ?", row(a, accA, rule, "GLOBAL_RULE", TODAY));
        row(a, accA, rule, "GLOBAL_RULE", TODAY.plusDays(1));
        row(a, accA, rule, "USER_RULE", TODAY);
        User gone = user(true);
        UUID goneAccount = account(gone);
        row(gone, goneAccount, rule, "GLOBAL_RULE", TODAY);
        jdbc.update("UPDATE users SET deleted_at = now() WHERE id = ?", gone.getId());
        User closed = user(true);
        UUID closedAccount = account(closed);
        row(closed, closedAccount, rule, "GLOBAL_RULE", TODAY);
        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", closedAccount);
        User staff = user(false);
        row(staff, account(staff), rule, "GLOBAL_RULE", TODAY);

        RuleStatsQuery.RuleStats stats = query.perRule(TODAY, SINCE).get(rule);
        assertThat(stats).isEqualTo(new RuleStatsQuery.RuleStats(4, 3, 4));
    }

    @Test
    void lastThirtyDaysAndTotalsCountTheWindowOnly() {
        RuleStatsQuery.Totals before = query.totals(TODAY, SINCE);
        UUID rule = globalRule();
        User a = user(true);
        UUID acc = account(a);
        row(a, acc, rule, "GLOBAL_RULE", TODAY);
        row(a, acc, rule, "GLOBAL_RULE", SINCE);
        row(a, acc, rule, "GLOBAL_RULE", SINCE.minusDays(1));
        row(a, acc, null, "MANUAL", TODAY);

        assertThat(query.perRule(TODAY, SINCE).get(rule)).isEqualTo(new RuleStatsQuery.RuleStats(3, 1, 2));
        RuleStatsQuery.Totals after = query.totals(TODAY, SINCE);
        assertThat(after.setByGlobalRulesLast30() - before.setByGlobalRulesLast30()).isEqualTo(2);
        assertThat(after.allLast30() - before.allLast30()).isEqualTo(3);
    }

    @Test
    void aRuleThatSetsNothingIsAbsent() {
        assertThat(query.perRule(TODAY, SINCE)).doesNotContainKey(globalRule());
    }
}
