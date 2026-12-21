package com.finora.transactions;

import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * How waiting rows become a few payee questions: grouping, ranking, the batch cut and the answers
 * offered. Repositories are mocked; the endpoints and the database are QuickSortIT's job. Every
 * narration and id here is invented.
 */
class QuickSortServiceTest {

    private final UUID userId = UUID.randomUUID();
    private final UUID accountId = UUID.randomUUID();
    private TransactionRepository transactionRepository;
    private CategoryRepository categoryRepository;
    private QuickSortService service;
    private final List<Transaction> waiting = new ArrayList<>();
    private final Map<String, UUID> categoryIds = new HashMap<>();
    private final List<Category> categories = new ArrayList<>();
    private LocalDate nextDate = LocalDate.of(2026, 9, 30);

    @BeforeEach
    void setUp() {
        transactionRepository = mock(TransactionRepository.class);
        AccountRepository accountRepository = mock(AccountRepository.class);
        categoryRepository = mock(CategoryRepository.class);
        Account account = mock(Account.class);
        when(account.getId()).thenReturn(accountId);
        when(accountRepository.findByUserId(userId)).thenReturn(List.of(account));
        when(transactionRepository.findByUserIdAndNeedsCategoryReviewTrueAndAccountIdInOrderByTxnDateDesc(eq(userId), any()))
                .thenAnswer(inv -> waiting.stream()
                        .sorted(Comparator.comparing(Transaction::getTxnDate).reversed()).toList());
        when(categoryRepository.findByUserId(userId)).thenReturn(categories);
        when(transactionRepository.countManualChoicesByCategory(eq(userId), any(), any())).thenReturn(List.of());
        for (String name : List.of("Other", "Personal Transfer", "Friend Repayment", "Groceries", "Dining",
                "Shopping", "Transport", "Health", "Salary", "Gifts & Donations", "Transfer", "Rent")) {
            category(name);
        }
        // A real flow context with no "what was it" answers: the rows here are expenses, which the
        // money-in filter never touches (QuickSortIT covers the credits it leaves out).
        // Built before the stub: it reads the mocked account, and reading a mock inside when(...)
        // leaves Mockito with an unfinished stubbing.
        com.finora.service.FlowTotals.Context flow = com.finora.service.FlowTotals.context(
                List.of(account), categories, new com.finora.service.InflowChoices(Map.of(), Map.of()));
        com.finora.service.InflowChoiceService inflowChoices = mock(com.finora.service.InflowChoiceService.class);
        when(inflowChoices.contextFor(eq(userId), any(), any())).thenReturn(flow);
        service = new QuickSortService(transactionRepository, accountRepository, categoryRepository,
                mock(TransactionService.class), mock(com.finora.observability.QuickSortMetrics.class), inflowChoices,
                mock(CounterpartyAnswerService.class), mock(UnknownPayees.class));
        ReflectionTestUtils.setField(service, "coverageTarget", new BigDecimal("0.80"));
        ReflectionTestUtils.setField(service, "maxQuestions", 10);
    }

