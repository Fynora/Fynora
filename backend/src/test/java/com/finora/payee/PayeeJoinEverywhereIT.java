package com.finora.payee;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.InflowKind;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.inflow.InflowDtos;
import com.finora.inflow.InflowKindService;
import com.finora.repository.AccountRepository;
import com.finora.repository.InflowKindRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.InflowChoices;
import com.finora.service.TransactionGroupingService;
import com.finora.transactions.QuickSortDto;
import com.finora.transactions.QuickSortService;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import com.finora.util.CounterpartyType;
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

/** Payee joins design, section 6: Quick sort, "See all", money-in kinds and review groups read a
 *  joined payee as one. */
class PayeeJoinEverywhereIT extends AbstractIntegrationTest {

    private static final String BY_ID = "UPI/Qzx Bakery/qzxbakery@ybl/REF951";
    private static final String BY_NAME = "UPI-QZX BAKERY HOUSE-REF952";

    @Autowired private QuickSortService quickSort;
    @Autowired private TransactionService transactionService;
    @Autowired private InflowKindService inflowKinds;
    @Autowired private InflowKindRepository inflowKindRepository;
    @Autowired private TransactionGroupingService grouping;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;

    private UUID userId;
    private UUID accountId;
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("payee-join-everywhere-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Payee Join Everywhere User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Everywhere Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
    }

    /** A payment as an import leaves it: not sorted by hand, waiting for a category. */
    private Transaction waiting(String narration, String type, int amount, int daysAgo) {
        TransactionDto t = transactionService.create(userId, new TransactionDto.CreateRequest(accountId, "Other",
                today.minusDays(daysAgo), narration, BigDecimal.valueOf(amount), type, List.of()));
        jdbc.update("""
                UPDATE transactions SET category_manually_set = false, needs_category_review = true,
                       counterparty_type = 'BUSINESS', decision_source = 'KEYWORD_MATCH', merchant_id = NULL WHERE id = ?""", t.id());
        return transactionRepository.findById(t.id()).orElseThrow();
    }

    private void join() {
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)",
                userId, CounterpartyTyping.of(BY_NAME).key(), CounterpartyTyping.of(BY_ID).key());
    }

    private UUID categoryOf(Transaction t) {
        return transactionRepository.findById(t.getId()).orElseThrow().getCategoryId();
    }

    @Test
    void quickSortAsksOnceForAJoinedPayee_andTheAnswerFilesEverySpelling() {
        Transaction byId = waiting(BY_ID, "EXPENSE", 300, 4);
        Transaction byName = waiting(BY_NAME, "EXPENSE", 200, 3);
        int apart = quickSort.batch(userId, 0).questions().size();
        join();

        List<QuickSortDto.Question> questions = quickSort.batch(userId, 0).questions();

        assertThat(questions).hasSize(apart - 1);
        QuickSortDto.Question q = questions.stream().filter(x -> x.payments() == 2).findFirst().orElseThrow();
        assertThat(q.total()).isEqualByComparingTo("500");
        assertThat(q.allPayments()).isEqualTo(2);

        quickSort.answer(userId, new QuickSortDto.AnswerRequest(q.anchorTransactionId(), "Groceries", q.kind(), null, null));

        assertThat(categoryOf(byId)).isNotNull().isEqualTo(categoryOf(byName));
        assertThat(transactionRepository.findById(byName.getId()).orElseThrow().isNeedsCategoryReview()).isFalse();
    }

    @Test
    void seeAllListsEverySpelling() {
        Transaction byId = waiting(BY_ID, "EXPENSE", 300, 4);
        waiting(BY_NAME, "EXPENSE", 200, 3);
        join();

        var page = transactionService.search(userId, new TransactionDto.FilterRequest(null, null, null, null, null, null,
                null, null, null, 0, 20, null, null, null, null, byId.getId()));

        assertThat(page.content()).hasSize(2);
    }

    @Test
    void aMoneyInKindForOneSpellingCountsForBoth_andClearingItClearsBoth() {
        InflowKind kind = new InflowKind();
        kind.setUserId(userId);
        kind.setName("Rent from tenant");
        kind.setCountsAsIncome(true);
        UUID kindId = inflowKindRepository.save(kind).getId();
        Transaction byId = waiting(BY_ID, "INCOME", 900, 4);
        Transaction byName = waiting(BY_NAME, "INCOME", 900, 3);
        join();

        inflowKinds.setChoice(userId, byName.getId(), new InflowDtos.SetChoiceRequest(kindId, InflowChoices.Scope.SENDER));

        InflowDtos.CountsAsDto counts = inflowKinds.countsAs(userId, byId.getId());
        assertThat(counts.kind()).isNotNull();
        assertThat(counts.appliedBy()).isEqualTo("SENDER");
        assertThat(counts.senderRowCount()).isEqualTo(2);
        assertThat(transactionRepository.findById(byId.getId()).orElseThrow().isNeedsCategoryReview()).isFalse();

        inflowKinds.clearChoice(userId, byId.getId(), InflowChoices.Scope.SENDER);

        assertThat(inflowKinds.countsAs(userId, byName.getId()).kind()).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sender_inflow_rules WHERE user_id = ?", Integer.class, userId)).isZero();
    }

    @Test
    void aJoinedPayeeIsOneReviewGroup() {
        waiting(BY_ID, "EXPENSE", 300, 4);
        waiting(BY_NAME, "EXPENSE", 200, 3);
        assertThat(grouping.groupNeedsReviewByCounterparty(userId)).isEmpty();
        join();

        assertThat(grouping.groupNeedsReviewByCounterparty(userId)).singleElement()
                .satisfies(g -> assertThat(g.transactionIds()).hasSize(2));
    }
}
