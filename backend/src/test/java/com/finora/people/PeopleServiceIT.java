package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** PeopleService's writes (spec §5, §7), against the real database and the real figures. */
class PeopleServiceIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private PeopleData peopleData;
    @Autowired private com.finora.service.FynNameShields nameShields;
    @Autowired private com.finora.service.InsightsService insightsService;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
    @Autowired private ReportService reportService;
    @Autowired private com.finora.inflow.InflowKindService inflowKindService;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;

    private UUID userId;
    private UUID accountId;
    private Category rent;
    private final YearMonth month = YearMonth.now();

    @BeforeEach
    void setUp() {
        userId = newUser();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("People Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        rent = new Category();
        rent.setUserId(userId);
        rent.setName("Rent");
        rent = categoryRepository.save(rent);
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("people-service-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("People Service User");
        return userRepository.save(u).getId();
    }

    private Transaction txn(Transaction.Type type, int amount, String key, UUID categoryId) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(month.atDay(1));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private BigDecimal monthSpend() {
        return reportService.forMonth(userId, month.toString()).expense();
    }

    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }

    @Test
    void linkDefaultsToCap() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:flatmate.a", rent.getId());
        PeopleDtos.ShareDto share = people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        assertThat(share.amount()).isEqualByComparingTo("1000");
    }

    // ---- People spec Part 11: several shares at once ----

    private List<BigDecimal> sharedAmounts(Transaction bill) {
        return people.billShares(userId, bill.getId()).stream().map(PeopleDtos.ShareDto::amount).toList();
    }

    private static BigDecimal bd(String v) { return new BigDecimal(v); }

    @Test
    void linkAllLinksInTheOrderGivenEachCappedByWhatIsLeft() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 2000, "vpa:owner.b", rent.getId());
        Transaction a = txn(Transaction.Type.INCOME, 800, "vpa:flatmate.a", rent.getId());
        Transaction b = txn(Transaction.Type.INCOME, 700, "vpa:flatmate.b", rent.getId());
        Transaction c = txn(Transaction.Type.INCOME, 900, "vpa:flatmate.c", rent.getId());
        BigDecimal before = monthSpend();

        List<PeopleDtos.ShareDto> linked = people.linkAll(userId,
                new PeopleDtos.LinkSharesRequest(bill.getId(), List.of(a.getId(), b.getId(), c.getId())));

        assertThat(linked).extracting(PeopleDtos.ShareDto::creditId).containsExactly(a.getId(), b.getId(), c.getId());
        assertThat(linked).extracting(PeopleDtos.ShareDto::amount)
                .usingElementComparator(BigDecimal::compareTo).containsExactly(bd("800"), bd("700"), bd("500"));
        assertThat(sharedAmounts(bill)).usingElementComparator(BigDecimal::compareTo)
                .containsExactlyInAnyOrder(bd("800"), bd("700"), bd("500"));
        assertThat(monthSpend()).isEqualByComparingTo(before.subtract(bd("2000")));
    }

    @Test
    void linkAllLinksNoneWhenTheBillIsCoveredBeforeTheLast() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction a = txn(Transaction.Type.INCOME, 600, "vpa:flatmate.a", rent.getId());
        Transaction b = txn(Transaction.Type.INCOME, 500, "vpa:flatmate.b", rent.getId());
        Transaction c = txn(Transaction.Type.INCOME, 300, "vpa:flatmate.c", rent.getId());
        BigDecimal before = monthSpend();

        assertThatThrownBy(() -> people.linkAll(userId,
                new PeopleDtos.LinkSharesRequest(bill.getId(), List.of(a.getId(), b.getId(), c.getId()))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOTHING_LEFT));
        assertThat(sharedAmounts(bill)).isEmpty();
        assertThat(monthSpend()).isEqualByComparingTo(before);
    }

    @Test
    void linkAllLinksNoneWhenOneIsRefused() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction a = txn(Transaction.Type.INCOME, 400, "vpa:flatmate.a", rent.getId());
        Transaction refund = txn(Transaction.Type.INCOME, 300, "vpa:flatmate.b", rent.getId());
        refund.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        transactionRepository.save(refund);
        // The first credit's paid-back answer, which its share would replace, must come back too.
        people.addEntry(userId, new PeopleDtos.EntryRequest(a.getId(), LoanEntry.Direction.PAID_BACK));

        assertThatThrownBy(() -> people.linkAll(userId,
                new PeopleDtos.LinkSharesRequest(bill.getId(), List.of(a.getId(), refund.getId()))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_PLAIN));
        assertThat(sharedAmounts(bill)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM loan_entries WHERE txn_id = ?", Integer.class, a.getId()))
                .isEqualTo(1);
    }

    @Test
    void linkAllLinksNoneOfAnotherUsersMoney() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction a = txn(Transaction.Type.INCOME, 400, "vpa:flatmate.a", rent.getId());
        UUID mine = userId;
        UUID myAccount = accountId;
        userId = newUser();
        Account other = new Account();
        other.setUserId(userId);
        other.setName("Other Savings");
        other.setAccountType(Account.Type.SAVINGS);
        other.setBalance(BigDecimal.valueOf(1000));
        accountId = accountRepository.save(other).getId();
        Transaction stranger = txn(Transaction.Type.INCOME, 300, "vpa:flatmate.x", null);
        userId = mine;
        accountId = myAccount;

        assertThatThrownBy(() -> people.linkAll(userId,
                new PeopleDtos.LinkSharesRequest(bill.getId(), List.of(a.getId(), stranger.getId()))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThat(sharedAmounts(bill)).isEmpty();
    }

    @Test
    void linkAllTakesACreditGivenTwiceOnce() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction a = txn(Transaction.Type.INCOME, 400, "vpa:flatmate.a", rent.getId());

        List<PeopleDtos.ShareDto> linked = people.linkAll(userId,
                new PeopleDtos.LinkSharesRequest(bill.getId(), List.of(a.getId(), a.getId())));

        assertThat(linked).hasSize(1);
        assertThat(sharedAmounts(bill)).usingElementComparator(BigDecimal::compareTo).containsExactly(bd("400"));
    }

    @Test
    void linkRefusesTheWrongWayRound() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 500, "vpa:flatmate.a", rent.getId());
        assertThatThrownBy(() -> people.link(userId, new PeopleDtos.LinkShareRequest(bill.getId(), credit.getId(), null)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_WRONG_DIRECTION));
    }

    @Test
    void anotherUsersTransactionIsNotFound() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 500, "vpa:flatmate.a", rent.getId());
        UUID stranger = newUser();
        assertThatThrownBy(() -> people.link(stranger, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
    }

    @Test
    void linkThenUndoRestoresFigures() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 30000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 7500, "vpa:flatmate.a", rent.getId());
        BigDecimal before = monthSpend();
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        assertThat(monthSpend()).isEqualByComparingTo("22500");
        people.unlink(userId, credit.getId(), bill.getId());
        assertThat(monthSpend()).isEqualByComparingTo(before);
    }

    @Test
    void entryOnAWeakKeyIsRefused() {
        Transaction credit = txn(Transaction.Type.INCOME, 500, "cut:abc", null);
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
    }

    /** A user whose only expense is a payment answered as lent has data: Insights shows that month
     *  as a quiet one (nothing spent), not "Upload or add transactions", and names the month so the
     *  apps show it rather than their empty screen. */
    @Test
    void insightsShowAQuietMonthWhenEveryExpenseIsLent() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));

        com.finora.dto.InsightsDto insights = insightsService.build(userId, null);

        assertThat(insights.sentences()).noneMatch(s -> s.contains("Upload or add transactions"));
        assertThat(insights.sentences()).anyMatch(s -> s.contains("total spend was ₹0 across 0 categories"));
        assertThat(insights.reportingMonth()).isEqualTo(month.toString());
    }

    /** Paying back what the user borrowed is not spending either: the same quiet month, not the prompt. */
    @Test
    void insightsShowAQuietMonthWhenEveryExpenseIsPayingBack() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 800, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        Transaction repaid = txn(Transaction.Type.EXPENSE, 800, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(repaid.getId(), LoanEntry.Direction.REPAID));

        com.finora.dto.InsightsDto insights = insightsService.build(userId, null);

        assertThat(insights.sentences()).noneMatch(s -> s.contains("Upload or add transactions"));
        assertThat(insights.reportingMonth()).isEqualTo(month.toString());
    }

    /** A month the user picks is shown as that month, quiet, even when their only expense (lent) is in
     *  another month. */
    @Test
    void insightsShowAPickedMonthQuietlyWhenEveryExpenseIsLent() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        String earlier = month.minusMonths(2).toString();

        com.finora.dto.InsightsDto insights = insightsService.build(userId, earlier);

        assertThat(insights.sentences()).noneMatch(s -> s.contains("Upload or add transactions"));
        assertThat(insights.reportingMonth()).isEqualTo(earlier);
    }

    /** The same for a bill the user's share covers in full: the flatmate paid it all back. */
    @Test
    void insightsShowAQuietMonthWhenEveryBillIsFullyShared() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));

        com.finora.dto.InsightsDto insights = insightsService.build(userId, null);

        assertThat(insights.sentences()).noneMatch(s -> s.contains("Upload or add transactions"));
        assertThat(insights.reportingMonth()).isEqualTo(month.toString());
    }

    /** With no expenses at all, the prompt to upload stays: nothing here was answered. */
    @Test
    void insightsStillPromptAnUploadWithNoExpensesAtAll() {
        txn(Transaction.Type.INCOME, 5000, "vpa:friend.k", null);

        com.finora.dto.InsightsDto insights = insightsService.build(userId, null);

        assertThat(insights.sentences()).containsExactly("Upload or add transactions to see spending insights.");
        assertThat(insights.reportingMonth()).isNull();
    }

    // ---- Part 6: "Yes, paid back" in one step ----

    private PeopleDtos.EntryDto paidBackWith(Transaction credit, Transaction lent) {
        return people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, null,
                lent.getId()));
    }

    @Test
    void paidBackWithLentTxnSavesBothInOneStep() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        Transaction credit = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);

        PeopleDtos.EntryDto saved = paidBackWith(credit, lent);

        assertThat(saved.direction()).isEqualTo(LoanEntry.Direction.PAID_BACK);
        assertThat(saved.lentEntryId()).isEqualTo(entryId(lent.getId(), LoanEntry.Direction.LENT));
        assertThat(entryId(credit.getId(), LoanEntry.Direction.PAID_BACK)).isEqualTo(saved.id());
        assertThat(people.people(userId)).isEmpty();
    }

    @Test
    void paidBackAloneCarriesNoLentEntry() {
        Transaction credit = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        assertThat(people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, null))
                .lentEntryId()).isNull();
    }

    /** The paid-back half is refused (the credit is a bill's share): the lent answer must not stay. */
    @Test
    void paidBackRefusedKeepsNoLentAnswer() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:cafe.x", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 300, "vpa:friend.k", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));

        assertThatThrownBy(() -> paidBackWith(credit, lent))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_CREDIT_ALREADY_SHARED));
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).isEmpty();
    }

    /** The lent half is refused (that payment is a bill other people paid shares of): neither is saved. */
    @Test
    void lentHalfRefusedSavesNeither() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", rent.getId());
        Transaction share = txn(Transaction.Type.INCOME, 500, "vpa:flatmate.a", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(share.getId(), lent.getId(), null));
        Transaction credit = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);

        assertThatThrownBy(() -> paidBackWith(credit, lent))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_BILL_ALREADY_SHARED));
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId())).isEmpty();
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).isEmpty();
    }

    /** The question was on screen while the user answered that earlier payment some other way: one
     *  request must not quietly replace their answer with Lent. Already Lent is fine (a second tap). */
    @Test
    void earlierPaymentWithAnotherAnswerIsNotOverwritten() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        Transaction repaid = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(repaid.getId(), LoanEntry.Direction.REPAID));
        Transaction credit = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);

        assertThatThrownBy(() -> paidBackWith(credit, repaid))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_ANSWERED));
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, repaid.getId()))
                .extracting(LoanEntry::getDirection).containsExactly(LoanEntry.Direction.REPAID);
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId())).isEmpty();

        Transaction lent = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        Transaction back = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        assertThat(paidBackWith(back, lent).lentEntryId()).isEqualTo(entryId(lent.getId(), LoanEntry.Direction.LENT));
    }

    /** The same for the repayment itself: answered Borrowed in another tab while the question was on
     *  screen, one request must not turn it into Paid back (nor answer the earlier payment). */
    @Test
    void repaymentWithAnotherAnswerIsNotOverwritten() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 900, "vpa:friend.k", null);
        Transaction credit = txn(Transaction.Type.INCOME, 900, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.BORROWED));

        assertThatThrownBy(() -> paidBackWith(credit, lent))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_ANSWERED));
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId()))
                .extracting(LoanEntry::getDirection).containsExactly(LoanEntry.Direction.BORROWED);
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).isEmpty();
    }

    /** A retry after a timeout the server had already saved: the same answers again, accepted, one each. */
    @Test
    void retryAfterBothWereSavedIsAccepted() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 400, "vpa:friend.k", null);
        Transaction credit = txn(Transaction.Type.INCOME, 400, "vpa:friend.k", null);
        paidBackWith(credit, lent);

        PeopleDtos.EntryDto again = paidBackWith(credit, lent);

        assertThat(again.lentEntryId()).isNotNull();
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).hasSize(1);
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId())).hasSize(1);
    }

    /** Any answer to an Insights question (fromQuestion) was asked while the payment had none: one given
     *  since, in another tab or on the person page, is the user's and is not replaced. The same answer
     *  again is fine, and without the flag (the payment row, the person page) an answer still changes. */
    @Test
    void anAnswerFromAQuestionNeverReplacesAnotherAnswer() {
        Transaction credit = txn(Transaction.Type.INCOME, 700, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.BORROWED));

        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(),
                LoanEntry.Direction.PAID_BACK, null, null, true)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_ANSWERED));
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId()))
                .extracting(LoanEntry::getDirection).containsExactly(LoanEntry.Direction.BORROWED);

        assertThat(people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(),
                LoanEntry.Direction.BORROWED, null, null, true)).direction()).isEqualTo(LoanEntry.Direction.BORROWED);

        Transaction lent = txn(Transaction.Type.EXPENSE, 300, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.REPAID));
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(),
                LoanEntry.Direction.LENT, null, null, true)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_ANSWERED));

        assertThat(people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK))
                .direction()).isEqualTo(LoanEntry.Direction.PAID_BACK);
    }

    @Test
    void lentTxnForAnotherPersonIsRefused() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:other.p", null);
        Transaction credit = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);

        assertThatThrownBy(() -> paidBackWith(credit, lent))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_THE_SAME_PERSON));
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId())).isEmpty();
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).isEmpty();
    }

    @Test
    void lentTxnMustBeMoneyOutAndOnlyWithPaidBack() {
        Transaction credit = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);
        Transaction otherCredit = txn(Transaction.Type.INCOME, 2000, "vpa:friend.k", null);
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);

        assertThatThrownBy(() -> paidBackWith(credit, otherCredit))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_WRONG_DIRECTION));
        assertThatThrownBy(() -> paidBackWith(credit, credit))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_WRONG_DIRECTION));
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(),
                LoanEntry.Direction.BORROWED, null, lent.getId())))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_WRONG_DIRECTION));
        for (Transaction t : List.of(credit, otherCredit, lent)) {
            assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, t.getId())).isEmpty();
        }
    }

    // ---- Part 8: rename a person ----

    /** People Part 9: which payment the person page's "Show all payments" is asked from. */
    @Test
    void aPersonsPageNamesTheirNewestPaymentInAnAccountTheUserStillHas() {
        assertThat(people.person(userId, "vpa:friend.k").paymentTxnId()).isNull();
        Transaction older = txn(Transaction.Type.EXPENSE, 100, "vpa:friend.k", null);
        older.setTxnDate(month.atDay(1).minusDays(9));
        transactionRepository.save(older);
        txn(Transaction.Type.EXPENSE, 100, "vpa:other.k", null);
        assertThat(people.person(userId, "vpa:friend.k").paymentTxnId()).isEqualTo(older.getId());
        Transaction newest = txn(Transaction.Type.INCOME, 300, "vpa:friend.k", null);
        assertThat(people.person(userId, "vpa:friend.k").paymentTxnId()).isEqualTo(newest.getId());

        // A closed account's payments are not on the list, so they are not a way to it either.
        Account closing = new Account();
        closing.setUserId(userId);
        closing.setName("Closing");
        closing.setAccountType(Account.Type.SAVINGS);
        closing.setBalance(BigDecimal.ONE);
        UUID closingId = accountRepository.save(closing).getId();
        Transaction inClosing = txn(Transaction.Type.EXPENSE, 100, "vpa:friend.k", null);
        inClosing.setAccountId(closingId);
        inClosing.setTxnDate(month.atDay(2));
        transactionRepository.save(inClosing);
        accountRepository.deleteById(closingId);
        assertThat(people.person(userId, "vpa:friend.k").paymentTxnId()).isEqualTo(newest.getId());

        transactionRepository.deleteById(older.getId());
        transactionRepository.deleteById(newest.getId());
        assertThat(people.person(userId, "vpa:friend.k").paymentTxnId()).isNull();

        // A key that can hold several people: the list would be empty, so there is no way to it.
        txn(Transaction.Type.EXPENSE, 100, "cut:abc", null);
        assertThat(people.person(userId, "cut:abc").paymentTxnId()).isNull();
    }

    private Transaction named(Transaction.Type type, int amount, String key, String merchant) {
        Transaction t = txn(type, amount, key, null);
        t.setMerchant(merchant);
        t.setTxnDate(java.time.LocalDate.now());
        return transactionRepository.save(t);
    }

    private void rename(String key, String name) {
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest(key, name));
    }

    /** The name the user gives replaces the bank's in every people label: the list, the page, a
     *  payment's person, a share, an Insights question. The page also keeps the bank's name. */
    @Test
    void renameShowsEverywhere() {
        Transaction lent = named(Transaction.Type.EXPENSE, 2000, "vpa:rahul.k", "RAHUL KUMAR S");
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        Transaction back = named(Transaction.Type.INCOME, 500, "vpa:rahul.k", "RAHUL KUMAR S");
        String bankName = people.person(userId, "vpa:rahul.k").label();

        rename("vpa:rahul.k", "Rahul");

        assertThat(people.people(userId)).extracting(PeopleDtos.PersonDto::label).containsExactly("Rahul");
        PeopleDtos.PersonDetailDto page = people.person(userId, "vpa:rahul.k");
        assertThat(page.label()).isEqualTo("Rahul");
        assertThat(page.bankLabel()).isEqualTo(bankName);
        assertThat(people.paymentPeople(userId, lent.getId()).person().label()).isEqualTo("Rahul");
        assertThat(people.suggestions(userId).items()).filteredOn(i -> "vpa:rahul.k".equals(i.personKey()))
                .isNotEmpty().allSatisfy(i -> assertThat(i.label()).isEqualTo("Rahul"));
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:cafe.x", rent.getId());
        Transaction share = named(Transaction.Type.INCOME, 300, "vpa:rahul.k", "RAHUL KUMAR S");
        share.setCategoryId(rent.getId());
        transactionRepository.save(share);
        assertThat(people.link(userId, new PeopleDtos.LinkShareRequest(share.getId(), bill.getId(), null)).label())
                .isEqualTo("Rahul");
        assertThat(back.getId()).isNotNull();
    }

    @Test
    void clearingGoesBackToTheBankName() {
        Transaction lent = named(Transaction.Type.EXPENSE, 2000, "vpa:rahul.k", "RAHUL KUMAR S");
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        String bankName = people.person(userId, "vpa:rahul.k").label();
        rename("vpa:rahul.k", "Rahul");

        rename("vpa:rahul.k", "   ");

        PeopleDtos.PersonDetailDto page = people.person(userId, "vpa:rahul.k");
        assertThat(page.label()).isEqualTo(bankName);
        assertThat(page.bankLabel()).isNull();
        assertThat(jdbc.queryForObject("SELECT display_name FROM person_settings WHERE user_id = ? AND person_key = ?",
                String.class, userId, "vpa:rahul.k")).isNull();
    }

    @Test
    void renameKeepsFamilyAndCreatesARowWithoutIt() {
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:mom.k", true));
        rename("vpa:mom.k", "Mom");
        assertThat(people.familyKeys(userId)).contains("vpa:mom.k");

        rename("vpa:new.p", "Neha");
        assertThat(people.familyKeys(userId)).doesNotContain("vpa:new.p");
        assertThat(jdbc.queryForObject("SELECT display_name FROM person_settings WHERE user_id = ? AND person_key = ?",
                String.class, userId, "vpa:new.p")).isEqualTo("Neha");
    }

    @Test
    void renameRefusesAKeyThatIsNotOnePerson() {
        assertThatThrownBy(() -> rename("cut:abc", "Someone"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
    }

    @Test
    void renameRefusesControlCharactersAndTooLong() {
        assertThatThrownBy(() -> rename("vpa:rahul.k", "Ra\u0007hul"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
        assertThatThrownBy(() -> rename("vpa:rahul.k", "x".repeat(61)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
        rename("vpa:rahul.k", "  " + "x".repeat(60) + "  ");
        assertThat(jdbc.queryForObject("SELECT display_name FROM person_settings WHERE user_id = ? AND person_key = ?",
                String.class, userId, "vpa:rahul.k")).isEqualTo("x".repeat(60));
    }

    private String storedName(String key) {
        return jdbc.queryForObject("SELECT display_name FROM person_settings WHERE user_id = ? AND person_key = ?",
                String.class, userId, key);
    }

    /** A name nobody can see is no name: it goes back to the bank's. */
    @Test
    void aNameWithNothingToSeeIsCleared() {
        for (String blank : List.of("\u00A0", "\u200B\u200B", "\u3164", " \u200D ", "\u2800", "\uFEFF")) {
            rename("vpa:rahul.k", "Rahul");
            rename("vpa:rahul.k", blank);
            assertThat(storedName("vpa:rahul.k")).as("U+%04X", (int) blank.charAt(0)).isNull();
        }
    }

    /** Text-direction marks could show a label backwards, line breaks split it, half a character is unreadable. */
    @Test
    void renameRefusesDirectionMarksLineBreaksAndBrokenCharacters() {
        for (String bad : List.of("Ra\u202Ehul", "\u2066Rahul", "Ra\u2028hul", "Ra\uD83Dhul", "Ra\nhul", "Ra\u200Ehul")) {
            assertThatThrownBy(() -> rename("vpa:rahul.k", bad))
                    .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
        }
    }

    /** Joiners are part of real names (Hindi) and emoji, and kept exactly. */
    @Test
    void renameKeepsIndianScriptsAndEmoji() {
        for (String good : List.of("\u0930\u093E\u0939\u0941\u0932", "\u0936\u094D\u200D\u092F\u093E\u092E",
                "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67 Home", "D'Souza & Co. 2")) {
            rename("vpa:rahul.k", good);
            assertThat(storedName("vpa:rahul.k")).isEqualTo(good);
        }
    }

    /** Pressing Save without editing must not freeze the bank's name as the user's. */
    @Test
    void theBanksOwnNameIsNotStored() {
        Transaction lent = named(Transaction.Type.EXPENSE, 2000, "vpa:rahul.k", "RAHUL KUMAR S");
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        rename("vpa:rahul.k", people.person(userId, "vpa:rahul.k").label());
        assertThat(storedName("vpa:rahul.k")).isNull();
        assertThat(people.person(userId, "vpa:rahul.k").bankLabel()).isNull();
    }

    /** Two people given one name stay two: their payments are never added into one "top merchant", and
     *  neither joins a shop of that name. */
    @Test
    void twoPeopleWithOneGivenNameAreNotAddedTogether() {
        named(Transaction.Type.EXPENSE, 4000, "vpa:rahul.a", "rahul a");
        named(Transaction.Type.EXPENSE, 3000, "vpa:rahul.b", "rahul b");
        named(Transaction.Type.EXPENSE, 1000, "vpa:shop.r", "Rahul");
        rename("vpa:rahul.a", "Rahul");
        rename("vpa:rahul.b", "Rahul");
        var top = insightsService.build(userId, month.toString()).topMerchant();
        assertThat(top.name()).isEqualTo("Rahul");
        assertThat(top.amount()).isEqualByComparingTo("4000");
    }

    /** "Unknown" is how Insights marks a payment with no name; a person called that still counts. */
    @Test
    void aPersonNamedUnknownIsStillTheTopMerchant() {
        named(Transaction.Type.EXPENSE, 4000, "vpa:rahul.a", "rahul a");
        rename("vpa:rahul.a", "Unknown");
        assertThat(insightsService.build(userId, month.toString()).topMerchant().amount()).isEqualByComparingTo("4000");
    }

    /** What the user calls someone is hidden from the AI like the name the bank prints. */
    @Test
    void aGivenNameIsHiddenFromTheAi() {
        rename("vpa:rahul.k", "Bablu Qzxfriend");
        rename("vpa:two.k", "\u0930\u093E\u0939\u0941\u0932");
        rename("vpa:three.k", "Rent");
        String sent = nameShields.forUser(userId).shield("Did bablu or Qzxfriend or \u0930\u093E\u0939\u0941\u0932 pay rent?");
        assertThat(sent).doesNotContainIgnoringCase("bablu").doesNotContainIgnoringCase("qzxfriend")
                .doesNotContain("\u0930\u093E\u0939\u0941\u0932").contains("rent");
    }

    /** Part 7: a split, its parts and their payments are the customer's data, exported and purged with People. */
    @Test
    void splitsAreExportedAndPurged() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 3000, "vpa:cafe.x", null);
        Transaction credit = txn(Transaction.Type.INCOME, 1200, "vpa:rahul.k", null);
        UUID splitId = jdbc.queryForObject("INSERT INTO bill_splits (user_id, bill_txn_id, mode) VALUES (?, ?, 'AMOUNT') RETURNING id",
                UUID.class, userId, bill.getId());
        UUID partId = jdbc.queryForObject("INSERT INTO split_parts (split_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'vpa:rahul.k', 0, 1200) RETURNING id", UUID.class, splitId, userId);
        jdbc.update("INSERT INTO split_payments (part_id, user_id, credit_txn_id, amount) VALUES (?, ?, ?, 1200)",
                partId, userId, credit.getId());

        assertThat(peopleData.exportFor(userId).splits()).singleElement().satisfies(s -> {
            assertThat(s.billTransactionId()).isEqualTo(bill.getId());
            assertThat(s.mode()).isEqualTo("AMOUNT");
            assertThat(s.parts()).singleElement().satisfies(part -> {
                assertThat(part.personKey()).isEqualTo("vpa:rahul.k");
                assertThat(part.amount()).isEqualByComparingTo("1200");
                assertThat(part.payments()).singleElement().satisfies(pay -> {
                    assertThat(pay.creditTransactionId()).isEqualTo(credit.getId());
                    assertThat(pay.amount()).isEqualByComparingTo("1200");
                });
            });
        });
        assertThat(peopleData.exportFor(userId).size()).isGreaterThanOrEqualTo(1);

        transactions.executeWithoutResult(tx -> peopleData.deleteByUserId(userId));

        for (String table : List.of("bill_splits", "split_parts", "split_payments")) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE user_id = ?", Integer.class, userId))
                    .as(table).isZero();
        }
    }

    /** Part 12: whether a split or a repeat is a reimbursement is exported with it. */
    @Test
    void aReimbursableSplitAndRepeatSayItInTheExport() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 2400, "vpa:cab.x", null);
        UUID category = jdbc.queryForObject("INSERT INTO categories (user_id, name) VALUES (?, 'Reimb Travel') RETURNING id",
                UUID.class, userId);
        jdbc.update("INSERT INTO bill_splits (user_id, bill_txn_id, mode, user_parts, reimburse) VALUES (?, ?, 'PARTS', 0, TRUE)",
                userId, bill.getId());
        jdbc.update("INSERT INTO split_repeats (user_id, source_bill_txn_id, bill_category_id, bill_payee_key, from_date, mode, "
                + "user_parts, reimburse) VALUES (?, ?, ?, 'vpa:cab.x', ?, 'PARTS', 0, TRUE)",
                userId, bill.getId(), category, bill.getTxnDate());

        assertThat(peopleData.exportFor(userId).splits()).singleElement()
                .satisfies(s -> assertThat(s.reimburse()).isTrue());
        assertThat(peopleData.exportFor(userId).repeats()).singleElement()
                .satisfies(r -> assertThat(r.reimburse()).isTrue());
    }

    /** Part 7c: a repeat, its parts and the bills it looked at are the customer's data, exported and purged. */
    @Test
    void repeatsAreExportedAndPurged() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 3000, "vpa:owner.x", null);
        UUID category = jdbc.queryForObject("INSERT INTO categories (user_id, name) VALUES (?, 'Repeat Rent') RETURNING id",
                UUID.class, userId);
        UUID repeatId = jdbc.queryForObject("INSERT INTO split_repeats (user_id, source_bill_txn_id, bill_category_id, "
                + "bill_payee_key, from_date, mode) VALUES (?, ?, ?, 'vpa:owner.x', ?, 'EQUAL') RETURNING id",
                UUID.class, userId, bill.getId(), category, bill.getTxnDate());
        jdbc.update("INSERT INTO split_repeat_parts (repeat_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'vpa:rahul.k', 0, 1500)", repeatId, userId);
        jdbc.update("INSERT INTO split_repeat_bills (repeat_id, user_id, bill_txn_id, outcome) VALUES (?, ?, ?, 'SPLIT')",
                repeatId, userId, bill.getId());

        assertThat(peopleData.exportFor(userId).repeats()).singleElement().satisfies(r -> {
            assertThat(r.sourceBillTransactionId()).isEqualTo(bill.getId());
            assertThat(r.mode()).isEqualTo("EQUAL");
            assertThat(r.billPayeeKey()).isEqualTo("vpa:owner.x");
            assertThat(r.parts()).singleElement().satisfies(part -> {
                assertThat(part.personKey()).isEqualTo("vpa:rahul.k");
                assertThat(part.amount()).isEqualByComparingTo("1500");
            });
            assertThat(r.billsLookedAt()).singleElement().satisfies(b -> {
                assertThat(b.billTransactionId()).isEqualTo(bill.getId());
                assertThat(b.outcome()).isEqualTo("SPLIT");
            });
        });

        transactions.executeWithoutResult(tx -> peopleData.deleteByUserId(userId));

        for (String table : List.of("split_repeats", "split_repeat_parts", "split_repeat_bills")) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE user_id = ?", Integer.class, userId))
                    .as(table).isZero();
        }
    }

    /** Payee joins design, section 5: joins are the customer's data, exported and purged with People. */
    @Test
    void joinsAreExportedAndPurged() {
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, 'vpa:two.k', 'vpa:rahul.k')", userId);

        assertThat(peopleData.exportFor(userId).joins())
                .singleElement().satisfies(j -> {
                    assertThat(j.payeeKey()).isEqualTo("vpa:two.k");
                    assertThat(j.mainKey()).isEqualTo("vpa:rahul.k");
                });

        transactions.executeWithoutResult(tx -> peopleData.deleteByUserId(userId));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM payee_joins WHERE user_id = ?", Integer.class, userId)).isZero();
    }

    @Autowired private com.finora.service.ChangeStampService changeStamps;
    @Autowired private org.springframework.transaction.support.TransactionTemplate transactions;

    @Test
    void aJoinMovesTheChangeStamp() {
        var before = changeStamps.stampFor(userId);
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, 'vpa:two.k', 'vpa:rahul.k')", userId);

        assertThat(changeStamps.stampFor(userId)).isNotEqualTo(before);
    }

    @Test
    void exportCarriesTheName() {
        rename("vpa:rahul.k", "Rahul");
        assertThat(peopleData.exportFor(userId).people())
                .anySatisfy(p -> {
                    assertThat(p.personKey()).isEqualTo("vpa:rahul.k");
                    assertThat(p.displayName()).isEqualTo("Rahul");
                });
    }

    /** A renamed person you spend with is named that way in Insights' top merchant and in Reports'
     *  biggest purchases (Sid, 2026-11-29: "add it"). */
    @Test
    void aRenamedPersonIsNamedInTopMerchantAndBiggestSpends() {
        Transaction paid = txn(Transaction.Type.EXPENSE, 4000, "vpa:rahul.k", null);
        paid.setMerchant("rahul kumar s");
        transactionRepository.save(paid);
        rename("vpa:rahul.k", "Rahul");

        assertThat(insightsService.build(userId, month.toString()).sentences())
                .anyMatch(s -> s.contains("top merchant") && s.contains("\"Rahul\""));
        assertThat(reportService.forMonth(userId, month.toString()).biggestSpends())
                .anySatisfy(b -> assertThat(b.label()).isEqualTo("Rahul"));
    }

    @Autowired private com.finora.repository.PayeeJoinRepository relationshipJoins;

    /** Payee joins (#2710): a tag saved on the other spelling before the join shows on the person's row in
     *  the People list, which is keyed by the main spelling, as their page reads it. */
    @Test
    void theListShowsATagSavedBeforeAJoinUnderTheOtherSpelling() {
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:friend.k", null, PersonRelationship.FRIEND, null));
        relationshipJoins.save(new com.finora.entity.PayeeJoin(userId, "vpa:friend.k", "vpa:friend.main", null));
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));

        assertThat(people.people(userId)).singleElement()
                .satisfies(p -> assertThat(p.relationship()).isEqualTo(PersonRelationship.FRIEND));
    }

    @Test
    void lentIsNotSpendingAndSettleCashClosesTheBalance() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        BigDecimal before = monthSpend();
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        assertThat(monthSpend()).isEqualByComparingTo(before.subtract(BigDecimal.valueOf(2000)));
        assertThat(people.people(userId)).extracting(PeopleDtos.PersonDto::personKey).containsExactly("vpa:friend.k");
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH));
        assertThat(people.people(userId)).isEmpty();
        assertThat(monthSpend()).isEqualByComparingTo(before.subtract(BigDecimal.valueOf(2000)));
    }

    @Test
    void letGoRefilesUnderGiftsAndCountsOnlyWhatNeverCameBack() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        Transaction back = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));
        BigDecimal withoutLoan = monthSpend();
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO));
        Transaction refiled = transactionRepository.findById(lent.getId()).orElseThrow();
        assertThat(categoryRepository.findById(refiled.getCategoryId()).orElseThrow().getName()).isEqualTo("Gifts & Donations");
        assertThat(monthSpend()).isEqualByComparingTo(withoutLoan.add(BigDecimal.valueOf(500)));
        assertThat(people.people(userId)).isEmpty();
    }

    @Autowired private com.finora.repository.LoanEntryRepository loanEntryRepository;
    @Autowired private com.finora.transactions.TransactionService transactionService;

    /** A lent payment filed under Shopping by the engine, lent and then let go. */
    private Transaction letGoOfAShoppingLoan() {
        Category shopping = new Category();
        shopping.setUserId(userId);
        shopping.setName("Shopping");
        shopping = categoryRepository.save(shopping);
        Transaction lent = txn(Transaction.Type.EXPENSE, 700, "vpa:neha.r", shopping.getId());
        lent.setDecisionSource(Transaction.DecisionSource.KEYWORD_MATCH);
        lent.setDecisionConfidence(80);
        lent.setNeedsCategoryReview(true);
        lent = transactionRepository.save(lent);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:neha.r", PeopleDtos.SettleHow.LET_GO));
        assertThat(categoryName(lent.getId())).isEqualTo("Gifts & Donations");
        return lent;
    }

    private String categoryName(UUID txnId) {
        UUID id = transactionRepository.findById(txnId).orElseThrow().getCategoryId();
        return id == null ? null : categoryRepository.findById(id).orElseThrow().getName();
    }

    private UUID entryId(UUID txnId, LoanEntry.Direction direction) {
        return loanEntryRepository.findByUserIdAndTxnId(userId, txnId).stream()
                .filter(e -> e.getDirection() == direction).findFirst().orElseThrow().getId();
    }

    /** Undoing a let-go by removing the loan. Measured before the fix: the payment stayed under Gifts
     *  & Donations, filed by hand. It goes back exactly as the engine had it. */
    @Test
    void removingALetGoLoan_putsThePaymentBackInItsCategory() {
        Transaction lent = letGoOfAShoppingLoan();

        people.deleteEntry(userId, entryId(lent.getId(), LoanEntry.Direction.LENT));

        Transaction back = transactionRepository.findById(lent.getId()).orElseThrow();
        assertThat(categoryName(back.getId())).isEqualTo("Shopping");
        assertThat(back.isCategoryManuallySet()).isFalse();
        assertThat(back.getDecisionSource()).isEqualTo(Transaction.DecisionSource.KEYWORD_MATCH);
        assertThat(back.getDecisionConfidence()).isEqualTo(80);
        assertThat(back.isNeedsCategoryReview()).isTrue();
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).isEmpty();
    }

    /** Removing only the let-go: the loan is open again, and the payment back where it was. */
    @Test
    void removingTheLetGoItself_putsThePaymentBackAndReopensTheLoan() {
        Transaction lent = letGoOfAShoppingLoan();

        people.deleteEntry(userId, entryId(lent.getId(), LoanEntry.Direction.LET_GO));

        assertThat(categoryName(lent.getId())).isEqualTo("Shopping");
        assertThat(people.people(userId)).singleElement()
                .satisfies(p -> assertThat(p.owedToUser()).isEqualByComparingTo("700"));
    }

    /** A category the user chose after the let-go is theirs: the undo leaves it. */
    @Test
    void undoingALetGo_keepsACategoryTheUserChoseSince() {
        Transaction lent = letGoOfAShoppingLoan();
        transactionService.updateCategory(userId, lent.getId(), "Rent");

        people.deleteEntry(userId, entryId(lent.getId(), LoanEntry.Direction.LENT));

        assertThat(categoryName(lent.getId())).isEqualTo("Rent");
    }

    /** The kept category deleted since: nothing to go back to, so the payment stays a gift. */
    @Test
    void undoingALetGo_leavesTheGiftWhenTheOldCategoryIsGone() {
        Transaction lent = letGoOfAShoppingLoan();
        Category shopping = categoryRepository.findByUserId(userId).stream()
                .filter(c -> c.getName().equals("Shopping")).findFirst().orElseThrow();
        UUID giftId = transactionRepository.findById(lent.getId()).orElseThrow().getCategoryId();
        // Moving the row off it first, the way deleting a category in the app does, would also change
        // the row; this keeps the row a gift and only takes the old category away.
        categoryRepository.delete(shopping);

        people.deleteEntry(userId, entryId(lent.getId(), LoanEntry.Direction.LENT));

        assertThat(transactionRepository.findById(lent.getId()).orElseThrow().getCategoryId()).isEqualTo(giftId);
    }

    @Autowired private com.finora.repository.CategoryRuleRepository categoryRuleRepository;

    /** A payment filed by one of the user's rules, let go, and the rule deleted before the undo. The
     *  kept decision names a rule that no longer exists (transactions.decision_rule_id references
     *  category_rules): the undo must still go through, without the rule. */
    @Test
    void undoingALetGo_afterItsRuleWasDeleted_stillGoesBack() {
        Category shopping = new Category();
        shopping.setUserId(userId);
        shopping.setName("Shopping");
        shopping = categoryRepository.save(shopping);
        com.finora.entity.CategoryRule rule = new com.finora.entity.CategoryRule();
        rule.setUserId(userId);
        rule.setScope(com.finora.entity.CategoryRule.Scope.USER);
        rule.setField(com.finora.entity.CategoryRule.Field.DESCRIPTION);
        rule.setOperator(com.finora.entity.CategoryRule.Operator.CONTAINS);
        rule.setComparisonValue("loan");
        rule.setActionType(com.finora.entity.CategoryRule.ActionType.ASSIGN_CATEGORY);
        rule.setActionValue("Shopping");
        rule.setPriority(100);
        rule.setEnabled(true);
        rule = categoryRuleRepository.save(rule);
        Transaction lent = txn(Transaction.Type.EXPENSE, 700, "vpa:neha.r", shopping.getId());
        lent.setDecisionSource(Transaction.DecisionSource.USER_RULE);
        lent.setDecisionRuleId(rule.getId());
        lent = transactionRepository.save(lent);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:neha.r", PeopleDtos.SettleHow.LET_GO));
        categoryRuleRepository.delete(rule);

        people.deleteEntry(userId, entryId(lent.getId(), LoanEntry.Direction.LENT));

        Transaction back = transactionRepository.findById(lent.getId()).orElseThrow();
        assertThat(categoryName(back.getId())).isEqualTo("Shopping");
        assertThat(back.getDecisionRuleId()).isNull();
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, lent.getId())).isEmpty();
    }

    /** A payment with no category before the let-go goes back to having none. */
    @Test
    void undoingALetGo_ofAnUncategorisedPayment_clearsTheCategoryAgain() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 400, "vpa:kiran.p", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:kiran.p", PeopleDtos.SettleHow.LET_GO));
        assertThat(categoryName(lent.getId())).isEqualTo("Gifts & Donations");

        people.deleteEntry(userId, entryId(lent.getId(), LoanEntry.Direction.LENT));

        assertThat(transactionRepository.findById(lent.getId()).orElseThrow().getCategoryId()).isNull();
    }

    @Test
    void settlingWhenNothingIsOwedIsRefused() {
        assertThatThrownBy(() -> people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOTHING_OWED));
    }

    @Test
    void splitRuleRefusesAWeakSender() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 30000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 7500, "cut:abc", rent.getId());
        assertThatThrownBy(() -> people.addSplitRule(userId, new PeopleDtos.SplitRuleRequest(credit.getId(), bill.getId())))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
    }

    @Test
    void splitRuleLinksAndRemovingItUndoes() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 30000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 7500, "vpa:flatmate.a", rent.getId());
        PeopleDtos.SplitRuleDto rule = people.addSplitRule(userId, new PeopleDtos.SplitRuleRequest(credit.getId(), bill.getId()));
        assertThat(rule.billPayeeKey()).isEqualTo("vpa:owner.b");
        assertThat(monthSpend()).isEqualByComparingTo("22500");
        assertThat(people.billShares(userId, bill.getId())).singleElement()
                .satisfies(s -> assertThat(s.fromRule()).isTrue());
        people.removeSplitRule(userId, rule.id());
        assertThat(monthSpend()).isEqualByComparingTo("30000");
    }

    // ---- one answer per payment (review 2026-10-19) ----

    @Test
    void answeringAgainReplacesThePreviousAnswer() {
        Transaction out = txn(Transaction.Type.EXPENSE, 1000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(out.getId(), LoanEntry.Direction.LENT));
        people.addEntry(userId, new PeopleDtos.EntryRequest(out.getId(), LoanEntry.Direction.REPAID));
        assertThat(people.person(userId, "vpa:friend.k").timeline()).singleElement()
                .satisfies(i -> assertThat(i.kind()).isEqualTo("REPAID"));
        // Paying back with nothing owed moves no balance (spec Part 3; REPAID used to count like LENT).
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("0");
    }

    @Test
    void linkingAPaidBackCreditAsAShareDropsThePaidBack() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK));
        Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:owner.b", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        // The credit is a share now, not a repayment: the friend still owes the 1000.
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("1000");
        assertThat(people.billShares(userId, bill.getId())).hasSize(1);
    }

    @Test
    void aShareCreditIsMarkedPaidBackOnceItsShareIsUndone() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:friend.k", null);
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        people.unlink(userId, credit.getId(), bill.getId());
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK));
        assertThat(people.billShares(userId, bill.getId())).isEmpty();
        assertThat(monthSpend()).isEqualByComparingTo("4000");
    }

    @Test
    void lendingABillThatHasSharesIsRefused() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_BILL_ALREADY_SHARED));
    }

    /** A transfer, refund or reversal is not spending: a share against it would take the credit out of
     *  every figure while lowering nothing, and a loan answer on it would move money that was never spent. */
    @Test
    void aPairedRowTakesNoShareAndNoLoanAnswer() {
        Transaction transfer = txn(Transaction.Type.EXPENSE, 4000, "vpa:owner.b", rent.getId());
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(transfer);
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
        assertThatThrownBy(() -> people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), transfer.getId(), null)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_PLAIN));
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(transfer.getId(), LoanEntry.Direction.LENT)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_PLAIN));

        Transaction refund = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
        refund.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        transactionRepository.save(refund);
        Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:owner.b", rent.getId());
        assertThatThrownBy(() -> people.link(userId, new PeopleDtos.LinkShareRequest(refund.getId(), bill.getId(), null)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_PLAIN));
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(refund.getId(), LoanEntry.Direction.PAID_BACK)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_PLAIN));
        assertThat(people.billShares(userId, transfer.getId())).isEmpty();
    }

    @Test
    void splittingALentBillIsRefusedAsAlreadyLent() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:friend.k", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
        people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT));
        assertThatThrownBy(() -> people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_LENT));
    }

    @Test
    void refusalMessagesNameTheirReason() {
        assertThat(ErrorCode.PEOPLE_NOT_ONE_PAYEE.defaultMessage()).doesNotContain("sender");
        assertThat(ErrorCode.PEOPLE_BILL_ALREADY_SHARED.defaultMessage())
                .isEqualTo("This bill is already split. Undo its shares first to mark it lent.");
    }

    @Test
    void paymentPeopleOnAClearPayee() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        PeopleDtos.PaymentPeopleDto p = people.paymentPeople(userId, bill.getId());
        assertThat(p.trackable()).isTrue();
        assertThat(p.person().personKey()).isEqualTo("vpa:friend.k");
        assertThat(p.answer()).isNull();
    }

    /** Answering the whole of money that is someone's share of a bill used to delete the share, and an
     *  undo could not bring it back: now it is refused, and the share stays. */
    @Test
    void aWholeAnswerOnMoneyLinkedAsAShareIsRefusedAndTheShareStays() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:cafe.x", null);
        Transaction credit = txn(Transaction.Type.INCOME, 300, "vpa:friend.k", null);
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));

        for (LoanEntry.Direction d : List.of(LoanEntry.Direction.PAID_BACK, LoanEntry.Direction.BORROWED)) {
            assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), d)))
                    .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_CREDIT_ALREADY_SHARED));
        }
        assertThat(people.billShares(userId, bill.getId())).hasSize(1);
        assertThat(loanEntryRepository.findByUserIdAndTxnId(userId, credit.getId())).isEmpty();
    }

    /** What is left beside the shares can be answered, and undoing it leaves the shares as they were. */
    @Test
    void theLeftoverBesideASharedCreditIsAnsweredAndUndoneWithoutTouchingTheShare() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:cafe.x", null);
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:friend.k", null);
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), new BigDecimal("300")));

        PeopleDtos.EntryDto answer = people.addEntry(userId,
                new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.BORROWED, new BigDecimal("700")));
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("-700");

        people.deleteEntry(userId, answer.id());

        assertThat(people.billShares(userId, bill.getId())).singleElement()
                .satisfies(s -> assertThat(s.amount()).isEqualByComparingTo("300"));
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("0");
    }

    /** The row learns how much of the money is already someone's share, so it answers only the rest. */
    @Test
    void paymentPeopleSaysHowMuchOfTheMoneyIsShared() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:cafe.x", null);
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:friend.k", null);
        assertThat(people.paymentPeople(userId, credit.getId()).shared()).isEqualByComparingTo("0");
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), new BigDecimal("300")));

        assertThat(people.paymentPeople(userId, credit.getId()).shared()).isEqualByComparingTo("300");
        assertThat(people.paymentPeople(userId, bill.getId()).shared()).isEqualByComparingTo("0");
    }

    @Test
    void paymentPeopleOnAnUnclearPayeeIsNotTrackable() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 500, "cut:abc", null);
        PeopleDtos.PaymentPeopleDto p = people.paymentPeople(userId, bill.getId());
        assertThat(p.trackable()).isFalse();
        assertThat(p.person()).isNull();
    }

    @Test
    void paymentPeopleIgnoresTheLetGoBesideALoan() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO));
        assertThat(people.paymentPeople(userId, bill.getId()).answer().direction()).isEqualTo(LoanEntry.Direction.LENT);
    }

    @Test
    void paymentPeopleShowsAPartAnswerAtItsAmount() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:flatmate.a", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("500")));
        PeopleDtos.EntryDto answer = people.paymentPeople(userId, credit.getId()).answer();
        assertThat(answer.direction()).isEqualTo(LoanEntry.Direction.PAID_BACK);
        assertThat(answer.amount()).isEqualByComparingTo("500");
    }

    @Test
    void paymentPeopleOfAnotherUsersPaymentIsNotFound() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        UUID stranger = newUser();
        assertThatThrownBy(() -> people.paymentPeople(stranger, bill.getId()))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
    }

    /** The answer reads as the balance reads it: a lent payment corrected afterwards counts for its
     *  corrected amount (PeopleLedger.entryAmount), so the row must not show the old one. */
    @Test
    void paymentPeopleFollowsACorrectedAmount() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT));
        bill.setAmount(new BigDecimal("450"));
        transactionRepository.save(bill);
        assertThat(people.paymentPeople(userId, bill.getId()).answer().amount()).isEqualByComparingTo("450");
    }

    /** A lent payment since corrected into money in is no loan any more: no answer to show. */
    @Test
    void paymentPeopleShowsNoAnswerThePaymentNoLongerFits() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT));
        bill.setTxnType(Transaction.Type.INCOME);
        transactionRepository.save(bill);
        assertThat(people.paymentPeople(userId, bill.getId()).answer()).isNull();
    }

    /** The pickers list only what a link can take: a bill with no loan answer and something left, a
     *  credit with something left; each with how much is left. Anything else would be refused. */
    @Test
    void linkableKeepsOnlyWhatALinkCanTake() {
        Transaction open = txn(Transaction.Type.EXPENSE, 3000, "vpa:owner.b", rent.getId());
        Transaction partShared = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.c", rent.getId());
        Transaction fullyShared = txn(Transaction.Type.EXPENSE, 400, "vpa:owner.d", rent.getId());
        Transaction lent = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        Transaction transfer = txn(Transaction.Type.EXPENSE, 700, "vpa:owner.e", rent.getId());
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(transfer);
        Transaction creditA = txn(Transaction.Type.INCOME, 600, "vpa:flatmate.a", rent.getId());
        Transaction creditB = txn(Transaction.Type.INCOME, 400, "vpa:flatmate.b", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(creditA.getId(), partShared.getId(), new BigDecimal("250")));
        people.link(userId, new PeopleDtos.LinkShareRequest(creditB.getId(), fullyShared.getId(), null));
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));

        Map<UUID, BigDecimal> left = new HashMap<>();
        people.linkable(userId, List.of(open.getId(), partShared.getId(), fullyShared.getId(), lent.getId(),
                transfer.getId(), creditA.getId(), creditB.getId())).forEach(o -> left.put(o.id(), o.remaining()));

        assertThat(left).containsOnlyKeys(open.getId(), partShared.getId(), creditA.getId());
        assertThat(left.get(open.getId())).isEqualByComparingTo("3000");
        assertThat(left.get(partShared.getId())).isEqualByComparingTo("750");
        assertThat(left.get(creditA.getId())).isEqualByComparingTo("350");
    }

    @Test
    void linkableNeverListsAnotherUsersPayments() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 3000, "vpa:owner.b", rent.getId());
        assertThat(people.linkable(newUser(), List.of(bill.getId()))).isEmpty();
    }

    /** A credit's leftover already answered (paid back, beside its shares) is not free for a link. */
    @Test
    void linkableTakesAnAnsweredLeftoverOffACredit() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:flatmate.a", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), new BigDecimal("800")));
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("300")));
        assertThat(people.linkable(userId, List.of(credit.getId()))).singleElement()
                .satisfies(o -> assertThat(o.remaining()).isEqualByComparingTo("400"));
    }

    @Test
    void lettingGoAgainAfterAPartLetGoNeverFails() {
        Transaction first = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(first.getId(), LoanEntry.Direction.LENT));
        Transaction back = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO));
        Transaction second = txn(Transaction.Type.EXPENSE, 300, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(second.getId(), LoanEntry.Direction.LENT));
        Transaction repaid = txn(Transaction.Type.EXPENSE, 900, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(repaid.getId(), LoanEntry.Direction.REPAID));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO));
        assertThat(people.people(userId)).isEmpty();
    }

    // ---- the leftover of a credit bigger than its bill (fix everything, 2026-10-19) ----

    @Test
    void leftoverPaidBackKeepsTheShareAndSettlesTheRest() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT, null));
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("500")));
        assertThat(people.billShares(userId, bill.getId())).singleElement()
                .satisfies(s -> assertThat(s.amount()).isEqualByComparingTo("1000"));
        assertThat(people.people(userId)).isEmpty();
    }

    @Test
    void aLeftoverAnswerAboveWhatIsLeftIsRefused() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        assertThatThrownBy(() -> people.addEntry(userId,
                new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("600"))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_MORE_THAN_LEFT));
    }

    @Test
    void theLeftoverAnswerSurvivesRelinkingAndCountsAgainstTheCredit() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction other = txn(Transaction.Type.EXPENSE, 800, "vpa:shop.x", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("500")));
        // A second tap on the same link keeps the leftover answer...
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        assertThat(people.person(userId, "vpa:friend.k").timeline()).anySatisfy(i -> {
            assertThat(i.kind()).isEqualTo("PAID_BACK");
            assertThat(i.amount()).isEqualByComparingTo("500");
        });
        // ...and nothing of the credit is left for another bill: 1000 shared + 500 answered.
        assertThatThrownBy(() -> people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), other.getId(), null)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOTHING_LEFT));
    }

    @Test
    void aPartialAnswerNeedsSharesBesideIt() {
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", null);
        assertThatThrownBy(() -> people.addEntry(userId,
                new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("500"))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_WRONG_DIRECTION));
    }

    @Test
    void unlinkingTheLastShareDropsTheLeftoverAnswer() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:friend.k", rent.getId());
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("500")));
        people.unlink(userId, credit.getId(), bill.getId());
        assertThat(people.person(userId, "vpa:friend.k").timeline()).isEmpty();
    }

    // ---- a double tap never fails (fix everything, 2026-10-19) ----

    @Test
    void concurrentTapsNeverFail() throws Exception {
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 15; round++) {
                Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
                Transaction credit = txn(Transaction.Type.INCOME, 400, "vpa:flatmate.a", rent.getId());
                Transaction lent = txn(Transaction.Type.EXPENSE, 300, "vpa:friend.k", null);
                java.util.concurrent.CyclicBarrier start = new java.util.concurrent.CyclicBarrier(2);
                java.util.List<java.util.concurrent.Future<?>> taps = new java.util.ArrayList<>();
                for (int t = 0; t < 2; t++) {
                    taps.add(pool.submit(() -> {
                        start.await();
                        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
                        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT, null));
                        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:friend.k", false));
                        return null;
                    }));
                }
                for (var tap : taps) tap.get();
                assertThat(people.billShares(userId, bill.getId())).hasSize(1);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    /** Two "Paid in cash" taps at once settle the balance once, never twice into a negative one. */
    @Test
    void concurrentSettlesSettleOnce() throws Exception {
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 10; round++) {
                String key = "vpa:friend." + round;
                Transaction lent = txn(Transaction.Type.EXPENSE, 1000, key, null);
                people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
                java.util.concurrent.CyclicBarrier start = new java.util.concurrent.CyclicBarrier(2);
                java.util.List<java.util.concurrent.Future<?>> taps = new java.util.ArrayList<>();
                for (int t = 0; t < 2; t++) {
                    taps.add(pool.submit(() -> {
                        start.await();
                        try {
                            people.settle(userId, new PeopleDtos.SettleRequest(key, PeopleDtos.SettleHow.CASH));
                        } catch (ApiException alreadySettled) {
                            assertThat(alreadySettled.getCode()).isEqualTo(ErrorCode.PEOPLE_NOTHING_OWED);
                        }
                        return null;
                    }));
                }
                for (var tap : taps) tap.get();
                assertThat(people.people(userId)).as("round " + round).noneMatch(p -> p.personKey().equals(key));
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void countsAsNamesTheShareNotTheSendersKind() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:owner.b", rent.getId());
        Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
        UUID incomeKind = inflowKindService.list(userId).stream()
                .filter(k -> "INCOME".equals(k.builtIn())).findFirst().orElseThrow().id();
        inflowKindService.setChoice(userId, credit.getId(),
                new com.finora.inflow.InflowDtos.SetChoiceRequest(incomeKind, com.finora.service.InflowChoices.Scope.SENDER));
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
        var countsAs = inflowKindService.countsAs(userId, credit.getId());
        assertThat(countsAs.flowReason()).isEqualTo("SHARE_OF_BILL");
        assertThat(countsAs.kind()).isNull();
        assertThat(countsAs.summary()).contains("share");
    }

    @Test
    void personDetailHasTimelineAndFamilySwitch() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:friend.k", true));
        PeopleDtos.PersonDetailDto detail = people.person(userId, "vpa:friend.k");
        assertThat(detail.family()).isTrue();
        assertThat(detail.owedToUser()).isEqualByComparingTo("2000");
        assertThat(detail.timeline()).singleElement().satisfies(i -> assertThat(i.kind()).isEqualTo("LENT"));
    }

    /** Part 10: the person page lists what is still open, oldest first, with each payment's note
     *  (its first line, cut to 40 characters) to say what it was for. */
    @Test
    void personDetailListsWhatIsStillOpenWithEachNote() {
        Transaction dinner = txn(Transaction.Type.EXPENSE, 1000, "vpa:friend.k", null);
        dinner.setNotes("  Dinner at the   corner place\nsplit four ways");
        transactionRepository.save(dinner);
        Transaction cab = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        cab.setTxnDate(month.atDay(9));
        cab.setNotes("A very long note about the cab ride home from the airport at night");
        transactionRepository.save(cab);
        Transaction back = txn(Transaction.Type.INCOME, 300, "vpa:friend.k", null);
        back.setTxnDate(month.atDay(12));
        transactionRepository.save(back);
        people.addEntry(userId, new PeopleDtos.EntryRequest(dinner.getId(), LoanEntry.Direction.LENT));
        people.addEntry(userId, new PeopleDtos.EntryRequest(cab.getId(), LoanEntry.Direction.LENT));
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));

        List<PeopleDtos.OpenItemDto> open = people.person(userId, "vpa:friend.k").openItems();
        assertThat(open).hasSize(2);
        assertThat(open.get(0).date()).isEqualTo(month.atDay(1));
        assertThat(open.get(0).left()).isEqualByComparingTo("700");
        assertThat(open.get(0).original()).isEqualByComparingTo("1000");
        assertThat(open.get(0).kind()).isEqualTo("LENT");
        assertThat(open.get(0).note()).isEqualTo("Dinner at the corner place");
        assertThat(open.get(1).left()).isEqualByComparingTo("500");
        assertThat(open.get(1).note()).hasSize(40).endsWith("…").startsWith("A very long note about the cab");
    }

    /** Settled, or never seen: nothing open, an empty list (not null) for the apps to read. */
    @Test
    void personDetailOfASettledPersonHasNothingOpen() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        Transaction back = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));
        assertThat(people.person(userId, "vpa:friend.k").openItems()).isEmpty();
        assertThat(people.person(userId, "vpa:nobody.k").openItems()).isEmpty();
    }

    /** "Paid in cash" saved at 1 am in India (7:30 pm the day before in UTC) shows on the person page
     *  under the user's own day; a user whose zone is UTC sees the UTC day. */
    @Test
    void cashSettleHistoryLineIsDatedByTheUsersZone() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH));
        jdbc.update("UPDATE loan_entries SET created_at = ? WHERE user_id = ? AND direction = 'CASH_SETTLED'",
                java.sql.Timestamp.from(java.time.Instant.parse("2026-11-28T19:30:00Z")), userId);

        setZone("Asia/Kolkata");
        assertThat(cashLineDate()).isEqualTo(java.time.LocalDate.of(2026, 11, 29));
        setZone("UTC");
        assertThat(cashLineDate()).isEqualTo(java.time.LocalDate.of(2026, 11, 28));
    }

    private void setZone(String zone) {
        User u = userRepository.findById(userId).orElseThrow();
        u.setTimezone(zone);
        userRepository.save(u);
    }

    private java.time.LocalDate cashLineDate() {
        return people.person(userId, "vpa:friend.k").timeline().stream()
                .filter(i -> i.kind().equals("CASH_SETTLED")).findFirst().orElseThrow().date();
    }

    /** Each history line made from an answer carries that answer's id, so the person page can undo it;
     *  a share line has none (it is undone on its bill). */
    @Test
    void timelineEntryLinesCarryTheirEntryId() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH));
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:cafe.x", null);
        Transaction credit = txn(Transaction.Type.INCOME, 300, "vpa:friend.k", null);
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));

        List<PeopleDtos.TimelineItem> timeline = people.person(userId, "vpa:friend.k").timeline();

        assertThat(timeline).filteredOn(i -> i.kind().equals("LENT")).singleElement()
                .satisfies(i -> assertThat(i.entryId()).isEqualTo(entryId(lent.getId(), LoanEntry.Direction.LENT)));
        assertThat(timeline).filteredOn(i -> i.kind().equals("CASH_SETTLED")).singleElement()
                .satisfies(i -> assertThat(i.entryId()).isNotNull());
        assertThat(timeline).filteredOn(i -> i.kind().equals("SHARE")).singleElement()
                .satisfies(i -> assertThat(i.entryId()).isNull());
    }

    /** Undoing the lent line by its id also takes its let-go line, and the payment's category comes back. */
    @Test
    void undoLentFromTimelineRemovesItsLetGoLine() {
        Transaction lent = letGoOfAShoppingLoan();
        List<PeopleDtos.TimelineItem> before = people.person(userId, "vpa:neha.r").timeline();
        assertThat(before).extracting(PeopleDtos.TimelineItem::kind).containsExactlyInAnyOrder("LENT", "LET_GO");
        UUID lentLine = before.stream().filter(i -> i.kind().equals("LENT")).findFirst().orElseThrow().entryId();

        people.deleteEntry(userId, lentLine);

        PeopleDtos.PersonDetailDto after = people.person(userId, "vpa:neha.r");
        assertThat(after.timeline()).isEmpty();
        assertThat(after.owedToUser()).isEqualByComparingTo("0");
        assertThat(categoryName(lent.getId())).isEqualTo("Shopping");
    }

    /** Undoing a lent payment by its line's id counts it as spending again, and the person owes nothing. */
    @Test
    void undoLentFromTimelineCountsItAsSpendingAgain() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        BigDecimal before = monthSpend();
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        assertThat(monthSpend()).isEqualByComparingTo(before.subtract(BigDecimal.valueOf(2000)));
        UUID lentLine = people.person(userId, "vpa:friend.k").timeline().get(0).entryId();

        people.deleteEntry(userId, lentLine);

        assertThat(monthSpend()).isEqualByComparingTo(before);
        assertThat(people.people(userId)).isEmpty();
    }

    /** Undoing "paid in cash" by its line's id reopens the balance. */
    @Test
    void undoCashSettledFromTimelineReopensTheBalance() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH));
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("0");
        UUID cashLine = people.person(userId, "vpa:friend.k").timeline().stream()
                .filter(i -> i.kind().equals("CASH_SETTLED")).findFirst().orElseThrow().entryId();

        people.deleteEntry(userId, cashLine);

        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("2000");
    }

    private void cash(String amount, String owed) {
        people.payCash(userId, new PeopleDtos.CashRequest("vpa:friend.k", new BigDecimal(amount), new BigDecimal(owed)));
    }

    private String owed() {
        return people.person(userId, "vpa:friend.k").owedToUser().setScale(2).toPlainString();
    }

    private void refused(String amount, String owed, ErrorCode code) {
        String before = owed();
        assertThatThrownBy(() -> cash(amount, owed)).satisfies(e -> assertThat(codeOf(e)).isEqualTo(code));
        assertThat(owed()).isEqualTo(before);
    }

    /** Owed 12,000, given 1,500: the rest stays open, it is no spending, and each cash line undoes alone. */
    @Test
    void cashForPartOfWhatTheyOweLeavesTheRestOpen() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 12000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        BigDecimal spend = monthSpend();

        cash("1500", "12000");
        assertThat(owed()).isEqualTo("10500.00");
        cash("0.01", "10500");
        assertThat(owed()).isEqualTo("10499.99");
        assertThat(monthSpend()).isEqualByComparingTo(spend);

        UUID first = people.person(userId, "vpa:friend.k").timeline().stream()
                .filter(i -> i.kind().equals("CASH_SETTLED") && i.amount().compareTo(BigDecimal.valueOf(1500)) == 0)
                .findFirst().orElseThrow().entryId();
        people.deleteEntry(userId, first);
        assertThat(owed()).isEqualTo("11999.99");

        cash("11999.99", "11999.99");
        assertThat(people.people(userId)).isEmpty();
    }

    /** A second tap, or a page left open while the balance moved, saves nothing. */
    @Test
    void cashTypedAgainstAnOldBalanceIsRefused() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        cash("500", "2000");
        refused("500", "2000", ErrorCode.PEOPLE_BALANCE_CHANGED);
        refused("500", "-1500", ErrorCode.PEOPLE_BALANCE_CHANGED);
        refused("1500.01", "1500", ErrorCode.PEOPLE_CASH_MORE_THAN_OWED);
        cash("1500", "1500");
        refused("1", "0", ErrorCode.PEOPLE_NOTHING_OWED);
    }

    /** The user owes 500 and hands over 200: 300 is still owed, and nothing flips to them owing. */
    @Test
    void cashForPartOfWhatTheUserOwesLeavesTheRestOpen() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        cash("200", "-500");
        assertThat(owed()).isEqualTo("-300.00");
        refused("300.01", "-300", ErrorCode.PEOPLE_CASH_MORE_THAN_OWED);
        cash("300", "-300");
        assertThat(owed()).isEqualTo("0.00");
    }

    /** Some paid in cash, the rest let go: only the rest becomes a gift. */
    @Test
    void lettingTheRestGoAfterPartCashCountsOnlyTheRest() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 2000, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        BigDecimal spend = monthSpend();
        cash("1500", "2000");
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO));
        assertThat(people.people(userId)).isEmpty();
        assertThat(monthSpend()).isEqualByComparingTo(spend.add(BigDecimal.valueOf(500)));
    }

    @Test
    void ownUpiIdIsSaved() {
        people.setPreferences(userId, new PeopleDtos.PreferencesRequest("someone@upi"));
        assertThat(people.preferences(userId).ownUpiId()).isEqualTo("someone@upi");
    }

    // ---- the user owes: repaying and settling in cash (Part 3) ----

    /** Borrowed 500, then paid it back: nobody owes anything, and paying it back is not spending. */
    @Test
    void borrowThenRepayClosesTheBalanceAndRepayingIsNotSpending() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("-500");
        BigDecimal before = monthSpend();
        Transaction repaid = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
        assertThat(monthSpend()).isEqualByComparingTo(before.add(BigDecimal.valueOf(500)));

        people.addEntry(userId, new PeopleDtos.EntryRequest(repaid.getId(), LoanEntry.Direction.REPAID));

        assertThat(people.people(userId)).isEmpty();
        assertThat(monthSpend()).isEqualByComparingTo(before);
    }

    @Test
    void settleInCashWhenTheUserOwesClosesIt() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));

        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH));

        assertThat(people.people(userId)).isEmpty();
        assertThat(people.person(userId, "vpa:friend.k").timeline()).filteredOn(i -> i.kind().equals("CASH_SETTLED"))
                .singleElement().satisfies(i -> assertThat(i.amount()).isEqualByComparingTo("500"));
    }

    /** "They let it go" for what the user owes is not offered (D2): the server refuses it too. */
    @Test
    void letGoWhenTheUserOwesIsRefused() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        assertThatThrownBy(() -> people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOTHING_OWED));
        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("-500");
    }

    @Test
    void undoCashFromUserReopensWhatTheUserOwes() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.CASH));
        UUID cash = people.person(userId, "vpa:friend.k").timeline().stream()
                .filter(i -> i.kind().equals("CASH_SETTLED")).findFirst().orElseThrow().entryId();

        people.deleteEntry(userId, cash);

        assertThat(people.person(userId, "vpa:friend.k").owedToUser()).isEqualByComparingTo("-500");
    }

    @Test
    void paymentPeopleSaysWhatThePersonIsOwed() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 500, "vpa:friend.k", null);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), LoanEntry.Direction.BORROWED));
        Transaction bill = txn(Transaction.Type.EXPENSE, 200, "vpa:friend.k", null);
        assertThat(people.paymentPeople(userId, bill.getId()).owedToUser()).isEqualByComparingTo("-500");

        Transaction unclear = txn(Transaction.Type.EXPENSE, 200, "cut:abc", null);
        assertThat(people.paymentPeople(userId, unclear.getId()).owedToUser()).isEqualByComparingTo("0");
    }
}
