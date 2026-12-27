package com.finora.transactions;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ReportDto;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.Transaction.ReconciliationStatus;
import com.finora.entity.TransactionRelationship;
import com.finora.entity.User;
import com.finora.people.PeopleDtos;
import com.finora.people.PeopleService;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRelationshipRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReconciliationService;
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** What happens to a refund link when something else about its two payments changes. */
class RefundLinkChangesIT extends AbstractIntegrationTest {

    private static final LocalDate BOUGHT = LocalDate.of(2026, 6, 10);
    private static final LocalDate CAME_BACK = LocalDate.of(2026, 7, 5);

    @Autowired private TransactionService service;
    @Autowired private ReconciliationService reconciliation;
    @Autowired private ReportService reports;
    @Autowired private UserRepository users;
    @Autowired private AccountRepository accounts;
    @Autowired private TransactionRepository transactions;
    @Autowired private TransactionRelationshipRepository edges;
    @Autowired private PeopleService people;

    private UUID userId;
    private UUID bank;
    private UUID otherBank;

    @BeforeEach
    void aUserWithTwoAccounts() {
        User u = new User();
        u.setEmail("refund-changes-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Refund Changes IT");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        userId = users.save(u).getId();
        bank = newAccount();
        otherBank = newAccount();
    }

    private UUID newAccount() {
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Refund Changes IT " + UUID.randomUUID());
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accounts.save(a).getId();
    }

