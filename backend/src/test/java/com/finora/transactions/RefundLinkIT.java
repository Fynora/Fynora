package com.finora.transactions;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ReportDto;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.inflow.InflowDtos;
import com.finora.inflow.InflowKindService;
import com.finora.repository.AccountRepository;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRelationshipRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.InflowChoices;
import com.finora.service.ReconciliationService;
import com.finora.service.ReportService;
import com.finora.testsupport.TestSessions;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** "Yes, this is the refund for that purchase" and "Not this purchase", against the real database. */
class RefundLinkIT extends AbstractIntegrationTest {

    private static final LocalDate BOUGHT = LocalDate.of(2026, 6, 10);
    private static final LocalDate CAME_BACK = LocalDate.of(2026, 7, 5);

    @Autowired private TransactionService service;
    @Autowired private ReconciliationService reconciliation;
    @Autowired private InflowKindService inflowKinds;
    @Autowired private ReportService reports;
    @Autowired private UserRepository users;
    @Autowired private AccountRepository accounts;
    @Autowired private TransactionRepository transactions;
    @Autowired private TransactionRelationshipRepository edges;
    @Autowired private AuditLogRepository audits;
    @Autowired private TestRestTemplate rest;
    @Autowired private JwtService jwt;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private RefreshTokenRepository refreshTokens;

    private User user;
    private UUID userId;
    private UUID accountId;

    @BeforeEach
    void aUserWithAnAccount() {
        user = newUser();
        userId = user.getId();
        accountId = newAccount(userId);
    }

    private User newUser() {
        User u = new User();
        u.setEmail("refund-link-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Refund Link IT");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        return users.save(u);
    }

    private UUID newAccount(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Refund Link IT " + UUID.randomUUID());
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accounts.save(a).getId();
    }

    private Transaction row(UUID owner, UUID account, Transaction.Type type, LocalDate date, String amount,
                            String description, String merchant) {
        Transaction t = new Transaction();
        t.setUserId(owner);
        t.setAccountId(account);
        t.setTxnDate(date);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(type);
        t.setDescription(description);
        t.setMerchant(merchant);
        t.setSource(Transaction.Source.CSV_IMPORT); // typed by hand, money in is income whatever it says
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        t.setCounterpartyKey("name:" + merchant.toLowerCase());
        return transactions.save(t);
    }

    private Transaction bought(String amount) {
        return row(userId, accountId, Transaction.Type.EXPENSE, BOUGHT, amount, "UPI CLOTHES SHOP", "Clothes Shop");
    }

