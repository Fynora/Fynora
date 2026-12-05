package com.finora.controller;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.entity.ReferralGrant;
import com.finora.entity.Subscription;
import com.finora.repository.CategoryRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.ReferralGrantRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The mobile app polls this to learn that something changed on another device. What matters is
 * therefore not the values but WHEN each one moves, and WHICH: every kind of change a user can make
 * elsewhere must move the section that holds it, and only that one -- the app refetches only what a
 * moved section names, and it uses an unmoved section to know its own edit changed nothing else.
 */
class ChangeStampControllerIT extends AbstractIntegrationTest {

    private static final Set<String> SECTIONS = Set.of(
            "transactions", "accounts", "statementImports", "budgets", "goals", "categories", "profile",
            "preferences", "billing");

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private PlanRepository planRepository;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private ReferralGrantRepository referralGrantRepository;
    @Autowired private com.finora.repository.InflowKindRepository inflowKindRepository;
    @Autowired private com.finora.repository.SenderInflowRuleRepository senderInflowRuleRepository;
    @Autowired private com.finora.repository.ShareLinkRepository shareLinkRepository;
    @Autowired private com.finora.repository.SplitRuleRepository splitRuleRepository;
    @Autowired private com.finora.repository.LoanEntryRepository loanEntryRepository;
    @Autowired private com.finora.repository.PersonSettingRepository personSettingRepository;
    @Autowired private com.finora.repository.PaymentPersonRepository paymentPersonRepository;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;

    private User user;
    private Account account;
    private Category category;

    @BeforeEach
    void setUp() {
        user = newUser("change-stamp-it");
        account = newAccount(user, "Stamp Savings");
        category = new Category();
        category.setUserId(user.getId());
        category.setName("Stamp Dining");
        category = categoryRepository.save(category);
    }

    private User newUser(String prefix) {
        User u = new User();
        u.setEmail(prefix + "-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Google Name");
        // PhoneVerificationFilter gates the whole authenticated API on this.
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private Account newAccount(User owner, String name) {
        Account a = new Account();
        a.setUserId(owner.getId());
        a.setName(name);
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(1000));
        return accountRepository.save(a);
    }

