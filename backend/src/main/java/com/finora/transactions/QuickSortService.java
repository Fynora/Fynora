package com.finora.transactions;

import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.observability.QuickSortMetrics;
import com.finora.repository.TransactionRepository;
import com.finora.security.OwnershipGuard;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.PayeeLabel;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Quick sort: the rows waiting for review, asked as a few payee questions, biggest money first.
 *
 * <h2>Why</h2>
 *
 * <p>Measured on a tester's account (2026-10-03): 210 rows waited for review from 145 payees, and
 * the review screens asked about them one row at a time with the full category list. The money is
 * concentrated -- the 10 biggest payees held 78% of it, the 20 biggest 89% -- so a few questions
 * cover most of what matters. One question per payee files every waiting payment to it (see
 * {@link #batch} and the answer endpoint).
 *
 * <h2>The batch</h2>
 *
 * <p>Groups are ranked by money, then by their latest payment, then by id, so a batch is
 * deterministic. A batch takes groups until it covers {@code coverageTarget} of the money not
 * skipped, or {@code maxQuestions} -- both properties, because 80% rests on one account.
 * A key that names no one payee (CounterpartyIdentity.identifiesOnePayee) never groups: each of its
 * rows is its own question, so one answer cannot file a stranger's payment (#1930, #1947).
 *
 * <h2>Skipped questions</h2>
 *
 * <p>A skip is saved ({@link #skip}), so a refresh, another device or a later visit does not ask the
 * question again at once. A batch leaves out every question still snoozed and says how many it left
 * out; "Ask the skipped ones again" ({@link #askSkippedAgain}) clears them. A skip is never a reason
 * to file anything: the payments stay waiting, and their money stays in {@code waitingTotal}.
 */
@Service
public class QuickSortService {

    static final BigDecimal LARGE_ONE_OFF = new BigDecimal("5000");
    /** The two neutral answers stay first, so nothing nudges a guess; then the spending categories
     *  people are most often paid for (Sid, 2026-11-14: most money paid to people goes to people paid
     *  many times in varying amounts, and "Groceries" behind "More..." was an extra step every time).
     *  The question's pattern line and payments list give the customer what to choose from. */
    static final List<String> PERSON_DEFAULTS =
            List.of("Personal Transfer", "Friend Repayment", "Groceries", "Transport", "Rent");
    static final List<String> SHOP_DEFAULTS = List.of("Groceries", "Dining", "Shopping", "Transport", "Health");
    static final List<String> MONEY_IN_DEFAULTS = List.of("Friend Repayment", "Salary", "Gifts & Donations", "Transfer");
    /** What money paid to a bank or other financial institution is most often for (who-is-this
     *  design, 8.1). Names checked against DefaultCategories. */
    static final List<String> BANK_DEFAULTS = List.of("Loan EMI", "Insurance", "Transfer", "Cash Withdrawal");
    static final int MAX_ANSWERS = 5;
    static final int MAX_SAMPLES = 3;

    @Value("${app.quick-sort.coverage-target:0.80}")
    private BigDecimal coverageTarget;

    @Value("${app.quick-sort.max-questions:10}")
    private int maxQuestions;

    private final TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;
    private final CategoryRepository categoryRepository;
    private final TransactionService transactionService;
    private final QuickSortMetrics metrics;
    private final com.finora.service.InflowChoiceService inflowChoices;
    private final CounterpartyAnswerService counterpartyAnswerService;
    private final UnknownPayees unknownPayees;

    /** People Part 8: the names the user gave people; setter-injected as TransactionService's are. */
    private com.finora.people.PersonNames personNames;

    @org.springframework.beans.factory.annotation.Autowired
    void setPersonNames(com.finora.people.PersonNames personNames) {
        this.personNames = personNames;
    }

    public QuickSortService(TransactionRepository transactionRepository, AccountRepository accountRepository,
                            CategoryRepository categoryRepository, TransactionService transactionService,
                            QuickSortMetrics metrics, com.finora.service.InflowChoiceService inflowChoices,
                            CounterpartyAnswerService counterpartyAnswerService, UnknownPayees unknownPayees) {
        this.unknownPayees = unknownPayees;
        this.transactionRepository = transactionRepository;
        this.accountRepository = accountRepository;
        this.categoryRepository = categoryRepository;
        this.transactionService = transactionService;
        this.metrics = metrics;
        this.inflowChoices = inflowChoices;
        this.counterpartyAnswerService = counterpartyAnswerService;
    }

    /** Payee joins; setter-injected so the unit tests that build this by hand need no change. */
    private com.finora.people.PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(com.finora.people.PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    /** People: the "Who is X to you?" line (relationships spec §6). Setter-injected for the same reason;
     *  without it no question offers the line. */
    private com.finora.people.PeopleService people;

    @org.springframework.beans.factory.annotation.Autowired
    void setPeople(com.finora.people.PeopleService people) {
        this.people = people;
    }

    /** Saved skips; setter-injected for the same reason. Without it nothing is saved or left out. */
    private com.finora.repository.QuickSortSkipRepository skips;

    @org.springframework.beans.factory.annotation.Autowired
    void setSkips(com.finora.repository.QuickSortSkipRepository skips) {
        this.skips = skips;
    }

    /** How long a first skip keeps a question away. */
    static final java.time.Duration FIRST_SNOOZE = java.time.Duration.ofDays(30);
    /** How long a second skip, after the first one ran out, keeps it away. A third keeps it away
     *  until the customer asks for the skipped questions again. */
    static final java.time.Duration SECOND_SNOOZE = java.time.Duration.ofDays(90);

    private com.finora.util.PayeeJoins joins(UUID userId) {
        return com.finora.people.PayeeJoinReader.forUser(joinReader, userId);
    }

    /**
     * Files the question's payee with the chosen category: the anchor, and when the key names one
     * payee, the payee's other rows still WAITING -- exactly the payments the question showed.
     * Not "apply to all similar": that also re-files the payee's rows a rule already filed, which
     * the question never showed, so one tap could silently change payments the user never saw.
     * The anchor's answer is learned and the payee remembered for future imports (the default
     * scope of updateCategory); the other waiting rows are filed without learning the same lesson
     * again. A key that names no one payee files the one row and remembers nothing. Answering
     * "Personal Transfer" or "Other" on purpose is a choice like any other.
     */
    @Transactional
    public QuickSortDto.AnswerResult answer(UUID userId, QuickSortDto.AnswerRequest req) {
        // "Who is this?" first, so the payee's rows carry the customer's answer before the category
        // is filed. Its bulk stamp clears the persistence context, so the anchor is read after it.
        if (req.who() != null && req.who() != com.finora.util.CounterpartyType.UNKNOWN) {
            counterpartyAnswerService.answer(userId, req.anchorTransactionId(), req.who());
            metrics.whoAnswered(req.who().name(), req.sourceOrDefault());
        }
        Transaction anchor = OwnershipGuard.requireOwned(transactionRepository.findById(req.anchorTransactionId()),
                Transaction::getUserId, userId, "Transaction");
        boolean onePayee = CounterpartyIdentity.identifiesOnePayee(anchor.getCounterpartyKey());
        List<UUID> otherWaiting = new ArrayList<>();
        // The money this answer files, for the line shown after it: the anchor and the rows filed with it.
        java.math.BigDecimal amount = anchor.getAmount() == null ? java.math.BigDecimal.ZERO : anchor.getAmount().abs();
        if (onePayee) {
            List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
            if (!liveAccountIds.isEmpty()) {
                // Every spelling joined to this payee is filed with it (payee joins design, section 6).
                for (Transaction t : transactionRepository.findByUserIdAndCounterpartyKeyInAndTxnTypeAndIdNotAndAccountIdIn(
                        userId, joins(userId).keysOf(anchor.getCounterpartyKey()), anchor.getTxnType(), anchor.getId(), liveAccountIds)) {
                    if (!t.isNeedsCategoryReview() || t.isCategoryManuallySet()) continue;
                    otherWaiting.add(t.getId());
                    if (t.getAmount() != null) amount = amount.add(t.getAmount().abs());
                }
            }
        }
        // Read before the answer re-files the row: was it the AI's guess, and did the customer keep it?
        if (anchor.getDecisionSource() == Transaction.DecisionSource.AI_FALLBACK && anchor.getCategoryId() != null) {
            String guessed = categoryRepository.findById(anchor.getCategoryId()).map(com.finora.entity.Category::getName)
                    .orElse(null);
            metrics.aiGuessAnswered(guessed != null && guessed.equalsIgnoreCase(req.category().trim()));
        }
        transactionService.updateCategory(userId, anchor.getId(), req.category(),
                onePayee ? null : TransactionDto.CategoryScope.ONLY_THIS);
        // Quick sort has no Undo of its own here: one would put the payment back and leave it marked answered.
        transactionService.forgetCategoryUndo(anchor.getId());
        transactionService.fileWithChosenCategory(userId, otherWaiting, req.category());
        List<UUID> filed = new ArrayList<>(otherWaiting);
        filed.add(anchor.getId());
        transactionRepository.stampQuickSorted(userId, filed, java.time.Instant.now());
        metrics.answered(req.kind().name(), req.sourceOrDefault());
        // onePayee is exactly when updateCategory above (default scope) pinned the payee.
        return new QuickSortDto.AnswerResult(filed.size(), amount, onePayee);
    }

    /**
     * "Who is X to you?" answered in Quick sort (relationships spec §6). The tag is saved through
     * People exactly as the person page saves it: tag, re-file the person's earlier payments, Undo.
     * A tag that names a category then answers the question with it: the payee's waiting payments
     * the tag left alone -- ones already in that category, which it does not count as a change --
     * are filed too, so the question does not come back. A tag that names no category (Family,
     * Friend) files nothing here, and the question stays open.
     *
     * <p>Money paid out to a key that names one person only, as {@code canTag} offers: money in
     * from a cook may be a refund, and a weak key joins strangers (spec §2 anti-goals).
     */
    @Transactional
    public QuickSortDto.TagResult tag(UUID userId, QuickSortDto.TagRequest req) {
        if (people == null) throw new IllegalStateException("People is not wired");
        // The line shows only once "Person" is picked: any other who is a client out of step.
        if (req.who() != null && req.who() != com.finora.util.CounterpartyType.PERSON) {
            throw new com.finora.exception.ApiException(com.finora.exception.ErrorCode.VALIDATION_ERROR);
        }
        if (req.who() != null) {
            counterpartyAnswerService.answer(userId, req.anchorTransactionId(), req.who());
            metrics.whoAnswered(req.who().name(), req.sourceOrDefault());
        }
        Transaction anchor = OwnershipGuard.requireOwned(transactionRepository.findById(req.anchorTransactionId()),
                Transaction::getUserId, userId, "Transaction");
        // Money paid out to a person, as canTag offers: never a shop, whatever its key.
        if (anchor.getTxnType() != Transaction.Type.EXPENSE
                || anchor.getCounterpartyType() != com.finora.util.CounterpartyType.PERSON) {
            throw new com.finora.exception.ApiException(com.finora.exception.ErrorCode.VALIDATION_ERROR);
        }
        if (!CounterpartyIdentity.identifiesOnePayee(anchor.getCounterpartyKey())) {
            throw new com.finora.exception.ApiException(com.finora.exception.ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        }
        String personKey = people.personOf(userId, anchor.getId()).personKey();
        com.finora.people.PersonRelationship previous = people.relationshipOf(userId, personKey);

        // The question's waiting payments, read before the tag files any of them.
        List<UUID> waiting = new ArrayList<>();
        if (anchor.isNeedsCategoryReview() && !anchor.isCategoryManuallySet()) waiting.add(anchor.getId());
        List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
        if (!liveAccountIds.isEmpty()) {
            for (Transaction t : transactionRepository.findByUserIdAndCounterpartyKeyInAndTxnTypeAndIdNotAndAccountIdIn(
                    userId, joins(userId).keysOf(anchor.getCounterpartyKey()), anchor.getTxnType(), anchor.getId(), liveAccountIds)) {
                if (t.isNeedsCategoryReview() && !t.isCategoryManuallySet()) waiting.add(t.getId());
            }
        }

        com.finora.people.PeopleDtos.PersonSettingsResponse saved = people.setPersonSettings(userId,
                new com.finora.people.PeopleDtos.PersonSettingsRequest(personKey, null, req.relationship(), null));
        java.util.Optional<String> categoryName = req.relationship().categoryName();
        if (categoryName.isEmpty()) {
            return new QuickSortDto.TagResult(0, BigDecimal.ZERO, null, saved.undoId(), personKey, false, previous);
        }

        List<Transaction> afterTag = transactionRepository.findAllById(waiting);
        List<UUID> stillWaiting = afterTag.stream()
                .filter(t -> t.isNeedsCategoryReview() && !t.isCategoryManuallySet()).map(Transaction::getId).toList();
        transactionService.fileWithChosenCategory(userId, stillWaiting, categoryName.get());
        transactionRepository.stampQuickSorted(userId, waiting, java.time.Instant.now());
        metrics.answered(QuickSortDto.Kind.PERSON_PAID.name(), req.sourceOrDefault());

        // The money this tag put in the category: what the tag re-filed, then the waiting ones filed above.
        BigDecimal amount = BigDecimal.ZERO;
        for (Transaction t : transactionRepository.findAllById(people.paymentsFiledBy(userId, personKey, saved.undoId()))) {
            if (t.getAmount() != null) amount = amount.add(t.getAmount().abs());
        }
        for (Transaction t : afterTag) {
            if (stillWaiting.contains(t.getId()) && t.getAmount() != null) amount = amount.add(t.getAmount().abs());
        }
        return new QuickSortDto.TagResult(saved.filed() + stillWaiting.size(), amount, categoryName.get(),
                saved.undoId(), personKey, true, previous);
    }

    /** "Stop asking about these": the rows keep their category and leave the review queue. */
    @Transactional
    public QuickSortDto.KeepRestResult keepRest(UUID userId, QuickSortDto.KeepRestRequest req) {
        int cleared = req.transactionIds().isEmpty() ? 0 : transactionRepository.stopAsking(userId, req.transactionIds());
        metrics.stopAskingTaken(cleared);
        return new QuickSortDto.KeepRestResult(cleared);
    }

    /** One batch of questions, leaving out the ones the customer skipped ({@link #skip}). */
    @Transactional(readOnly = true)
    public QuickSortDto.Batch batch(UUID userId) {
        return batch(userId, 0, true);
    }

    /**
     * One batch for an app build from before saved skips, exactly as it was before them: starting
     * after the first {@code skip} questions (the ones it skipped in its open screen), saved skips not
     * left out. That build can neither show nor clear a saved skip, so leaving them out would have it
     * say "all sorted" while their money still waits.
     */
    @Transactional(readOnly = true)
    public QuickSortDto.Batch batch(UUID userId, int skip) {
        return batch(userId, skip, false);
    }

    private QuickSortDto.Batch batch(UUID userId, int skip, boolean leaveOutSaved) {
        List<Account> accounts = accountRepository.findByUserId(userId);
        List<UUID> liveAccountIds = accounts.stream().map(Account::getId).toList();
        if (liveAccountIds.isEmpty()) return empty();
        // Money in that is not counted as income until the user says what it was -- or that they
        // already said -- belongs to the "what was it?" question (import Done step, Money Review).
        // Quick sort asking for its category too asked twice, and most category answers left the
        // money still not counted.
        com.finora.service.FlowTotals.Context flow =
                inflowChoices.contextFor(userId, accounts, categoryRepository.findByUserId(userId));
        List<Group> waiting = groups(joins(userId), transactionRepository
                .findByUserIdAndNeedsCategoryReviewTrueAndAccountIdInOrderByTxnDateDesc(userId, liveAccountIds)
                .stream().filter(t -> !askedAsMoneyIn(t, flow)).toList());
        if (waiting.isEmpty()) return empty();

        // Skipped money is still waiting: it stays in the total the progress line counts against.
        BigDecimal waitingTotal = sum(waiting, 0, waiting.size());
        Set<String> snoozed = skips == null || !leaveOutSaved
                ? Set.of() : Set.copyOf(skips.findSnoozedKeys(userId, java.time.Instant.now()));
        List<Group> groups = waiting.stream().filter(g -> !snoozed.contains(g.id)).toList();
        int skipped = waiting.size() - groups.size();
        // skip: how many questions an app build from before saved skips skipped in its open screen
        // (0 for a current build, whose skips are saved and left out above).
        int start = Math.min(Math.max(skip, 0), groups.size());
        BigDecimal target = sum(groups, start, groups.size()).multiply(coverageTarget);
        int end = start;
        BigDecimal covered = BigDecimal.ZERO;
        while (end < groups.size() && end - start < maxQuestions
                && (end == start || covered.compareTo(target) < 0)) {
            covered = covered.add(groups.get(end).total);
            end++;
        }

        Map<UUID, String> categoryNames = new HashMap<>();
        for (Category c : categoryRepository.findByUserId(userId)) categoryNames.put(c.getId(), c.getName());
        Map<String, List<String>> ownChoices = new HashMap<>();
        Map<String, PayeePattern> patterns = patternsFor(userId, groups.subList(start, end), liveAccountIds);
        Map<String, String> givenNames = com.finora.people.PersonNames.namesOrNone(personNames, userId);
        Map<UUID, String> taggable = people == null ? Map.of()
                : people.untaggedPersonsOf(userId, groups.subList(start, end).stream().map(g -> g.rows.get(0)).toList());
        List<QuickSortDto.Question> questions = new ArrayList<>();
        for (Group g : groups.subList(start, end)) {
            questions.add(question(userId, g, categoryNames, ownChoices, patterns.get(g.id), givenNames, taggable));
        }

        List<UUID> restIds = new ArrayList<>();
        int restPayments = 0;
        for (Group g : groups.subList(end, groups.size())) {
            restPayments += g.rows.size();
            g.rows.forEach(t -> restIds.add(t.getId()));
        }
        BigDecimal sortedTotal = transactionRepository.sumQuickSortedAmount(userId, liveAccountIds);
        return new QuickSortDto.Batch(questions, waitingTotal, sortedTotal == null ? BigDecimal.ZERO : sortedTotal,
                new QuickSortDto.Rest(groups.size() - end, restPayments, sum(groups, end, groups.size()), restIds),
                skipped);
    }

    /**
     * "Skip": the question is not asked again until its snooze runs out (FIRST_SNOOZE, then
     * SECOND_SNOOZE, then not until asked for). Nothing is filed. The id is the customer's own
     * question's, as a batch sent it; an id that names no question of theirs keeps nothing away.
     */
    @Transactional
    public QuickSortDto.SkipResult skip(UUID userId, QuickSortDto.SkipRequest req) {
        if (skips == null) throw new IllegalStateException("Quick sort skips are not wired");
        java.time.Instant now = java.time.Instant.now();
        String key = req.questionId().trim();
        int written = skips.recordSkip(userId, key, now, now.plus(FIRST_SNOOZE), now.plus(SECOND_SNOOZE));
        if (written > 0) metrics.skipped(req.sourceOrDefault());
        return new QuickSortDto.SkipResult(skips.findByUserIdAndQuestionKey(userId, key)
                .map(com.finora.entity.QuickSortSkip::getSnoozedUntil).orElse(null));
    }

    /** "Ask the skipped ones again": every skipped question is asked again from the next batch. Only
     *  Quick sort's: a payee skipped in "Tell us who" stays skipped there ({@link #whoAskSkippedAgain}). */
    @Transactional
    public QuickSortDto.AskSkippedAgainResult askSkippedAgain(UUID userId) {
        if (skips == null) throw new IllegalStateException("Quick sort skips are not wired");
        return new QuickSortDto.AskSkippedAgainResult(skips.deleteQuickSortSkips(userId));
    }

    /**
     * Each one-payee group's pattern, from every live payment to that payee in that direction (waiting
     * or not), in one query for the whole batch. A "row:" group has none.
     */
    private Map<String, PayeePattern> patternsFor(UUID userId, List<Group> groups, List<UUID> liveAccountIds) {
        Set<String> keys = new java.util.HashSet<>();
        for (Group g : groups) {
            if (!g.id.startsWith("row:")) keys.add(g.rows.get(0).getCounterpartyKey());
        }
        if (keys.isEmpty()) return Map.of();
        // A joined payee's pattern is drawn from every spelling of it.
        com.finora.util.PayeeJoins joins = joins(userId);
        for (String k : Set.copyOf(keys)) keys.addAll(joins.keysOf(k));
        Set<UUID> live = new java.util.HashSet<>(liveAccountIds);
        Map<String, List<Transaction>> byGroupId = new HashMap<>();
        for (Transaction t : transactionRepository.findByUserIdAndCounterpartyKeyIn(userId, keys)) {
            if (!live.contains(t.getAccountId()) || !PayeePattern.counts(t)) continue;
            byGroupId.computeIfAbsent(joins.mainOf(t.getCounterpartyKey()) + "|" + t.getTxnType(), k -> new ArrayList<>()).add(t);
        }
        Map<String, PayeePattern> patterns = new HashMap<>();
        for (Group g : groups) {
            List<Transaction> payments = byGroupId.get(g.id);
            if (payments != null && !payments.isEmpty()) patterns.put(g.id, PayeePattern.of(payments));
        }
        return patterns;
    }

    private QuickSortDto.Question question(UUID userId, Group g, Map<UUID, String> categoryNames,
                                           Map<String, List<String>> ownChoices, PayeePattern pattern,
                                           Map<String, String> givenNames, Map<UUID, String> taggable) {
        Transaction anchor = g.rows.get(0);
        String current = categoryNames.get(anchor.getCategoryId());
        QuickSortDto.Kind kind = kindOf(anchor);
        // A guess whose category the user has since deleted has nothing to show after "Fynora
        // thinks:"; asked as a plain shop question instead.
        if (kind == QuickSortDto.Kind.GUESS && current == null) kind = QuickSortDto.Kind.SHOP;

        Set<String> answers = new LinkedHashSet<>();
        if (kind == QuickSortDto.Kind.GUESS && current != null) answers.add(current);
        String choicesKey = anchor.getCounterpartyType() + "|" + anchor.getTxnType();
        List<String> own = ownChoices.computeIfAbsent(choicesKey, k ->
                transactionRepository.countManualChoicesByCategory(userId, anchor.getCounterpartyType(), anchor.getTxnType())
                        .stream().map(c -> categoryNames.get(c.getCategoryId())).filter(n -> n != null).toList());
        if (kind == QuickSortDto.Kind.PERSON_PAID) {
            // Own picks first, but never so many that the answers that guess nothing ("Personal
            // Transfer", "Friend Repayment") fall past the cap: those stay one tap away.
            List<String> neutral = PERSON_DEFAULTS.subList(0, 2).stream().filter(categoryNames::containsValue).toList();
            own.stream().filter(categoryNames::containsValue).filter(n -> !neutral.contains(n))
                    .limit(MAX_ANSWERS - neutral.size()).forEach(answers::add);
        } else {
            answers.addAll(own);
        }
        answers.addAll(defaultsFor(kind));
        List<String> offered = answers.stream().filter(categoryNames::containsValue).limit(MAX_ANSWERS).toList();

        List<QuickSortDto.Sample> samples = g.rows.stream().limit(MAX_SAMPLES)
                .map(t -> new QuickSortDto.Sample(t.getId(), t.getTxnDate(), t.getDescription(), t.getAmount(),
                        t.getTxnType().name()))
                .toList();
        boolean largeOneOff = g.rows.size() == 1 && anchor.getAmount().abs().compareTo(LARGE_ONE_OFF) >= 0;
        boolean askWho = anchor.getCounterpartyType() == com.finora.util.CounterpartyType.UNKNOWN
                && !anchor.isCounterpartyTypeSetByCustomer();
        Map<String, List<String>> answersByWho = askWho && kind != QuickSortDto.Kind.MONEY_IN
                ? answersByWho(userId, anchor.getTxnType(), categoryNames, ownChoices) : Map.of();
        // The name the user gave them, as the payment rows around the card show (people spec Part 8).
        String given = com.finora.people.PersonNames.givenName(g.rows, givenNames);
        return new QuickSortDto.Question(g.id, anchor.getId(), kind,
                given != null ? given : PayeeLabel.of(anchor, "Unknown payee"),
                g.rows.size(), g.total, anchor.getTxnDate(), largeOneOff, current, offered, samples,
                pattern == null ? null : pattern.payments(), pattern == null ? null : pattern.firstDate(),
                pattern == null ? null : pattern.typicalLow(), pattern == null ? null : pattern.typicalHigh(),
                pattern == null ? List.of() : pattern.recent(), askWho, answersByWho,
                // A person, or a payee "Who is this?" is still asking about (the line shows once
                // "Person" is picked); never a shop, whatever its key.
                kind != QuickSortDto.Kind.MONEY_IN && !g.id.startsWith("row:") && taggable.containsKey(anchor.getId())
                        && (askWho || anchor.getCounterpartyType() == com.finora.util.CounterpartyType.PERSON));
    }

    /**
     * "Tell us who": a page of the month's unknown payees, ranked as UnknownPayees ranks them, leaving
     * out the ones the customer skipped ({@link #whoSkip}). A skip names the payee, not the month: a
     * payee skipped in one month's list is left out of every month's until its snooze runs out.
     */
    @Transactional(readOnly = true)
    public QuickSortDto.WhoBatch whoBatch(UUID userId, java.time.YearMonth month) {
        return whoBatch(userId, month, 0, true);
    }

    /**
     * "Tell us who" for an app build from before saved skips, exactly as it was before them: starting
     * after the first {@code skip} payees, saved skips not left out. That build can neither save, show
     * nor clear a skip, so leaving them out would hide payees it has no way to bring back.
     */
    @Transactional(readOnly = true)
    public QuickSortDto.WhoBatch whoBatch(UUID userId, java.time.YearMonth month, int skip) {
        return whoBatch(userId, month, skip, false);
    }

    private QuickSortDto.WhoBatch whoBatch(UUID userId, java.time.YearMonth month, int skip, boolean leaveOutSaved) {
        List<UnknownPayees.Group> all = unknownPayees.forMonth(userId, month);
        Set<String> snoozed = skips == null || !leaveOutSaved || all.isEmpty()
                ? Set.of() : Set.copyOf(skips.findSnoozedWhoKeys(userId, java.time.Instant.now()));
        List<UnknownPayees.Group> groups = all.stream().filter(g -> !snoozed.contains(whoId(g.key()))).toList();
        int start = Math.min(Math.max(skip, 0), groups.size());
        int end = Math.min(start + maxQuestions, groups.size());
        List<QuickSortDto.WhoQuestion> questions = new ArrayList<>();
        for (UnknownPayees.Group g : groups.subList(start, end)) {
            Transaction anchor = g.rows().get(0);
            PayeePattern pattern = PayeePattern.of(g.rows());
            List<QuickSortDto.Sample> samples = g.rows().stream().limit(MAX_SAMPLES)
                    .map(t -> new QuickSortDto.Sample(t.getId(), t.getTxnDate(), t.getDescription(), t.getAmount(),
                            t.getTxnType().name()))
                    .toList();
            questions.add(new QuickSortDto.WhoQuestion(anchor.getId(), PayeeLabel.of(anchor, "Unknown payee"),
                    g.rows().size(), g.monthOut(), g.latest(), samples, pattern.payments(), pattern.firstDate(),
                    pattern.typicalLow(), pattern.typicalHigh(), pattern.recent(), whoId(g.key())));
        }
        return new QuickSortDto.WhoBatch(questions, groups.size(), all.size() - groups.size());
    }

    /** A "Tell us who" question's id, as the batch sends it and a skip saves it. */
    static String whoId(String payeeMainKey) {
        return com.finora.repository.QuickSortSkipRepository.WHO_PREFIX + payeeMainKey;
    }

    /**
     * "Not sure" in "Tell us who": the payee is not asked about there again until its snooze runs out,
     * the same snoozes as a Quick sort skip ({@link #skip}). Nothing is saved about who the payee is,
     * and Quick sort still asks its own question about the payee's payments.
     */
    @Transactional
    public QuickSortDto.SkipResult whoSkip(UUID userId, QuickSortDto.WhoSkipRequest req) {
        if (skips == null) throw new IllegalStateException("Quick sort skips are not wired");
        java.time.Instant now = java.time.Instant.now();
        // As sent, never trimmed: a name key cut to its longest length can end in a space
        // (CounterpartyIdentity.keyOf), and without it the skip would name no payee.
        String key = req.questionId();
        int written = skips.recordSkip(userId, key, now, now.plus(FIRST_SNOOZE), now.plus(SECOND_SNOOZE));
        if (written > 0) metrics.whoSkipped();
        return new QuickSortDto.SkipResult(skips.findByUserIdAndQuestionKey(userId, key)
                .map(com.finora.entity.QuickSortSkip::getSnoozedUntil).orElse(null));
    }

    /** "Tell us who"'s "Ask the skipped ones again": its own skips only, not Quick sort's. */
    @Transactional
    public QuickSortDto.AskSkippedAgainResult whoAskSkippedAgain(UUID userId) {
        if (skips == null) throw new IllegalStateException("Quick sort skips are not wired");
        return new QuickSortDto.AskSkippedAgainResult(skips.deleteWhoSkips(userId));
    }

    /**
     * The answer list for each "Who is this?" answer (who-is-this design, 8.1), built the way the
     * question's own list is: the customer's own picks for payees of that kind, then the defaults --
     * a person keeps the two answers that guess nothing first, as PERSON_PAID does.
     */
    private Map<String, List<String>> answersByWho(UUID userId, Transaction.Type direction, Map<UUID, String> categoryNames,
                                                   Map<String, List<String>> ownChoices) {
        Map<String, List<String>> byWho = new LinkedHashMap<>();
        for (com.finora.util.CounterpartyType who : List.of(com.finora.util.CounterpartyType.PERSON,
                com.finora.util.CounterpartyType.BUSINESS, com.finora.util.CounterpartyType.FINANCIAL_INSTITUTION)) {
            List<String> own = ownChoices.computeIfAbsent(who + "|" + direction, k ->
                    transactionRepository.countManualChoicesByCategory(userId, who, direction)
                            .stream().map(c -> categoryNames.get(c.getCategoryId())).filter(n -> n != null).toList());
            Set<String> answers = new LinkedHashSet<>();
            List<String> defaults = switch (who) {
                case PERSON -> PERSON_DEFAULTS;
                case BUSINESS -> SHOP_DEFAULTS;
                default -> BANK_DEFAULTS;
            };
            if (who == com.finora.util.CounterpartyType.PERSON) {
                List<String> neutral = PERSON_DEFAULTS.subList(0, 2).stream().filter(categoryNames::containsValue).toList();
                answers.addAll(neutral);
                own.stream().filter(categoryNames::containsValue).filter(n -> !neutral.contains(n))
                        .limit(MAX_ANSWERS - neutral.size()).forEach(answers::add);
            } else {
                answers.addAll(own);
            }
            answers.addAll(defaults);
            byWho.put(who.name(), answers.stream().filter(categoryNames::containsValue).limit(MAX_ANSWERS).toList());
        }
        return byWho;
    }

    /**
     * A credit the "what was it?" question owns: not counted as income until the user says what it
     * was. Answering it there clears its review flag (InflowKindService.setChoice), so it never comes
     * back here; a later payment from a sender already answered for is counted, and is asked its
     * category here once, as any other waiting row.
     */
    static boolean askedAsMoneyIn(Transaction t, com.finora.service.FlowTotals.Context flow) {
        return t.getTxnType() == Transaction.Type.INCOME && com.finora.service.FlowTotals.isUnresolvedInflow(t, flow);
    }

    static QuickSortDto.Kind kindOf(Transaction anchor) {
        if (anchor.getTxnType() == Transaction.Type.INCOME) return QuickSortDto.Kind.MONEY_IN;
        Transaction.DecisionSource source = anchor.getDecisionSource();
        if (source == Transaction.DecisionSource.STRUCTURAL_P2P) return QuickSortDto.Kind.PERSON_PAID;
        if (source == Transaction.DecisionSource.MERCHANT_DEFAULT) return QuickSortDto.Kind.SHOP;
        return QuickSortDto.Kind.GUESS;
    }

    private static List<String> defaultsFor(QuickSortDto.Kind kind) {
        return switch (kind) {
            case PERSON_PAID -> PERSON_DEFAULTS;
            case MONEY_IN -> MONEY_IN_DEFAULTS;
            case SHOP, GUESS -> SHOP_DEFAULTS;
        };
    }

    /** Waiting rows (latest first) as payee groups, ranked: money, then latest payment, then id. */
    private static List<Group> groups(com.finora.util.PayeeJoins joins, List<Transaction> rows) {
        Map<String, Group> byId = new LinkedHashMap<>();
        for (Transaction t : rows) {
            if (t.getReconciliationStatus() == Transaction.ReconciliationStatus.DUPLICATE) continue;
            String key = t.getCounterpartyKey();
            // One group per payee and direction, every spelling joined to it included.
            String id = CounterpartyIdentity.identifiesOnePayee(key) ? joins.mainOf(key) + "|" + t.getTxnType() : "row:" + t.getId();
            byId.computeIfAbsent(id, Group::new).add(t);
        }
        List<Group> groups = new ArrayList<>(byId.values());
        groups.sort(Comparator.comparing((Group g) -> g.total).reversed()
                .thenComparing((Group g) -> g.rows.get(0).getTxnDate(), Comparator.reverseOrder())
                .thenComparing(g -> g.id));
        return groups;
    }

    private static BigDecimal sum(List<Group> groups, int from, int to) {
        BigDecimal total = BigDecimal.ZERO;
        for (Group g : groups.subList(from, to)) total = total.add(g.total);
        return total;
    }

    private static QuickSortDto.Batch empty() {
        // Nothing waiting hides Quick sort on every client, so its progress is never shown.
        return new QuickSortDto.Batch(List.of(), BigDecimal.ZERO, BigDecimal.ZERO,
                new QuickSortDto.Rest(0, 0, BigDecimal.ZERO, List.of()), 0);
    }

    private static final class Group {
        final String id;
        final List<Transaction> rows = new ArrayList<>();
        BigDecimal total = BigDecimal.ZERO;

        Group(String id) { this.id = id; }

        void add(Transaction t) {
            rows.add(t);
            total = total.add(t.getAmount().abs());
        }
    }
}
