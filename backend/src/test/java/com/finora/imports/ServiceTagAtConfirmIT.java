package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.entity.Account;
import com.finora.entity.ImportSession;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.people.PeopleDtos;
import com.finora.people.PeopleService;
import com.finora.people.PersonRelationship;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A service tag saved while an import waits on its review screen still decides the person's
 * money-out rows when that import is confirmed (spec §5.6, Sid 2026-12-03: "tag always wins").
 * Staging read the tags when the file was read; without this the rows landed in the category staged
 * before the tag, and the tag's own filing had nothing to reach yet. Synthetic payees only.
 */
class ServiceTagAtConfirmIT extends AbstractIntegrationTest {

    private static final String COOK = "UPI-SAMPLE COOK-samplecook@ybl-REF100000000001";
    private static final byte[] FILE =
            "Date,Description,Amount,Type\n2026-07-01,SAMPLE,500.00,DEBIT\n".getBytes(StandardCharsets.UTF_8);

    @Autowired private ImportService importService;
    @Autowired private ImportSessionService importSessionService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private PeopleService people;
    @Autowired private com.finora.repository.UserCounterpartyAnswerRepository answers;

    private UUID userId;
    private UUID accountId;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("tag-at-confirm-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Tag At Confirm User");
        u.setPhoneVerified(true);
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        accountId = accountRepository.save(a).getId();
    }

    private StagedRow staged(String description, String type, String category, String source, int position) {
        return new StagedRow(LocalDate.of(2026, 7, 1), description, new BigDecimal("500.00"), type,
                category, source, null, false, null, null, null, RowKind.TRANSACTION, null, null, null, 80)
                .withRowPosition(position);
    }

    private ConfirmedRow confirmed(StagedRow r, String category) {
        return new ConfirmedRow(r.date(), r.description(), r.amount(), r.type(), category, true,
                r.categorySource(), r.ruleId(), false, null, null, false, r.categoryConfidence(), r.rowPosition());
    }

    private void tagCook() {
        String key = CounterpartyTyping.of(COOK).key();
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, PersonRelationship.COOK, null));
    }

    private void confirm(StagedRow staged, String category) {
        ImportSession session = importSessionService.createSession(userId, "statement.csv", FILE, List.of(staged), null);
        importService.confirmSession(userId, new ConfirmRequest(session.getId(), List.of(confirmed(staged, category)),
                accountId, null, null, null, null));
    }

    private Transaction only() {
        List<Transaction> rows = transactionRepository.findByUserId(userId);
        assertThat(rows).hasSize(1);
        return rows.get(0);
    }

    private String categoryOf(Transaction t) {
        return categoryRepository.findById(t.getCategoryId()).orElseThrow().getName();
    }

    @Test
    void aTagSavedWhileTheReviewWaitsFilesTheRowAtConfirm() {
        StagedRow row = staged(COOK, "EXPENSE", "Personal Transfer", "learned", 0);
        tagCook();

        confirm(row, "Personal Transfer");

        Transaction t = only();
        assertThat(categoryOf(t)).isEqualTo("Household help");
        assertThat(t.getDecisionSource()).isEqualTo(Transaction.DecisionSource.LEARNED_PATTERN);
        assertThat(t.isCategoryManuallySet()).isFalse();
        assertThat(t.isNeedsCategoryReview()).isFalse();
    }

    @Test
    void aCategoryChosenOnTheReviewScreenStaysTheCustomers() {
        StagedRow row = staged(COOK, "EXPENSE", "Personal Transfer", "learned", 0);
        tagCook();

        confirm(row, "Groceries");

        assertThat(categoryOf(only())).isEqualTo("Groceries");
    }

    @Test
    void aRowTheCustomersOwnRuleDecidedKeepsTheRule() {
        StagedRow row = staged(COOK, "EXPENSE", "Groceries", "user_rule", 0);
        tagCook();

        confirm(row, "Groceries");

        assertThat(categoryOf(only())).isEqualTo("Groceries");
    }

    /** Tagged as the cook, and the customer said the payee is a business: the row lands typed
     *  Business, in what was staged, not filed as the cook's pay. */
    @Test
    void aPayeeTheCustomerCalledABusinessIsNotFiledAtConfirm() {
        StagedRow row = staged(COOK, "EXPENSE", "Personal Transfer", "learned", 0);
        tagCook();
        com.finora.entity.UserCounterpartyAnswer answer = new com.finora.entity.UserCounterpartyAnswer();
        answer.setUserId(userId);
        answer.setCounterpartyKey(CounterpartyTyping.of(COOK).key());
        answer.setCounterpartyType(com.finora.util.CounterpartyType.BUSINESS);
        answers.save(answer);

        confirm(row, "Personal Transfer");

        Transaction t = only();
        assertThat(t.getCounterpartyType()).isEqualTo(com.finora.util.CounterpartyType.BUSINESS);
        assertThat(categoryOf(t)).isEqualTo("Personal Transfer");
    }

    @Test
    void moneyInIsNotTheTags() {
        StagedRow row = staged(COOK, "INCOME", "Personal Transfer", "learned", 0);
        tagCook();

        confirm(row, "Personal Transfer");

        assertThat(categoryOf(only())).isEqualTo("Personal Transfer");
    }
}
