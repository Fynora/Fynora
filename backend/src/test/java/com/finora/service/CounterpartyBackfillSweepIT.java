package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyClassifier;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The backfill against a real Postgres. This is the only test that can prove the things that
 * actually break a backfill, and none of them are provable with a mocked repository:
 *
 * <ul>
 *   <li>the JPQL in {@code findRowsNeedingCounterpartyTyping} and {@code applyCounterpartyTyping}
 *       parses and binds at all -- a mock accepts a query that would never run;</li>
 *   <li>a row seeded the way a pre-V143 row exists (no classifier version) is actually discovered;</li>
 *   <li>the bulk update writes the enum, the key and the version to the columns it names;</li>
 *   <li>a stamped row leaves the candidate set, so the sweep terminates instead of spinning.</li>
 * </ul>
 *
 * <h2>Written to survive other tests' rows</h2>
 *
 * <p>The discovery query is table-wide and {@code LIMIT}ed, with no user scope -- correct in
 * production, hostile here, and precisely the failure {@code AbstractIntegrationTest}'s own
 * {@code emptyTheSharedWorkQueues} documents for the two work queues. Transactions cannot be
 * emptied the same way (other classes' rows are their fixtures, not leftovers), so this test never
 * assumes its rows are the only candidates, never asserts on a count, and drains to completion
 * rather than sweeping once. Every assertion is on an id it seeded itself.
 */
class CounterpartyBackfillSweepIT extends AbstractIntegrationTest {

    @Autowired private CounterpartyBackfillSweepService sweepService;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private com.finora.repository.InflowKindRepository inflowKindRepository;
    @Autowired private com.finora.repository.SenderInflowRuleRepository senderInflowRuleRepository;
    @Autowired private com.finora.repository.UserMerchantCategoryResolutionRepository userMerchantCategoryResolutionRepository;
    @Autowired private com.finora.repository.CategoryRepository categoryRepository;

    private UUID userId;
    private UUID accountId;

    @BeforeEach
    void setUp() {
        User user = new User();
        user.setEmail("counterparty-backfill-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Test User");
        userId = userRepository.save(user).getId();

        Account account = new Account();
        account.setUserId(userId);
        account.setName("Test Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.valueOf(10000));
        accountId = accountRepository.save(account).getId();

        // Big enough that a drain behind another class's rows needs few passes; drain() itself is
        // bounded by progress, not by how many passes it takes.
        ReflectionTestUtils.setField(sweepService, "batchSize", 500);
    }

    @Test
    void itTypesRowsThatPredateTheColumn_acrossEveryAnswerTheClassifierGives() {
        Map<String, UUID> seeded = new LinkedHashMap<>();
        seeded.put("UPI-SUNIL VERMA-sampleuser@ybl-REF81", seedUntyped("UPI-SUNIL VERMA-sampleuser@ybl-REF81"));
        seeded.put("UPI-PAYTMQR281005-mer@paytm-REF82", seedUntyped("UPI-PAYTMQR281005-mer@paytm-REF82"));
        seeded.put("NEFT-ACME MANUFACTURING PVT LTD-REF83", seedUntyped("NEFT-ACME MANUFACTURING PVT LTD-REF83"));
        seeded.put("UPI/REF84/UPI", seedUntyped("UPI/REF84/UPI"));

        // Seeded rows really are in the pre-backfill state -- otherwise this test would pass
        // without the sweep doing anything.
        seeded.values().forEach(id ->
                assertThat(reload(id).getCounterpartyClassifierVersion()).isNull());

        drain();

        // Each row gets the answer the classifier itself gives for its narration. Asserting against
        // the classifier rather than against hardcoded types keeps this a test of the BACKFILL --
        // the classifier's own answers are pinned by CounterpartyClassifierTest, and duplicating
        // them here would just make a vocabulary change fail in two places.
        seeded.forEach((narration, id) -> {
            Transaction typed = reload(id);
            assertThat(typed.getCounterpartyType())
                    .as("type for %s", narration)
                    .isEqualTo(CounterpartyClassifier.classify(narration));
            assertThat(typed.getCounterpartyClassifierVersion())
                    .as("version for %s", narration)
                    .isEqualTo(CounterpartyClassifier.VERSION);
        });

        // And the answers are not all the same value -- a backfill that wrote UNKNOWN everywhere
        // would satisfy every assertion above.
        assertThat(reload(seeded.get("UPI-SUNIL VERMA-sampleuser@ybl-REF81")).getCounterpartyType())
                .isEqualTo(CounterpartyType.PERSON);
        assertThat(reload(seeded.get("UPI-PAYTMQR281005-mer@paytm-REF82")).getCounterpartyType())
                .isEqualTo(CounterpartyType.BUSINESS);
        assertThat(reload(seeded.get("UPI/REF84/UPI")).getCounterpartyType())
                .isEqualTo(CounterpartyType.UNKNOWN);
    }

    @Test
    void theKeyIsWrittenAndAnUnderivableOneIsStoredAsNull() {
        UUID withKey = seedUntyped("UPI-SUNIL VERMA-sampleuser@ybl-REF85");
        UUID withoutKey = seedUntyped("UPI/REF86/UPI");

        drain();

        assertThat(reload(withKey).getCounterpartyKey()).isEqualTo("vpa:sampleuser");
        // NULL, not "" -- two "no key" representations would become two groups in the GROUP BY the
        // value-weighted review runs, and Postgres is where that distinction is real.
        assertThat(reload(withoutKey).getCounterpartyKey()).isNull();
    }

    /**
     * Plan 2: a user's remembered sender is keyed on counterparty_key. When a classifier bump makes
     * the sweep re-key a row, the rule must follow the new key -- otherwise every payment from
     * that sender silently drops back to "not counted" with nothing telling the user why.
     */
    @Test
    void aRememberedSenderFollowsItsRowsToTheirNewKey() {
        UUID kindId = newKind("Family support");
        UUID otherKindId = newKind("Rent from tenant");
        UUID moved = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF90", "name:sunil verma");
        remember("name:sunil verma", kindId);
        // A second sender whose new key already has its own rule: that newer answer is kept.
        UUID kept = seedTypedWithOldKey("UPI-ASHA VERMA-ashauser@ybl-REF91", "name:asha verma");
        remember("name:asha verma", kindId);
        remember("vpa:ashauser", otherKindId);

        drain();

        assertThat(reload(moved).getCounterpartyKey()).isEqualTo("vpa:sampleuser");
        assertThat(senderInflowRuleRepository.findByUserIdAndCounterpartyKey(userId, "vpa:sampleuser"))
                .map(com.finora.entity.SenderInflowRule::getInflowKindId).contains(kindId);
        assertThat(reload(kept).getCounterpartyKey()).isEqualTo("vpa:ashauser");
        assertThat(senderInflowRuleRepository.findByUserIdAndCounterpartyKey(userId, "vpa:ashauser"))
                .map(com.finora.entity.SenderInflowRule::getInflowKindId).contains(otherKindId);
    }

    /**
     * The same move for a learned category. A user's correction ("this sender is Groceries") and the
     * AI resolution cache are both keyed on counterparty_key: left on the old key, the sender's next
     * import would lose the category the user taught.
     */
    @Test
    void aLearnedCategoryFollowsItsRowsToTheirNewKey() {
        UUID groceries = newCategory("Groceries");
        UUID dining = newCategory("Dining");
        UUID moved = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF92", "name:sunil verma");
        userMerchantCategoryResolutionRepository.upsertPinned(userId, "name:sunil verma", "INCOME", groceries, java.time.Instant.now());
        // The new key already has its own answer: that one is kept.
        UUID kept = seedTypedWithOldKey("UPI-ASHA VERMA-ashauser@ybl-REF93", "name:asha verma");
        userMerchantCategoryResolutionRepository.upsertPinned(userId, "name:asha verma", "INCOME", groceries, java.time.Instant.now());
        userMerchantCategoryResolutionRepository.upsertPinned(userId, "vpa:ashauser", "INCOME", dining, java.time.Instant.now());

        drain();

        assertThat(reload(moved).getCounterpartyKey()).isEqualTo("vpa:sampleuser");
        assertThat(userMerchantCategoryResolutionRepository.findByUserIdAndCounterpartyKeyAndDirection(
                userId, "vpa:sampleuser", Transaction.Type.INCOME))
                .map(com.finora.entity.UserMerchantCategoryResolution::getCategoryId).contains(groceries);
        assertThat(reload(kept).getCounterpartyKey()).isEqualTo("vpa:ashauser");
        assertThat(userMerchantCategoryResolutionRepository.findByUserIdAndCounterpartyKeyAndDirection(
                userId, "vpa:ashauser", Transaction.Type.INCOME))
                .map(com.finora.entity.UserMerchantCategoryResolution::getCategoryId).contains(dining);
    }

    private UUID newCategory(String name) {
        com.finora.entity.Category c = new com.finora.entity.Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private UUID newKind(String name) {
        com.finora.entity.InflowKind k = new com.finora.entity.InflowKind();
        k.setUserId(userId);
        k.setName(name);
        k.setCountsAsIncome(true);
        return inflowKindRepository.save(k).getId();
    }

    private void remember(String key, UUID kindId) {
        com.finora.entity.SenderInflowRule r = new com.finora.entity.SenderInflowRule();
        r.setUserId(userId);
        r.setCounterpartyKey(key);
        r.setInflowKindId(kindId);
        senderInflowRuleRepository.save(r);
    }

    /** A credit typed by an older classifier revision, under the key that revision derived. */
    private UUID seedTypedWithOldKey(String description, String oldKey) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(LocalDate.now());
        t.setAmount(BigDecimal.valueOf(486));
        t.setTxnType(Transaction.Type.INCOME);
        t.setDescription(description);
        t.setCounterpartyKey(oldKey);
        t.setCounterpartyClassifierVersion((short) 1);
        return transactionRepository.save(t).getId();
    }

    @Test
    void aStoredRefundThatReTypesAsABusinessIsLinkedByTheSweep_withoutWaitingForTheUsersNextEdit() {
        // Rows typed by an older classifier that called a brand's credit PERSON: a name match could
        // not link the refund then. Re-typed BUSINESS, it can -- but only if reconciliation runs,
        // and this proves the sweep runs it against real rows, after its own bulk update committed.
        String paid = "UPI-ACMETRIP-ACMETRIP.RAIL@ICICI-XXXX0DC0099-REF91-ACMETRIP RAIL TRIP I"; // synthetic-ok
        String back = "UPI-ACMETRIP-ACMETRIP.RAIL@ICICI-XXXX0DC0099-REF92-ACMETRIP RAIL TRIP I"; // synthetic-ok
        UUID expenseId = seedTypedAtAnOldVersion(paid, Transaction.Type.EXPENSE, LocalDate.now().minusDays(6));
        UUID incomeId = seedTypedAtAnOldVersion(back, Transaction.Type.INCOME, LocalDate.now());
        assertThat(reload(incomeId).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.OK);

        drain();

        Transaction income = reload(incomeId);
        assertThat(income.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(income.getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.REFUND);
        assertThat(income.getRefundOfTransactionId()).isEqualTo(expenseId);
    }

    /** A row an older classifier revision typed PERSON, with the merchant label import writes. */
    private UUID seedTypedAtAnOldVersion(String description, Transaction.Type type, LocalDate date) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(date);
        t.setAmount(BigDecimal.valueOf(1200));
        t.setTxnType(type);
        t.setDescription(description);
        t.setMerchant(com.finora.util.CategoryRules.extractMerchantLabel(description));
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCounterpartyClassifierVersion((short) 1);
        return transactionRepository.save(t).getId();
    }

    @Test
    void aTypedRowIsNotPickedUpAgain_soTheSweepTerminates() {
        UUID id = seedUntyped("UPI-SUNIL VERMA-sampleuser@ybl-REF87");
        drain();

        // The stamp is what removes a row from the candidate set. Without this the sweep would
        // re-type the whole table on every pass, forever, and still look like it was working.
        var afterDrain = sweepService.sweep();

        assertThat(afterDrain.drained()).isTrue();
        assertThat(afterDrain.typed()).isZero();
        assertThat(reload(id).getCounterpartyClassifierVersion()).isEqualTo(CounterpartyClassifier.VERSION);
    }

    @Test
    void aRowWithNoNarrationIsTypedUnknownAndStamped_ratherThanRediscoveredForever() {
        // transactions.description is nullable (V1), so these exist. An unstamped one would be
        // rediscovered on every pass for the life of the table.
        UUID id = seedUntyped(null);

        drain();

        Transaction typed = reload(id);
        assertThat(typed.getCounterpartyType()).isEqualTo(CounterpartyType.UNKNOWN);
        assertThat(typed.getCounterpartyKey()).isNull();
        assertThat(typed.getCounterpartyClassifierVersion()).isEqualTo(CounterpartyClassifier.VERSION);
    }

    @Test
    void aLongNarrationIsTypedRatherThanFailingItsBatch() {
        // The regression guard for the VARCHAR(120) overflow: uncapped, keyOf returned 505
        // characters for a 500-character narration, and this UPDATE would have thrown inside the
        // batch transaction -- taking every other row in the batch down with it.
        String longNarration = ("ALPHA ".repeat(84)).substring(0, 500);
        UUID longRow = seedUntyped(longNarration);
        UUID neighbour = seedUntyped("UPI-SUNIL VERMA-sampleuser@ybl-REF88");

        drain();

        assertThat(reload(longRow).getCounterpartyClassifierVersion()).isEqualTo(CounterpartyClassifier.VERSION);
        assertThat(reload(longRow).getCounterpartyKey()).hasSizeLessThanOrEqualTo(120);
        assertThat(reload(neighbour).getCounterpartyClassifierVersion()).isEqualTo(CounterpartyClassifier.VERSION);
    }

    // --- the customer's answer (who-is-this design, section 7) --------------------------------

    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    @Test
    void aFlaggedRowIsRekeyedButKeepsItsType() {
        UUID id = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF89", "name:old sunil");
        typedByCustomer(id, "GOVERNMENT");

        drain();

        Transaction row = reload(id);
        assertThat(row.getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);
        assertThat(row.isCounterpartyTypeSetByCustomer()).isTrue();
        assertThat(row.getCounterpartyKey()).isEqualTo("vpa:sampleuser");
        assertThat(row.getCounterpartyClassifierVersion()).isEqualTo(CounterpartyClassifier.VERSION);
    }

    @Test
    void aFlaggedRowRekeyedOntoAKeyWithItsOwnAnswerTakesThatAnswer() {
        UUID id = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF89", "name:old sunil");
        typedByCustomer(id, "GOVERNMENT");
        answered("name:old sunil", "GOVERNMENT");
        answered("vpa:sampleuser", "BUSINESS");

        drain();

        assertThat(reload(id).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(reload(id).isCounterpartyTypeSetByCustomer()).isTrue();
        assertThat(answerFor("vpa:sampleuser")).contains(CounterpartyType.BUSINESS);
    }

    /** Payee joins design, section 9: what the customer said about a payee follows its new key. */
    @Test
    void aSavedAnswerFollowsItsRowsToTheirNewKey() {
        UUID id = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF94", "name:old sunil");
        typedByCustomer(id, "BUSINESS");
        answered("name:old sunil", "BUSINESS");

        drain();

        assertThat(answerFor("vpa:sampleuser")).contains(CounterpartyType.BUSINESS);
    }

    @Test
    void aRowImportedBeforeTheSweepTakesTheCarriedAnswer() {
        UUID old = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF95", "name:old sunil");
        typedByCustomer(old, "BUSINESS");
        answered("name:old sunil", "BUSINESS");
        UUID fresh = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF96", "vpa:sampleuser");
        jdbcTemplate.update("UPDATE transactions SET counterparty_type = 'PERSON', counterparty_classifier_version = ? WHERE id = ?",
                CounterpartyClassifier.VERSION, fresh);

        drain();

        assertThat(reload(fresh).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(reload(fresh).isCounterpartyTypeSetByCustomer()).isTrue();
    }

    @Test
    void nothingIsCarriedToAKeyThatNamesNoOne() {
        UUID id = seedTypedWithOldKey("UPI/DR/111111111112/SAMPLE S/YESB/sampleqr1111111/", "name:old sunil");
        typedByCustomer(id, "BUSINESS");
        answered("name:old sunil", "BUSINESS");
        UUID loan = loan(id, "name:old sunil", "PAID_BACK", "486");

        drain();

        assertThat(reload(id).getCounterpartyKey()).startsWith("cut:");
        assertThat(reload(id).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(answerFor(reload(id).getCounterpartyKey())).isEmpty();
        assertThat(personOf(loan)).isEqualTo("name:old sunil");
    }

    /** A gateway's own id is many shops: what was once said about it is not said of each of them. */
    @Test
    void whatWasSaidAboutAKeyThatMixesStrangersIsNotSpreadToEachOfThem() {
        UUID id = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF114", "vpa:pg.razorpay");
        answered("vpa:pg.razorpay", "BUSINESS");
        family("vpa:pg.razorpay", true);
        UUID cash = loan(null, "vpa:pg.razorpay", "CASH_SETTLED", "10");

        drain();

        assertThat(reload(id).getCounterpartyKey()).isEqualTo("vpa:sampleuser");
        assertThat(reload(id).getCounterpartyType()).isEqualTo(CounterpartyType.PERSON);
        assertThat(answerFor("vpa:sampleuser")).isEmpty();
        assertThat(familyOf("vpa:sampleuser")).isEmpty();
        assertThat(personOf(cash)).isEqualTo("vpa:pg.razorpay");
    }

    @Test
    void aFamilyMarkFollowsItsRowsToTheirNewKey_andTheNewKeysOwnIsKept() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF97", "name:old sunil");
        family("name:old sunil", true);
        seedTypedWithOldKey("UPI-ASHA VERMA-ashauser@ybl-REF98", "name:old asha");
        family("name:old asha", true);
        family("vpa:ashauser", false);

        drain();

        assertThat(familyOf("vpa:sampleuser")).containsExactly(true);
        assertThat(familyOf("vpa:ashauser")).containsExactly(false);
    }

    @Test
    void aLoanFollowsItsPayment_andACashSettlementWaitsForTheLastLiveRow() {
        UUID moved = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF99", "name:old sunil");
        // Still under the old key and current, so the sweep leaves it: the old key is not empty yet.
        UUID stays = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF100", "name:old sunil");
        jdbcTemplate.update("UPDATE transactions SET counterparty_classifier_version = ? WHERE id = ?",
                CounterpartyClassifier.VERSION, stays);
        UUID loan = loan(moved, "name:old sunil", "PAID_BACK", "486");
        UUID cash = loan(null, "name:old sunil", "CASH_SETTLED", "10");

        drain();

        assertThat(personOf(loan)).isEqualTo("vpa:sampleuser");
        assertThat(personOf(cash)).isEqualTo("name:old sunil");

        jdbcTemplate.update("UPDATE transactions SET counterparty_classifier_version = 1 WHERE id = ?", stays);
        drain();

        assertThat(personOf(cash)).isEqualTo("vpa:sampleuser");
    }

    @Test
    void aRelationshipFilingFollowsItsPayment() {
        UUID moved = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF103", "name:old sunil");
        UUID category = newCategory("Household help");
        UUID filing = UUID.randomUUID();
        jdbcTemplate.update("INSERT INTO person_relationship_filings (id, batch_id, user_id, person_key, relationship, "
                        + "txn_id, category_id, before_category_manually_set, before_needs_category_review) "
                        + "VALUES (?, ?, ?, ?, 'COOK', ?, ?, false, false)",
                filing, UUID.randomUUID(), userId, "name:old sunil", moved, category);

        drain();

        assertThat(jdbcTemplate.queryForObject("SELECT person_key FROM person_relationship_filings WHERE id = ?",
                String.class, filing)).isEqualTo("vpa:sampleuser");
    }

    @Test
    void aDeletedRowDoesNotHoldTheOldKey_andSplitRulesMoveBothTheirKeys() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF101", "name:old sunil");
        UUID deleted = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF102", "name:old sunil");
        jdbcTemplate.update("UPDATE transactions SET deleted_at = now() WHERE id = ?", deleted);
        UUID cash = loan(null, "name:old sunil", "CASH_SETTLED", "10");
        UUID category = newCategory("Rent");
        UUID bySender = splitRule("name:old sunil", "name:someone else", category);
        UUID byBill = splitRule("name:someone else", "name:old sunil", category);

        drain();

        assertThat(personOf(cash)).isEqualTo("vpa:sampleuser");
        assertThat(jdbcTemplate.queryForMap("SELECT sender_key, bill_payee_key FROM split_rules WHERE id = ?", bySender))
                .containsEntry("sender_key", "vpa:sampleuser").containsEntry("bill_payee_key", "name:someone else");
        assertThat(jdbcTemplate.queryForMap("SELECT sender_key, bill_payee_key FROM split_rules WHERE id = ?", byBill))
                .containsEntry("sender_key", "name:someone else").containsEntry("bill_payee_key", "vpa:sampleuser");
    }

    @Test
    void oneOldKeySplittingInTwoMovesToTheKeyWithMoreRows_tiesToTheSmallerKey() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF103", "name:old pair");
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF104", "name:old pair");
        seedTypedWithOldKey("UPI-ASHA VERMA-ashauser@ybl-REF105", "name:old pair");
        UUID cash = loan(null, "name:old pair", "CASH_SETTLED", "10");
        seedTypedWithOldKey("UPI-MEERA VERMA-meerauser@ybl-REF106", "name:old tie");
        seedTypedWithOldKey("UPI-RAVI VERMA-raviuser@ybl-REF107", "name:old tie");
        UUID tie = loan(null, "name:old tie", "CASH_SETTLED", "10");

        drain();

        assertThat(personOf(cash)).isEqualTo("vpa:sampleuser");
        assertThat(personOf(tie)).isEqualTo("vpa:meerauser");
    }

    @Autowired private com.finora.people.PeopleLedgerService peopleLedgers;

    @Test
    void balancesAreTheSameBeforeAndAfterARekey() {
        UUID lent = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF108", "name:old sunil");
        jdbcTemplate.update("UPDATE transactions SET txn_type = 'EXPENSE', amount = 1000, txn_date = txn_date - 5 WHERE id = ?", lent);
        UUID back = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF109", "name:old sunil");
        jdbcTemplate.update("UPDATE transactions SET amount = 400, txn_date = txn_date - 2 WHERE id = ?", back);
        loan(lent, "name:old sunil", "LENT", "1000");
        loan(back, "name:old sunil", "PAID_BACK", "400");
        loan(null, "name:old sunil", "CASH_SETTLED", "100");
        var before = peopleLedgers.forUser(userId).balances();
        assertThat(before).containsOnlyKeys("name:old sunil");
        assertThat(before.get("name:old sunil").owedToUser()).isEqualByComparingTo("500");

        drain();

        var after = peopleLedgers.forUser(userId).balances();
        assertThat(after).containsOnlyKeys("vpa:sampleuser");
        assertThat(after.get("vpa:sampleuser").owedToUser()).isEqualByComparingTo("500");
        assertThat(after.get("vpa:sampleuser").since()).isEqualTo(before.get("name:old sunil").since());
    }

    @Test
    void aSavedRecurringAnswerKnowsItsPayeeByTheNewKeyToo() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF110", "name:old sunil");
        UUID rule = payeeRule("one", "key:name:old sunil");
        // Another answer already holds this payee's new key: one payee, one answer.
        seedTypedWithOldKey("UPI-ASHA VERMA-ashauser@ybl-REF111", "name:old asha");
        UUID loses = payeeRule("two", "key:name:old asha");
        payeeRule("three", "key:vpa:ashauser");

        drain();

        assertThat(aliasesOf(rule)).containsExactly("key:name:old sunil", "key:vpa:sampleuser");
        assertThat(aliasesOf(loses)).containsExactly("key:name:old asha");
    }

    @Test
    void aQuestionAlreadyAnsweredAboutAPersonIsNotAskedAgain() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF112", "name:old sunil");
        acknowledged("ALWAYS_PERSON", "name:old sunil");
        acknowledged("EVERY_MONTH", "name:old sunil|category-1");
        acknowledged("ALWAYS_PERSON", "name:old sunil kumar");

        drain();

        assertThat(jdbcTemplate.queryForList("SELECT kind || '=' || item_key FROM insight_acknowledgements WHERE user_id = ?",
                String.class, userId)).containsExactlyInAnyOrder(
                "ALWAYS_PERSON=name:old sunil", "EVERY_MONTH=name:old sunil|category-1", "ALWAYS_PERSON=name:old sunil kumar",
                "ALWAYS_PERSON=vpa:sampleuser", "EVERY_MONTH=vpa:sampleuser|category-1");
    }

    /** A question about a person kept for later (V388) is still kept under their new key. */
    @Test
    void aQuestionKeptForLaterIsKeptUnderTheNewKey() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF119", "name:old sunil");
        for (String[] row : new String[][] {{"ALWAYS_PERSON", "name:old sunil"}, {"BANK_CHARGE", "name:old sunil"}}) {
            jdbcTemplate.update("INSERT INTO insight_saved_rows (user_id, kind, item_key) VALUES (?, ?, ?)", userId, row[0], row[1]);
        }

        drain();

        assertThat(jdbcTemplate.queryForList("SELECT kind || '=' || item_key FROM insight_saved_rows WHERE user_id = ?",
                String.class, userId)).containsExactlyInAnyOrder("ALWAYS_PERSON=name:old sunil",
                "BANK_CHARGE=name:old sunil", "ALWAYS_PERSON=vpa:sampleuser");
    }

    /** A skipped Quick sort question stays skipped under the payee's new key, both directions, as long. */
    @Test
    void aSkippedQuickSortQuestionStaysSkippedUnderTheNewKey() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF117", "name:old sunil");
        jdbcTemplate.update("INSERT INTO quick_sort_skips (user_id, question_key, skip_count, snoozed_until) "
                + "VALUES (?, 'name:old sunil|EXPENSE', 2, TIMESTAMPTZ '2027-03-01 00:00:00+00')", userId);
        jdbcTemplate.update("INSERT INTO quick_sort_skips (user_id, question_key, skip_count, snoozed_until) "
                + "VALUES (?, 'name:old sunil|INCOME', 3, NULL)", userId);
        // Another payee whose key only starts the same way, and a one-payment question: neither moves.
        jdbcTemplate.update("INSERT INTO quick_sort_skips (user_id, question_key) VALUES (?, 'name:old sunil kumar|EXPENSE')", userId);
        jdbcTemplate.update("INSERT INTO quick_sort_skips (user_id, question_key) VALUES (?, ?)",
                userId, "row:" + UUID.randomUUID());

        drain();

        assertThat(jdbcTemplate.queryForList("""
                SELECT question_key || '=' || skip_count || '=' || coalesce(to_char(snoozed_until AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 'never')
                FROM quick_sort_skips WHERE user_id = ? AND question_key LIKE 'vpa:%'""", String.class, userId))
                .containsExactlyInAnyOrder("vpa:sampleuser|EXPENSE=2=2027-03-01", "vpa:sampleuser|INCOME=3=never");
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM quick_sort_skips WHERE user_id = ?", Integer.class, userId))
                .isEqualTo(6);
    }

    /** A payee skipped in "Tell us who" stays skipped under its new key, as long; a longer key that only
     *  starts the same way does not move. */
    @Test
    void aPayeeSkippedInTellUsWhoStaysSkippedUnderTheNewKey() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF118", "name:old sunil");
        jdbcTemplate.update("INSERT INTO quick_sort_skips (user_id, question_key, skip_count, snoozed_until) "
                + "VALUES (?, 'who:name:old sunil', 2, TIMESTAMPTZ '2027-03-01 00:00:00+00')", userId);
        jdbcTemplate.update("INSERT INTO quick_sort_skips (user_id, question_key) VALUES (?, 'who:name:old sunil kumar')", userId);

        drain();

        // Copied, as an answer is: the old key keeps its skip too, for rows not yet re-keyed.
        assertThat(jdbcTemplate.queryForList("""
                SELECT question_key || '=' || skip_count || '=' || coalesce(to_char(snoozed_until AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 'never')
                FROM quick_sort_skips WHERE user_id = ? AND question_key <> 'who:name:old sunil kumar'""", String.class, userId))
                .containsExactlyInAnyOrder("who:name:old sunil=2=2027-03-01", "who:vpa:sampleuser=2=2027-03-01");
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM quick_sort_skips WHERE user_id = ?", Integer.class, userId))
                .isEqualTo(3);
    }

    @Test
    void anotherCustomersDataUnderTheSameKeyIsNotTouched() {
        UUID mine = userId;
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF113", "name:old sunil");
        User other = new User();
        other.setEmail("counterparty-backfill-other-" + UUID.randomUUID() + "@example.com");
        other.setPasswordHash("irrelevant-for-this-test");
        other.setFullName("Other User");
        userId = userRepository.save(other).getId();
        answered("name:old sunil", "BUSINESS");
        family("name:old sunil", true);
        UUID cash = loan(null, "name:old sunil", "CASH_SETTLED", "10");
        acknowledged("ALWAYS_PERSON", "name:old sunil");

        drain();

        assertThat(answerFor("vpa:sampleuser")).isEmpty();
        assertThat(familyOf("vpa:sampleuser")).isEmpty();
        assertThat(personOf(cash)).isEqualTo("name:old sunil");
        assertThat(jdbcTemplate.queryForList("SELECT item_key FROM insight_acknowledgements WHERE user_id = ?", String.class, userId))
                .containsExactly("name:old sunil");
        userId = mine;
        assertThat(answerFor("vpa:sampleuser")).isEmpty();
    }

    /** Payee joins design, section 9: a join follows either of its keys to the new key. */
    @Test
    void aJoinFollowsAKeyChangeOnEitherSide() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF115", "name:old sunil");
        seedTypedWithOldKey("UPI-ASHA VERMA-ashauser@ybl-REF116", "name:old asha");
        UUID join = joined("name:old sunil", "name:old asha", null);

        drain();

        assertThat(jdbcTemplate.queryForMap("SELECT payee_key, main_key FROM payee_joins WHERE id = ?", join))
                .containsEntry("payee_key", "vpa:sampleuser").containsEntry("main_key", "vpa:ashauser");
    }

    /** People spec Part 5: an unclear payment said to be one payee's follows that payee to the new key. */
    @Test
    void aPaymentSaidToBeAPayeesFollowsTheirKeyChange() {
        UUID payment = seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF119", "name:old sunil");
        jdbcTemplate.update("INSERT INTO payment_people (user_id, txn_id, person_key) VALUES (?, ?, ?)", userId, payment, "name:old sunil");

        drain();

        assertThat(jdbcTemplate.queryForObject("SELECT person_key FROM payment_people WHERE txn_id = ?", String.class, payment))
                .isEqualTo("vpa:sampleuser");
    }

    /** People spec Part 7: a person's part of a split bill follows their key change. */
    @Test
    void aSplitPartFollowsItsPersonsKeyChange() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF120", "name:old sunil");
        UUID bill = seedTypedWithOldKey("UPI-CAFE-cafe.x@ybl-REF121", "vpa:cafe.x");
        UUID split = jdbcTemplate.queryForObject("INSERT INTO bill_splits (user_id, bill_txn_id, mode) VALUES (?, ?, 'EQUAL') RETURNING id",
                UUID.class, userId, bill);
        UUID part = jdbcTemplate.queryForObject("INSERT INTO split_parts (split_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'name:old sunil', 0, 100) RETURNING id", UUID.class, split, userId);

        drain();

        assertThat(jdbcTemplate.queryForObject("SELECT person_key FROM split_parts WHERE id = ?", String.class, part))
                .isEqualTo("vpa:sampleuser");
    }

    /** People spec Part 16 (PR 3): a bill a friend paid follows its payer's key change, and so does a part. */
    @Test
    void aFriendBillFollowsItsPersonsKeyChange() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF122", "name:old sunil");
        UUID event = jdbcTemplate.queryForObject("INSERT INTO events (user_id, name) VALUES (?, 'Sample trip') RETURNING id",
                UUID.class, userId);
        UUID paidBySunil = friendBill(event, "name:old sunil");
        UUID paidByCafe = friendBill(event, "vpa:cafe.x");
        UUID part = jdbcTemplate.queryForObject("INSERT INTO event_other_bill_parts (other_bill_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'name:old sunil', 1, 100) RETURNING id", UUID.class, paidByCafe, userId);

        drain();

        assertThat(jdbcTemplate.queryForObject("SELECT payer_key FROM event_other_bills WHERE id = ?", String.class, paidBySunil))
                .isEqualTo("vpa:sampleuser");
        assertThat(jdbcTemplate.queryForObject("SELECT person_key FROM event_other_bill_parts WHERE id = ?", String.class, part))
                .isEqualTo("vpa:sampleuser");
    }

    /** Two people on one friend's bill whom the new key rule makes one: both parts move, and the sweep goes on. */
    @Test
    void twoFriendBillPartsTheNewKeyMakesOneBothMove() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF123", "name:old sunil");
        UUID event = jdbcTemplate.queryForObject("INSERT INTO events (user_id, name) VALUES (?, 'Sample trip') RETURNING id",
                UUID.class, userId);
        UUID bill = friendBill(event, "vpa:cafe.x");
        jdbcTemplate.update("INSERT INTO event_other_bill_parts (other_bill_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'name:old sunil', 1, 100), (?, ?, 'vpa:sampleuser', 2, 50)", bill, userId, bill, userId);

        drain();

        assertThat(jdbcTemplate.queryForList("SELECT person_key FROM event_other_bill_parts WHERE other_bill_id = ?",
                String.class, bill)).containsExactly("vpa:sampleuser", "vpa:sampleuser");
    }

    private UUID friendBill(UUID event, String payer) {
        return jdbcTemplate.queryForObject("INSERT INTO event_other_bills (event_id, user_id, payer_key, bill_date, total, note, mode) "
                + "VALUES (?, ?, ?, CURRENT_DATE, 300, 'Sample dinner', 'EQUAL') RETURNING id", UUID.class, event, userId, payer);
    }

    @Test
    void aJoinThatTheNewKeysMakeOneIsDroppedAndItsAnswerKept() {
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF117", "name:old sunil");
        seedTypedWithOldKey("UPI-SUNIL VERMA-sampleuser@ybl-REF118", "name:sunil other");
        UUID join = joined("name:old sunil", "name:sunil other", "BUSINESS");

        drain();

        assertThat(jdbcTemplate.queryForList("SELECT id FROM payee_joins WHERE id = ?", join)).isEmpty();
        assertThat(answerFor("vpa:sampleuser")).contains(CounterpartyType.BUSINESS);
    }

    private UUID joined(String payee, String main, String whoType) {
        UUID id = UUID.randomUUID();
        jdbcTemplate.update("INSERT INTO payee_joins (id, user_id, payee_key, main_key, who_type) VALUES (?, ?, ?, ?, ?)",
                id, userId, payee, main, whoType);
        return id;
    }

    private void typedByCustomer(UUID id, String type) {
        jdbcTemplate.update("UPDATE transactions SET counterparty_type = ?, counterparty_type_set_by_customer = true WHERE id = ?", type, id);
    }

    private void answered(String key, String type) {
        jdbcTemplate.update("INSERT INTO user_counterparty_answers (user_id, counterparty_key, counterparty_type) VALUES (?, ?, ?)",
                userId, key, type);
    }

    private java.util.Optional<CounterpartyType> answerFor(String key) {
        return jdbcTemplate.queryForList("SELECT counterparty_type FROM user_counterparty_answers WHERE user_id = ? AND counterparty_key = ?",
                String.class, userId, key).stream().map(CounterpartyType::valueOf).findFirst();
    }

    private void family(String key, boolean family) {
        jdbcTemplate.update("INSERT INTO person_settings (user_id, person_key, family) VALUES (?, ?, ?)", userId, key, family);
    }

    private java.util.List<Boolean> familyOf(String key) {
        return jdbcTemplate.queryForList("SELECT family FROM person_settings WHERE user_id = ? AND person_key = ?", Boolean.class, userId, key);
    }

    private UUID loan(UUID txnId, String key, String direction, String amount) {
        UUID id = UUID.randomUUID();
        jdbcTemplate.update("INSERT INTO loan_entries (id, user_id, person_key, txn_id, direction, amount) VALUES (?, ?, ?, ?, ?, ?)",
                id, userId, key, txnId, direction, new BigDecimal(amount));
        return id;
    }

    private String personOf(UUID loanId) {
        return jdbcTemplate.queryForObject("SELECT person_key FROM loan_entries WHERE id = ?", String.class, loanId);
    }

    private UUID splitRule(String sender, String billPayee, UUID category) {
        UUID id = UUID.randomUUID();
        jdbcTemplate.update("INSERT INTO split_rules (id, user_id, sender_key, bill_category_id, bill_payee_key) VALUES (?, ?, ?, ?, ?)",
                id, userId, sender, category, billPayee);
        return id;
    }

    @Autowired private com.finora.repository.CategoryRuleRepository categoryRuleRepository;

    private UUID payeeRule(String label, String alias) {
        com.finora.entity.CategoryRule r = new com.finora.entity.CategoryRule();
        r.setUserId(userId);
        r.setScope(com.finora.entity.CategoryRule.Scope.USER);
        r.setField(com.finora.entity.CategoryRule.Field.PAYEE);
        r.setOperator(com.finora.entity.CategoryRule.Operator.EQUALS);
        r.setComparisonValue(label);
        r.setActionType(com.finora.entity.CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue("Rent");
        r.setPayeeAliases(java.util.List.of(alias));
        return categoryRuleRepository.save(r).getId();
    }

    private java.util.List<String> aliasesOf(UUID ruleId) {
        return categoryRuleRepository.findById(ruleId).orElseThrow().getPayeeAliases();
    }

    private void acknowledged(String kind, String itemKey) {
        jdbcTemplate.update("INSERT INTO insight_acknowledgements (user_id, kind, item_key) VALUES (?, ?, ?)", userId, kind, itemKey);
    }

    @Test
    void aRowRekeyedOntoAnAnsweredKeyTakesTheAnswer() {
        String narration = "UPI-SUNIL VERMA-sampleuser@ybl-REF90";
        com.finora.util.CounterpartyTyping auto = com.finora.util.CounterpartyTyping.of(narration);
        jdbcTemplate.update("INSERT INTO user_counterparty_answers (user_id, counterparty_key, counterparty_type) VALUES (?, ?, 'GOVERNMENT')",
                userId, auto.key());
        UUID id = seedUntyped(narration);

        drain();

        Transaction row = reload(id);
        assertThat(row.getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);
        assertThat(row.isCounterpartyTypeSetByCustomer()).isTrue();
        assertThat(row.getCounterpartyKey()).isEqualTo(auto.key());
    }

    @Test
    void aRowFlaggedBetweenDiscoveryAndWriteIsNotOverwritten() {
        UUID id = seedUntyped("UPI-SUNIL VERMA-sampleuser@ybl-REF91");
        jdbcTemplate.update("UPDATE transactions SET counterparty_type = 'GOVERNMENT', counterparty_type_set_by_customer = true WHERE id = ?", id);

        Integer updated = new org.springframework.transaction.support.TransactionTemplate(transactionManager).execute(s ->
                transactionRepository.applyCounterpartyTyping(id, CounterpartyType.PERSON, "vpa:sampleuser",
                        CounterpartyClassifier.VERSION, false));

        assertThat(updated).isZero();
        assertThat(reload(id).getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);
    }

    @Autowired private org.springframework.transaction.PlatformTransactionManager transactionManager;

    // --- helpers -----------------------------------------------------------------------------

    /** Runs passes until the candidate set is empty; see {@link com.finora.testsupport.SweepDrain}
     *  for why the bound is progress rather than a pass count. */
    private void drain() {
        com.finora.testsupport.SweepDrain.untilEmpty("Counterparty backfill", sweepService::sweep,
                CounterpartyBackfillSweepService.Result::drained, this::remainingCandidates, this::candidatesByUser);
    }

    /** The rows the sweep's discovery query matches -- its JPQL plus the entity's
     *  {@code deleted_at IS NULL} restriction -- counted in SQL, independently of the sweep. */
    private long remainingCandidates() {
        return jdbcTemplate.queryForObject("""
                SELECT count(*) FROM transactions
                WHERE deleted_at IS NULL
                  AND (counterparty_classifier_version IS NULL OR counterparty_classifier_version < ?)
                """, Long.class, CounterpartyClassifier.VERSION);
    }

    /** For a stalled drain: whose rows are stuck (the email names the test class that seeded them)
     *  and what they look like, so the failure says why rather than only that. */
    private String candidatesByUser() {
        StringBuilder out = new StringBuilder("Remaining candidates by user:\n");
        jdbcTemplate.queryForList("""
                SELECT t.user_id, u.email, count(*) AS n,
                       count(*) FILTER (WHERE t.description IS NULL) AS no_description,
                       count(*) FILTER (WHERE t.counterparty_type_set_by_customer) AS set_by_customer,
                       count(*) FILTER (WHERE t.counterparty_classifier_version IS NULL) AS never_typed,
                       max(length(t.description)) AS longest_description
                FROM transactions t LEFT JOIN users u ON u.id = t.user_id
                WHERE t.deleted_at IS NULL
                  AND (t.counterparty_classifier_version IS NULL OR t.counterparty_classifier_version < ?)
                GROUP BY t.user_id, u.email ORDER BY n DESC LIMIT 40
                """, CounterpartyClassifier.VERSION)
                .forEach(row -> out.append("  ").append(row).append('\n'));
        return out.toString();
    }

    /** A row in the state every transaction was in before V143: typed by nothing. */
    private UUID seedUntyped(String description) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(LocalDate.now());
        t.setAmount(BigDecimal.valueOf(486));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription(description);
        // Deliberately NOT applyCounterpartyTyping -- that is the live write path, and this is
        // simulating a row that predates it.
        return transactionRepository.save(t).getId();
    }

    private Transaction reload(UUID id) {
        // The sweep writes with a bulk JPQL update, which does not refresh anything already in a
        // persistence context. Nothing is cached across these calls, but reloading explicitly keeps
        // that from being an assumption.
        return transactionRepository.findById(id).orElseThrow();
    }
}
