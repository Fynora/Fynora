package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.InsightAcknowledgementDto;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.SplitRule;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.SplitRuleRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.InsightAcknowledgementService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * People Part 15 against the real database: the card reads only the latest live upload, "Got it" hides
 * it, the next upload replaces it, and a statement without dates falls back to its payments' dates.
 *
 * <p>September's rent of 30,000 (Rent) on the 1st with the flatmate's 7,500 share on the 4th, both from
 * an earlier upload; an every-month rule for the flatmate.
 */
class UploadNewsIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private InsightAcknowledgementService acks;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private StatementImportRepository statementImports;
    @Autowired private SplitRuleRepository splitRules;
    @Autowired private BillSplitService splits;

    private static final String FLATMATE = "vpa:flatmate.a";
    private static final String OWNER = "vpa:owner.b";
    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    private static final LocalDate OCT_1 = LocalDate.of(2026, 10, 1);

    private UUID userId;
    private UUID accountId;
    private Category rent;
    private StatementImport september;

    @BeforeEach
    void setUp() {
        userId = user("upload-news");
        accountId = account(userId);
        rent = new Category();
        rent.setUserId(userId);
        rent.setName("Rent");
        rent = categoryRepository.save(rent);
        september = upload(userId, accountId, SEP_1, SEP_1.plusMonths(1).minusDays(1), Instant.now().minus(2, ChronoUnit.DAYS));
        txn(Transaction.Type.EXPENSE, 30000, OWNER, SEP_1, september);
        txn(Transaction.Type.INCOME, 7500, FLATMATE, SEP_1.plusDays(3), september);
        splitRules.save(new SplitRule(userId, FLATMATE, rent.getId(), OWNER, null));
    }

    private UUID user(String tag) {
        User u = new User();
        u.setEmail(tag + "-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Upload News User");
        u.setPhoneVerified(true);
        return userRepository.save(u).getId();
    }

    private UUID account(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Upload News Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accountRepository.save(a).getId();
    }

    private StatementImport upload(UUID owner, UUID account, LocalDate from, LocalDate to, Instant at) {
        StatementImport s = new StatementImport();
        s.setUserId(owner);
        s.setAccountId(account);
        s.setFileName("statement.csv");
        s.setObjectKey("statements/" + UUID.randomUUID());
        s.setStatementPeriodStart(from);
        s.setStatementPeriodEnd(to);
        s.setImportedAt(at);
        return statementImports.save(s);
    }

    private Transaction txn(Transaction.Type type, int amount, String key, LocalDate day, StatementImport from) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(day);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(rent.getId());
        t.setCategoryManuallySet(true);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setStatementImportId(from.getId());
        return transactionRepository.save(t);
    }

    /** October's statement: the rent, and whether the flatmate's share came. */
    private StatementImport october(boolean shareCame, Instant at) {
        StatementImport oct = upload(userId, accountId, OCT_1, OCT_1.plusMonths(1).minusDays(1), at);
        txn(Transaction.Type.EXPENSE, 30000, OWNER, OCT_1, oct);
        if (shareCame) txn(Transaction.Type.INCOME, 7500, FLATMATE, OCT_1.plusDays(3), oct);
        return oct;
    }

    @Test
    void theLatestUploadsRuleSharesAreListed() {
        StatementImport oct = october(true, Instant.now());

        UploadNews.UploadNewsDto news = people.uploadNews(userId);

        assertThat(news.uploadKey()).isEqualTo(oct.getId().toString());
        assertThat(news.from()).isEqualTo(OCT_1);
        assertThat(news.linked()).singleElement().satisfies(l -> {
            assertThat(l.billLabel()).isEqualTo("Rent");
            assertThat(l.billDate()).isEqualTo(OCT_1);
            assertThat(l.shares()).isEqualTo(1);
            assertThat(l.amount()).isEqualByComparingTo("7500");
        });
        assertThat(news.missing()).isEmpty();
    }

    @Test
    void aShareThatDidNotComeIsMissing() {
        october(false, Instant.now());

        UploadNews.UploadNewsDto news = people.uploadNews(userId);

        assertThat(news.linked()).isEmpty();
        assertThat(news.missing()).singleElement().satisfies(m -> {
            assertThat(m.kind()).isEqualTo("SHARE");
            assertThat(m.due()).isEqualTo(OCT_1.plusDays(3));
            assertThat(m.forLabel()).isEqualTo("Rent");
        });
    }

    @Test
    void gotItHidesItAndTheNextUploadBringsItBack() {
        StatementImport oct = october(true, Instant.now().minus(1, ChronoUnit.HOURS));
        acks.acknowledge(userId, new InsightAcknowledgementDto("UPLOAD_NEWS", oct.getId().toString()));
        assertThat(people.uploadNews(userId)).isNull();

        StatementImport nov = upload(userId, accountId, LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30), Instant.now());
        txn(Transaction.Type.EXPENSE, 30000, OWNER, LocalDate.of(2026, 11, 1), nov);

        UploadNews.UploadNewsDto news = people.uploadNews(userId);
        assertThat(news.uploadKey()).isEqualTo(nov.getId().toString());
        assertThat(news.missing()).extracting(UploadNews.MissingLine::due).containsExactly(LocalDate.of(2026, 11, 4));
    }

    @Test
    void aReplacedUploadIsSkipped() {
        StatementImport oct = october(false, Instant.now());
        oct.setSupersededBy(september.getId());
        statementImports.save(oct);

        // September's upload is the latest live one: its share came, by the rule.
        UploadNews.UploadNewsDto news = people.uploadNews(userId);
        assertThat(news.uploadKey()).isEqualTo(september.getId().toString());
        assertThat(news.missing()).isEmpty();
    }

    @Test
    void aStatementWithoutDatesUsesItsPaymentsDates() {
        StatementImport oct = upload(userId, accountId, null, null, Instant.now());
        txn(Transaction.Type.EXPENSE, 30000, OWNER, OCT_1, oct);
        txn(Transaction.Type.EXPENSE, 100, OWNER, LocalDate.of(2026, 10, 20), oct);

        UploadNews.UploadNewsDto news = people.uploadNews(userId);

        assertThat(news.from()).isEqualTo(OCT_1);
        assertThat(news.to()).isEqualTo(LocalDate.of(2026, 10, 20));
        assertThat(news.missing()).extracting(UploadNews.MissingLine::due).containsExactly(OCT_1.plusDays(3));
    }

    @Test
    void deletingTheLatestUploadDoesNotBringBackTheOneBefore() {
        StatementImport oct = october(false, Instant.now());
        assertThat(people.uploadNews(userId)).isNotNull();

        statementImports.delete(oct);

        // September's card was replaced long ago; it must not come back.
        assertThat(people.uploadNews(userId)).isNull();
    }

    @Test
    void aRepeatedSplitsUnpaidPartIsMissingOnItsOwnDueDate() {
        StatementImport oct = october(true, Instant.now());
        // A payment to the friend earlier makes them someone Fynora knows.
        txn(Transaction.Type.EXPENSE, 200, "vpa:friend.k", SEP_1.plusDays(10), september);
        Transaction dinner = txn(Transaction.Type.EXPENSE, 3000, "vpa:cafe.d", LocalDate.of(2026, 10, 12), oct);
        splits.save(userId, dinner.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, "vpa:friend.k", null, null, null)), true,
                null, LocalDate.of(2026, 10, 20), true));

        UploadNews.UploadNewsDto news = people.uploadNews(userId);

        assertThat(news.missing()).singleElement().satisfies(m -> {
            assertThat(m.kind()).isEqualTo("PART");
            assertThat(m.due()).isEqualTo(LocalDate.of(2026, 10, 20));
            assertThat(m.billDate()).isEqualTo(LocalDate.of(2026, 10, 12));
            assertThat(m.amount()).isEqualByComparingTo("1500");
        });
    }

    @Test
    void someoneWithNoUploadHearsNothing() {
        UUID other = user("upload-news-other");
        account(other);

        assertThat(people.uploadNews(other)).isNull();
    }
}