    @Test
    void groupsOnePayeeIntoOneQuestionAndRanksByMoney() {
        shop("vpa:samplea", 100); shop("vpa:samplea", 100); shop("vpa:samplea", 100);
        shop("vpa:sampleb", 500);

        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.questions()).extracting(QuickSortDto.Question::total)
                .usingElementComparator(BigDecimal::compareTo)
                .containsExactly(new BigDecimal("500"), new BigDecimal("300"));
        assertThat(batch.questions().get(1).payments()).isEqualTo(3);
        assertThat(batch.waitingTotal()).isEqualByComparingTo("800");
    }

    @Test
    void aKeyThatNamesNoOnePayeeIsOneQuestionPerRow() {
        shop("cut:samplepay.12", 100);
        shop("cut:samplepay.12", 90);
        shop(null, 80);

        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.questions()).hasSize(3).allSatisfy(q -> assertThat(q.payments()).isEqualTo(1));
    }

    @Test
    void stopsAtTheCoverageTarget() {
        shop("vpa:a", 50); shop("vpa:b", 30); Transaction c = shop("vpa:c", 10); Transaction d = shop("vpa:d", 10);

        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.questions()).hasSize(2);
        assertThat(batch.rest().questions()).isEqualTo(2);
        assertThat(batch.rest().payments()).isEqualTo(2);
        assertThat(batch.rest().amount()).isEqualByComparingTo("20");
        assertThat(batch.rest().transactionIds()).containsExactlyInAnyOrder(c.getId(), d.getId());
    }

    @Test
    void oneRupeeShortOfTheTargetTakesTheNextGroup() {
        shop("vpa:a", 50); shop("vpa:b", 29); shop("vpa:c", 11); shop("vpa:d", 10);

        assertThat(service.batch(userId, 0).questions()).hasSize(3);
    }

    @Test
    void neverMoreThanMaxQuestions() {
        for (int i = 0; i < 12; i++) shop("vpa:payee" + i, 100);

        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.questions()).hasSize(10);
        assertThat(batch.rest().questions()).isEqualTo(2);
    }

    @Test
    void tiesAreOrderedByLatestDateThenId() {
        Transaction older = shop("vpa:older", 100);
        Transaction newer = shop("vpa:newer", 100);
        older.setTxnDate(LocalDate.of(2026, 1, 1));
        newer.setTxnDate(LocalDate.of(2026, 2, 1));

        assertThat(service.batch(userId, 0).questions().get(0).anchorTransactionId()).isEqualTo(newer.getId());
    }

    @Test
    void skipStartsTheBatchAfterTheFirstNGroups() {
        shop("vpa:a", 50); Transaction b = shop("vpa:b", 30); shop("vpa:c", 20);

        QuickSortDto.Batch batch = service.batch(userId, 1);

        // 80% of the 50 left from the skip point needs both remaining groups.
        assertThat(batch.questions()).hasSize(2);
        assertThat(batch.questions().get(0).anchorTransactionId()).isEqualTo(b.getId());
        assertThat(batch.rest().questions()).isZero();
    }

    @Test
    void aSavedSkipIsLeftOutButItsMoneyStillWaits() {
        com.finora.repository.QuickSortSkipRepository skips = savedSkips("vpa:b|EXPENSE");
        shop("vpa:a", 50); shop("vpa:b", 30); Transaction c = shop("vpa:c", 20);

        QuickSortDto.Batch batch = service.batch(userId);

        assertThat(batch.questions()).extracting(QuickSortDto.Question::id).doesNotContain("vpa:b|EXPENSE")
                .startsWith("vpa:a|EXPENSE");
        assertThat(batch.questions()).extracting(QuickSortDto.Question::anchorTransactionId).contains(c.getId());
        assertThat(batch.skipped()).isEqualTo(1);
        assertThat(batch.waitingTotal()).isEqualByComparingTo("100");
        // Read at the moment of the batch: a snooze that runs out brings the question back by itself.
        org.mockito.Mockito.verify(skips).findSnoozedKeys(eq(userId), any(java.time.Instant.class));
    }

    @Test
    void aSkipOfAnotherDirectionOrPayeeLeavesThisQuestionIn() {
        savedSkips("vpa:a|INCOME", "vpa:zz|EXPENSE");
        shop("vpa:a", 50);

        QuickSortDto.Batch batch = service.batch(userId);

        assertThat(batch.questions()).extracting(QuickSortDto.Question::id).containsExactly("vpa:a|EXPENSE");
        // Only skipped questions still waiting are counted: the others name nothing waiting now.
        assertThat(batch.skipped()).isZero();
    }

    @Test
    void anOlderBuildGetsTheBatchAsBeforeWithSavedSkipsAskedAndItsOwnSkipCounted() {
        // A build from before saved skips can neither show nor clear them: left out, its screen would
        // say "all sorted" while their money still waits.
        savedSkips("vpa:a|EXPENSE", "vpa:b|EXPENSE");
        Transaction a = shop("vpa:a", 50); Transaction b = shop("vpa:b", 30); Transaction c = shop("vpa:c", 20);

        QuickSortDto.Batch fromStart = service.batch(userId, 0);
        QuickSortDto.Batch afterOne = service.batch(userId, 1);

        // 80% of the money: the two saved skips, asked all the same.
        assertThat(fromStart.questions()).extracting(QuickSortDto.Question::anchorTransactionId)
                .containsExactly(a.getId(), b.getId());
        assertThat(fromStart.skipped()).isZero();
        assertThat(afterOne.questions()).extracting(QuickSortDto.Question::anchorTransactionId)
                .containsExactly(b.getId(), c.getId());
        assertThat(afterOne.skipped()).isZero();
    }

    @Test
    void everyQuestionSkippedIsAnEmptyBatchThatStillCountsTheMoney() {
        savedSkips("vpa:a|EXPENSE", "vpa:b|EXPENSE");
        shop("vpa:a", 50); shop("vpa:b", 30);

        QuickSortDto.Batch batch = service.batch(userId);

        assertThat(batch.questions()).isEmpty();
        assertThat(batch.rest().questions()).isZero();
        assertThat(batch.rest().transactionIds()).isEmpty();
        assertThat(batch.skipped()).isEqualTo(2);
        assertThat(batch.waitingTotal()).isEqualByComparingTo("80");
    }

    @Test
    void aOneRowQuestionIsSkippedByItsOwnId() {
        Transaction one = shop(null, 80);
        shop(null, 70);
        savedSkips("row:" + one.getId());

        QuickSortDto.Batch batch = service.batch(userId);

        assertThat(batch.questions()).hasSize(1).extracting(QuickSortDto.Question::anchorTransactionId)
                .doesNotContain(one.getId());
        assertThat(batch.skipped()).isEqualTo(1);
    }

    @Test
    void skipSnoozesThirtyDaysThenNinetyAndCountsOnlyAWrittenSkip() {
        com.finora.repository.QuickSortSkipRepository skips = savedSkips();
        com.finora.observability.QuickSortMetrics metrics = mock(com.finora.observability.QuickSortMetrics.class);
        ReflectionTestUtils.setField(service, "metrics", metrics);
        java.time.Instant until = java.time.Instant.parse("2027-01-20T00:00:00Z");
        com.finora.entity.QuickSortSkip saved = mock(com.finora.entity.QuickSortSkip.class);
        when(saved.getSnoozedUntil()).thenReturn(until);
        when(skips.findByUserIdAndQuestionKey(userId, "vpa:a|EXPENSE")).thenReturn(java.util.Optional.of(saved));
        when(skips.recordSkip(eq(userId), eq("vpa:a|EXPENSE"), any(), any(), any())).thenReturn(1, 0);

        java.time.Instant before = java.time.Instant.now();
        QuickSortDto.SkipResult result = service.skip(userId,
                new QuickSortDto.SkipRequest("  vpa:a|EXPENSE ", QuickSortDto.Source.DASHBOARD));
        // A repeat while still snoozed writes nothing (the repository's 0) and is not counted again.
        service.skip(userId, new QuickSortDto.SkipRequest("vpa:a|EXPENSE", null));

        assertThat(result.askAgainAt()).isEqualTo(until);
        org.mockito.ArgumentCaptor<java.time.Instant> now = org.mockito.ArgumentCaptor.forClass(java.time.Instant.class);
        org.mockito.ArgumentCaptor<java.time.Instant> first = org.mockito.ArgumentCaptor.forClass(java.time.Instant.class);
        org.mockito.ArgumentCaptor<java.time.Instant> second = org.mockito.ArgumentCaptor.forClass(java.time.Instant.class);
        org.mockito.Mockito.verify(skips, org.mockito.Mockito.times(2))
                .recordSkip(eq(userId), eq("vpa:a|EXPENSE"), now.capture(), first.capture(), second.capture());
        assertThat(now.getAllValues().get(0)).isBetween(before, java.time.Instant.now());
        assertThat(java.time.Duration.between(now.getAllValues().get(0), first.getAllValues().get(0))).hasDays(30);
        assertThat(java.time.Duration.between(now.getAllValues().get(0), second.getAllValues().get(0))).hasDays(90);
        org.mockito.Mockito.verify(metrics).skipped(QuickSortDto.Source.DASHBOARD);
        org.mockito.Mockito.verify(metrics, org.mockito.Mockito.never()).skipped(QuickSortDto.Source.QUICK_SORT);
    }

    @Test
    void askSkippedAgainClearsQuickSortsSkipsOnly() {
        com.finora.repository.QuickSortSkipRepository skips = savedSkips();
        when(skips.deleteQuickSortSkips(userId)).thenReturn(3);

        assertThat(service.askSkippedAgain(userId).cleared()).isEqualTo(3);
        org.mockito.Mockito.verify(skips, org.mockito.Mockito.never()).deleteByUserId(any());
        org.mockito.Mockito.verify(skips, org.mockito.Mockito.never()).deleteWhoSkips(any());
    }

    @Test
    void tellUsWhosAskSkippedAgainClearsItsOwnSkipsOnly() {
        com.finora.repository.QuickSortSkipRepository skips = savedSkips();
        when(skips.deleteWhoSkips(userId)).thenReturn(2);

        assertThat(service.whoAskSkippedAgain(userId).cleared()).isEqualTo(2);
        org.mockito.Mockito.verify(skips, org.mockito.Mockito.never()).deleteByUserId(any());
        org.mockito.Mockito.verify(skips, org.mockito.Mockito.never()).deleteQuickSortSkips(any());
    }

    @Test
    void aTellUsWhoSkipSnoozesAsAQuickSortSkipAndCountsOnlyAWrittenOne() {
        com.finora.repository.QuickSortSkipRepository skips = savedSkips();
        com.finora.observability.QuickSortMetrics metrics = mock(com.finora.observability.QuickSortMetrics.class);
        ReflectionTestUtils.setField(service, "metrics", metrics);
        when(skips.recordSkip(eq(userId), eq("who:vpa:a"), any(), any(), any())).thenReturn(1, 0);
        when(skips.findByUserIdAndQuestionKey(userId, "who:vpa:a")).thenReturn(java.util.Optional.empty());

        service.whoSkip(userId, new QuickSortDto.WhoSkipRequest(" who:vpa:a "));
        service.whoSkip(userId, new QuickSortDto.WhoSkipRequest("who:vpa:a"));

        org.mockito.ArgumentCaptor<java.time.Instant> now = org.mockito.ArgumentCaptor.forClass(java.time.Instant.class);
        org.mockito.ArgumentCaptor<java.time.Instant> first = org.mockito.ArgumentCaptor.forClass(java.time.Instant.class);
        org.mockito.ArgumentCaptor<java.time.Instant> second = org.mockito.ArgumentCaptor.forClass(java.time.Instant.class);
        org.mockito.Mockito.verify(skips, org.mockito.Mockito.times(2))
                .recordSkip(eq(userId), eq("who:vpa:a"), now.capture(), first.capture(), second.capture());
        assertThat(java.time.Duration.between(now.getValue(), first.getValue())).hasDays(30);
        assertThat(java.time.Duration.between(now.getValue(), second.getValue())).hasDays(90);
        org.mockito.Mockito.verify(metrics, org.mockito.Mockito.times(1)).whoSkipped();
        org.mockito.Mockito.verify(metrics, org.mockito.Mockito.never()).skipped(any());
    }

    /** Wires a skip repository whose snoozed questions are {@code keys}. */
    private com.finora.repository.QuickSortSkipRepository savedSkips(String... keys) {
        com.finora.repository.QuickSortSkipRepository skips = mock(com.finora.repository.QuickSortSkipRepository.class);
        when(skips.findSnoozedKeys(eq(userId), any())).thenReturn(List.of(keys));
        service.setSkips(skips);
        return skips;
    }

    @Test
    void skipPastTheEndIsAnEmptyBatch() {
        shop("vpa:a", 50);

        QuickSortDto.Batch batch = service.batch(userId, 5);

        assertThat(batch.questions()).isEmpty();
        assertThat(batch.rest().questions()).isZero();
        assertThat(batch.waitingTotal()).isEqualByComparingTo("50");
    }

    @Test
    void personQuestionOffersNeutralThenSpendingAnswers() {
        // Sid, 2026-11-14 (smarter person question): the two neutral answers stay first, then the
        // spending answers people are most often paid for.
        person("vpa:ravi", 300);

        QuickSortDto.Question q = service.batch(userId, 0).questions().get(0);

        assertThat(q.kind()).isEqualTo(QuickSortDto.Kind.PERSON_PAID);
        assertThat(q.answers())
                .containsExactly("Personal Transfer", "Friend Repayment", "Groceries", "Transport", "Rent");
    }

    @Test
    void neutralPersonAnswersStayWithManyOwnPicks() {
        // Own picks still come first, but never crowd out the two answers that guess nothing.
        person("vpa:ravi", 300);
        List<TransactionRepository.CategoryCount> picks = new java.util.ArrayList<>();
        for (String name : List.of("Rent", "Dining", "Health", "Shopping")) {
            TransactionRepository.CategoryCount count = mock(TransactionRepository.CategoryCount.class);
            when(count.getCategoryId()).thenReturn(categoryIds.get(name));
            when(count.getCount()).thenReturn(4L);
            picks.add(count);
        }
        when(transactionRepository.countManualChoicesByCategory(userId, CounterpartyType.PERSON, Transaction.Type.EXPENSE))
                .thenReturn(picks);

        assertThat(service.batch(userId, 0).questions().get(0).answers())
                .containsExactly("Rent", "Dining", "Health", "Personal Transfer", "Friend Repayment");
    }

    @Test
    void personQuestionSkipsADeletedCategory() {
        person("vpa:ravi", 300);
        categories.removeIf(c -> "Rent".equals(c.getName()));

        assertThat(service.batch(userId, 0).questions().get(0).answers())
                .containsExactly("Personal Transfer", "Friend Repayment", "Groceries", "Transport");
    }

    @Test
    void theUsersOwnChoicesComeFirst() {
        person("vpa:ravi", 300);
        TransactionRepository.CategoryCount rent = mock(TransactionRepository.CategoryCount.class);
        when(rent.getCategoryId()).thenReturn(categoryIds.get("Rent"));
        when(rent.getCount()).thenReturn(4L);
        when(transactionRepository.countManualChoicesByCategory(userId, CounterpartyType.PERSON, Transaction.Type.EXPENSE))
                .thenReturn(List.of(rent));

        assertThat(service.batch(userId, 0).questions().get(0).answers())
                .containsExactly("Rent", "Personal Transfer", "Friend Repayment", "Groceries", "Transport");
    }

    @Test
    void onlyCategoriesTheUserHasAreOffered() {
        categories.removeIf(c -> c.getName().equals("Dining"));
        shop("vpa:a", 100);

        List<String> answers = service.batch(userId, 0).questions().get(0).answers();

        assertThat(answers).doesNotContain("Dining").hasSizeLessThanOrEqualTo(5)
                .containsExactly("Groceries", "Shopping", "Transport", "Health");
    }

    @Test
    void aRowWithAGuessIsAGuessQuestionWithItsCategoryFirst() {
        Transaction t = shop("vpa:a", 100);
        t.setDecisionSource(Transaction.DecisionSource.SHARED_CORPUS);
        t.setCategoryId(categoryIds.get("Groceries"));

        QuickSortDto.Question q = service.batch(userId, 0).questions().get(0);

        assertThat(q.kind()).isEqualTo(QuickSortDto.Kind.GUESS);
        assertThat(q.currentCategory()).isEqualTo("Groceries");
        assertThat(q.answers().get(0)).isEqualTo("Groceries");
        assertThat(q.answers()).doesNotHaveDuplicates();
    }

    @Test
    void aGuessWhoseCategoryIsGoneIsAskedAsAShop() {
        // A guess pointing at a category the user deleted has no name to show: "Fynora thinks:"
        // with nothing after it. Asked as a plain shop question instead.
        Transaction t = shop("vpa:a", 100);
        t.setDecisionSource(Transaction.DecisionSource.SHARED_CORPUS);
        t.setCategoryId(UUID.randomUUID());

        QuickSortDto.Question q = service.batch(userId, 0).questions().get(0);

        assertThat(q.kind()).isEqualTo(QuickSortDto.Kind.SHOP);
        assertThat(q.currentCategory()).isNull();
        assertThat(q.answers()).containsExactly("Groceries", "Dining", "Shopping", "Transport", "Health");
    }

    @Test
    void incomeIsMoneyIn() {
        Transaction t = shop("vpa:a", 100);
        t.setTxnType(Transaction.Type.INCOME);

        QuickSortDto.Question q = service.batch(userId, 0).questions().get(0);

        assertThat(q.kind()).isEqualTo(QuickSortDto.Kind.MONEY_IN);
        assertThat(q.answers()).containsExactly("Friend Repayment", "Salary", "Gifts & Donations", "Transfer");
    }

    @Test
    void aSinglePaymentOfFiveThousandIsALargeOneOff() {
        shop("vpa:exact", 5000);
        shop("vpa:below", 4999.99);
        shop("vpa:split", 3000); shop("vpa:split", 3000);

        Map<String, Boolean> byPayee = new HashMap<>();
        service.batch(userId, 0).questions().forEach(q -> byPayee.put(q.id(), q.largeOneOff()));

        assertThat(byPayee).containsEntry("vpa:exact|EXPENSE", true)
                .containsEntry("vpa:below|EXPENSE", false)
                .containsEntry("vpa:split|EXPENSE", false);
    }

    @Test
    void nothingWaitingIsAnEmptyBatch() {
        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.questions()).isEmpty();
        assertThat(batch.waitingTotal()).isEqualByComparingTo("0");
        assertThat(batch.sortedTotal()).isEqualByComparingTo("0");
        assertThat(batch.rest().questions()).isZero();
        assertThat(batch.rest().transactionIds()).isEmpty();
    }

    // What Quick sort already filed, over the same live accounts the waiting rows are read from, so
    // a visit's progress starts where the last one ended. The sum itself is QuickSortIT's.
    @Test
    void carriesTheMoneyAlreadySortedOnTheLiveAccounts() {
        shop("vpa:samplea", 100);
        when(transactionRepository.sumQuickSortedAmount(userId, List.of(accountId))).thenReturn(new BigDecimal("750"));

        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.sortedTotal()).isEqualByComparingTo("750");
        assertThat(batch.waitingTotal()).isEqualByComparingTo("100");
    }

    @Test
    void duplicatesAreNotAsked() {
        Transaction dup = shop("vpa:a", 100);
        dup.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);

        QuickSortDto.Batch batch = service.batch(userId, 0);

        assertThat(batch.questions()).isEmpty();
        assertThat(batch.rest().transactionIds()).isEmpty();
    }

    @Test
    void thePayeeIsTheReadableNameNotTheKey() {
        Transaction t = shop("vpa:samplestore", 100);
        t.setDescription("UPI/DR/900011112201/SAMPLE ST/HDFC/samplestore/"); // synthetic-ok

        String payee = service.batch(userId, 0).questions().get(0).payee();

        assertThat(payee).isNotBlank().doesNotContain("vpa:").doesNotContain("cut:");
    }

    @Test
    void samplesAreTheLatestThreePayments() {
        for (int i = 0; i < 5; i++) shop("vpa:a", 10);

        assertThat(service.batch(userId, 0).questions().get(0).samples()).hasSize(3);
    }

    // ---- "Who is X to you?" line (people relationships spec, section 6) ----

    @Test
    void canTag_followsPeoplesAnswerForAPersonQuestion() {
        Transaction untagged = person("vpa:samplecook", 300);
        Transaction other = person("vpa:sampleother", 200);
        com.finora.people.PeopleService people = mock(com.finora.people.PeopleService.class);
        when(people.untaggedPersonsOf(eq(userId), any())).thenReturn(Map.of(untagged.getId(), "vpa:samplecook"));
        ReflectionTestUtils.setField(service, "people", people);

        Map<UUID, Boolean> canTag = new HashMap<>();
        service.batch(userId, 0).questions().forEach(q -> canTag.put(q.anchorTransactionId(), q.canTag()));

        assertThat(canTag).containsEntry(untagged.getId(), true).containsEntry(other.getId(), false);
    }

    @Test
    void canTag_isNeverOfferedForMoneyInOrARowQuestion() {
        Transaction in = person("vpa:samplein", 300);
        in.setTxnType(Transaction.Type.INCOME);
        Transaction weak = person("cut:samplepay.12", 200);
        com.finora.people.PeopleService people = mock(com.finora.people.PeopleService.class);
        when(people.untaggedPersonsOf(eq(userId), any()))
                .thenReturn(Map.of(in.getId(), "vpa:samplein", weak.getId(), "cut:samplepay.12"));
        ReflectionTestUtils.setField(service, "people", people);

        List<QuickSortDto.Question> questions = service.batch(userId, 0).questions();

        assertThat(questions).extracting(QuickSortDto.Question::anchorTransactionId).contains(weak.getId());
        assertThat(questions).allSatisfy(q -> assertThat(q.canTag()).isFalse());
    }

    @Test
    void canTag_isNeverOfferedForAShopEvenOnAClearKey() {
        Transaction shop = shop("vpa:sampleshop", 300);
        com.finora.people.PeopleService people = mock(com.finora.people.PeopleService.class);
        when(people.untaggedPersonsOf(eq(userId), any())).thenReturn(Map.of(shop.getId(), "vpa:sampleshop"));
        ReflectionTestUtils.setField(service, "people", people);

        assertThat(service.batch(userId, 0).questions().get(0).canTag()).isFalse();
    }

    @Test
    void canTag_isOfferedOnAWhoQuestionForThePersonAnswer() {
        Transaction unknown = row("vpa:samplewho", 300, Transaction.DecisionSource.KEYWORD_MATCH, CounterpartyType.UNKNOWN);
        com.finora.people.PeopleService people = mock(com.finora.people.PeopleService.class);
        when(people.untaggedPersonsOf(eq(userId), any())).thenReturn(Map.of(unknown.getId(), "vpa:samplewho"));
        ReflectionTestUtils.setField(service, "people", people);

        QuickSortDto.Question q = service.batch(userId, 0).questions().get(0);

        assertThat(q.askWho()).isTrue();
        assertThat(q.canTag()).isTrue();
    }

    @Test
    void canTag_isFalseWhenPeopleIsNotWired() {
        person("vpa:samplecook", 300);

        assertThat(service.batch(userId, 0).questions().get(0).canTag()).isFalse();
    }

    // ---- "Who is this?" step (who-is-this design, section 8.1) ----

    @Test
    void anUnknownUnflaggedAnchorAsksWho() {
        row("vpa:samplewho", 100, Transaction.DecisionSource.KEYWORD_MATCH, CounterpartyType.UNKNOWN);

        QuickSortDto.Question q = service.batch(userId, 0).questions().get(0);

        assertThat(q.askWho()).isTrue();
    }

    @Test
    void aFlaggedOrTypedAnchorDoesNotAskWho() {
        Transaction flagged = row("vpa:sampleflagged", 200, Transaction.DecisionSource.KEYWORD_MATCH, CounterpartyType.UNKNOWN);
        flagged.setCounterpartyTypeSetByCustomer(true);
        shop("vpa:sampleshop", 100);

        assertThat(service.batch(userId, 0).questions()).allSatisfy(q -> assertThat(q.askWho()).isFalse());
    }

    @Test
    void answersByWhoOffersPersonShopAndBankLists() {
        for (String name : List.of("Loan EMI", "Insurance", "Cash Withdrawal")) category(name);
        row("vpa:samplewho", 100, Transaction.DecisionSource.KEYWORD_MATCH, CounterpartyType.UNKNOWN);

        Map<String, List<String>> byWho = service.batch(userId, 0).questions().get(0).answersByWho();

        assertThat(byWho).containsOnlyKeys("PERSON", "BUSINESS", "FINANCIAL_INSTITUTION");
        assertThat(byWho.get("PERSON")).contains("Personal Transfer");
        assertThat(byWho.get("BUSINESS")).contains("Groceries");
        assertThat(byWho.get("FINANCIAL_INSTITUTION")).containsExactly("Loan EMI", "Insurance", "Transfer", "Cash Withdrawal");
    }

    @Test
    void noAnswersByWhoWhenTheStepIsNotAsked() {
        shop("vpa:sampleshop", 100);

        assertThat(service.batch(userId, 0).questions().get(0).answersByWho()).isEmpty();
    }

    /** People Part 8: the card and the payment rows around it call a person by the same name. */
    @Test
    void aRenamedPersonIsAskedAboutByTheNameTheUserGave() {
        com.finora.people.PersonNames names = mock(com.finora.people.PersonNames.class);
        when(names.namesFor(userId)).thenReturn(Map.of("vpa:samplea", "Bablu"));
        service.setPersonNames(names);
        person("vpa:samplea", 500); person("vpa:samplea", 400); person("vpa:sampleb", 800); person(null, 700);

        // The bank's printed name stays for anyone not renamed, and for a row whose key names no one.
        assertThat(service.batch(userId, 0).questions()).extracting(QuickSortDto.Question::payee)
                .containsExactly("Bablu", "vpa:sampleb", "REF");
        // Only the name changes: the narrations, which identify the payment, stay as the bank printed them.
        assertThat(service.batch(userId, 0).questions().get(0).samples())
                .allSatisfy(x -> assertThat(x.description()).contains("SAMPLE PAYEE"));
    }

    private Transaction shop(String key, double amount) {
        return row(key, amount, Transaction.DecisionSource.MERCHANT_DEFAULT, CounterpartyType.BUSINESS);
    }

    private Transaction person(String key, double amount) {
        return row(key, amount, Transaction.DecisionSource.STRUCTURAL_P2P, CounterpartyType.PERSON);
    }

    private Transaction row(String key, double amount, Transaction.DecisionSource source, CounterpartyType type) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(nextDate);
        nextDate = nextDate.minusDays(1);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription("UPI/SAMPLE PAYEE/" + (key == null ? "REF" : key) + "/900011112200"); // synthetic-ok
        t.setCounterpartyKey(key);
        t.setCounterpartyType(type);
        t.setDecisionSource(source);
        t.setCategoryId(categoryIds.get(source == Transaction.DecisionSource.STRUCTURAL_P2P ? "Personal Transfer" : "Other"));
        t.setNeedsCategoryReview(true);
        waiting.add(t);
        return t;
    }

    private void category(String name) {
        Category c = new Category();
        UUID id = UUID.randomUUID();
        ReflectionTestUtils.setField(c, "id", id);
        c.setUserId(userId);
        c.setName(name);
        categories.add(c);
        categoryIds.put(name, id);
    }
}
