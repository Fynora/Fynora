package com.finora.payee;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.people.PeopleDtos;
import com.finora.people.PeopleService;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReportService;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import com.finora.util.CounterpartyType;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Payee joins design, section 12: a customer who joins two spellings, keeps using the app, and undoes
 * the join ends exactly where a twin customer who never joined does -- report totals, balances, every
 * payment's type and category, and everything saved per payee. Compared on values, not ids.
 */
class JoinUndoRoundTripIT extends AbstractIntegrationTest {

    private static final String BY_ID = "UPI/Qzx Ravi/qzxravi@ybl/REF971";
    private static final String BY_NAME = "UPI-QZX RAVI KUMAR-REF972";

    enum Saved { NONE, WHO_ON_OTHER, CATEGORY_ON_OTHER, KIND_ON_OTHER, ALL_ON_BOTH }

    @Autowired private PayeeJoinService joins;
    @Autowired private TransactionService transactionService;
    @Autowired private PeopleService people;
    @Autowired private ReportService reports;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;

    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);
    private final String idKey = CounterpartyTyping.of(BY_ID).key();
    private final String nameKey = CounterpartyTyping.of(BY_NAME).key();

    @BeforeEach
    void switchOn() {
        ReflectionTestUtils.setField(joins, "offered", true);
    }

    @AfterEach
    void switchOff() {
        ReflectionTestUtils.setField(joins, "offered", false);
    }

    private record Customer(UUID userId, UUID accountId) {}

    private Customer newCustomer() {
        User u = new User();
        u.setEmail("join-round-trip-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Round Trip User");
        UUID userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Round Trip Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return new Customer(userId, accountRepository.save(a).getId());
    }

    private Transaction pay(Customer c, String narration, String type, int amount, int daysAgo) {
        TransactionDto t = transactionService.create(c.userId(), new TransactionDto.CreateRequest(c.accountId(), "Other",
                today.minusDays(daysAgo), narration, BigDecimal.valueOf(amount), type, List.of()));
        return transactionRepository.findById(t.id()).orElseThrow();
    }

    private void seed(Customer c, Saved saved) {
        if (saved == Saved.WHO_ON_OTHER || saved == Saved.ALL_ON_BOTH) {
            answer(c, nameKey, "GOVERNMENT");
            if (saved == Saved.ALL_ON_BOTH) answer(c, idKey, "BUSINESS");
        }
        if (saved == Saved.CATEGORY_ON_OTHER || saved == Saved.ALL_ON_BOTH) {
            remember(c, nameKey, "Groceries");
            if (saved == Saved.ALL_ON_BOTH) remember(c, idKey, "Dining");
        }
        if (saved == Saved.KIND_ON_OTHER || saved == Saved.ALL_ON_BOTH) {
            UUID kind = UUID.randomUUID();
            jdbc.update("INSERT INTO inflow_kinds (id, user_id, name, counts_as_income) VALUES (?, ?, 'Rent from tenant', true)", kind, c.userId());
            jdbc.update("INSERT INTO sender_inflow_rules (user_id, counterparty_key, inflow_kind_id) VALUES (?, ?, ?)", c.userId(), nameKey, kind);
            if (saved == Saved.ALL_ON_BOTH) {
                jdbc.update("INSERT INTO sender_inflow_rules (user_id, counterparty_key, inflow_kind_id) VALUES (?, ?, ?)", c.userId(), idKey, kind);
            }
        }
    }

    private void answer(Customer c, String key, String type) {
        jdbc.update("INSERT INTO user_counterparty_answers (user_id, counterparty_key, counterparty_type) VALUES (?, ?, ?)", c.userId(), key, type);
    }

    private void remember(Customer c, String key, String categoryName) {
        UUID category = UUID.randomUUID();
        jdbc.update("INSERT INTO categories (id, user_id, name) VALUES (?, ?, ?)", category, c.userId(), categoryName);
        jdbc.update("""
                INSERT INTO user_merchant_category_resolution (user_id, counterparty_key, direction, category_id, resolved_at, chosen_by_user)
                VALUES (?, ?, 'EXPENSE', ?, now(), true)""", c.userId(), key, category);
    }

    /** What both customers do; {@code between} runs while the first one is joined. */
    private List<Transaction> history(Customer c, Saved saved) {
        seed(c, saved);
        List<Transaction> rows = new ArrayList<>();
        rows.add(pay(c, BY_NAME, "EXPENSE", 1000, 20));
        rows.add(pay(c, BY_ID, "INCOME", 400, 15));
        rows.add(pay(c, BY_ID, "EXPENSE", 150, 10));
        people.addEntry(c.userId(), new PeopleDtos.EntryRequest(rows.get(0).getId(), LoanEntry.Direction.LENT));
        return rows;
    }

    private void meanwhile(Customer c) {
        pay(c, "UPI-QZX RAVI KUMAR-REF973", "EXPENSE", 220, 5);
        pay(c, "UPI/Qzx Ravi/qzxravi@ybl/REF974", "INCOME", 300, 4);
    }

    /** Everything that must come back, by value. */
    private List<String> picture(Customer c) {
        List<String> out = new ArrayList<>();
        UUID u = c.userId();
        out.addAll(jdbc.queryForList("""
                SELECT t.description || '|' || t.amount || '|' || t.txn_type || '|' || coalesce(cat.name, '-') || '|'
                       || t.counterparty_key || '|' || t.counterparty_type || '|' || t.counterparty_type_set_by_customer
                       || '|' || t.needs_category_review || '|' || coalesce(t.inflow_kind_id::text, '-')
                FROM transactions t LEFT JOIN categories cat ON cat.id = t.category_id
                WHERE t.user_id = ? AND t.deleted_at IS NULL ORDER BY 1""", String.class, u));
        out.addAll(jdbc.queryForList("SELECT 'answer|' || counterparty_key || '|' || counterparty_type FROM user_counterparty_answers WHERE user_id = ? ORDER BY 1", String.class, u));
        out.addAll(jdbc.queryForList("""
                SELECT 'category|' || r.counterparty_key || '|' || r.direction || '|' || c.name || '|' || r.chosen_by_user
                FROM user_merchant_category_resolution r JOIN categories c ON c.id = r.category_id WHERE r.user_id = ? ORDER BY 1""", String.class, u));
        out.addAll(jdbc.queryForList("""
                SELECT 'kind|' || r.counterparty_key || '|' || k.name FROM sender_inflow_rules r JOIN inflow_kinds k ON k.id = r.inflow_kind_id
                WHERE r.user_id = ? ORDER BY 1""", String.class, u));
        out.addAll(jdbc.queryForList("SELECT 'loan|' || person_key || '|' || direction || '|' || amount FROM loan_entries WHERE user_id = ? ORDER BY 1", String.class, u));
        out.addAll(jdbc.queryForList("SELECT 'join|' || payee_key FROM payee_joins WHERE user_id = ? ORDER BY 1", String.class, u));
        for (YearMonth m : List.of(YearMonth.from(today), YearMonth.from(today.minusDays(20)))) {
            var r = reports.forMonth(u, m.toString());
            out.add("report|" + m + "|" + r.income().stripTrailingZeros().toPlainString() + "|" + r.expense().stripTrailingZeros().toPlainString());
        }
        for (PeopleDtos.PersonDto p : people.people(u)) out.add("person|" + p.personKey() + "|" + p.owedToUser().stripTrailingZeros().toPlainString());
        // Inflow kind ids differ per customer: compare whether one is set, not which.
        return out.stream().map(s -> s.replaceAll("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<id>")).toList();
    }

    @ParameterizedTest
    @EnumSource(Saved.class)
    void joiningAndUndoingLeavesExactlyWhatANeverJoinedTwinHas(Saved saved) {
        Customer joined = newCustomer();
        Customer twin = newCustomer();
        List<Transaction> rows = history(joined, saved);
        history(twin, saved);

        PayeeJoinDtos.JoinDto made = joins.join(joined.userId(), rows.get(0).getId(), rows.get(1).getId(), null);
        meanwhile(joined);
        joins.undo(joined.userId(), made.id());
        meanwhile(twin);

        List<String> mine = picture(joined);
        List<String> theirs = picture(twin);
        // Nothing the twin has is missing.
        assertThat(theirs).allSatisfy(line -> assertThat(mine).contains(line));
        // The only extras are what was saved while joined, which stays on both spellings (design,
        // section 8): the same saved item the twin holds under the other spelling.
        List<String> extra = new ArrayList<>(mine);
        theirs.forEach(extra::remove);
        assertThat(extra).allSatisfy(line -> {
            assertThat(line).startsWith("category|");
            String otherSpelling = line.contains(nameKey) ? line.replace(nameKey, idKey) : line.replace(idKey, nameKey);
            assertThat(theirs).as("a copy of what the twin saved under the other spelling").contains(otherSpelling);
        });
    }

    @Test
    void aJoinAndItsUndoWithNothingBetweenChangeNothing_evenWithAWhoAnswer() {
        Customer c = newCustomer();
        List<Transaction> rows = history(c, Saved.ALL_ON_BOTH);
        List<String> before = picture(c);

        PayeeJoinDtos.JoinDto made = joins.join(c.userId(), rows.get(0).getId(), rows.get(1).getId(), CounterpartyType.PERSON);
        assertThat(picture(c)).isNotEqualTo(before);
        joins.undo(c.userId(), made.id());

        assertThat(picture(c)).isEqualTo(before);
    }

    @Test
    void aChainOfThreeUndoneInEitherOrderGivesBackTheStart() {
        for (boolean firstLinkFirst : new boolean[] {true, false}) {
            Customer c = newCustomer();
            List<Transaction> rows = history(c, Saved.WHO_ON_OTHER);
            Transaction third = pay(c, "NEFT-REF975-QZX RAVI K", "EXPENSE", 90, 8);
            List<String> before = picture(c);

            PayeeJoinDtos.JoinDto one = joins.join(c.userId(), rows.get(0).getId(), rows.get(1).getId(), null);
            PayeeJoinDtos.JoinDto two = joins.join(c.userId(), third.getId(), rows.get(1).getId(), CounterpartyType.BUSINESS);
            joins.undo(c.userId(), (firstLinkFirst ? one : two).id());
            joins.undo(c.userId(), (firstLinkFirst ? two : one).id());

            assertThat(picture(c)).as("undoing the %s link first", firstLinkFirst ? "first" : "second").isEqualTo(before);
        }
    }
}
