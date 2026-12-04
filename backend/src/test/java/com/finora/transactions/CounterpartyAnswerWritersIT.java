package com.finora.transactions;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.entity.Account;
import com.finora.entity.ImportSession;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.imports.ImportService;
import com.finora.imports.ImportSessionService;
import com.finora.imports.RowKind;
import com.finora.repository.AccountRepository;
import com.finora.repository.MerchantLearningEventRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Every live writer of the counterparty columns reads the customer's saved answers
 * (who-is-this design, section 7). The statement-refresh writers are pinned in StatementRefreshIT.
 */
class CounterpartyAnswerWritersIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private ImportSessionService importSessionService;
    @Autowired private TransactionService transactionService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;
    @Autowired private MerchantLearningEventRepository learningEventRepository;

    /** A person-shaped narration with a full UPI id, so the key identifies one payee. */
    private static final String PAYEE = "UPI-SAMPLE PAYEE-samplepayee@ybl-REF11";
    private static final String OTHER = "UPI-OTHER SAMPLE-othersample@ybl-REF12";
    private static final byte[] FILE =
            "Date,Description,Amount,Type\n2026-07-01,SAMPLE,1.00,DEBIT\n".getBytes(StandardCharsets.UTF_8);

    private final List<UUID> createdUserIds = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        if (createdUserIds.isEmpty()) return;
        learningEventRepository.deleteAll(learningEventRepository.findAll().stream()
                .filter(e -> createdUserIds.contains(e.getUserId())).toList());
        createdUserIds.clear();
    }

    private record Owner(UUID userId, UUID accountId) {}

    private Owner newOwner() {
        User user = new User();
        user.setEmail("cp-answer-writers-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Counterparty Answer IT User");
        user.setPhoneVerified(true);
        user = userRepository.save(user);
        createdUserIds.add(user.getId());
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        account = accountRepository.save(account);
        return new Owner(user.getId(), account.getId());
    }

    private void answer(Owner o, String narration, CounterpartyType type) {
        String key = CounterpartyTyping.of(narration).key();
        assertThat(CounterpartyTyping.of(narration).type()).as("the answer must differ from the automatic type")
                .isNotEqualTo(type);
        jdbcTemplate.update("INSERT INTO user_counterparty_answers (user_id, counterparty_key, counterparty_type) VALUES (?, ?, ?)",
                o.userId(), key, type.name());
    }

    private Transaction only(Owner o, String description) {
        return transactionRepository.findByUserId(o.userId()).stream()
                .filter(t -> description.equals(t.getDescription())).findFirst().orElseThrow();
    }

    private StagedRow staged(String description, int position) {
        return new StagedRow(LocalDate.of(2026, 7, 1), description, new BigDecimal("250.00"), "EXPENSE",
                "Other", "rule", null, false, null, null, null, RowKind.TRANSACTION, null, null, null, 90)
                .withRowPosition(position);
    }

    private ConfirmedRow confirmed(StagedRow r) {
        return new ConfirmedRow(r.date(), r.description(), r.amount(), r.type(), r.suggestedCategory(), true,
                r.categorySource(), r.ruleId(), false, null, null, false, r.categoryConfidence(), r.rowPosition());
    }

    @Test
    void confirmingAStatementTypesAnAnsweredPayeeFromTheAnswer() {
        Owner o = newOwner();
        answer(o, PAYEE, CounterpartyType.BUSINESS);
        StagedRow first = staged(PAYEE, 0);
        StagedRow second = staged(OTHER, 1);
        ImportSession session = importSessionService.createSession(o.userId(), "statement.csv", FILE,
                List.of(first, second), null);

        importService.confirmSession(o.userId(), new ConfirmRequest(session.getId(),
                List.of(confirmed(first), confirmed(second)), o.accountId(), null, null, null, null));

        Transaction answered = only(o, PAYEE);
        assertThat(answered.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(answered.isCounterpartyTypeSetByCustomer()).isTrue();
        Transaction other = only(o, OTHER);
        assertThat(other.getCounterpartyType()).isEqualTo(CounterpartyTyping.of(OTHER).type());
        assertThat(other.isCounterpartyTypeSetByCustomer()).isFalse();
    }

    @Test
    void creatingByHandForAnAnsweredPayeeArrivesAnswered() {
        Owner o = newOwner();
        answer(o, PAYEE, CounterpartyType.BUSINESS);

        transactionService.create(o.userId(), new TransactionDto.CreateRequest(
                o.accountId(), "Other", LocalDate.of(2026, 8, 5), PAYEE, new BigDecimal("80.00"), "EXPENSE", List.of()));

        Transaction created = only(o, PAYEE);
        assertThat(created.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(created.isCounterpartyTypeSetByCustomer()).isTrue();
    }

    @Test
    void editingTheNarrationOntoAnAnsweredKeyTakesThatAnswer() {
        Owner o = newOwner();
        answer(o, PAYEE, CounterpartyType.BUSINESS);
        TransactionDto created = transactionService.create(o.userId(), new TransactionDto.CreateRequest(
                o.accountId(), "Other", LocalDate.of(2026, 8, 5), OTHER, new BigDecimal("80.00"), "EXPENSE", List.of()));

        transactionService.update(o.userId(), created.id(),
                new TransactionDto.UpdateRequest(null, PAYEE, null, null, null, null, null, null));

        Transaction edited = transactionRepository.findById(created.id()).orElseThrow();
        assertThat(edited.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(edited.isCounterpartyTypeSetByCustomer()).isTrue();
    }

    /** Between a key-rule change and the sweep, a stored key is the old rule's. An edit that leaves
     *  the narration alone must not re-key the row without carrying what the customer said. */
    @Test
    void savingAnEditWithTheSameNarrationKeepsTheCustomersAnswer() {
        Owner o = newOwner();
        String narration = "UPI-SUNIL VERMA-sampleuser@ybl-REF77";
        TransactionDto created = transactionService.create(o.userId(), new TransactionDto.CreateRequest(
                o.accountId(), "Other", LocalDate.of(2026, 8, 5), narration, new BigDecimal("80.00"), "EXPENSE", List.of()));
        jdbcTemplate.update("""
                UPDATE transactions SET counterparty_key = 'name:old sunil', counterparty_type = 'GOVERNMENT',
                       counterparty_type_set_by_customer = true, counterparty_classifier_version = 1 WHERE id = ?""", created.id());

        transactionService.update(o.userId(), created.id(),
                new TransactionDto.UpdateRequest(null, narration, null, null, null, null, null, null));

        Transaction row = transactionRepository.findById(created.id()).orElseThrow();
        assertThat(row.getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);
        assertThat(row.isCounterpartyTypeSetByCustomer()).isTrue();
        assertThat(row.getCounterpartyKey()).isEqualTo("name:old sunil");
    }

    @Test
    void editingTheNarrationOffAFlaggedKeyClearsTheFlag() {
        Owner o = newOwner();
        answer(o, PAYEE, CounterpartyType.BUSINESS);
        TransactionDto created = transactionService.create(o.userId(), new TransactionDto.CreateRequest(
                o.accountId(), "Other", LocalDate.of(2026, 8, 5), PAYEE, new BigDecimal("80.00"), "EXPENSE", List.of()));

        transactionService.update(o.userId(), created.id(),
                new TransactionDto.UpdateRequest(null, OTHER, null, null, null, null, null, null));

        Transaction edited = transactionRepository.findById(created.id()).orElseThrow();
        assertThat(edited.getCounterpartyType()).isEqualTo(CounterpartyTyping.of(OTHER).type());
        assertThat(edited.isCounterpartyTypeSetByCustomer()).isFalse();
    }
}
