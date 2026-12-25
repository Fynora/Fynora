package com.finora.transactions;

import com.finora.service.AccountCoverageService;
import com.finora.service.ReportService;
import com.finora.service.StatementReachService;
import com.finora.service.TransactionGraphService;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Transaction;
import com.finora.people.PeopleLedger;
import com.finora.people.PeopleLedgerService;
import com.finora.repository.AccountRepository;
import com.finora.repository.BillSplitRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.service.FlowTotals;
import com.finora.service.InflowChoiceService;
import com.finora.service.InflowChoices;
import com.finora.service.RefundNetting;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** What a refund was for, and what a refunded purchase cost. */
class RefundViewServiceTest {

    private static final LocalDate BOUGHT = LocalDate.of(2026, 10, 11);
    private static final String OLD = "Matched as a refund of an earlier purchase, based on its wording.";

    private final UUID userId = UUID.randomUUID();
    private final UUID accountId = UUID.randomUUID();
    private final TransactionRepository transactions = mock(TransactionRepository.class);
    private final BillSplitRepository splits = mock(BillSplitRepository.class);
    private final PeopleLedgerService people = mock(PeopleLedgerService.class);
    private final InflowChoiceService answers = mock(InflowChoiceService.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    // The real totals, so "it still lowers your spending" is what Reports and the dashboard do.
    private final RefundViewService service = new RefundViewService(transactions, splits, people,
            new ReportService(transactions, accounts, mock(CategoryRepository.class), mock(TransactionGraphService.class),
                    answers, mock(AccountCoverageService.class), mock(StatementReachService.class)));
    private final UUID shopping = UUID.randomUUID();

    @BeforeEach
    void nothingSharedNothingAnswered() {
        when(people.forUser(userId)).thenReturn(PeopleLedger.EMPTY);
        when(answers.contextFor(any(), any(), any())).thenReturn(new FlowTotals.Context(
                Map.of(accountId, Account.Type.SAVINGS), java.util.Set.of(), InflowChoices.NONE));
        Account account = new Account();
        ReflectionTestUtils.setField(account, "id", accountId);
        when(accounts.findByUserId(userId)).thenReturn(List.of(account));
    }

    private Transaction row(Transaction.Type type, LocalDate date, String amount, String description, String merchant) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setTxnDate(date);
        t.setAmount(new BigDecimal(amount));
        t.setDescription(description);
        t.setMerchant(merchant);
        t.setSource(Transaction.Source.CSV_IMPORT);
        when(transactions.findById(t.getId())).thenReturn(Optional.of(t));
        return t;
    }

    private Transaction purchase(String amount) {
        return row(Transaction.Type.EXPENSE, BOUGHT, amount, "UPI EXAMPLETRIP", "Exampletrip");
    }

    private Transaction refundOf(Transaction purchase, String amount, LocalDate date, String evidence) {
        Transaction t = row(Transaction.Type.INCOME, date, amount, "REFUND EXAMPLETRIP", "Exampletrip");
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(purchase.getId());
        t.setReconciliationExplanation(Map.of("type", "REFUND", "reason",
                evidence == null ? Map.of("refundKeyword", true) : Map.of("evidence", evidence)));
        return t;
    }

    private RefundViewDto viewWithRefunds(Transaction purchase, String... amounts) {
        List<Transaction> refunds = new ArrayList<>();
        for (String a : amounts) refunds.add(refundOf(purchase, a, BOUGHT.plusDays(9 + refunds.size()), "SAME_SHOP"));
        when(transactions.findByUserIdAndRefundOfTransactionIdOrderByTxnDateAscIdAsc(userId, purchase.getId())).thenReturn(refunds);
        RefundViewDto view = service.viewOf(purchase, null);
        assertThat(view.youPaid()).as("what every spending total counts for it")
                .isEqualByComparingTo(RefundNetting.from(refunds).reportableAmount(purchase));
        return view;
    }

