package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.AdminDtos.RulePreviewDto;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.repository.AccountRepository;
import com.finora.repository.UserRepository;
import com.finora.rules.RuleDto;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.sql.Date;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AdminRulePreviewServiceIT extends AbstractIntegrationTest {

    @Autowired private AdminRulePreviewService service;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private JdbcTemplate jdbc;

    private User user(boolean customer) {
        User u = new User();
        u.setEmail("rule-preview-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Rule Preview IT");
        u.setRole(customer ? "USER" : "ADMIN");
        u.setAccountScope(customer ? User.SCOPE_USER : User.SCOPE_ADMIN);
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID account(User u) {
        Account a = new Account();
        a.setUserId(u.getId());
        a.setName("Rule Preview IT");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private UUID merchant(User u, String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO merchants (id, user_id, canonical_name) VALUES (?, ?, ?)", id, u.getId(), name);
        return id;
    }

    /** A customer transaction; {@code toSort} leaves it uncategorised, {@code chosen} marks a category the customer picked. */
    private UUID row(User u, UUID account, String description, int amount, UUID merchant, boolean toSort, boolean chosen) {
        UUID id = UUID.randomUUID();
        UUID category = null;
        if (!toSort) {
            category = UUID.randomUUID();
            jdbc.update("INSERT INTO categories (id, user_id, name) VALUES (?, ?, ?)", category, u.getId(), "Cat " + category);
        }
        jdbc.update("INSERT INTO transactions (id, user_id, account_id, merchant_id, category_id, txn_date, amount, txn_type, "
                        + "description, needs_category_review, category_manually_set) VALUES (?, ?, ?, ?, ?, ?, ?, 'EXPENSE', ?, false, ?)",
                id, u.getId(), account, merchant, category, Date.valueOf(LocalDate.now().minusDays(1)), amount, description, chosen);
        return id;
    }

    private RulePreviewDto preview(String field, String operator, String value) {
        return service.preview(new RuleDto.PreviewRequest(field, operator, value, null, null));
    }

    private static String token() {
        return "pv" + UUID.randomUUID().toString().substring(0, 8);
    }

    @Test
    void countsCustomersTransactionsToSortAndChosenWithTheFloor() {
        String t = token();
        User a = user(true), b = user(true), c = user(true);
        UUID accA = account(a), accB = account(b), accC = account(c);
        row(a, accA, "POS " + t + " STORE", 100, null, true, false);
        row(a, accA, "POS " + t.toUpperCase() + " STORE", 100, null, false, true);
        row(b, accB, "POS " + t + " STORE", 100, null, false, false);
        row(c, accC, "NEFT " + t, 100, null, true, false);
        row(c, accC, "Something else", 100, null, true, false);
        // Never counted: a deleted row, a staff account's row.
        jdbc.update("UPDATE transactions SET deleted_at = now() WHERE id = ?", row(a, accA, t, 100, null, true, false));
        User staff = user(false);
        row(staff, account(staff), t, 100, null, true, false);

        assertThat(preview("DESCRIPTION", "CONTAINS", t))
                .isEqualTo(new RulePreviewDto(4, 3L, false, 2, 1, false));
        // Two customers: not shown.
        assertThat(preview("DESCRIPTION", "STARTS_WITH", "pos " + t))
                .isEqualTo(new RulePreviewDto(3, null, true, 1, 1, false));
    }

    @Test
    void agreesWithTheEngineOnAKeywordInsideAUpiHandle() {
        String t = token();
        User a = user(true);
        UUID acc = account(a);
        row(a, acc, "UPI/ZEPTO/zepto@" + t + "/payment", 100, null, true, false);
        row(a, acc, "UPI/" + t + " RECHARGE/rc@ybl", 100, null, true, false);

        // The handle hit is skipped, exactly as a saved global rule skips it.
        assertThat(preview("DESCRIPTION", "CONTAINS", t).transactions()).isEqualTo(1);
    }

    @Test
    void matchesAMerchantByItsNameAndAnAmountRange() {
        String t = token();
        User a = user(true);
        UUID acc = account(a);
        UUID m = merchant(a, "Blue " + t + " Coffee");
        row(a, acc, "POS 4411 CARD PURCHASE", 120, m, true, false);
        row(a, acc, "POS 4411 CARD PURCHASE", 900, m, true, false);

        assertThat(preview("MERCHANT", "CONTAINS", "blue " + t).transactions()).isEqualTo(2);
        RulePreviewDto bounded = service.preview(new RuleDto.PreviewRequest("MERCHANT", "CONTAINS", "blue " + t,
                new BigDecimal("500"), null));
        assertThat(bounded.transactions()).isEqualTo(1);
        assertThat(service.preview(new RuleDto.PreviewRequest("MERCHANT", "CONTAINS", "blue " + t,
                null, new BigDecimal("100"))).transactions()).isZero();
    }

    @Test
    void searchesTextLiterallyAndRefusesAnAmountThatIsNotANumber() {
        String t = token();
        User a = user(true);
        UUID acc = account(a);
        row(a, acc, t + " 50% OFF", 100, null, true, false);
        row(a, acc, t + " 50X OFF", 100, null, true, false);

        assertThat(preview("DESCRIPTION", "CONTAINS", t + " 50%").transactions()).isEqualTo(1);
        assertThatThrownBy(() -> preview("AMOUNT", "GT", "lots")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> preview("AMOUNT", "BETWEEN", "100")).isInstanceOf(ApiException.class);
    }
}