    private Transaction row(UUID account, Transaction.Type type, LocalDate date, String amount, String text,
                            String merchant, CounterpartyType from) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(account);
        t.setTxnDate(date);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(type);
        t.setDescription(text);
        t.setMerchant(merchant);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setCounterpartyType(from);
        t.setCounterpartyKey("name:" + merchant.toLowerCase());
        return transactions.save(t);
    }

    private Transaction paid(UUID account, LocalDate date, String amount, String text, String merchant) {
        return row(account, Transaction.Type.EXPENSE, date, amount, text, merchant, CounterpartyType.BUSINESS);
    }

    private Transaction received(UUID account, LocalDate date, String amount, String text, String merchant) {
        return row(account, Transaction.Type.INCOME, date, amount, text, merchant, CounterpartyType.BUSINESS);
    }

    private Transaction bought(String amount) { return paid(bank, BOUGHT, amount, "UPI CLOTHES SHOP", "Clothes Shop"); }

    private Transaction refund(String amount) { return received(bank, CAME_BACK, amount, "REFUND CLOTHES SHOP", "Clothes Shop"); }

    private Transaction read(Transaction t) { return transactions.findById(t.getId()).orElseThrow(); }

    private void reconcile() { reconciliation.reconcileForUser(userId); }

    private void confirm(Transaction credit, Transaction purchase) {
        service.linkRefund(userId, credit.getId(), purchase.getId());
    }

    private void assertLinked(Transaction credit, Transaction purchase) {
        assertThat(read(credit).getRefundOfTransactionId()).isEqualTo(purchase.getId());
        assertThat(read(credit).getReconciliationStatus()).isEqualTo(ReconciliationStatus.REFUND);
        assertThat(read(credit).isTransfer()).isFalse();
        assertThat(read(purchase).isTransfer()).isFalse();
    }

    private void assertLetGo(Transaction credit) {
        assertThat(read(credit).getRefundOfTransactionId()).isNull();
        assertThat(read(credit).getReconciliationStatus()).isNotIn(ReconciliationStatus.REFUND, ReconciliationStatus.REVERSAL);
        assertThat(edges.findByUserIdOrderByCreatedAtAsc(userId))
                .noneMatch(e -> e.getFromTransactionId().equals(credit.getId())
                        && (e.getRelationshipType() == TransactionRelationship.RelationshipType.REFUND
                        || e.getRelationshipType() == TransactionRelationship.RelationshipType.REVERSAL));
    }

    private void assertMonth(String month, String spent, String earned) {
        ReportDto r = reports.forMonth(userId, month);
        assertThat(r.expense()).as(month + " spent").isEqualByComparingTo(spent);
        assertThat(r.income()).as(month + " earned").isEqualByComparingTo(earned);
    }

    // ---- a transfer between the user's accounts ----

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aLinkedRefund_isNotTakenByABillOfTheSameAmount(boolean confirmed) {
        Transaction purchase = bought("400.00");
        Transaction credit = refund("400.00");
        if (confirmed) confirm(credit, purchase);
        reconcile();
        Transaction bill = paid(otherBank, CAME_BACK.plusDays(3), "400.00", "ELECTRICITY BILL PAYMENT", "Power Company");

        reconcile();

        assertLinked(credit, purchase);
        assertThat(read(bill).isTransfer()).isFalse();
        assertMonth("2026-06", "0", "0");
        assertMonth("2026-07", "400", "0");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aRefundedPurchase_isNotTakenByMoneyIntoAnotherAccount(boolean confirmed) {
        Transaction purchase = paid(bank, BOUGHT, "400.00", "PAYMENT CLOTHES SHOP", "Clothes Shop");
        Transaction credit = refund("400.00");
        if (confirmed) confirm(credit, purchase);
        reconcile();
        Transaction earned = received(otherBank, BOUGHT.plusDays(2), "400.00", "NEFT CLIENT WORK", "Client Work");

        reconcile();

        assertLinked(credit, purchase);
        assertThat(read(earned).isTransfer()).isFalse();
    }

    /** The bill first, then the statement with the purchase and its refund: no link exists yet to protect. */
    @Test
    void aCreditThatSaysRefund_isNotPairedWithABillAlreadyThere() {
        Transaction bill = paid(otherBank, CAME_BACK.plusDays(3), "400.00", "ELECTRICITY BILL PAYMENT", "Power Company");
        Transaction purchase = bought("400.00");
        Transaction credit = refund("400.00");

        reconcile();

        assertLinked(credit, purchase);
        assertThat(read(bill).isTransfer()).isFalse();
    }

    @Test
    void aBankTransferWithTheSameReference_stillTakesAnAutomaticLink_andLetsItGo() {
        Transaction purchase = bought("400.00");
        Transaction credit = received(bank, CAME_BACK, "400.00", "REFUND CLOTHES SHOP 100000000001", "Clothes Shop");
        reconcile();
        assertLinked(credit, purchase);
        Transaction leg = paid(otherBank, CAME_BACK, "400.00", "UPI SELF 100000000001", "Self");

        reconcile();

        assertThat(read(credit).getTransferPairId()).isEqualTo(leg.getId());
        assertLetGo(credit);
        assertMonth("2026-06", "400", "0");
        assertMonth("2026-07", "0", "0");
    }

    @Test
    void aRefundedPurchaseThatWasReallyATransfer_letsItsRefundGo() {
        Transaction purchase = paid(bank, BOUGHT, "400.00", "UPI CLOTHES SHOP 100000000001", "Clothes Shop");
        Transaction credit = refund("400.00");
        reconcile();
        assertLinked(credit, purchase);
        Transaction leg = received(otherBank, BOUGHT, "400.00", "UPI SELF 100000000001", "Self");

        reconcile();

        assertThat(read(purchase).getTransferPairId()).isEqualTo(leg.getId());
        assertLetGo(credit);
    }

    @Test
    void whatTheUserSaidIsARefund_isNotTakenEvenWithTheSameReference() {
        Transaction purchase = paid(bank, BOUGHT, "400.00", "UPI CLOTHES SHOP 100000000002", "Clothes Shop");
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI CLOTHES SHOP 100000000001", "Clothes Shop");
        confirm(credit, purchase);
        paid(otherBank, CAME_BACK, "400.00", "UPI SELF 100000000001", "Self");
        received(otherBank, BOUGHT, "400.00", "UPI SELF 100000000002", "Self");

        reconcile();

        assertLinked(credit, purchase);
    }

    /** Money moved to another own account and back: only the bank's name links the two, so it is a guess. */
    @Test
    void moneySentToABankAndBack_stillPairsWithTheOtherAccount() {
        Transaction out = row(bank, Transaction.Type.EXPENSE, BOUGHT, "5000.00", "NEFT PAYMENT SAMPLE BANK", "Sample Bank",
                CounterpartyType.FINANCIAL_INSTITUTION);
        Transaction back = row(bank, Transaction.Type.INCOME, BOUGHT.plusDays(10), "5000.00", "NEFT PAYMENT SAMPLE BANK", "Sample Bank",
                CounterpartyType.FINANCIAL_INSTITUTION);
        reconcile();
        assertLinked(back, out);
        Transaction arrived = received(otherBank, BOUGHT, "5000.00", "NEFT CR", "Neft");
        Transaction left = paid(otherBank, BOUGHT.plusDays(10), "5000.00", "NEFT DR", "Neft");

        reconcile();

        assertThat(read(out).getTransferPairId()).isEqualTo(arrived.getId());
        assertThat(read(back).getTransferPairId()).isEqualTo(left.getId());
        assertLetGo(back);
    }

    /** Not a refund word on it, but a shop is not a bank: the same name and amount is more than a guess. */
    @Test
    void aShopsRefundWithoutARefundWord_isNotTakenByABillOfTheSameAmount() {
        Transaction purchase = bought("400.00");
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI CLOTHES SHOP", "Clothes Shop");
        reconcile();
        assertLinked(credit, purchase);
        Transaction bill = paid(otherBank, CAME_BACK.plusDays(3), "400.00", "ELECTRICITY BILL PAYMENT", "Power Company");

        reconcile();

        assertLinked(credit, purchase);
        assertThat(read(bill).isTransfer()).isFalse();
    }

    /** The steps that need no second payment: the user's own name, or their own UPI id, on the purchase. */
    @ParameterizedTest
    @ValueSource(strings = {"UPI/DR/111111111111/ASHA VERMA/BANK/asha@okbank/", "UPI/DR/111111111111/SAMPLENA/SBIN/%s@ybl/"})
    void aPurchaseTheUserLinkedARefundTo_isNotTakenByTheirOwnNameOrId(String text) {
        Account a = accounts.findById(bank).orElseThrow();
        a.setAccountHolderName("Asha Verma");
        accounts.save(a);
        String phone = "9" + String.format("%09d", java.util.concurrent.ThreadLocalRandom.current().nextInt(1_000_000_000));
        User u = users.findById(userId).orElseThrow();
        u.setPhoneNumber("+91" + phone);
        users.save(u);
        String paidTo = String.format(text, phone);
        Transaction purchase = row(bank, Transaction.Type.EXPENSE, BOUGHT, "400.00", paidTo, "Sample", CounterpartyType.UNKNOWN);
        Transaction plain = row(bank, Transaction.Type.EXPENSE, BOUGHT, "70.00", paidTo, "Sample", CounterpartyType.UNKNOWN);
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI ORDER DESK", "Order Desk");
        confirm(credit, purchase);

        reconcile();

        assertThat(read(plain).isTransfer()).as("the step does run on this text").isTrue();
        assertLinked(credit, purchase);
    }

    // ---- an edit ----

    @ParameterizedTest
    @CsvSource(nullValues = "-", value = {
            // side, date, amount, type
            "PURCHASE, -, 100.00, -",
            "PURCHASE, -, 399.99, -",
            "PURCHASE, -, -, INCOME",
            "PURCHASE, 2026-07-06, -, -",
            "CREDIT, -, 4000.00, -",
            "CREDIT, -, 1000.01, -",
            "CREDIT, -, -, EXPENSE",
            "CREDIT, 2026-06-09, -, -"})
    void anEditThatMakesTheLinkImpossible_letsItGo(String side, LocalDate date, String amount, String type) {
        for (boolean confirmed : new boolean[] {true, false}) {
            aUserWithTwoAccounts();
            Transaction purchase = bought("1000.00");
            Transaction credit = refund("400.00");
            if (confirmed) confirm(credit, purchase);
            reconcile();
            assertLinked(credit, purchase);

            edit(side.equals("PURCHASE") ? purchase : credit, date, amount, type);

            assertLetGo(credit);
        }
    }

    @ParameterizedTest
    @CsvSource(nullValues = "-", value = {
            "PURCHASE, -, 400.00, -",
            "PURCHASE, 2026-07-05, -, -",
            "CREDIT, -, 1000.00, -",
            "CREDIT, 2026-06-10, -, -"})
    void anEditThatStillFits_keepsTheLink(String side, LocalDate date, String amount, String type) {
        Transaction purchase = bought("1000.00");
        Transaction credit = refund("400.00");
        confirm(credit, purchase);

        edit(side.equals("PURCHASE") ? purchase : credit, date, amount, type);

        assertLinked(credit, purchase);
    }

    @Test
    void afterAnEditMakesARefundTooBig_noMoneyIsLostFromTheTotals() {
        Transaction purchase = bought("1000.00");
        paid(bank, CAME_BACK, "900.00", "UPI GROCER", "Grocer");
        Transaction credit = refund("400.00");
        confirm(credit, purchase);
        assertMonth("2026-06", "600", "0");

        edit(purchase, null, "100.00", null);

        assertMonth("2026-06", "100", "0");
        assertMonth("2026-07", "500", "0"); // the refund lowers its own month, as any unlinked one does
    }

    @Test
    void whenTwoRefundsNoLongerFit_theOneTheUserChoseStays() {
        Transaction purchase = bought("1000.00");
        Transaction byThePass = refund("400.00");
        reconcile();
        Transaction chosen = received(bank, CAME_BACK.plusDays(1), "500.00", "UPI ORDER DESK", "Order Desk");
        confirm(chosen, purchase);

        edit(purchase, null, "600.00", null);

        assertLinked(chosen, purchase);
        assertLetGo(byThePass);
    }

    @Test
    void aLetGoAnswer_isAskedAboutAgain() {
        Transaction purchase = bought("1000.00");
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI ORDER DESK", "Order Desk");
        credit.setNeedsCategoryReview(true);
        transactions.save(credit);
        confirm(credit, purchase);
        assertThat(read(credit).isNeedsCategoryReview()).isFalse();

        edit(purchase, null, "100.00", null);

        assertLetGo(credit);
        assertThat(read(credit).isNeedsCategoryReview()).isTrue();
        assertThat(read(credit).isReviewClearedByInflowAnswer()).isFalse();
    }

    private void edit(Transaction t, LocalDate date, String amount, String type) {
        service.update(userId, t.getId(), new TransactionDto.UpdateRequest(date, null, null,
                amount == null ? null : new BigDecimal(amount), type, null, null, null));
    }

    // ---- what only a whole read can tell ----

    @Test
    void aLinkToAPurchaseThatIsGone_isLetGo_butNotByAnImportThatNeverReadThePurchase() {
        Transaction purchase = paid(bank, BOUGHT.minusYears(1), "400.00", "UPI CLOTHES SHOP", "Clothes Shop");
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI ORDER DESK", "Order Desk");
        confirm(credit, purchase);

        reconciliation.reconcileForImport(userId, CAME_BACK, CAME_BACK);
        assertLinked(credit, purchase);

        transactions.delete(read(purchase)); // as a delete at the same moment as the link left it
        reconcile();
        assertLetGo(credit);
    }

    /** A saved "this payee is a transfer" rule marks the purchase without looking at its refund. */
    @Test
    void aPurchaseThatBecameATransferSomeOtherWay_letsItsRefundGo() {
        Transaction purchase = bought("1000.00");
        Transaction credit = refund("400.00");
        confirm(credit, purchase);
        Transaction marked = read(purchase);
        marked.setTransfer(true);
        marked.setReconciliationStatus(ReconciliationStatus.TRANSFER);
        transactions.save(marked);

        reconcile();

        assertLetGo(credit);
    }

    @Test
    void aHalfLinkedCredit_doesNotUseUpThePurchase() {
        Transaction purchase = bought("1000.00");
        Transaction half = received(bank, BOUGHT.plusDays(1), "500.00", "UPI OLD LINK", "Old Link");
        half.setRefundOfTransactionId(purchase.getId());
        transactions.save(half);
        Transaction credit = refund("400.00");
        confirm(credit, purchase);
        // Nothing on it says refund, so let go it would stay let go.
        Transaction second = received(bank, CAME_BACK, "600.00", "UPI ORDER DESK", "Order Desk");
        second.setRefundOfTransactionId(purchase.getId());
        second.setReconciliationStatus(ReconciliationStatus.REFUND);
        transactions.save(second);

        reconcile();

        assertLinked(credit, purchase);
        assertLinked(second, purchase);
    }

    // ---- "Mark as transfer" ----

    @Test
    void markingTheRefundATransfer_letsTheLinkGo_andItCanBeLinkedElsewhereAfterUnmarking() {
        Transaction purchase = bought("1000.00");
        Transaction other = paid(bank, BOUGHT, "900.00", "UPI GROCER", "Grocer");
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI ORDER DESK", "Order Desk");
        confirm(credit, purchase);
        Transaction leg = paid(otherBank, CAME_BACK, "400.00", "NEFT DR", "Neft");

        service.markTransfer(userId, credit.getId(), leg.getId());

        assertLetGo(credit);
        assertThat(read(credit).getReconciliationStatus()).isEqualTo(ReconciliationStatus.TRANSFER);
        assertMonth("2026-06", "1900", "0");

        service.unmarkTransfer(userId, credit.getId());
        confirm(credit, other);
        assertLinked(credit, other);
    }

    @Test
    void markingThePurchaseATransfer_letsItsRefundsGo() {
        Transaction purchase = bought("400.00");
        Transaction credit = refund("400.00");
        confirm(credit, purchase);
        paid(bank, CAME_BACK, "900.00", "UPI GROCER", "Grocer");
        Transaction leg = received(otherBank, BOUGHT, "400.00", "NEFT CR", "Neft");

        service.markTransfer(userId, purchase.getId(), leg.getId());

        assertLetGo(credit);
        assertMonth("2026-07", "500", "0");
    }

    /** Rows left half-linked before this was fixed: the status says not linked, the old purchase is still named. */
    @Test
    void aHalfLinkedCredit_canBeLinkedToAnotherPurchase() {
        Transaction purchase = bought("1000.00");
        Transaction other = paid(bank, BOUGHT, "900.00", "UPI GROCER", "Grocer");
        Transaction credit = received(bank, CAME_BACK, "400.00", "UPI ORDER DESK", "Order Desk");
        credit.setRefundOfTransactionId(purchase.getId());
        transactions.save(credit);

        confirm(credit, other);

        assertLinked(credit, other);
        assertThat(List.of(read(credit).getReconciliationExplanation().get("matchedTransaction"))).containsExactly(other.getId().toString());
    }

    // ---- what the web's Total Spent takes off ----

    @Test
    void theSpendingAdjustments_nameEveryRefund_andTheLinkedCardBill() {
        Transaction purchase = bought("1000.00");
        Transaction first = refund("400.00");
        Transaction second = received(bank, CAME_BACK, "100.00", "UPI ORDER DESK", "Order Desk");
        confirm(first, purchase);
        confirm(second, purchase);
        Transaction unlinked = received(bank, CAME_BACK, "70.00", "REFUND PARCEL DESK", "Parcel Desk");
        Transaction earned = received(bank, CAME_BACK, "5000.00", "NEFT CLIENT WORK", "Client Work");
        Transaction bill = paid(bank, CAME_BACK, "3000.00", "CARD BILL", "Card Bill");
        bill.setCardBillLinked(true);
        transactions.save(bill);
        Transaction half = received(bank, CAME_BACK, "60.00", "UPI OLD LINK", "Old Link");
        half.setRefundOfTransactionId(purchase.getId());
        transactions.save(half);

        PeopleDtos.SpendingAdjustmentsDto out = people.spendingAdjustments(userId);

        assertThat(out.refundedByPurchase()).containsOnlyKeys(purchase.getId());
        assertThat(out.refundedByPurchase().get(purchase.getId())).isEqualByComparingTo("500");
        assertThat(out.moneyBack()).containsExactly(unlinked.getId()).doesNotContain(earned.getId());
        assertThat(out.notSpending()).containsExactly(bill.getId());
    }

    @Test
    void theSpendingAdjustments_leaveOutADeletedAccount() {
        refund("70.00");
        accounts.delete(accounts.findById(bank).orElseThrow());

        PeopleDtos.SpendingAdjustmentsDto out = people.spendingAdjustments(userId);

        assertThat(out.moneyBack()).isEmpty();
        assertThat(out.refundedByPurchase()).isEmpty();
    }
}