    @Test
    void youPaid_equalsWhatSpendingCounts() {
        RefundViewDto one = viewWithRefunds(purchase("1346.00"), "1205.00");
        assertThat(one.youPaid()).isEqualByComparingTo("141");
        assertThat(one.refunds()).singleElement().satisfies(r -> {
            assertThat(r.date()).isEqualTo(BOUGHT.plusDays(9));
            assertThat(r.amount()).isEqualByComparingTo("1205");
        });
        assertThat(one.purchase()).isNull();
        assertThat(one.splitBill()).isFalse();

        RefundViewDto two = viewWithRefunds(purchase("1346.00"), "1000.00", "205.00");
        assertThat(two.youPaid()).isEqualByComparingTo("141");
        assertThat(two.refunds()).hasSize(2);

        assertThat(viewWithRefunds(purchase("1346.00"), "1346.00").youPaid()).isEqualByComparingTo("0");
    }

    /** A statement refresh can lower a purchase below the refund the user confirmed for it. */
    @Test
    void youPaid_isNeverNegative() {
        assertThat(viewWithRefunds(purchase("1000.00"), "1205.00").youPaid()).isEqualByComparingTo("0");
    }

    @Test
    void aPurchaseWithNoRefund_andMoneyInNobodyLinked_haveNothingToShow() {
        assertThat(service.viewOf(purchase("500.00"), null)).isNull();
        assertThat(service.viewOf(row(Transaction.Type.INCOME, BOUGHT, "500.00", "REFUND X", "X"), null)).isNull();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "SAME_REFERENCE   | Both payments have the same reference number.",
            "SAME_SHOP        | It came from the same shop.",
            "SHOP_IN_TEXT     | The shop name is in the payment text.",
            "REVERSAL_IN_DAYS | The same amount came back within 3 days.",
            "EMI_CONVERSION   | Your card changed this purchase to EMI.",
            "USER_CONFIRMED   | You told us this."})
    void reason_forEachEvidence(String evidence, String words) {
        Transaction purchase = purchase("1346.00");

        RefundViewDto view = service.viewOf(refundOf(purchase, "1205.00", BOUGHT.plusDays(9), evidence), OLD);

        assertThat(view.reason()).isEqualTo(words);
        assertThat(view.purchase()).isEqualTo(new RefundViewDto.Purchase(
                purchase.getId(), "Exampletrip", BOUGHT, new BigDecimal("1346.00")));
        assertThat(view.youPaid()).isNull();
        assertThat(view.refunds()).isEmpty();
    }

    /** A new kind of evidence must not reach a customer without words. */
    @Test
    void everyKindOfEvidence_hasWords() {
        for (com.finora.service.RefundEvidence.Kind kind : com.finora.service.RefundEvidence.Kind.values()) {
            assertThat(service.viewOf(refundOf(purchase("9.00"), "9.00", BOUGHT, kind.name()), OLD).reason())
                    .as(kind.name()).isNotEqualTo(OLD);
        }
    }

    @Test
    void oldLinkWithNoStoredEvidence_keepsItsOldReason_andNamesThePurchase() {
        Transaction old = refundOf(purchase("1346.00"), "1205.00", BOUGHT.plusDays(9), null);
        assertThat(service.viewOf(old, OLD).reason()).isEqualTo(OLD);
        assertThat(service.viewOf(old, OLD).purchase().label()).isEqualTo("Exampletrip");

        old.setReconciliationExplanation(null); // linked before explanations were stored at all
        assertThat(service.viewOf(old, OLD).reason()).isEqualTo(OLD);
    }

    @Test
    void aPurchaseWithNoMerchant_isNamedByItsDescription() {
        Transaction plain = row(Transaction.Type.EXPENSE, BOUGHT, "50.00", "POS 1234 KIOSK", " ");
        assertThat(service.viewOf(refundOf(plain, "50.00", BOUGHT, "SAME_SHOP"), OLD).purchase().label())
                .isEqualTo("POS 1234 KIOSK");
    }

    /** Short names are stored in lower case; every screen capitalises them. */
    @Test
    void aLowerCaseShopName_isCapitalised() {
        Transaction bought = row(Transaction.Type.EXPENSE, BOUGHT, "50.00", "POS 1234 TRAINAPP", "train app");
        assertThat(service.viewOf(refundOf(bought, "50.00", BOUGHT, "SAME_SHOP"), OLD).purchase().label()).isEqualTo("Train App");
    }

    @Test
    void aMissingPurchase_hasNothingToShow_norHasAnotherUsers() {
        Transaction gone = purchase("50.00");
        Transaction refund = refundOf(gone, "50.00", BOUGHT, "SAME_SHOP");
        when(transactions.findById(gone.getId())).thenReturn(Optional.empty());
        assertThat(service.viewOf(refund, OLD)).isNull();

        when(transactions.findById(gone.getId())).thenReturn(Optional.of(gone));
        gone.setUserId(UUID.randomUUID());
        assertThat(service.viewOf(refund, OLD)).isNull();
    }

    @Test
    void splitBill_isFlagged() {
        Transaction split = purchase("1346.00");
        when(splits.findByUserIdAndBillTxnId(userId, split.getId())).thenReturn(Optional.of(mock(BillSplit.class)));
        assertThat(viewWithRefunds(split, "1205.00").splitBill()).isTrue();

        Transaction shared = purchase("1346.00");
        PeopleLedger ledger = mock(PeopleLedger.class);
        when(ledger.sharesOf(shared.getId())).thenReturn(List.of(
                new PeopleLedger.Share(UUID.randomUUID(), shared.getId(), BigDecimal.TEN, false)));
        when(people.forUser(userId)).thenReturn(ledger);
        assertThat(viewWithRefunds(shared, "1205.00").splitBill()).isTrue();
    }

    /** The credit's view when {@code spent} are the month's other rows. */
    private RefundViewDto unlinked(Transaction t, Transaction... spent) {
        t.setRefundRejectedAt(Instant.now());
        List<Transaction> month = new ArrayList<>(List.of(spent));
        month.add(t);
        when(transactions.findByUserIdAndTxnDateBetweenAndAccountIdIn(userId, LocalDate.of(2026, 10, 1),
                LocalDate.of(2026, 10, 31), List.of(accountId))).thenReturn(month);
        return service.viewOf(t, null);
    }

    private Transaction credit(String description) {
        Transaction t = row(Transaction.Type.INCOME, BOUGHT, "300.00", description, "Order Desk");
        t.setCategoryId(shopping);
        return t;
    }

    private Transaction spent(String amount, UUID category) {
        Transaction t = purchase(amount);
        t.setCategoryId(category);
        return t;
    }

    private RefundViewDto unlinked(String description) {
        return unlinked(credit(description), spent("1000.00", shopping));
    }

    @Test
    void anUnlinkedCredit_saysWhetherItStillLowersSpending() {
        assertThat(unlinked("REFUND ORDER DESK").unlinkedByYou()).isTrue();
        assertThat(unlinked("REFUND ORDER DESK").lowersSpending()).isTrue();
        assertThat(unlinked("NEFT REVERSAL ORDER DESK").lowersSpending()).isTrue();
        assertThat(unlinked("UPI ORDER DESK").unlinkedByYou()).isTrue();
        assertThat(unlinked("UPI ORDER DESK").lowersSpending()).isFalse();
        // Says refund, but it is income: nothing was spent less.
        assertThat(unlinked("ITD TAX REFUND AY 2026").lowersSpending()).isFalse();
    }

    /** Spending goes down category by category and never below zero, so there has to be some to lower. */
    @Test
    void anUnlinkedRefund_lowersNothing_whenNothingWasSpentThere() {
        assertThat(unlinked(credit("REFUND ORDER DESK")).lowersSpending()).isFalse();
        assertThat(unlinked(credit("REFUND ORDER DESK"), spent("1000.00", UUID.randomUUID())).lowersSpending()).isFalse();
        assertThat(unlinked(credit("REFUND ORDER DESK"), spent("1.00", shopping)).lowersSpending()).isTrue();
        // Another refund already took the whole of it.
        assertThat(unlinked(credit("REFUND ORDER DESK"), spent("300.00", shopping), credit("REFUND ORDER DESK"))
                .lowersSpending()).isFalse();
    }

    @Test
    void anUnlinkedDuplicate_lowersNothing() {
        Transaction copy = row(Transaction.Type.INCOME, BOUGHT, "300.00", "REFUND ORDER DESK", "Order Desk");
        copy.setIsDuplicateOf(UUID.randomUUID());
        copy.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        copy.setCategoryId(shopping);
        assertThat(unlinked(copy, spent("1000.00", shopping)).lowersSpending()).isFalse();
    }
}
