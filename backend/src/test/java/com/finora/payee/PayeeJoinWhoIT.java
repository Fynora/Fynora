package com.finora.payee;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.transactions.CounterpartyAnswerService;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import com.finora.transactions.UnknownPayees;
import com.finora.util.CounterpartyType;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Payee joins design, sections 7 and 8, for "who is this?": a join types every spelling of a payee
 * alike, and undoing it gives each spelling back exactly what it had. Synthetic narrations whose keys
 * the classifier derives: a UPI id for the main payee, a name for the other spelling.
 */
class PayeeJoinWhoIT extends AbstractIntegrationTest {

    private static final String MAIN = "UPI/Qzx Store/qzxstore@ybl/REF901";
    private static final String OTHER = "UPI-QZX STORE OWNER-REF902";

    @Autowired private PayeeJoinService joins;
    @Autowired private CounterpartyAnswerService answers;
    @Autowired private TransactionService transactionService;
    @Autowired private UnknownPayees unknownPayees;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;

    private UUID userId;
    private UUID accountId;
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(joins, "offered", true);
        User u = new User();
        u.setEmail("payee-join-who-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Payee Join Who User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Who Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
    }

    @AfterEach
    void switchOff() {
        ReflectionTestUtils.setField(joins, "offered", true);
    }

    private Transaction paid(String narration, int daysAgo) {
        return paidOn(narration, today.minusDays(daysAgo));
    }

    private Transaction paidOn(String narration, LocalDate date) {
        TransactionDto t = transactionService.create(userId, new TransactionDto.CreateRequest(accountId, "Other",
                date, narration, new BigDecimal("120.00"), "EXPENSE", List.of()));
        return transactionRepository.findById(t.id()).orElseThrow();
    }

    /** Every row's type and flag, by id: what "exactly as before" is compared on. */
    private Map<UUID, String> typing() {
        Map<UUID, String> out = new TreeMap<>();
        for (Transaction t : transactionRepository.findByUserId(userId)) {
            out.put(t.getId(), t.getCounterpartyKey() + "|" + t.getCounterpartyType() + "|" + t.isCounterpartyTypeSetByCustomer());
        }
        return out;
    }

    private Transaction reload(Transaction t) {
        return transactionRepository.findById(t.getId()).orElseThrow();
    }

    private void saved(String narration, CounterpartyType type) {
        jdbc.update("INSERT INTO user_counterparty_answers (user_id, counterparty_key, counterparty_type) VALUES (?, ?, ?)",
                userId, CounterpartyTyping.of(narration).key(), type.name());
    }

    @Test
    void theKeysAreWhatThisTestAssumes() {
        assertThat(CounterpartyTyping.of(MAIN).key()).startsWith("vpa:");
        assertThat(CounterpartyTyping.of(OTHER).key()).startsWith("name:");
        assertThat(CounterpartyTyping.of(MAIN).key()).isNotEqualTo(CounterpartyTyping.of(OTHER).key());
    }

    @Test
    void joiningWithAnAnswerTypesEverySpelling_andUndoGivesBackExactlyWhatWasThere() {
        Transaction main = paid(MAIN, 5);
        Transaction other = paid(OTHER, 4);
        Map<UUID, String> before = typing();

        PayeeJoinDtos.JoinDto made = joins.join(userId, other.getId(), main.getId(), CounterpartyType.BUSINESS);

        assertThat(reload(main).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(reload(other).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(reload(other).isCounterpartyTypeSetByCustomer()).isTrue();

        joins.undo(userId, made.id());

        assertThat(typing()).isEqualTo(before);
    }

    @Test
    void aSpellingsOwnAnswerReachesTheOther_andComesBackAloneOnUndo() {
        saved(OTHER, CounterpartyType.GOVERNMENT);
        Transaction main = paid(MAIN, 5);
        Transaction other = paid(OTHER, 4);
        Map<UUID, String> before = typing();
        assertThat(reload(other).getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);

        PayeeJoinDtos.JoinDto made = joins.join(userId, other.getId(), main.getId(), null);

        assertThat(reload(main).getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);

        joins.undo(userId, made.id());

        assertThat(typing()).isEqualTo(before);
    }

    @Test
    void changeWhileJoinedIsSavedForEverySpelling_andStaysOnBothAfterUndo() {
        Transaction main = paid(MAIN, 5);
        Transaction other = paid(OTHER, 4);
        PayeeJoinDtos.JoinDto made = joins.join(userId, other.getId(), main.getId(), CounterpartyType.BUSINESS);

        answers.answer(userId, main.getId(), CounterpartyType.PERSON);

        assertThat(reload(other).getCounterpartyType()).isEqualTo(CounterpartyType.PERSON);
        assertThat(jdbc.queryForObject("SELECT who_type FROM payee_joins WHERE id = ?", String.class, made.id())).isNull();
        assertThat(jdbc.queryForList("SELECT counterparty_type FROM user_counterparty_answers WHERE user_id = ?", String.class, userId))
                .containsExactly("PERSON", "PERSON");

        joins.undo(userId, made.id());

        assertThat(reload(main).getCounterpartyType()).isEqualTo(CounterpartyType.PERSON);
        assertThat(reload(other).getCounterpartyType()).isEqualTo(CounterpartyType.PERSON);
    }

    @Test
    void useAutomaticWhileJoinedClearsEverySpelling() {
        Transaction main = paid(MAIN, 5);
        Transaction other = paid(OTHER, 4);
        joins.join(userId, other.getId(), main.getId(), CounterpartyType.BUSINESS);
        answers.answer(userId, other.getId(), CounterpartyType.GOVERNMENT);

        answers.reset(userId, main.getId());

        assertThat(reload(main).getCounterpartyType()).isEqualTo(CounterpartyTyping.of(MAIN).type());
        assertThat(reload(other).getCounterpartyType()).isEqualTo(CounterpartyTyping.of(OTHER).type());
        assertThat(reload(other).isCounterpartyTypeSetByCustomer()).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM user_counterparty_answers WHERE user_id = ?", Integer.class, userId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payee_joins WHERE user_id = ? AND who_type IS NOT NULL", Integer.class, userId)).isZero();
    }

    @Test
    void aNewPaymentUnderEitherSpellingArrivesAnswered() {
        Transaction main = paid(MAIN, 5);
        Transaction other = paid(OTHER, 4);
        joins.join(userId, other.getId(), main.getId(), CounterpartyType.BUSINESS);

        Transaction later = paid("UPI-QZX STORE OWNER-REF903", 1);

        assertThat(later.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(later.isCounterpartyTypeSetByCustomer()).isTrue();
    }

    @Test
    void tellUsWhoListsAJoinedPayeeOnce() {
        // Both payments in one month, whatever today is: days 5 and 4 ago straddle a month on the 5th.
        YearMonth month = YearMonth.from(today).minusMonths(1);
        Transaction main = paidOn("UPI/Qzx Unknown/qzxunk@ybl/REF904", month.atDay(10));
        Transaction other = paidOn("NEFT-REF905-QZX UNKNOWN", month.atDay(11));
        jdbc.update("UPDATE transactions SET counterparty_type = 'UNKNOWN' WHERE user_id = ?", userId);
        int apart = unknownPayees.forMonth(userId, month).size();
        assertThat(apart).isEqualTo(2);

        joins.join(userId, other.getId(), main.getId(), null);

        assertThat(unknownPayees.forMonth(userId, month)).hasSize(apart - 1);
    }
}
