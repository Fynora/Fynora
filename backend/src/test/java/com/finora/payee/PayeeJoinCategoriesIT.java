package com.finora.payee;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.UserMerchantCategoryResolutionService;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Payee joins design, section 6: a joined payee's remembered category, per direction, and the shared
 * tables every customer reads, which must only ever hold the key the bank printed on the payment
 * that caused the write.
 */
class PayeeJoinCategoriesIT extends AbstractIntegrationTest {

    private static final String BY_ID = "UPI/Qzx Mart/qzxmart@ybl/REF931";
    private static final String BY_NAME = "UPI-QZX MART STORES-REF932";

    @Autowired private UserMerchantCategoryResolutionService resolutions;
    @Autowired private TransactionService transactionService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;

    private UUID userId;
    private UUID accountId;
    private final String idKey = CounterpartyTyping.of(BY_ID).key();
    private final String nameKey = CounterpartyTyping.of(BY_NAME).key();
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @BeforeEach
    void setUp() {
        userId = newUser();
        accountId = newAccount(userId);
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("payee-join-cat-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Payee Join Category User");
        return userRepository.save(u).getId();
    }

    private UUID newAccount(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Category Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accountRepository.save(a).getId();
    }

    private UUID category(String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private void join(String payee, String main) {
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, payee, main);
    }

    private Transaction paid(String narration, String type) {
        TransactionDto t = transactionService.create(userId, new TransactionDto.CreateRequest(accountId, "Other",
                today.minusDays(3), narration, new BigDecimal("150.00"), type, List.of()));
        return transactionRepository.findById(t.id()).orElseThrow();
    }

    private void remembered(String key, String direction, UUID categoryId) {
        jdbc.update("""
                INSERT INTO user_merchant_category_resolution (user_id, counterparty_key, direction, category_id, resolved_at, chosen_by_user)
                VALUES (?, ?, ?, ?, now(), true)""", userId, key, direction, categoryId);
    }

    /** This customer's votes in the shared corpus, as key=category. */
    private List<String> votes() {
        return jdbc.queryForList("SELECT counterparty_key || '=' || category FROM counterparty_category_observation WHERE user_id = ? ORDER BY id",
                String.class, userId);
    }

    private String savedName(String key, Transaction.Type direction) {
        return resolutions.resolveReadOnly(userId, key, direction).map(UserMerchantCategoryResolutionService.SavedCategory::categoryName).orElse(null);
    }

    @Test
    void theMainSpellingsCategoryFirst_perDirection_elseAnotherSpellings() {
        remembered(idKey, "EXPENSE", category("Groceries"));
        remembered(nameKey, "EXPENSE", category("Dining"));
        remembered(nameKey, "INCOME", category("Refunds"));
        join(nameKey, idKey);

        assertThat(savedName(nameKey, Transaction.Type.EXPENSE)).isEqualTo("Groceries");
        assertThat(savedName(idKey, Transaction.Type.INCOME)).isEqualTo("Refunds");
        var index = resolutions.indexFor(userId);
        assertThat(resolutions.resolveReadOnly(userId, nameKey, Transaction.Type.EXPENSE, index))
                .map(UserMerchantCategoryResolutionService.SavedCategory::categoryName).contains("Groceries");
        assertThat(resolutions.resolveReadOnly(userId, idKey, Transaction.Type.INCOME, index))
                .map(UserMerchantCategoryResolutionService.SavedCategory::categoryName).contains("Refunds");
    }

    @Test
    void aChoiceIsRememberedForEverySpelling() {
        join(nameKey, idKey);

        resolutions.pin(userId, nameKey, Transaction.Type.EXPENSE, category("Groceries"));

        assertThat(jdbc.queryForList("SELECT counterparty_key FROM user_merchant_category_resolution WHERE user_id = ? ORDER BY 1",
                String.class, userId)).containsExactlyInAnyOrder(idKey, nameKey);
    }

    @Test
    void applyToSimilarReachesBothSpellings() {
        Transaction byId = paid(BY_ID, "EXPENSE");
        Transaction byName = paid(BY_NAME, "EXPENSE");
        // As an imported payment: its category was not chosen by hand, so "similar" may change it.
        jdbc.update("UPDATE transactions SET category_manually_set = false WHERE id = ?", byName.getId());
        join(nameKey, idKey);

        transactionService.updateCategory(userId, byId.getId(), "Groceries", TransactionDto.CategoryScope.SIMILAR);

        UUID groceries = transactionRepository.findById(byId.getId()).orElseThrow().getCategoryId();
        assertThat(transactionRepository.findById(byName.getId()).orElseThrow().getCategoryId()).isEqualTo(groceries);
    }

    /** One customer's join never reaches a table every customer reads. */
    @Test
    void sharedVotesCarryOnlyTheKeyOfThePaymentThatWasChanged() {
        Transaction byId = paid(BY_ID, "EXPENSE");
        Transaction byName = paid(BY_NAME, "EXPENSE");
        jdbc.update("UPDATE transactions SET counterparty_type = 'BUSINESS' WHERE user_id = ?", userId);
        join(nameKey, idKey);
        List<String> before = votes();

        transactionService.updateCategory(userId, byName.getId(), "Groceries", TransactionDto.CategoryScope.SIMILAR);

        // The changed payment's own key names no shop in the corpus: nothing may be voted under the
        // other spelling's UPI id on its behalf.
        assertThat(votes()).isEqualTo(before);

        transactionService.updateCategory(userId, byId.getId(), "Groceries", TransactionDto.CategoryScope.SIMILAR);

        List<String> after = new java.util.ArrayList<>(votes());
        before.forEach(after::remove);
        assertThat(after).containsExactly(idKey + "=Groceries");
    }
}
