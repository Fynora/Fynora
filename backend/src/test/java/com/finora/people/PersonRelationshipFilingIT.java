package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Saving a service tag re-files the person's past money-out payments, and Undo puts them back
 * (spec §5.2 step 3, §5.4, §5.6). Synthetic payees only.
 */
class PersonRelationshipFilingIT extends AbstractIntegrationTest {

    private static final String COOK_KEY = "vpa:samplecook";

    @Autowired private PeopleService people;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JdbcTemplate jdbc;

    private UUID userId;
    private UUID accountId;
    private Category personal;
    private Category groceries;

    @BeforeEach
    void setUp() {
        userId = newUser();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Filing Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        personal = category("Personal Transfer");
        groceries = category("Groceries");
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("relationship-filing-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Relationship Filing User");
        return userRepository.save(u).getId();
    }

    private Category category(String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c);
    }

    private Transaction txn(Transaction.Type type, String key, Category category, boolean byHand) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(500));
        t.setTxnDate(LocalDate.now().withDayOfMonth(1));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(category.getId());
        t.setCategoryManuallySet(byHand);
        t.setDecisionSource(byHand ? Transaction.DecisionSource.MANUAL : Transaction.DecisionSource.STRUCTURAL_P2P);
        t.setNeedsCategoryReview(!byHand);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Transaction reload(Transaction t) {
        return transactionRepository.findById(t.getId()).orElseThrow();
    }

    private String categoryName(Transaction t) {
        return categoryRepository.findById(reload(t).getCategoryId()).orElseThrow().getName();
    }

    private PeopleDtos.PersonSettingsResponse tag(String key, PersonRelationship r) {
        return people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, r, null));
    }

    /** {@code set}: the tag the save being undone set. */
    private PeopleDtos.RelationshipUndoDto undo(String key, UUID undoId, PersonRelationship set, PersonRelationship previous) {
        return people.undoRelationship(userId, new PeopleDtos.RelationshipUndoRequest(key, undoId, set, previous));
    }

    private String storedTag(String key) {
        return jdbc.queryForObject("SELECT coalesce(relationship, 'none') || '/' || family FROM person_settings "
                + "WHERE user_id = ? AND person_key = ?", String.class, userId, key);
    }

    // --- filing ----------------------------------------------------------------------------

    @Test
    void cookFilesMoneyOutIntoHouseholdHelp() {
        Transaction a = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction b = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        PeopleDtos.PersonSettingsResponse saved = tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(saved.filed()).isEqualTo(2);
        assertThat(saved.undoId()).isNotNull();
        for (Transaction t : new Transaction[]{a, b}) {
            assertThat(categoryName(t)).isEqualTo("Household help");
            assertThat(reload(t).isCategoryManuallySet()).isTrue();
            assertThat(reload(t).isNeedsCategoryReview()).isFalse();
            assertThat(reload(t).getDecisionSource()).isEqualTo(Transaction.DecisionSource.MANUAL);
        }
    }

    @Test
    void creditsUntouched() {
        Transaction credit = txn(Transaction.Type.INCOME, COOK_KEY, personal, false);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(categoryName(credit)).isEqualTo("Personal Transfer");
        assertThat(reload(credit).isCategoryManuallySet()).isFalse();
    }

    /** A payment the customer said went to a business (who-is-this) is not the person's pay: the tag
     *  leaves it where it is, and the preview counts it as kept. */
    @Test
    void aPaymentTheCustomerCalledABusinessIsNotFiled() {
        Transaction shop = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        shop.setCounterpartyType(CounterpartyType.BUSINESS);
        shop.setCounterpartyTypeSetByCustomer(true);
        transactionRepository.save(shop);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        PeopleDtos.RelationshipPreviewDto preview = people.relationshipPreview(userId, COOK_KEY, PersonRelationship.COOK);
        assertThat(preview.willFile()).isEqualTo(1);
        assertThat(preview.keptAsSet()).isEqualTo(1);
        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(1);
        assertThat(categoryName(shop)).isEqualTo("Personal Transfer");
        assertThat(reload(shop).isCategoryManuallySet()).isFalse();
    }

    @Test
    void rowsSetByHandUntouched() {
        Transaction mine = txn(Transaction.Type.EXPENSE, COOK_KEY, groceries, true);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(1);
        assertThat(categoryName(mine)).isEqualTo("Groceries");
    }

    @Test
    void anotherPayeeUntouched() {
        Transaction other = txn(Transaction.Type.EXPENSE, "vpa:samplepal", personal, false);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(categoryName(other)).isEqualTo("Personal Transfer");
    }

    @Test
    void aPaymentAnsweredAsALoanIsNotHouseholdHelp() {
        Transaction lent = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), com.finora.entity.LoanEntry.Direction.LENT));
        Transaction wages = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        PeopleDtos.RelationshipPreviewDto preview = people.relationshipPreview(userId, COOK_KEY, PersonRelationship.COOK);
        assertThat(preview.willFile()).isEqualTo(1);
        assertThat(preview.keptAsSet()).isEqualTo(1);

        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(1);
        assertThat(categoryName(lent)).isEqualTo("Personal Transfer");
        assertThat(categoryName(wages)).isEqualTo("Household help");
    }

    @Test
    void aTransferBetweenOwnAccountsIsNotHouseholdHelp() {
        Transaction moved = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        moved.setTransfer(true);
        transactionRepository.save(moved);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        assertThat(people.relationshipPreview(userId, COOK_KEY, PersonRelationship.COOK).willFile()).isEqualTo(1);
        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(1);
        assertThat(categoryName(moved)).isEqualTo("Personal Transfer");
    }

    @Test
    void friendTagFilesNothing() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        PeopleDtos.PersonSettingsResponse saved = tag(COOK_KEY, PersonRelationship.FRIEND);

        assertThat(saved.filed()).isZero();
        assertThat(saved.undoId()).isNull();
        assertThat(categoryName(t)).isEqualTo("Personal Transfer");
    }

    @Test
    void oldAppFamilyRequestFilesNothing() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        PeopleDtos.PersonSettingsResponse saved =
                people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(COOK_KEY, true));
        assertThat(saved.filed()).isZero();
        assertThat(saved.undoId()).isNull();
    }

    @Test
    void previewCountsMatchFiling() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        txn(Transaction.Type.EXPENSE, COOK_KEY, groceries, true);
        txn(Transaction.Type.INCOME, COOK_KEY, personal, false);

        PeopleDtos.RelationshipPreviewDto preview = people.relationshipPreview(userId, COOK_KEY, PersonRelationship.COOK);

        assertThat(preview.categoryName()).isEqualTo("Household help");
        assertThat(preview.willFile()).isEqualTo(2);
        assertThat(preview.keptAsSet()).isEqualTo(1);
        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(preview.willFile());
    }

    @Test
    void rowsAlreadyInTheCategoryAreNotCountedOrMoved() {
        Category help = category("Household help");
        // Imported after an earlier tag: the tag step put it there, not by hand.
        Transaction already = txn(Transaction.Type.EXPENSE, COOK_KEY, help, false);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        assertThat(people.relationshipPreview(userId, COOK_KEY, PersonRelationship.COOK).willFile()).isEqualTo(1);
        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(1);
        assertThat(reload(already).isCategoryManuallySet()).isFalse();
    }

    @Test
    void savingTheSameTagAgainFilesNothingNew() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);

        PeopleDtos.PersonSettingsResponse again = tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(again.filed()).isZero();
        assertThat(again.undoId()).isNull();
    }

    @Test
    void previewForATagThatDoesNotFile() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        assertThat(people.relationshipPreview(userId, COOK_KEY, PersonRelationship.FRIEND))
                .isEqualTo(new PeopleDtos.RelationshipPreviewDto(null, 0, 0));
    }

    @Test
    void existingLowercaseCategoryReused() {
        Category theirs = category("household HELP");
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);

        tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(reload(t).getCategoryId()).isEqualTo(theirs.getId());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM categories WHERE user_id = ? AND lower(name) = 'household help'",
                Integer.class, userId)).isEqualTo(1);
    }

    @Test
    void cookThenLandlordMovesTagFiledRowsOnly() {
        Transaction filed = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction changedSince = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction mine = txn(Transaction.Type.EXPENSE, COOK_KEY, groceries, true);
        tag(COOK_KEY, PersonRelationship.COOK);
        // The customer re-files one of the tag's rows by hand after tagging.
        Transaction t = reload(changedSince);
        t.setCategoryId(groceries.getId());
        transactionRepository.save(t);

        assertThat(tag(COOK_KEY, PersonRelationship.LANDLORD).filed()).isEqualTo(1);

        assertThat(categoryName(filed)).isEqualTo("Rent");
        assertThat(categoryName(changedSince)).isEqualTo("Groceries");
        assertThat(categoryName(mine)).isEqualTo("Groceries");
    }

    @Test
    void noCorpusObservation() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Integer before = jdbc.queryForObject("SELECT count(*) FROM counterparty_category_observation", Integer.class);
        tag(COOK_KEY, PersonRelationship.COOK);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counterparty_category_observation", Integer.class))
                .isEqualTo(before);
    }

    @Test
    void auditCarriesNoName() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);
        String metadata = jdbc.queryForObject("SELECT metadata::text FROM audit_logs "
                + "WHERE user_id = ? AND action = 'PERSON_RELATIONSHIP_SET'", String.class, userId);
        assertThat(metadata).contains("COOK").contains("\"filed\": 1").doesNotContain("samplecook");
    }

    @Autowired private com.finora.transactions.TransactionExplanationService explanations;

    /** A past payment the tag re-filed is stored as chosen, but the customer chose the tag, not the
     *  payment's category: "Why this category?" names the tag, until the customer changes the row. */
    @Test
    void aPastPaymentTheTagFiledIsExplainedByTheTag() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(explanations.explain(userId, t.getId()).summary())
                .isEqualTo("Filed as Household help because you tagged this person as Cook.");

        Transaction changed = reload(t);
        changed.setCategoryId(groceries.getId());
        transactionRepository.save(changed);
        assertThat(explanations.explain(userId, t.getId()).summary()).isEqualTo("You set this category yourself.");
    }

    @Autowired private com.finora.transactions.TransactionService transactionService;

    /** Sid 2026-12-03, the drift question: "not my cook any more" removes the tag and applies the
     *  customer's choice to every similar payment. The tag stored its rows as chosen, so "apply to all
     *  similar" must still reach the ones it put where they are -- not a payment set by hand. */
    @Test
    void applyToAllSimilarReachesWhatTheTagFiledButNotARowSetByHand() {
        Transaction a = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction b = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction byHand = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, true);
        tag(COOK_KEY, PersonRelationship.COOK);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(COOK_KEY, null, null, true));

        assertThat(transactionService.similarSummary(userId, a.getId())).isEqualTo(new com.finora.transactions.TransactionDto.SimilarSummary(1, 1));
        transactionService.updateCategory(userId, a.getId(), "Groceries", com.finora.transactions.TransactionDto.CategoryScope.SIMILAR);

        assertThat(categoryName(a)).isEqualTo("Groceries");
        assertThat(categoryName(b)).isEqualTo("Groceries");
        assertThat(categoryName(byHand)).isEqualTo("Personal Transfer");
    }

    /** decision_rule_id references category_rules: putting a deleted rule's id back fails the save. */
    @Test
    void undoWorksWhenTheRuleThatFiledAPaymentWasDeletedSince() {
        UUID ruleId = UUID.randomUUID();
        jdbc.update("INSERT INTO category_rules (id, user_id, scope, field, operator, comparison_value, action_type, action_value) "
                + "VALUES (?, ?, 'USER', 'DESCRIPTION', 'CONTAINS', 'SAMPLE', 'ASSIGN_CATEGORY', 'Groceries')", ruleId, userId);
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, groceries, false);
        t.setDecisionSource(Transaction.DecisionSource.USER_RULE);
        t.setDecisionRuleId(ruleId);
        transactionRepository.save(t);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();
        jdbc.update("DELETE FROM category_rules WHERE id = ?", ruleId);

        assertThat(undo(COOK_KEY, undoId, PersonRelationship.COOK, null).restored()).isEqualTo(1);
        assertThat(categoryName(t)).isEqualTo("Groceries");
        assertThat(reload(t).getDecisionRuleId()).isNull();
    }

    // --- undo ------------------------------------------------------------------------------

    @Test
    void undoRestoresEveryRowAndTheTag() {
        Transaction a = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction b = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();

        assertThat(undo(COOK_KEY, undoId, PersonRelationship.COOK, null).restored()).isEqualTo(2);

        for (Transaction t : new Transaction[]{a, b}) {
            assertThat(categoryName(t)).isEqualTo("Personal Transfer");
            assertThat(reload(t).isCategoryManuallySet()).isFalse();
            assertThat(reload(t).isNeedsCategoryReview()).isTrue();
            assertThat(reload(t).getDecisionSource()).isEqualTo(Transaction.DecisionSource.STRUCTURAL_P2P);
        }
        assertThat(storedTag(COOK_KEY)).isEqualTo("none/false");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM person_relationship_filings WHERE user_id = ?",
                Integer.class, userId)).isZero();
    }

    @Test
    void undoKeepsARowChangedByHandSince() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();
        Transaction changed = reload(t);
        changed.setCategoryId(groceries.getId());
        transactionRepository.save(changed);

        assertThat(undo(COOK_KEY, undoId, PersonRelationship.COOK, null).restored()).isZero();
        assertThat(categoryName(t)).isEqualTo("Groceries");
    }

    @Test
    void undoPutsBackThePreviousTag() {
        tag(COOK_KEY, PersonRelationship.PARENT);
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();

        undo(COOK_KEY, undoId, PersonRelationship.COOK, PersonRelationship.PARENT);

        assertThat(storedTag(COOK_KEY)).isEqualTo("PARENT/true");
    }

    @Test
    void undoOfASwitchGoesBackToTheEarlierServiceTagsFiling() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);
        UUID undoId = tag(COOK_KEY, PersonRelationship.LANDLORD).undoId();

        assertThat(undo(COOK_KEY, undoId, PersonRelationship.LANDLORD, PersonRelationship.COOK).restored()).isEqualTo(1);

        assertThat(categoryName(t)).isEqualTo("Household help");
        assertThat(storedTag(COOK_KEY)).isEqualTo("COOK/false");
        // The cook's own filing survives, so a later switch still finds the row.
        assertThat(tag(COOK_KEY, PersonRelationship.TUTOR).filed()).isEqualTo(1);
    }

    @Test
    void aStaleUndoLeavesALaterTagAlone() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID cookUndo = tag(COOK_KEY, PersonRelationship.COOK).undoId();
        tag(COOK_KEY, PersonRelationship.LANDLORD);

        assertThat(undo(COOK_KEY, cookUndo, PersonRelationship.COOK, null).restored()).isZero();

        assertThat(storedTag(COOK_KEY)).isEqualTo("LANDLORD/false");
        assertThat(categoryName(t)).isEqualTo("Rent");
    }

    /** A save that filed nothing has no undoId, so its records cannot say the tag moved on since. */
    @Test
    void aStaleUndoOfASaveThatFiledNothingLeavesALaterTagAlone() {
        tag(COOK_KEY, PersonRelationship.FRIEND);
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(undo(COOK_KEY, null, PersonRelationship.FRIEND, null).restored()).isZero();

        assertThat(storedTag(COOK_KEY)).isEqualTo("COOK/false");
        assertThat(categoryName(t)).isEqualTo("Household help");
    }

    /** An Undo already used has no records left, so they cannot say the tag moved on since either. */
    @Test
    void anUndoUsedOnceLeavesALaterTagAlone() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();
        undo(COOK_KEY, undoId, PersonRelationship.COOK, null);
        tag(COOK_KEY, PersonRelationship.LANDLORD);

        assertThat(undo(COOK_KEY, undoId, PersonRelationship.COOK, null).restored()).isZero();

        assertThat(storedTag(COOK_KEY)).isEqualTo("LANDLORD/false");
        assertThat(categoryName(t)).isEqualTo("Rent");
    }

    @Test
    void undoTwiceIsHarmless() {
        txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();
        undo(COOK_KEY, undoId, PersonRelationship.COOK, null);
        assertThat(undo(COOK_KEY, undoId, PersonRelationship.COOK, null).restored()).isZero();
    }

    @Test
    void undoWithSomeoneElsesIdRestoresNothing() {
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        UUID undoId = tag(COOK_KEY, PersonRelationship.COOK).undoId();
        UUID mine = userId;
        userId = newUser();

        assertThat(undo(COOK_KEY, undoId, PersonRelationship.COOK, null).restored()).isZero();

        userId = mine;
        assertThat(categoryName(t)).isEqualTo("Household help");
    }

    // --- payee joins (#2710): a joined person is one person ----------------------------------

    @Autowired private com.finora.repository.PayeeJoinRepository joinRepository;
    @Autowired private PersonServiceTags serviceTags;

    private static final String COOK_OTHER_SPELLING = "vpa:samplecook2";

    @Test
    void aJoinedPersonsEverySpellingIsFiledTaggedAndPutBack() {
        joinRepository.save(new com.finora.entity.PayeeJoin(userId, COOK_OTHER_SPELLING, COOK_KEY, null));
        Transaction main = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction other = txn(Transaction.Type.EXPENSE, COOK_OTHER_SPELLING, personal, false);

        PeopleDtos.PersonSettingsResponse saved = tag(COOK_KEY, PersonRelationship.COOK);

        assertThat(saved.filed()).isEqualTo(2);
        assertThat(categoryName(main)).isEqualTo("Household help");
        assertThat(categoryName(other)).isEqualTo("Household help");
        // The tag is on both spellings, so the next payment to either is filed by it.
        assertThat(storedTag(COOK_OTHER_SPELLING)).isEqualTo("COOK/false");
        assertThat(serviceTags.categoryFor(userId, COOK_OTHER_SPELLING, Transaction.Type.EXPENSE)).contains("Household help");
        assertThat(people.relationshipPreview(userId, COOK_OTHER_SPELLING, PersonRelationship.COOK).willFile()).isZero();

        PeopleDtos.RelationshipUndoDto undone = undo(COOK_KEY, saved.undoId(), PersonRelationship.COOK, null);

        assertThat(undone.restored()).isEqualTo(2);
        assertThat(categoryName(main)).isEqualTo("Personal Transfer");
        assertThat(categoryName(other)).isEqualTo("Personal Transfer");
        assertThat(storedTag(COOK_OTHER_SPELLING)).isEqualTo("none/false");
    }

    @Test
    void aFilingRecordIsKeptUnderItsPaymentsOwnSpelling() {
        joinRepository.save(new com.finora.entity.PayeeJoin(userId, COOK_OTHER_SPELLING, COOK_KEY, null));
        Transaction other = txn(Transaction.Type.EXPENSE, COOK_OTHER_SPELLING, personal, false);

        tag(COOK_KEY, PersonRelationship.COOK);

        // So PayeeKeyCarry.filingsOfPayment, which matches the payment's old key, still finds it.
        assertThat(jdbc.queryForObject("SELECT person_key FROM person_relationship_filings WHERE txn_id = ?",
                String.class, other.getId())).isEqualTo(COOK_OTHER_SPELLING);
    }

    @Test
    void aTagSetBeforeTheJoinIsReadForTheWholePerson() {
        tag(COOK_KEY, PersonRelationship.COOK);
        joinRepository.save(new com.finora.entity.PayeeJoin(userId, COOK_OTHER_SPELLING, COOK_KEY, null));

        assertThat(people.relationshipOf(userId, COOK_OTHER_SPELLING)).isEqualTo(PersonRelationship.COOK);
    }

    // --- "this is a business" after a tag --------------------------------------------------

    @Autowired private com.finora.transactions.CounterpartyAnswerService whoIsThis;

    /** The customer tagged the cook, then said the payee is a business: what the tag filed goes back
     *  to the choice it had, as Undo would put it. */
    @Test
    void sayingBusinessPutsBackWhatTheTagFiled() {
        Transaction a = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        Transaction b = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        assertThat(tag(COOK_KEY, PersonRelationship.COOK).filed()).isEqualTo(2);
        assertThat(categoryName(a)).isEqualTo("Household help");

        whoIsThis.answer(userId, a.getId(), CounterpartyType.BUSINESS);

        for (Transaction t : new Transaction[]{a, b}) {
            assertThat(categoryName(t)).isEqualTo("Personal Transfer");
            assertThat(reload(t).isCategoryManuallySet()).isFalse();
            assertThat(reload(t).isNeedsCategoryReview()).isTrue();
            assertThat(reload(t).getDecisionSource()).isEqualTo(Transaction.DecisionSource.STRUCTURAL_P2P);
            assertThat(reload(t).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        }
    }

    /** A category the customer chose after the tag filed the payment is theirs: business leaves it. */
    @Test
    void sayingBusinessKeepsAChoiceMadeSinceTheTag() {
        Transaction a = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);
        Transaction moved = reload(a);
        moved.setCategoryId(groceries.getId());
        transactionRepository.save(moved);

        whoIsThis.answer(userId, a.getId(), CounterpartyType.BUSINESS);

        assertThat(categoryName(a)).isEqualTo("Groceries");
    }

    /** Filed by the tag when it was imported (no earlier choice kept): the engine names it again,
     *  now that the payee is a business and the tag no longer decides it. */
    @Test
    void sayingBusinessRefilesWhatTheTagFiledAtImport() {
        tag(COOK_KEY, PersonRelationship.COOK);
        Category household = categoryRepository.findByUserId(userId).stream()
                .filter(c -> c.getName().equals("Household help")).findFirst()
                .orElseGet(() -> category("Household help"));
        Transaction t = txn(Transaction.Type.EXPENSE, COOK_KEY, household, false);
        t.setDescription("UPI-SAMPLE COOK-samplecook@ybl-REF100000000001");
        t.setDecisionSource(Transaction.DecisionSource.LEARNED_PATTERN);
        t.setDecisionConfidence(100);
        t.setNeedsCategoryReview(false);
        transactionRepository.save(t);

        whoIsThis.answer(userId, t.getId(), CounterpartyType.BUSINESS);

        assertThat(categoryName(t)).isNotEqualTo("Household help");
        assertThat(reload(t).isCategoryManuallySet()).isFalse();
    }

    /** Saying "person" files nothing back and puts nothing back. */
    @Test
    void sayingPersonLeavesTheTagsFiling() {
        Transaction a = txn(Transaction.Type.EXPENSE, COOK_KEY, personal, false);
        tag(COOK_KEY, PersonRelationship.COOK);

        whoIsThis.answer(userId, a.getId(), CounterpartyType.PERSON);

        assertThat(categoryName(a)).isEqualTo("Household help");
    }
}