    private Transaction newTransaction(String description) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(account.getId());
        t.setCategoryId(category.getId());
        t.setTxnDate(LocalDate.of(2026, 7, 10));
        t.setAmount(BigDecimal.valueOf(500));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription(description);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Map<String, String> stampOf(User who) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, who));
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/changes/stamp", HttpMethod.GET, new HttpEntity<>(headers),
                new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        @SuppressWarnings("unchecked")
        Map<String, String> data = (Map<String, String>) response.getBody().get("data");
        assertThat(data.keySet()).containsExactlyInAnyOrderElementsOf(SECTIONS);
        data.values().forEach(v -> assertThat(v).isNotBlank());
        return data;
    }

    /** Exactly these sections differ between the two readings; every other one is unchanged. */
    private static void assertMovedOnly(Map<String, String> before, Map<String, String> after, String... expected) {
        Set<String> moved = new TreeSet<>();
        SECTIONS.forEach(s -> {
            if (!before.get(s).equals(after.get(s))) moved.add(s);
        });
        assertThat(moved).containsExactlyInAnyOrder(expected);
    }

    @Test
    void requiresASession() {
        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/changes/stamp", String.class);
        assertThat(response.getStatusCode().is4xxClientError()).isTrue();
    }

    @Test
    void staysTheSameWhileNothingChanges() {
        assertMovedOnly(stampOf(user), stampOf(user));
    }

    @Test
    void movesOnlyTheProfileWhenTheAccountIsRenamedElsewhere() {
        Map<String, String> before = stampOf(user);

        User reloaded = userRepository.findById(user.getId()).orElseThrow();
        reloaded.setFullName("Fynora");
        userRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "profile");
    }

    @Test
    void movesOnlyAccountsWhenAnAccountIsAdded() {
        Map<String, String> before = stampOf(user);
        newAccount(user, "Second account");
        assertMovedOnly(before, stampOf(user), "accounts");
    }

    /** Plan 2: an inflow kind or a remembered sender changes the figures the transactions
     *  section's queries show, so either one moves that section on another device. */
    @Test
    void movesOnlyTransactionsWhenAnInflowKindOrSenderRuleChanges() {
        Map<String, String> before = stampOf(user);
        com.finora.entity.InflowKind kind = new com.finora.entity.InflowKind();
        kind.setUserId(user.getId());
        kind.setName("Rent from tenant");
        kind.setCountsAsIncome(true);
        kind = inflowKindRepository.save(kind);
        Map<String, String> afterKind = stampOf(user);
        assertMovedOnly(before, afterKind, "transactions");

        com.finora.entity.SenderInflowRule rule = new com.finora.entity.SenderInflowRule();
        rule.setUserId(user.getId());
        rule.setCounterpartyKey("vpa:tenant1");
        rule.setInflowKindId(kind.getId());
        senderInflowRuleRepository.save(rule);
        assertMovedOnly(afterKind, stampOf(user), "transactions");
    }

    /** Shared payments and loans (V281): a share, a split rule, a loan entry or a person's family
     *  switch changes what the figures count without touching a transaction row. */
    @Test
    void movesOnlyTransactionsWhenAShareRuleEntryOrPersonSettingChanges() {
        Transaction bill = newTransaction("Rent to owner");
        Transaction credit = newTransaction("Share from flatmate");
        Map<String, String> before = stampOf(user);

        com.finora.entity.ShareLink link = new com.finora.entity.ShareLink(user.getId(), credit.getId(), bill.getId(), BigDecimal.valueOf(100));
        shareLinkRepository.save(link);
        Map<String, String> afterLink = stampOf(user);
        assertMovedOnly(before, afterLink, "transactions");

        splitRuleRepository.save(new com.finora.entity.SplitRule(user.getId(), "vpa:flatmate.a", category.getId(), "vpa:owner.b", null));
        Map<String, String> afterRule = stampOf(user);
        assertMovedOnly(afterLink, afterRule, "transactions");

        loanEntryRepository.save(new com.finora.entity.LoanEntry(user.getId(), "vpa:friend.k", bill.getId(),
                com.finora.entity.LoanEntry.Direction.LENT, BigDecimal.valueOf(500)));
        Map<String, String> afterEntry = stampOf(user);
        assertMovedOnly(afterRule, afterEntry, "transactions");

        personSettingRepository.save(new com.finora.entity.PersonSetting(user.getId(), "vpa:friend.k", true));
        assertMovedOnly(afterEntry, stampOf(user), "transactions");
    }

    /** "Whose payment is this?" (people spec Part 5): choosing, changing or clearing who an unclear
     *  payment was moves balances and the row's title without touching a transaction row. */
    @Test
    void movesOnlyTransactionsWhenWhosePaymentItIsIsChosenChangedOrCleared() {
        Transaction unclear = newTransaction("UPI/CUT/500");
        Map<String, String> before = stampOf(user);

        com.finora.entity.PaymentPerson chosen = paymentPersonRepository.save(
                new com.finora.entity.PaymentPerson(user.getId(), unclear.getId(), "vpa:friend.k"));
        Map<String, String> afterChoice = stampOf(user);
        assertMovedOnly(before, afterChoice, "transactions");

        chosen.setPersonKey("manual:" + UUID.randomUUID());
        paymentPersonRepository.save(chosen);
        Map<String, String> afterChange = stampOf(user);
        assertMovedOnly(afterChoice, afterChange, "transactions");

        paymentPersonRepository.delete(chosen);
        assertMovedOnly(afterChange, stampOf(user), "transactions");
    }

    /** Part 7: saving, paying and undoing a split moves balances and spending without touching a
     *  transaction row, so the phone must still see a change. */
    @Test
    void movesOnlyTransactionsWhenABillIsSplitPaidOrUndone() {
        Transaction bill = newTransaction("UPI/CAFE/3000");
        Map<String, String> before = stampOf(user);

        UUID splitId = jdbc.queryForObject("INSERT INTO bill_splits (user_id, bill_txn_id, mode) VALUES (?, ?, 'EQUAL') RETURNING id",
                UUID.class, user.getId(), bill.getId());
        UUID partId = jdbc.queryForObject("INSERT INTO split_parts (split_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'vpa:friend.k', 0, 100) RETURNING id", UUID.class, splitId, user.getId());
        Map<String, String> afterSplit = stampOf(user);
        assertMovedOnly(before, afterSplit, "transactions");

        jdbc.update("INSERT INTO split_payments (part_id, user_id, amount) VALUES (?, ?, 100)", partId, user.getId());
        Map<String, String> afterPay = stampOf(user);
        assertMovedOnly(afterSplit, afterPay, "transactions");

        jdbc.update("UPDATE split_parts SET let_go_at = now() WHERE id = ?", partId);
        Map<String, String> afterLetGo = stampOf(user);
        assertMovedOnly(afterPay, afterLetGo, "transactions");

        jdbc.update("DELETE FROM bill_splits WHERE id = ?", splitId);
        assertMovedOnly(afterLetGo, stampOf(user), "transactions");
    }

    /** Part 7c: a repeat, its parts and a bill it could not split move only what the apps reload with People. */
    @Test
    void movesOnlyTransactionsWhenASplitRepeatChanges() {
        Transaction bill = newTransaction("UPI/OWNER/3000");
        UUID category = jdbc.queryForObject("INSERT INTO categories (user_id, name) VALUES (?, 'Stamp Rent') RETURNING id",
                UUID.class, user.getId());
        Map<String, String> before = stampOf(user);

        UUID repeatId = jdbc.queryForObject("INSERT INTO split_repeats (user_id, source_bill_txn_id, bill_category_id, "
                + "bill_payee_key, from_date, mode) VALUES (?, ?, ?, 'vpa:owner.x', current_date, 'EQUAL') RETURNING id",
                UUID.class, user.getId(), bill.getId(), category);
        Map<String, String> afterRepeat = stampOf(user);
        assertMovedOnly(before, afterRepeat, "transactions");

        jdbc.update("INSERT INTO split_repeat_parts (repeat_id, user_id, person_key, position, amount) "
                + "VALUES (?, ?, 'vpa:friend.k', 0, 100)", repeatId, user.getId());
        Map<String, String> afterPart = stampOf(user);
        assertMovedOnly(afterRepeat, afterPart, "transactions");

        jdbc.update("INSERT INTO split_repeat_bills (repeat_id, user_id, bill_txn_id, outcome) VALUES (?, ?, ?, 'DIDNT_FIT')",
                repeatId, user.getId(), bill.getId());
        assertMovedOnly(afterPart, stampOf(user), "transactions");
    }

    @Test
    void movesOnlyAccountsWhenAnAccountIsEditedWithoutTheCountChanging() {
        Map<String, String> before = stampOf(user);

        Account reloaded = accountRepository.findById(account.getId()).orElseThrow();
        reloaded.setName("Renamed on the web");
        accountRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "accounts");
    }

    @Test
    void movesOnlyTransactionsWhenTransactionsAreImported() {
        Map<String, String> before = stampOf(user);
        newTransaction("Imported from a statement");
        assertMovedOnly(before, stampOf(user), "transactions");
    }

    @Test
    void movesOnlyTransactionsWhenATransactionIsDeleted() {
        Transaction t = newTransaction("To be deleted");
        Map<String, String> before = stampOf(user);

        transactionRepository.delete(t);

        assertMovedOnly(before, stampOf(user), "transactions");
    }

    @Test
    void movesWhenOneTransactionIsDeletedAndAnotherAddedAtOnce() {
        // Count and version-sum are both unchanged by this pair; only the newest created_at differs.
        Transaction t = newTransaction("Goes away");
        Map<String, String> before = stampOf(user);

        transactionRepository.delete(t);
        newTransaction("Arrives");

        assertMovedOnly(before, stampOf(user), "transactions");
    }

    @Test
    void movesOnlyTransactionsWhenDeletingACategoryReassignsThemInBulk() {
        // CategoryService.delete moves every affected transaction with one bulk UPDATE, which
        // bypasses Hibernate's lifecycle: without an explicit version bump, no row is added or
        // removed and no version moves, so the phone would never learn the categories changed.
        newTransaction("Filed under the category being deleted");
        Category replacement = new Category();
        replacement.setUserId(user.getId());
        replacement.setName("Stamp Replacement");
        replacement = categoryRepository.save(replacement);
        Map<String, String> before = stampOf(user);

        UUID replacementId = replacement.getId();
        new TransactionTemplate(transactionManager).executeWithoutResult(
                status -> transactionRepository.reassignCategory(user.getId(), category.getId(), replacementId));

        assertMovedOnly(before, stampOf(user), "transactions");
    }

    @Test
    void movesOnlyTheProfileWhenContactDetailsChangeElsewhere() {
        Map<String, String> before = stampOf(user);

        User reloaded = userRepository.findById(user.getId()).orElseThrow();
        reloaded.setPhoneNumber("+9198" + String.format("%08d", Math.abs(UUID.randomUUID().hashCode()) % 100_000_000));
        userRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "profile");
    }

    @Test
    void movesOnlyCategoriesWhenACategoryIsRenamedElsewhere() {
        // categories have no version or timestamp column, so this is the case a count cannot see.
        Map<String, String> before = stampOf(user);

        Category reloaded = categoryRepository.findById(category.getId()).orElseThrow();
        reloaded.setName("Renamed on the web");
        categoryRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "categories");
    }

    @Test
    void movesOnlyCategoriesWhenACategoryIsAdded() {
        Map<String, String> before = stampOf(user);

        Category added = new Category();
        added.setUserId(user.getId());
        added.setName("Added on the web");
        categoryRepository.save(added);

        assertMovedOnly(before, stampOf(user), "categories");
    }

    @Test
    void movesOnlyTheProfileWhenItsOtherDisplayedFieldsChange() {
        Map<String, String> before = stampOf(user);

        User reloaded = userRepository.findById(user.getId()).orElseThrow();
        reloaded.setPasswordChangedAt(Instant.now());
        userRepository.save(reloaded);
        assertMovedOnly(before, stampOf(user), "profile");
    }

    @Test
    void movesThePreferencesSectionWhenTheTimezoneChanges_becauseThatChangesWhatTheDashboardCalculates() {
        // The dashboard's "this month" is computed in the user's timezone on the server, so this is
        // not just a profile field: the figures derived from it move too, and the phone must be told
        // to re-read them (a section of its own, not folded into the profile).
        Map<String, String> before = stampOf(user);

        User reloaded = userRepository.findById(user.getId()).orElseThrow();
        reloaded.setTimezone("America/New_York");
        userRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "preferences");
    }

    @Test
    void movesThePreferencesSectionWhenTheLowBalanceThresholdChanges() {
        Map<String, String> before = stampOf(user);

        User reloaded = userRepository.findById(user.getId()).orElseThrow();
        reloaded.setLowBalanceThreshold(BigDecimal.valueOf(7777));
        userRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "preferences");
    }

    @Test
    void movesOnlyBillingWhenASubscriptionIsStartedElsewhere() {
        // A plan bought on the web must unlock the phone without a sign-out.
        Map<String, String> before = stampOf(user);

        Subscription sub = new Subscription();
        sub.setUserId(user.getId());
        sub.setPlanId(planRepository.findByCode("PLUS").orElseThrow().getId());
        sub.setStatus("ACTIVE");
        sub.setStartDate(java.time.LocalDate.now());
        subscriptionRepository.save(sub);

        assertMovedOnly(before, stampOf(user), "billing");
    }

    @Test
    void movesOnlyBillingWhenASubscriptionChangesState() {
        Subscription sub = new Subscription();
        sub.setUserId(user.getId());
        sub.setPlanId(planRepository.findByCode("PLUS").orElseThrow().getId());
        sub.setStatus("ACTIVE");
        sub.setStartDate(java.time.LocalDate.now());
        sub = subscriptionRepository.save(sub);
        Map<String, String> before = stampOf(user);

        Subscription reloaded = subscriptionRepository.findById(sub.getId()).orElseThrow();
        reloaded.setStatus("CANCELLED");
        subscriptionRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user), "billing");
    }

    @Test
    void movesOnlyBillingWhenAReferralRewardIsGranted() {
        Map<String, String> before = stampOf(user);

        ReferralGrant grant = new ReferralGrant();
        grant.setUserId(user.getId());
        grant.setTier("PLUS");
        grant.setStatus("ACTIVE");
        grant.setActivatedAt(Instant.now());
        grant.setExpiresAt(Instant.now().plusSeconds(86_400));
        referralGrantRepository.save(grant);

        assertMovedOnly(before, stampOf(user), "billing");
    }

    @Test
    void ignoresAnotherUsersActivity() {
        User other = newUser("change-stamp-other");
        Map<String, String> before = stampOf(user);

        newAccount(other, "Someone else's account");
        User reloaded = userRepository.findById(other.getId()).orElseThrow();
        reloaded.setFullName("Someone Else Renamed");
        userRepository.save(reloaded);

        assertMovedOnly(before, stampOf(user));
    }
}