    /** Money back that names no shop, so only the user can say what it was for. */
    private Transaction cameBack(String amount) {
        return row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, amount, "REFUND ORDER DESK", "Order Desk");
    }

    /** A pair the automatic pass links by itself. */
    private Transaction linkedByThePass(Transaction purchase) {
        Transaction refund = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK,
                purchase.getAmount().toPlainString(), "REFUND CLOTHES SHOP", "Clothes Shop");
        reconciliation.reconcileForUser(userId);
        assertThat(linkOf(refund)).isEqualTo(purchase.getId());
        return refund;
    }

    private Transaction read(Transaction t) { return transactions.findById(t.getId()).orElseThrow(); }

    private UUID linkOf(Transaction credit) { return read(credit).getRefundOfTransactionId(); }

    private void unlink(Transaction credit) { service.unlinkRefund(userId, credit.getId(), false); }

    private void link(Transaction credit, Transaction purchase) {
        service.linkRefund(userId, credit.getId(), purchase.getId());
    }

    private List<TransactionRelationship> edgesOf(Transaction credit) {
        return edges.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .filter(e -> e.getFromTransactionId().equals(credit.getId())).toList();
    }

    private long audited(Transaction credit, String action) {
        return audits.findByEntityIdOrderByCreatedAtAsc(credit.getId()).stream()
                .filter(a -> a.getAction().equals(action)).count();
    }

    private void assertNoLink(Transaction credit) {
        Transaction now = read(credit);
        assertThat(now.getRefundOfTransactionId()).isNull();
        assertThat(now.getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.OK);
        assertThat(now.getReconciliationExplanation()).isNull();
    }

    private void refusedToLink(Transaction credit, Transaction purchase, String reason) {
        assertThatThrownBy(() -> link(credit, purchase)).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(e.getMessage()).isEqualTo(reason);
        });
        assertThat(edgesOf(credit)).noneMatch(e -> e.getStatus() == TransactionRelationship.Status.USER_CONFIRMED);
    }

    // ---- unlink ----

    @Test
    void unlink_clearsTheLinkAndStaysUndone_afterImportEditAndDelete() {
        Transaction purchase = bought("499.00");
        Transaction refund = linkedByThePass(purchase);

        unlink(refund);

        assertNoLink(refund);
        assertThat(edgesOf(refund)).singleElement()
                .satisfies(e -> assertThat(e.getStatus()).isEqualTo(TransactionRelationship.Status.REJECTED));
        assertThat(audited(refund, "TRANSACTION_REFUND_UNLINKED")).isEqualTo(1);

        // Every one of these runs the automatic pass again.
        reconciliation.reconcileForImport(userId, BOUGHT, CAME_BACK);
        assertNoLink(refund);
        TransactionDto other = service.create(userId, new TransactionDto.CreateRequest(accountId, "Transport",
                LocalDate.of(2026, 7, 6), "METRO FARE", new BigDecimal("45.00"), "EXPENSE", null));
        assertNoLink(refund);
        service.delete(userId, other.id(), userId);
        assertNoLink(refund);
        service.releaseReconciliationForRefresh(userId, List.of(refund.getId(), purchase.getId()));
        reconciliation.reconcileForUser(userId);
        assertNoLink(refund);
    }

    @Test
    void unlink_twice_changesNothingTheSecondTime() {
        Transaction refund = linkedByThePass(bought("499.00"));
        unlink(refund);
        Instant mark = read(refund).getRefundRejectedAt();
        assertThat(mark).isNotNull();

        unlink(refund);

        assertThat(read(refund).getRefundRejectedAt()).isEqualTo(mark);
        assertThat(audited(refund, "TRANSACTION_REFUND_UNLINKED")).isEqualTo(1);
    }

    @Test
    void unlink_ofACreditWithNoLink_onlySetsTheMark() {
        Transaction credit = cameBack("300.00");

        unlink(credit);

        assertNoLink(credit);
        assertThat(read(credit).getRefundRejectedAt()).isNotNull();
        assertThat(edgesOf(credit)).isEmpty();
    }

    @Test
    void unlink_ofMoneyOut_isRefused() {
        Transaction purchase = bought("499.00");

        assertThatThrownBy(() -> unlink(purchase)).isInstanceOf(ApiException.class)
                .hasMessage("Only money coming in can be a refund.");
        assertThat(read(purchase).getRefundRejectedAt()).isNull();
    }

    @Test
    void unlink_keepsTheRowsOtherLinks() {
        Transaction refund = linkedByThePass(bought("499.00"));
        TransactionRelationship card = new TransactionRelationship();
        card.setUserId(userId);
        card.setFromTransactionId(refund.getId());
        card.setToTransactionId(bought("77.00").getId());
        card.setRelationshipType(TransactionRelationship.RelationshipType.CC_PAYMENT);
        card.setStatus(TransactionRelationship.Status.AUTO_CONFIRMED);
        card.setDetectionMethod(TransactionRelationship.DetectionMethod.RULE_ENGINE);
        card = edges.save(card);

        unlink(refund);

        assertThat(edges.findById(card.getId()).orElseThrow().getStatus())
                .isEqualTo(TransactionRelationship.Status.AUTO_CONFIRMED);
    }

    @Test
    void unlink_leavesARowOfAReplacedStatementOutOfTheTotals() {
        Transaction replaced = cameBack("300.00");
        replaced.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        transactions.save(replaced);

        unlink(replaced);

        assertThat(read(replaced).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.SUPERSEDED);
    }

    @Test
    void unlink_withAskAgain_leavesNoMark() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");
        link(credit, purchase);

        service.unlinkRefund(userId, credit.getId(), true); // undo of "Yes"

        assertNoLink(credit);
        assertThat(read(credit).getRefundRejectedAt()).isNull();
        assertThat(edgesOf(credit)).as("nothing is left that says the user ruled on this pair").isEmpty();

        unlink(credit); // "Not sure"
        service.unlinkRefund(userId, credit.getId(), true); // undo of "Not sure"
        assertThat(read(credit).getRefundRejectedAt()).isNull();
    }

    // ---- link ----

    @Test
    void link_afterUnlink_worksAgain_andSurvivesAnImportAndARefresh() {
        Transaction purchase = bought("499.00");
        Transaction refund = linkedByThePass(purchase);
        unlink(refund);

        link(refund, purchase);

        assertThat(linkOf(refund)).isEqualTo(purchase.getId());
        assertThat(read(refund).getRefundRejectedAt()).isNull();
        assertThat(edgesOf(refund)).as("the rejected edge itself is confirmed, not a second one added").singleElement()
                .satisfies(e -> assertThat(e.getStatus()).isEqualTo(TransactionRelationship.Status.USER_CONFIRMED));

        reconciliation.reconcileForImport(userId, BOUGHT, CAME_BACK);
        service.releaseReconciliationForRefresh(userId, List.of(purchase.getId(), refund.getId()));
        reconciliation.reconcileForUser(userId);
        assertThat(linkOf(refund)).isEqualTo(purchase.getId());
        assertThat(read(refund).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.REFUND);
    }

    @Test
    void link_recordsThatTheUserSaidSo_andSayingItTwiceChangesNothing() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");

        link(credit, purchase);
        link(credit, purchase);

        assertThat(((java.util.Map<?, ?>) read(credit).getReconciliationExplanation().get("reason")).get("evidence"))
                .isEqualTo("USER_CONFIRMED");
        assertThat(edgesOf(credit)).hasSize(1);
        assertThat(audited(credit, "TRANSACTION_REFUND_LINKED")).isEqualTo(1);
    }

    @Test
    void link_ofAPairThePassMade_makesItTheUsers() {
        Transaction purchase = bought("499.00");
        Transaction refund = linkedByThePass(purchase);

        link(refund, purchase);

        assertThat(edgesOf(refund)).singleElement()
                .satisfies(e -> assertThat(e.getStatus()).isEqualTo(TransactionRelationship.Status.USER_CONFIRMED));
    }

    @Test
    void link_ofAReversal_isStoredAsAReversal() {
        Transaction purchase = bought("499.00");
        Transaction credit = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, "499.00", "NEFT REVERSAL", "Order Desk");

        link(credit, purchase);

        assertThat(read(credit).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.REVERSAL);
    }

    @Test
    void link_moreThan180DaysLater_isAllowed_becauseTheUserSaidSo() {
        Transaction purchase = row(userId, accountId, Transaction.Type.EXPENSE, CAME_BACK.minusDays(181), "500.00",
                "UPI CLOTHES SHOP", "Clothes Shop");
        Transaction credit = cameBack("500.00");

        link(credit, purchase);

        assertThat(linkOf(credit)).isEqualTo(purchase.getId());
    }

    @Test
    void link_isRefused_withThePlainReason() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");

        refusedToLink(purchase, purchase, "Only money coming in can be a refund.");
        refusedToLink(credit, cameBack("900.00"), "Choose a payment you made, not money that came in.");
        refusedToLink(credit, row(userId, newAccount(userId), Transaction.Type.EXPENSE, BOUGHT, "500.00", "UPI OTHER", "Other"),
                "A refund has to be in the same account as the purchase.");
        refusedToLink(credit, row(userId, accountId, Transaction.Type.EXPENSE, CAME_BACK.plusDays(1), "500.00", "UPI LATER", "Later"),
                "A refund can't come before the purchase.");
        refusedToLink(cameBack("500.01"), purchase, "This is more than what is left of that purchase.");

        Transaction moved = bought("650.00");
        moved.setTransfer(true);
        moved.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        refusedToLink(credit, transactions.save(moved), "One of these payments is a transfer between your accounts.");
        Transaction movedIn = cameBack("310.00");
        movedIn.setTransfer(true);
        refusedToLink(transactions.save(movedIn), purchase, "One of these payments is a transfer between your accounts.");

        Transaction copy = bought("651.00");
        copy.setIsDuplicateOf(purchase.getId());
        copy.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        refusedToLink(credit, transactions.save(copy), "One of these payments is a duplicate, so it isn't counted.");
        Transaction replaced = bought("652.00");
        replaced.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        refusedToLink(credit, transactions.save(replaced), "One of these payments is from a statement you replaced.");

        Transaction tax = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, "300.00", "ITD TAX REFUND AY 2026", "Income Tax");
        refusedToLink(tax, purchase, "A tax refund is income, not money back for a purchase.");
        assertThat(linkOf(credit)).isNull();
    }

    @Test
    void link_isRefused_whenAlreadyLinkedElsewhere() {
        Transaction purchase = bought("499.00");
        Transaction refund = linkedByThePass(purchase);

        assertThatThrownBy(() -> link(refund, bought("700.00"))).isInstanceOf(ApiException.class)
                .hasMessage("This payment is already matched to another purchase. Choose \"Not this purchase\" first.");
        assertThat(linkOf(refund)).isEqualTo(purchase.getId());
    }

    @Test
    void link_canUseExactlyWhatIsLeft_andNoMore() {
        Transaction purchase = bought("500.00");
        link(cameBack("300.00"), purchase);

        refusedToLink(cameBack("200.01"), purchase, "This is more than what is left of that purchase.");
        Transaction rest = cameBack("200.00");
        link(rest, purchase);

        assertThat(linkOf(rest)).isEqualTo(purchase.getId());
    }

    @Test
    void link_clearsTheMarkAndTheRowsOwnAnswer() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");
        UUID kind = inflowKinds.list(userId).stream().filter(k -> "INCOME".equals(k.builtIn())).findFirst().orElseThrow().id();
        inflowKinds.setChoice(userId, credit.getId(), new InflowDtos.SetChoiceRequest(kind, InflowChoices.Scope.ROW));
        unlink(credit);

        link(credit, purchase);

        assertThat(read(credit).getInflowKindId()).isNull();
        assertThat(read(credit).getRefundRejectedAt()).isNull();
        assertThatThrownBy(() -> inflowKinds.setChoice(userId, credit.getId(),
                new InflowDtos.SetChoiceRequest(kind, InflowChoices.Scope.ROW)))
                .hasMessage("This payment is already matched to the purchase it gives money back for. "
                        + "Choose \"Not this purchase\" first.");
    }

    /** The first link is held open, so the second has to be waiting for it, not lucky with its timing. */
    @Test
    void twoLinksAtOnce_neverTakeMoreThanThePurchase() throws Exception {
        Transaction purchase = bought("500.00");
        Transaction first = cameBack("300.00");
        Transaction second = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, "300.00", "REFUND PARCEL DESK", "Parcel Desk");
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<?> waiting = new TransactionTemplate(transactionManager).execute(tx -> {
                link(first, purchase);
                Future<?> other = pool.submit(() -> link(second, purchase));
                assertThatThrownBy(() -> other.get(3, TimeUnit.SECONDS))
                        .as("the second link waits for the first").isInstanceOf(TimeoutException.class);
                return other;
            });
            assertThatThrownBy(() -> waiting.get(30, TimeUnit.SECONDS)).cause()
                    .isInstanceOf(ApiException.class).hasMessage("This is more than what is left of that purchase.");
        } finally {
            pool.shutdownNow();
        }

        assertThat(transactions.findByRefundOfTransactionIdIn(List.of(purchase.getId())))
                .extracting(Transaction::getId).containsExactly(first.getId());
    }

    private Transaction alsoCameBack(String amount) {
        return row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, amount, "REFUND CLOTHES SHOP", "Clothes Shop");
    }

    /** Runs {@code second} while the transaction that did {@code first} is still open, and expects it to wait. */
    private Future<?> waitsFor(ExecutorService pool, Runnable first, Runnable second) {
        return new TransactionTemplate(transactionManager).execute(tx -> {
            first.run();
            Future<?> other = pool.submit(second);
            assertThatThrownBy(() -> other.get(3, TimeUnit.SECONDS))
                    .as("waits for the first to finish").isInstanceOf(TimeoutException.class);
            return other;
        });
    }

    /** An import can link a refund to the purchase the user is linking another one to. */
    @Test
    void aLinkDuringAnImport_neverTakesMoreThanThePurchase() throws Exception {
        Transaction purchase = bought("500.00");
        Transaction users = cameBack("300.00");
        Transaction imported = alsoCameBack("300.00");
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<?> link = waitsFor(pool, () -> reconciliation.reconcileForImport(userId, CAME_BACK, CAME_BACK),
                    () -> link(users, purchase));
            assertThatThrownBy(() -> link.get(30, TimeUnit.SECONDS)).cause()
                    .isInstanceOf(ApiException.class).hasMessage("This is more than what is left of that purchase.");
        } finally {
            pool.shutdownNow();
        }
        assertThat(linkOf(imported)).isEqualTo(purchase.getId());
        assertThat(linkOf(users)).isNull();
    }

    @Test
    void anImportDuringALink_neverTakesMoreThanThePurchase() throws Exception {
        Transaction purchase = bought("500.00");
        Transaction users = cameBack("300.00");
        Transaction imported = alsoCameBack("300.00");
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            waitsFor(pool, () -> link(users, purchase), () -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(tx -> reconciliation.reconcileForUser(userId))).get(30, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
        assertThat(linkOf(users)).isEqualTo(purchase.getId());
        assertThat(linkOf(imported)).as("only 200 of the 500 was left").isNull();
    }

    /** Two imports at once must not wait for each other: that is how they would come to block each other. */
    @Test
    void twoImportsAtOnce_doNotWait() throws Exception {
        bought("500.00");
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            new TransactionTemplate(transactionManager).executeWithoutResult(tx -> {
                reconciliation.reconcileForUser(userId);
                Future<?> other = pool.submit(() -> new TransactionTemplate(transactionManager)
                        .executeWithoutResult(inner -> reconciliation.reconcileForUser(userId)));
                assertThatCode(() -> other.get(30, TimeUnit.SECONDS)).doesNotThrowAnyException();
            });
        } finally {
            pool.shutdownNow();
        }
    }

    /** The pass looks 180 days around an import; a link the user made can be older than that. */
    @Test
    void anImport_countsAConfirmedRefundTooLateForItToSee() {
        Transaction purchase = bought("500.00");
        Transaction late = row(userId, accountId, Transaction.Type.INCOME, BOUGHT.plusDays(400), "500.00",
                "REFUND ORDER DESK", "Order Desk");
        link(late, purchase);
        Transaction soon = row(userId, accountId, Transaction.Type.INCOME, BOUGHT.plusDays(10), "500.00",
                "REFUND CLOTHES SHOP", "Clothes Shop");

        reconciliation.reconcileForImport(userId, BOUGHT.plusDays(10), BOUGHT.plusDays(10));

        assertThat(linkOf(soon)).as("the purchase was already paid back in full").isNull();
        assertThat(linkOf(late)).isEqualTo(purchase.getId());
    }

    @Test
    void link_isTheRowsReview_andUndoPutsItBack() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");
        credit.setNeedsCategoryReview(true);
        transactions.save(credit);

        link(credit, purchase);
        assertThat(read(credit).isNeedsCategoryReview()).isFalse();

        service.unlinkRefund(userId, credit.getId(), true);
        assertThat(read(credit).isNeedsCategoryReview()).isTrue();

        Transaction reviewed = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, "100.00", "REFUND PARCEL DESK", "Parcel Desk");
        link(reviewed, purchase);
        unlink(reviewed);
        assertThat(read(reviewed).isNeedsCategoryReview()).as("it was not waiting before").isFalse();
    }

    @Test
    void deletingThePurchase_releasesAConfirmedLink() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");
        link(credit, purchase);

        service.delete(userId, purchase.getId(), userId);

        assertThat(linkOf(credit)).isNull();
        assertThat(read(credit).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.OK);
        Transaction another = bought("400.00");
        link(credit, another);
        assertThat(linkOf(credit)).isEqualTo(another.getId());
    }

    // ---- over HTTP ----

    private ResponseEntity<String> post(User as, String path, String body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwt, refreshTokens, as));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange("/api/v1/transactions/" + path, HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private static String purchaseBody(UUID id) { return "{\"purchaseTransactionId\":\"" + id + "\"}"; }

    @Test
    void theEndpoints_linkAndUnlink() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");

        assertThat(post(user, credit.getId() + "/link-refund", purchaseBody(purchase.getId())).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(linkOf(credit)).isEqualTo(purchase.getId());
        assertThat(post(user, credit.getId() + "/unlink-refund?askAgain=true", null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(read(credit).getRefundRejectedAt()).isNull();
        assertThat(post(user, credit.getId() + "/unlink-refund", null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(read(credit).getRefundRejectedAt()).isNotNull();
        assertThat(post(user, credit.getId() + "/link-refund", "{}").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void anotherUsersCreditOrPurchase_isRefused_andOneThatDoesNotExistIsNotFound() {
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");
        User stranger = newUser();
        UUID theirs = newAccount(stranger.getId());
        Transaction theirPurchase = row(stranger.getId(), theirs, Transaction.Type.EXPENSE, BOUGHT, "500.00", "UPI X", "Xylo Store");

        assertThat(post(stranger, credit.getId() + "/link-refund", purchaseBody(purchase.getId())).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(post(stranger, credit.getId() + "/unlink-refund", null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(post(user, credit.getId() + "/link-refund", purchaseBody(theirPurchase.getId())).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(post(user, credit.getId() + "/link-refund", purchaseBody(UUID.randomUUID())).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post(user, UUID.randomUUID() + "/unlink-refund", null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(linkOf(credit)).isNull();
        assertThat(read(credit).getRefundRejectedAt()).isNull();
    }

    private com.fasterxml.jackson.databind.JsonNode explained(Transaction t) throws Exception {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwt, refreshTokens, user));
        ResponseEntity<String> response = rest.exchange("/api/v1/transactions/" + t.getId() + "/explanation",
                HttpMethod.GET, new HttpEntity<>(headers), String.class);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getBody()).get("data");
    }

    @Test
    void theDetails_nameThePurchase_andWhatItCost_untilUndone() throws Exception {
        row(userId, accountId, Transaction.Type.EXPENSE, CAME_BACK, "900.00", "UPI PARCEL DESK", "Parcel Desk"); // spending to lower
        Transaction purchase = bought("500.00");
        Transaction credit = cameBack("300.00");
        assertThat(explained(purchase).get("refund").isNull()).isTrue();
        link(credit, purchase);

        var onPurchase = explained(purchase).get("refund");
        assertThat(onPurchase.get("youPaid").decimalValue()).isEqualByComparingTo("200");
        assertThat(onPurchase.get("refunds").get(0).get("id").asText()).isEqualTo(credit.getId().toString());
        assertThat(explained(credit).get("reconciliation").get("summary").asText()).isEqualTo("Refund for Clothes Shop, 10 Jun");
        assertThat(explained(credit).get("refund").get("reason").asText()).isEqualTo("You told us this.");

        unlink(credit);
        assertThat(explained(purchase).get("refund").isNull()).isTrue();
        assertThat(explained(credit).get("refund").get("unlinkedByYou").asBoolean()).isTrue();
        assertThat(explained(credit).get("refund").get("lowersSpending").asBoolean()).isTrue();
    }

    // ---- what the reports say ----

    private void assertMonth(String month, String spent, String earned) {
        ReportDto report = reports.forMonth(userId, month);
        assertThat(report.expense()).as(month + " spending").isEqualByComparingTo(spent);
        assertThat(report.income()).as(month + " income").isEqualByComparingTo(earned);
        assertThat(report.categories().stream().map(ReportDto.CategoryAmount::amount).reduce(BigDecimal.ZERO, BigDecimal::add))
                .as(month + " categories add up to the spending").isEqualByComparingTo(spent);
    }

    @Test
    void totals_beforeAndAfterUnlink_withARefundWord() {
        Transaction purchase = bought("500.00");
        row(userId, accountId, Transaction.Type.EXPENSE, CAME_BACK, "1000.00", "UPI GROCER", "Grocer");
        Transaction credit = cameBack("300.00");

        link(credit, purchase);
        assertMonth("2026-06", "200.00", "0");
        assertMonth("2026-07", "1000.00", "0");

        unlink(credit); // its text still says refund, so it lowers its own month instead
        assertMonth("2026-06", "500.00", "0");
        assertMonth("2026-07", "700.00", "0");
    }

    @Test
    void totals_beforeAndAfterUnlink_withoutARefundWord() {
        Transaction purchase = bought("500.00");
        row(userId, accountId, Transaction.Type.EXPENSE, CAME_BACK, "1000.00", "UPI GROCER", "Grocer");
        Transaction credit = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, "300.00", "UPI ORDER DESK", "Order Desk");

        link(credit, purchase);
        assertMonth("2026-06", "200.00", "0");
        assertMonth("2026-07", "1000.00", "0");

        unlink(credit); // nothing says what it was: not counted until the user does
        assertMonth("2026-06", "500.00", "0");
        assertMonth("2026-07", "1000.00", "0");
    }

    @Test
    void totals_beforeAndAfterUnlink_ofABankTransferFromABusiness() {
        Transaction purchase = bought("500.00");
        Transaction credit = row(userId, accountId, Transaction.Type.INCOME, CAME_BACK, "300.00", "NEFT ORDER DESK", "Order Desk");

        link(credit, purchase);
        assertMonth("2026-06", "200.00", "0");
        assertMonth("2026-07", "0", "0");

        unlink(credit); // how employers and clients pay, so it is income again
        assertMonth("2026-06", "500.00", "0");
        assertMonth("2026-07", "0", "300.00");
    }
}
