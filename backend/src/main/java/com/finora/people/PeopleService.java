package com.finora.people;

import com.finora.entity.Category;
import com.finora.entity.LoanEntry;
import com.finora.entity.PeoplePreference;
import com.finora.entity.PersonSetting;
import com.finora.entity.ShareLink;
import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.CategoryRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.PeoplePreferenceRepository;
import com.finora.repository.PersonSettingRepository;
import com.finora.repository.ShareLinkRepository;
import com.finora.repository.SplitRuleRepository;
import com.finora.repository.TransactionRepository;
import com.finora.service.FlowTotals;
import com.finora.service.RefundLinks;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import com.finora.util.CounterpartyIdentity;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * What the user confirms about money with people (spec §5, §7): a share of a bill, a loan entry, a
 * settlement, a split rule, a person's family switch, their own UPI id. Every figure follows through
 * PeopleLedger; nothing here edits a figure directly, except "let it go", which re-files the lent
 * payment under Gifts & Donations so it shows where a gift does.
 */
@Service
public class PeopleService {

    static final String GIFTS_CATEGORY = "Gifts & Donations";

    private final ShareLinkRepository shareLinks;
    private final SplitRuleRepository splitRules;
    private final LoanEntryRepository loanEntries;
    private final PersonSettingRepository personSettings;
    private final PeoplePreferenceRepository preferences;
    private final TransactionRepository transactions;
    private final CategoryRepository categories;
    private final PeopleLedgerService ledgers;
    private final TransactionService transactionService;
    private final com.finora.repository.AccountRepository accounts;
    private final com.finora.repository.UserRepository users;
    private final com.finora.repository.InsightAcknowledgementRepository acknowledgements;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final com.finora.repository.CategoryRuleRepository categoryRules;
    private final PersonNames personNames;
    private final PersonRelationshipFilingService relationshipFiling;
    private final com.finora.service.AuditService audit;

    public PeopleService(ShareLinkRepository shareLinks, SplitRuleRepository splitRules, LoanEntryRepository loanEntries,
                         PersonSettingRepository personSettings, PeoplePreferenceRepository preferences,
                         TransactionRepository transactions, CategoryRepository categories,
                         PeopleLedgerService ledgers, TransactionService transactionService,
                         com.finora.repository.AccountRepository accounts, com.finora.repository.UserRepository users,
                         com.finora.repository.InsightAcknowledgementRepository acknowledgements,
                         org.springframework.jdbc.core.JdbcTemplate jdbc,
                         com.finora.repository.CategoryRuleRepository categoryRules, PersonNames personNames,
                         PersonRelationshipFilingService relationshipFiling, com.finora.service.AuditService audit) {
        this.shareLinks = shareLinks;
        this.splitRules = splitRules;
        this.loanEntries = loanEntries;
        this.personSettings = personSettings;
        this.preferences = preferences;
        this.transactions = transactions;
        this.categories = categories;
        this.ledgers = ledgers;
        this.transactionService = transactionService;
        this.accounts = accounts;
        this.users = users;
        this.acknowledgements = acknowledgements;
        this.jdbc = jdbc;
        this.categoryRules = categoryRules;
        this.personNames = personNames;
        this.relationshipFiling = relationshipFiling;
        this.audit = audit;
    }

    /**
     * One write at a time per user, held to the end of the transaction. Every write here reads the
     * user's balances or links and then writes from what it read: without this, two taps at once
     * ("Paid in cash" twice) both read the same open balance and settle it twice.
     */
    /** Payee joins; setter-injected so nothing that builds this service changes. Unset reads none. */
    private PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    /** The payees this user said are the same (payee joins design, section 6). */
    com.finora.util.PayeeJoins joins(UUID userId) {
        return PayeeJoinReader.forUser(joinReader, userId);
    }

    /** "Whose payment is this?" answers (Part 5); setter-injected as the join reader is. */
    private com.finora.repository.PaymentPersonRepository paymentPeople;

    @org.springframework.beans.factory.annotation.Autowired
    void setPaymentPeople(com.finora.repository.PaymentPersonRepository paymentPeople) {
        this.paymentPeople = paymentPeople;
    }

    /** Split bills (Part 7); setter-injected as the join reader is. Unset: no bill is split. */
    private com.finora.repository.BillSplitRepository billSplits;
    private com.finora.repository.SplitPartRepository splitParts;

    @org.springframework.beans.factory.annotation.Autowired
    void setSplits(com.finora.repository.BillSplitRepository billSplits, com.finora.repository.SplitPartRepository splitParts) {
        this.billSplits = billSplits;
        this.splitParts = splitParts;
    }

    /** The split on this bill, if it has one. */
    java.util.Optional<com.finora.entity.BillSplit> splitOf(UUID userId, UUID billId) {
        return billSplits == null ? java.util.Optional.empty() : billSplits.findByUserIdAndBillTxnId(userId, billId);
    }

    /** How this user's payments read as people: their joins and the persons they chose (Part 5). */
    PersonKeys personKeys(UUID userId) {
        return personKeys(userId, joins(userId));
    }

    PersonKeys personKeys(UUID userId, com.finora.util.PayeeJoins joins) {
        if (paymentPeople == null) return PersonKeys.of(joins, Map.of());
        Map<UUID, String> chosen = new HashMap<>();
        for (com.finora.entity.PaymentPerson p : paymentPeople.findByUserId(userId)) chosen.put(p.getTxnId(), p.getPersonKey());
        return PersonKeys.of(joins, chosen);
    }

    /** Every key in each of {@code keys}' groups: what a saved key must be matched against. */
    private static Set<String> withJoined(Set<String> keys, com.finora.util.PayeeJoins joins) {
        if (joins.isEmpty()) return keys;
        Set<String> out = new HashSet<>();
        for (String k : keys) out.addAll(joins.keysOf(k));
        return out;
    }

    void oneWriteAtATime(UUID userId) {
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", "people:" + userId);
    }

    // ---- suggestions ----

    /** Payee joins switched on ({@code PAYEE_JOINS_OFFERED}): off, a PART_CHECK offers no join. */
    @Value("${app.payee-joins.offered:true}")
    private boolean joinsOffered = true;

    /** The Insights rows that ask about money with people, and the shares expected in (spec §6, §7). */
    @Transactional(readOnly = true)
    public PeopleSuggestions.PeopleSuggestionsResult suggestions(UUID userId) {
        return suggestions(userId, Set.of());
    }

    /** {@code also}: the kinds from {@link PeopleSuggestions#ASKED_FOR} this app can show. */
    @Transactional(readOnly = true)
    public PeopleSuggestions.PeopleSuggestionsResult suggestions(UUID userId, Set<String> also) {
        List<UUID> liveAccounts = accounts.findByUserId(userId).stream().map(com.finora.entity.Account::getId).toList();
        if (liveAccounts.isEmpty()) return new PeopleSuggestions.PeopleSuggestionsResult(List.of(), List.of());
        List<Transaction> rows = transactions.findByUserIdAndAccountIdIn(userId, liveAccounts);
        Map<UUID, String> categoryNames = new HashMap<>();
        for (Category c : categories.findByUserId(userId)) categoryNames.put(c.getId(), c.getName());
        Set<String> acked = new HashSet<>();
        acknowledgements.findByUserId(userId).forEach(a -> acked.add(a.getKind() + "|" + a.getItemKey()));
        LocalDate today = LocalDate.now(com.finora.util.UserZone.of(
                users.findById(userId).map(com.finora.entity.User::getTimezone).orElse(null)));
        com.finora.util.PayeeJoins joins = joins(userId);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        List<PeopleSuggestions.WaitingReimbursement> waiting = waitingReimbursements(userId, ledger, rows, categoryNames);
        PeopleSuggestions.PeopleSuggestionsResult built = PeopleSuggestions.build(new PeopleSuggestions.Input(
                ledger, rows, categoryNames, acked,
                familyKeys(userId), splitRules.findByUserId(userId), loanEntries.findByUserId(userId),
                withJoined(ledgers.repaymentSenderKeys(userId), joins), today,
                withJoined(ledgers.senderKeysWithAKind(userId), joins), also,
                personNames.namesFor(userId), personKeys(userId, joins)));
        List<PeopleSuggestions.Suggestion> items = joinsOffered ? built.items()
                : built.items().stream().map(PeopleSuggestions.Suggestion::withoutJoin).toList();
        if (repeats == null) return new PeopleSuggestions.PeopleSuggestionsResult(items, built.expected(), List.of(), waiting);
        // Part 7c: a bill a repeated split could not split is asked about first (only of an app that asks).
        List<PeopleSuggestions.Suggestion> withRepeats = new ArrayList<>();
        if (also.contains("REPEAT_CHECK")) {
            Map<UUID, Transaction> byId = new HashMap<>();
            rows.forEach(t -> byId.put(t.getId(), t));
            Map<String, String> names = personNames.namesFor(userId);
            for (SplitRepeatService.DidntFit d : repeats.didntFit(userId)) {
                Transaction bill = byId.get(d.billId());
                if (bill == null || acked.contains("REPEAT_CHECK|" + bill.getId())) continue;
                String who = PersonNames.label(bill, names);
                withRepeats.add(new PeopleSuggestions.Suggestion("REPEAT_CHECK", bill.getId().toString(), bill.getId(), null,
                        null, who, bill.getAmount(), bill.getTxnDate(), categoryNames.get(bill.getCategoryId()), List.of(),
                        d.partsTotal(), false, null));
            }
        }
        withRepeats.addAll(items);
        return new PeopleSuggestions.PeopleSuggestionsResult(withRepeats, built.expected(),
                repeats.expectedParts(userId, today, categoryNames), waiting);
    }

    /** People Part 17 PR 2: the reminders this user could be sent on {@code today}, in send order. */
    @Transactional(readOnly = true)
    public List<PeopleReminder> reminders(UUID userId, LocalDate today, LocalDate launchDay) {
        List<UUID> liveAccounts = accounts.findByUserId(userId).stream().map(com.finora.entity.Account::getId).toList();
        if (liveAccounts.isEmpty()) return List.of();
        List<Transaction> rows = transactions.findByUserIdAndAccountIdIn(userId, liveAccounts);
        Map<UUID, String> categoryNames = new HashMap<>();
        for (Category c : categories.findByUserId(userId)) categoryNames.put(c.getId(), c.getName());
        Set<String> acked = new HashSet<>();
        acknowledgements.findByUserId(userId).forEach(a -> acked.add(a.getKind() + "|" + a.getItemKey()));
        com.finora.util.PayeeJoins joins = joins(userId);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        // The same questions Insights asks (both directions), answered ones left out, with no display cap.
        PeopleSuggestions.Input in = new PeopleSuggestions.Input(ledger, rows, categoryNames, acked,
                familyKeys(userId), splitRules.findByUserId(userId), loanEntries.findByUserId(userId),
                withJoined(ledgers.repaymentSenderKeys(userId), joins), today,
                withJoined(ledgers.senderKeysWithAKind(userId), joins), Set.of("SETTLE_OWED"),
                personNames.namesFor(userId), personKeys(userId, joins));
        List<PeopleReminder> out = new ArrayList<>();
        for (PeopleSuggestions.Suggestion q : PeopleSuggestions.unansweredSettle(in)) {
            boolean userOwes = "SETTLE_OWED".equals(q.kind());
            // The user is part of it: outbox keys are unique across all users (V125), and two users
            // splitting with the same friend can have the same question key.
            String hash = shortHash(userId + "|" + q.kind() + "|" + q.ackKey());
            if (q.dueDate() != null) {
                PeopleReminder.Kind kind = userOwes ? PeopleReminder.Kind.REPAY_DUE_PASSED : PeopleReminder.Kind.DUE_PASSED;
                out.add(new PeopleReminder(kind, "PEOPLE_" + kind.name() + "_" + hash, q.personKey(), q.dueDate().plusDays(1)));
            } else if (!userOwes) {
                // The day the question first came: the earliest open item's own day, as Insights works it out.
                LocalDate day = null;
                for (PeopleLedger.OpenItem o : ledger.openItems(q.personKey())) {
                    LocalDate from = o.dueDate() != null ? o.dueDate().plusDays(1) : o.date().plusDays(PeopleSuggestions.SETTLE_AFTER_DAYS);
                    if (day == null || from.isBefore(day)) day = from;
                }
                if (day == null) day = q.date().plusDays(PeopleSuggestions.SETTLE_AFTER_DAYS);
                out.add(new PeopleReminder(PeopleReminder.Kind.OWED_A_WHILE, "PEOPLE_OWED_A_WHILE_" + hash, q.personKey(), day));
            }
        }
        for (PeopleLedger.Waiting w : ledger.waitingReimbursements()) {
            LocalDate day = w.billDate().plusDays(REIMBURSEMENT_REMIND_DAYS);
            if (day.isAfter(today)) continue;
            out.add(new PeopleReminder(PeopleReminder.Kind.REIMBURSEMENT_WAITING,
                    "PEOPLE_REIMBURSEMENT_WAITING_" + w.partId(), w.employerKey(), day));
        }
        return out.stream()
                .filter(r -> !r.day().isBefore(launchDay))
                .sorted(Comparator.comparingInt((PeopleReminder r) -> r.kind().rank()).thenComparing(PeopleReminder::day))
                .toList();
    }

    /**
     * People Part 17 PR 2: the person a tapped reminder is about, for the phone to open their page. Only
     * the user's own reminder pushes; anything else is empty, so a guessed id learns nothing.
     */
    @Transactional(readOnly = true)
    public java.util.Optional<String> pushTarget(UUID userId, UUID notificationId) {
        List<String> keys = jdbc.queryForList("SELECT params->>'personKey' FROM notifications WHERE id = ? AND user_id = ?"
                + " AND type IN ('PEOPLE_DUE_PASSED', 'PEOPLE_REPAY_DUE_PASSED', 'PEOPLE_OWED_A_WHILE',"
                + " 'PEOPLE_REIMBURSEMENT_WAITING')", String.class, notificationId, userId);
        return keys.stream().filter(k -> k != null && !k.isBlank()).findFirst();
    }

    /**
     * People Part 17 PR 3: the monthly email's contents, worked out when it is sent. Every figure is one
     * People already shows: the person page's timeline for what happened in {@code month}, the balances
     * list and waiting reimbursements for what is open today. Family is left out (Sid, 2026-12-11); an
     * office bill is not money lent, so it shows only as a reimbursement waiting.
     */
    @Transactional(readOnly = true)
    public PeopleMonthly monthlySummary(UUID userId, java.time.YearMonth month, LocalDate today) {
        com.finora.util.PayeeJoins joins = joins(userId);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        Set<String> family = familyKeys(userId);
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        List<PeopleLedger.SplitView> splits = ledgers.splitsOf(userId, zone);
        List<LoanEntry> entries = loanEntries.findByUserId(userId);

        // Everyone People has money with: a balance, an entry, a split part, or a share.
        Set<String> keys = new java.util.LinkedHashSet<>(ledger.balances().keySet());
        for (LoanEntry e : entries) keys.add(joins.mainOf(e.getPersonKey()));
        for (PeopleLedger.SplitView split : splits) {
            for (PeopleLedger.PartView part : split.parts()) keys.add(joins.mainOf(part.personKey()));
        }
        PersonKeys personKeys = personKeys(userId, joins);
        for (Transaction credit : byId(ledger.allShares().stream().map(PeopleLedger.Share::creditId).toList()).values()) {
            if (personKeys.hasPerson(credit)) keys.add(personKeys.personOf(credit));
        }
        keys.removeIf(family::contains);

        Set<UUID> officeBills = new HashSet<>();
        for (PeopleLedger.SplitView split : splits) if (split.reimburse()) officeBills.add(split.billId());
        Set<String> named = new HashSet<>(keys);
        for (PeopleLedger.Waiting w : ledger.waitingReimbursements()) named.add(w.employerKey());
        Map<String, String> labels = labels(userId, named);
        Map<UUID, LoanEntry> entryById = new HashMap<>();
        for (LoanEntry e : entries) entryById.put(e.getId(), e);

        List<PeopleMonthly.MonthRow> lastMonth = new ArrayList<>();
        for (String key : keys) {
            Map<PeopleMonthly.Kind, BigDecimal> sums = new java.util.EnumMap<>(PeopleMonthly.Kind.class);
            for (PeopleDtos.TimelineItem item : person(userId, key).timeline()) {
                if (item.date() == null || !month.equals(java.time.YearMonth.from(item.date()))) continue;
                PeopleMonthly.Kind kind = switch (item.kind()) {
                    case "LENT" -> officeBills.contains(item.splitBillId()) ? null : PeopleMonthly.Kind.YOU_LENT;
                    case "BORROWED" -> PeopleMonthly.Kind.YOU_BORROWED;
                    case "PAID_BACK", "SHARE" -> PeopleMonthly.Kind.CAME_BACK;
                    case "REPAID" -> PeopleMonthly.Kind.YOU_PAID_BACK;
                    case "CASH_SETTLED" -> {
                        LoanEntry e = item.entryId() == null ? null : entryById.get(item.entryId());
                        yield e != null && e.isCashFromUser() ? PeopleMonthly.Kind.YOU_PAID_BACK : PeopleMonthly.Kind.CAME_BACK;
                    }
                    default -> null; // LET_GO: nothing changed hands
                };
                if (kind != null && item.amount() != null && item.amount().signum() > 0) sums.merge(kind, item.amount(), BigDecimal::add);
            }
            String name = labels.getOrDefault(key, "Unknown");
            sums.forEach((kind, amount) -> lastMonth.add(new PeopleMonthly.MonthRow(key, name, kind, amount)));
        }
        lastMonth.sort(Comparator.comparing(PeopleMonthly.MonthRow::amount).reversed()
                .thenComparing(PeopleMonthly.MonthRow::name));

        List<PeopleMonthly.OpenRow> owedToYou = new ArrayList<>();
        List<PeopleMonthly.OpenRow> youOwe = new ArrayList<>();
        for (PeopleLedger.Balance b : ledger.balances().values()) {
            if (b.owedToUser().signum() == 0 || family.contains(b.personKey())) continue;
            LocalDate passedDue = null;
            for (PeopleLedger.OpenItem o : ledger.openItems(b.personKey())) {
                if (o.dueDate() != null && o.dueDate().isBefore(today) && (passedDue == null || o.dueDate().isBefore(passedDue))) {
                    passedDue = o.dueDate();
                }
            }
            PeopleMonthly.OpenRow row = new PeopleMonthly.OpenRow(b.personKey(), labels.getOrDefault(b.personKey(), "Unknown"),
                    b.owedToUser().abs(), passedDue, b.since());
            (b.owedToUser().signum() > 0 ? owedToYou : youOwe).add(row);
        }
        Comparator<PeopleMonthly.OpenRow> largest = Comparator.comparing(PeopleMonthly.OpenRow::amount).reversed()
                .thenComparing(PeopleMonthly.OpenRow::name);
        owedToYou.sort(largest);
        youOwe.sort(largest);

        List<PeopleMonthly.WaitingRow> waiting = ledger.waitingReimbursements().stream()
                .map(w -> new PeopleMonthly.WaitingRow(labels.getOrDefault(w.employerKey(), "Unknown"), w.billDate(), w.left()))
                .toList();
        return new PeopleMonthly(month, lastMonth, owedToYou, sum(owedToYou.stream().map(PeopleMonthly.OpenRow::amount)),
                youOwe, sum(youOwe.stream().map(PeopleMonthly.OpenRow::amount)), waiting,
                sum(waiting.stream().map(PeopleMonthly.WaitingRow::left)));
    }

    private static BigDecimal sum(java.util.stream.Stream<BigDecimal> amounts) {
        return amounts.reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    /** People Part 17 PR 2: a reimbursement still waiting this many days after its bill gets a reminder. */
    static final int REIMBURSEMENT_REMIND_DAYS = 30;

    /** The first 32 hex characters of SHA-256: an outbox key that never holds the person key it is about. */
    private static String shortHash(String value) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest).substring(0, 32);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is always available", e);
        }
    }

    /** What the latest upload brought about money with people (Part 15), or null. */
    @Transactional(readOnly = true)
    public UploadNews.UploadNewsDto uploadNews(UUID userId) {
        // The newest import, with any other live import of the same file (a file with several sections
        // makes one per section). A deleted newest one leaves no card: the one before it was replaced
        // when it came. Metadata only: file_content is never read.
        List<Map<String, Object>> imports = jdbc.query(
                "SELECT id, account_id, content_hash, imported_at, statement_period_start, statement_period_end,"
                        + " deleted_at IS NOT NULL AS deleted FROM statement_imports"
                        + " WHERE user_id = ? AND superseded_by IS NULL ORDER BY imported_at DESC, id LIMIT 50",
                (rs, n) -> {
                    Map<String, Object> row = new HashMap<>();
                    row.put("id", rs.getObject("id", UUID.class));
                    row.put("account_id", rs.getObject("account_id", UUID.class));
                    row.put("content_hash", rs.getString("content_hash"));
                    java.time.OffsetDateTime at = rs.getObject("imported_at", java.time.OffsetDateTime.class);
                    row.put("imported_at", at == null ? null : at.toInstant());
                    row.put("statement_period_start", rs.getObject("statement_period_start", LocalDate.class));
                    row.put("statement_period_end", rs.getObject("statement_period_end", LocalDate.class));
                    row.put("deleted", rs.getBoolean("deleted"));
                    return row;
                }, userId);
        if (imports.isEmpty() || Boolean.TRUE.equals(imports.get(0).get("deleted"))) return null;
        Map<String, Object> newest = imports.get(0);
        String key = newest.get("id").toString();
        if (acknowledgements.findByUserId(userId).stream()
                .anyMatch(a -> "UPLOAD_NEWS".equals(a.getKind()) && key.equals(a.getItemKey()))) return null;
        Object hash = newest.get("content_hash");
        List<Map<String, Object>> upload = imports.stream()
                .filter(i -> i == newest || !Boolean.TRUE.equals(i.get("deleted")) && hash != null
                        && hash.equals(i.get("content_hash"))).toList();
        Set<UUID> importIds = new HashSet<>();
        Set<UUID> uploadAccounts = new HashSet<>();
        upload.forEach(i -> {
            importIds.add((UUID) i.get("id"));
            uploadAccounts.add((UUID) i.get("account_id"));
        });

        List<com.finora.entity.Account> userAccounts = accounts.findByUserId(userId);
        List<UUID> liveAccounts = userAccounts.stream().map(com.finora.entity.Account::getId).toList();
        if (liveAccounts.isEmpty()) return null;
        // Accounts money from people can land in; a card statement alone shows none of it.
        Set<UUID> receiving = new HashSet<>();
        userAccounts.stream().filter(a -> a.getAccountType() == com.finora.entity.Account.Type.SAVINGS
                || a.getAccountType() == com.finora.entity.Account.Type.WALLET).forEach(a -> receiving.add(a.getId()));
        // Bills a repeated split made or looked at (Part 7c), and each part's own due date (Part 13).
        Set<UUID> repeatedBills = new HashSet<>(jdbc.queryForList("""
                SELECT s.bill_txn_id FROM bill_splits s WHERE s.user_id = ?
                  AND (s.repeat_id IS NOT NULL OR EXISTS (SELECT 1 FROM split_repeat_bills b
                                                         WHERE b.user_id = s.user_id AND b.bill_txn_id = s.bill_txn_id))""",
                UUID.class, userId));
        Map<UUID, LocalDate> partDue = new HashMap<>();
        jdbc.query("SELECT id, due_date FROM split_parts WHERE user_id = ? AND due_date IS NOT NULL",
                rs -> { partDue.put(rs.getObject("id", UUID.class), rs.getObject("due_date", LocalDate.class)); }, userId);
        List<Transaction> rows = transactions.findByUserIdAndAccountIdIn(userId, liveAccounts);
        // The dates the statements cover; a statement without them, its own payments' first and last day.
        LocalDate from = null;
        LocalDate to = null;
        for (Map<String, Object> i : upload) {
            UUID id = (UUID) i.get("id");
            LocalDate start = (LocalDate) i.get("statement_period_start");
            LocalDate end = (LocalDate) i.get("statement_period_end");
            if (start == null || end == null) {
                List<LocalDate> days = rows.stream().filter(t -> id.equals(t.getStatementImportId()))
                        .map(Transaction::getTxnDate).sorted().toList();
                if (days.isEmpty()) continue;
                if (start == null) start = days.get(0);
                if (end == null) end = days.get(days.size() - 1);
            }
            if (from == null || start.isBefore(from)) from = start;
            if (to == null || end.isAfter(to)) to = end;
        }
        Instant uploadedAt = (Instant) newest.get("imported_at");

        Map<UUID, String> categoryNames = new HashMap<>();
        for (Category c : categories.findByUserId(userId)) categoryNames.put(c.getId(), c.getName());
        com.finora.util.PayeeJoins joins = joins(userId);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        Set<String> partPeople = new HashSet<>();
        ledger.openParts().forEach(op -> partPeople.add(op.personKey()));
        List<UUID> questions = suggestions(userId, PeopleSuggestions.ASKED_FOR).items().stream()
                .map(PeopleSuggestions.Suggestion::txnId).filter(java.util.Objects::nonNull).toList();
        return UploadNews.build(new UploadNews.Input(new UploadNews.Upload(key, uploadedAt, importIds, uploadAccounts, from, to),
                ledger, rows, splitRules.findByUserId(userId), categoryNames, personNames.namesFor(userId),
                labels(userId, partPeople), familyKeys(userId), questions, repeatedBills, partDue, receiving));
    }

    /** Coming up's office reimbursements (Part 12): each still waiting, with who pays and the bill's label. */
    private List<PeopleSuggestions.WaitingReimbursement> waitingReimbursements(UUID userId, PeopleLedger ledger,
                                                                               List<Transaction> rows, Map<UUID, String> categoryNames) {
        List<PeopleLedger.Waiting> waiting = ledger.waitingReimbursements();
        if (waiting.isEmpty()) return List.of();
        Map<UUID, Transaction> byId = new HashMap<>();
        rows.forEach(t -> byId.put(t.getId(), t));
        Set<String> employers = new HashSet<>();
        waiting.forEach(w -> employers.add(w.employerKey()));
        Map<String, String> labels = labels(userId, employers);
        List<PeopleSuggestions.WaitingReimbursement> out = new ArrayList<>();
        for (PeopleLedger.Waiting w : waiting) {
            Transaction bill = byId.get(w.billId());
            if (bill == null) continue;
            String billLabel = categoryNames.get(bill.getCategoryId());
            if (billLabel == null) billLabel = bill.getMerchant() != null ? bill.getMerchant() : PersonNames.bankLabel(bill);
            out.add(new PeopleSuggestions.WaitingReimbursement(w.partId(), w.billId(), labels.getOrDefault(w.employerKey(), "Your office"),
                    billLabel, w.left(), w.billDate()));
        }
        return out;
    }

    /** At most this many in "Who pays you back?". */
    static final int MAX_PAYERS = 20;

    /**
     * "Who pays you back?" for an office reimbursement (Part 12): everyone who has sent the user money, a
     * company too, one per joined person. Whoever sent money filed as Salary first, then those who sent most
     * often, then the most recent.
     */
    @Transactional(readOnly = true)
    public List<PeopleDtos.PayerDto> payers(UUID userId) {
        com.finora.util.PayeeJoins joins = joins(userId);
        PersonKeys keys = personKeys(userId, joins);
        Set<UUID> salary = new HashSet<>();
        for (Category c : categories.findByUserId(userId)) {
            if (c.getName() != null && c.getName().trim().equalsIgnoreCase("Salary")) salary.add(c.getId());
        }
        Map<String, Integer> count = new HashMap<>();
        Map<String, LocalDate> latest = new HashMap<>();
        Set<String> paidSalary = new HashSet<>();
        for (Transaction t : transactions.findByUserIdAndAccountIdIn(userId, liveAccounts(userId))) {
            if (!PeopleLedger.isCredit(t) || !keys.hasPerson(t) || t.getTxnDate() == null || t.getIsDuplicateOf() != null) continue;
            String who = keys.personOf(t);
            count.merge(who, 1, Integer::sum);
            latest.merge(who, t.getTxnDate(), (a, b) -> a.isAfter(b) ? a : b);
            if (t.getCategoryId() != null && salary.contains(t.getCategoryId())) paidSalary.add(who);
        }
        Map<String, String> labels = labels(userId, count.keySet());
        return count.keySet().stream()
                .filter(labels::containsKey)
                .sorted(Comparator.comparing((String k) -> !paidSalary.contains(k))
                        .thenComparing(count::get, Comparator.reverseOrder())
                        .thenComparing(latest::get, Comparator.reverseOrder())
                        .thenComparing(Comparator.naturalOrder()))
                .limit(MAX_PAYERS)
                .map(k -> new PeopleDtos.PayerDto(k, labels.get(k), latest.get(k)))
                .toList();
    }

    /** People typed in by name only as an employer on an office reimbursement (Part 12): not people the
     *  user splits with, so the Split screen never offers them. */
    private Set<String> employersOnly(UUID userId, com.finora.util.PayeeJoins joins) {
        List<String> asEmployer = jdbc.queryForList("""
                SELECT p.person_key FROM split_parts p JOIN bill_splits s ON s.id = p.split_id
                WHERE s.user_id = ? AND s.reimburse
                UNION SELECT rp.person_key FROM split_repeat_parts rp JOIN split_repeats r ON r.id = rp.repeat_id
                WHERE r.user_id = ? AND r.reimburse""", String.class, userId, userId);
        if (asEmployer.isEmpty()) return Set.of();
        List<String> otherwise = jdbc.queryForList("""
                SELECT p.person_key FROM split_parts p JOIN bill_splits s ON s.id = p.split_id
                WHERE s.user_id = ? AND NOT s.reimburse
                UNION SELECT rp.person_key FROM split_repeat_parts rp JOIN split_repeats r ON r.id = rp.repeat_id
                WHERE r.user_id = ? AND NOT r.reimburse
                UNION SELECT person_key FROM payment_people WHERE user_id = ?
                UNION SELECT person_key FROM loan_entries WHERE user_id = ?""", String.class, userId, userId, userId, userId);
        Set<String> used = new HashSet<>();
        otherwise.forEach(k -> used.add(joins.mainOf(k)));
        Set<String> out = new HashSet<>();
        for (String k : asEmployer) {
            String main = joins.mainOf(k);
            if (PersonKeys.isTyped(main) && !used.contains(main)) out.add(main);
        }
        return out;
    }

    /** Part 7c; setter-injected and lazy (it saves splits through BillSplitService, which needs this service). */
    private SplitRepeatService repeats;

    @org.springframework.beans.factory.annotation.Autowired
    void setRepeats(@org.springframework.context.annotation.Lazy SplitRepeatService repeats) {
        this.repeats = repeats;
    }

    // ---- shares ----

    @Transactional
    public PeopleDtos.ShareDto link(UUID userId, PeopleDtos.LinkShareRequest req) {
        oneWriteAtATime(userId);
        Transaction credit = owned(userId, req.creditId());
        Transaction bill = owned(userId, req.billId());
        refuseUnlessCreditAndBill(credit, bill);
        // One answer per payment: a bill already marked lent or repaid is not a shared bill, and a
        // credit's earlier "paid back" or "borrowed" gives way to the share.
        if (!loanEntries.findByUserIdAndTxnId(userId, bill.getId()).isEmpty()) {
            throw new ApiException(ErrorCode.PEOPLE_ALREADY_LENT);
        }
        // A whole-credit answer gives way to the share; a leftover answer (part of the credit,
        // beside its shares) stays, and what it covers is not free for this link.
        List<LoanEntry> creditAnswers = loanEntries.findByUserIdAndTxnId(userId, credit.getId());
        loanEntries.deleteAll(creditAnswers.stream().filter(e -> !isLeftover(e, credit)).toList());
        BigDecimal answeredLeftover = creditAnswers.stream().filter(e -> isLeftover(e, credit))
                .map(LoanEntry::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        loanEntries.flush();
        PeopleLedger ledger = ledgers.forUser(userId);
        // This pair's own earlier link (a second tap, or a changed amount) is replaced, not added to.
        BigDecimal ownEarlier = ledger.sharesOf(bill.getId()).stream()
                .filter(s -> s.creditId().equals(credit.getId()) && !s.fromRule())
                .map(PeopleLedger.Share::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal creditLeft = credit.getAmount().subtract(ledger.usedFromCredit(credit.getId())).add(ownEarlier)
                .subtract(answeredLeftover);
        BigDecimal billLeft = bill.getAmount().subtract(ledger.sharedByBillId().getOrDefault(bill.getId(), BigDecimal.ZERO))
                .add(ownEarlier);
        BigDecimal cap = creditLeft.min(billLeft);
        BigDecimal amount = req.amount() == null ? cap : req.amount().min(cap);
        if (amount.signum() <= 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_LEFT);
        // One statement, so a double tap cannot race into the (credit, bill) unique key.
        shareLinks.upsert(userId, credit.getId(), bill.getId(), amount);
        return new PeopleDtos.ShareDto(credit.getId(), bill.getId(), PersonNames.label(credit, personNames.namesFor(userId)),
                credit.getTxnDate(), amount, false);
    }

    /**
     * People spec Part 11: several credits to one bill, in the order given, each as much as fits after
     * the ones before it. All or none: one refusal (nothing left, not plain, not the user's) rolls
     * every link of the call back, and any paid-back answer a link replaced with it.
     */
    @Transactional
    public List<PeopleDtos.ShareDto> linkAll(UUID userId, PeopleDtos.LinkSharesRequest req) {
        oneWriteAtATime(userId);
        List<PeopleDtos.ShareDto> linked = new ArrayList<>();
        // A credit given twice is linked once: a second link of the same pair would only replace the first.
        for (UUID creditId : new LinkedHashSet<>(req.creditIds())) {
            linked.add(link(userId, new PeopleDtos.LinkShareRequest(creditId, req.billId(), null)));
        }
        return linked;
    }

    @Transactional
    public void unlink(UUID userId, UUID creditId, UUID billId) {
        oneWriteAtATime(userId);
        shareLinks.deleteAll(shareLinks.findByUserIdAndCreditTxnId(userId, creditId).stream()
                .filter(l -> l.getBillTxnId().equals(billId)).toList());
        shareLinks.flush();
        // With no share left on the credit, a leftover answer has nothing left over from: it would
        // read the whole credit as paid back while only part of it was answered.
        transactions.findById(creditId).filter(c -> userId.equals(c.getUserId())).ifPresent(credit -> {
            if (ledgers.forUser(userId).usedFromCredit(creditId).signum() == 0) {
                loanEntries.deleteAll(loanEntries.findByUserIdAndTxnId(userId, creditId).stream()
                        .filter(e -> isLeftover(e, credit)).toList());
            }
        });
    }

    /** A transfer, refund or reversal on either side says so; a credit and a bill the wrong way round
     *  is a request no screen sends. */
    private static void refuseUnlessCreditAndBill(Transaction credit, Transaction bill) {
        if (!PeopleLedger.isPlain(credit) || !PeopleLedger.isPlain(bill)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
        if (!PeopleLedger.isCredit(credit) || !PeopleLedger.isBill(bill)) throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
    }

    /** An answer on part of a credit: the leftover beside its shares. */
    private static boolean isLeftover(LoanEntry e, Transaction credit) {
        return (e.getDirection() == LoanEntry.Direction.PAID_BACK || e.getDirection() == LoanEntry.Direction.BORROWED)
                && e.getAmount().compareTo(credit.getAmount()) < 0;
    }

    @Transactional(readOnly = true)
    public List<PeopleDtos.ShareDto> billShares(UUID userId, UUID billId) {
        owned(userId, billId);
        List<PeopleLedger.Share> shares = ledgers.forUser(userId).sharesOf(billId);
        Map<UUID, Transaction> credits = byId(shares.stream().map(PeopleLedger.Share::creditId).toList());
        Map<String, String> names = personNames.namesFor(userId);
        // A credit the user said was someone's (Part 5) is named as that person.
        PersonKeys keys = personKeys(userId);
        Set<String> chosenPeople = new HashSet<>();
        credits.values().forEach(c -> { if (keys.chosen(c)) chosenPeople.add(keys.personOf(c)); });
        Map<String, String> chosenLabels = chosenPeople.isEmpty() ? Map.of() : labels(userId, chosenPeople);
        return shares.stream().map(s -> {
            Transaction c = credits.get(s.creditId());
            String label = c != null && keys.chosen(c) && chosenLabels.containsKey(keys.personOf(c))
                    ? chosenLabels.get(keys.personOf(c)) : PersonNames.label(c, names);
            return new PeopleDtos.ShareDto(s.creditId(), billId, label,
                    c == null ? null : c.getTxnDate(), s.amount(), s.fromRule());
        }).toList();
    }

    // ---- loans ----

    @Transactional
    public PeopleDtos.EntryDto addEntry(UUID userId, PeopleDtos.EntryRequest req) {
        oneWriteAtATime(userId);
        Transaction t = owned(userId, req.txnId());
        if (req.lentTxnId() == null) {
            // An Insights question was asked while this payment had no answer; one given since is the
            // user's, and the question's answer must not quietly replace it.
            if (Boolean.TRUE.equals(req.fromQuestion()) && answeredOtherwise(userId, t, req.direction())) {
                throw new ApiException(ErrorCode.PEOPLE_ALREADY_ANSWERED);
            }
            return entryDto(answer(userId, t, req.direction(), req.amount()));
        }
        // "Yes, paid back" (spec Part 6): the earlier payment out becomes the loan this pays back. Both
        // answers are saved in this one transaction, so a refusal of either leaves neither.
        if (req.direction() != LoanEntry.Direction.PAID_BACK || req.lentTxnId().equals(req.txnId())) {
            throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
        }
        Transaction lent = owned(userId, req.lentTxnId());
        if (!PeopleLedger.isPlain(lent)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
        if (!PeopleLedger.isBill(lent)) throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
        PersonKeys keys = personKeys(userId);
        if (!keys.hasPerson(lent) || !keys.hasPerson(t) || !keys.personOf(lent).equals(keys.personOf(t))) {
            throw new ApiException(ErrorCode.PEOPLE_NOT_THE_SAME_PERSON);
        }
        // Asked about while neither had an answer; one was answered another way since (another tab, the
        // person page): that answer is the user's, and this one request must not quietly replace it. The
        // same answers again (a retry after a timeout) are fine.
        if (answeredOtherwise(userId, lent, LoanEntry.Direction.LENT)
                || answeredOtherwise(userId, t, LoanEntry.Direction.PAID_BACK)) {
            throw new ApiException(ErrorCode.PEOPLE_ALREADY_ANSWERED);
        }
        LoanEntry lentEntry = answer(userId, lent, LoanEntry.Direction.LENT, null);
        LoanEntry paidBack = answer(userId, t, LoanEntry.Direction.PAID_BACK, req.amount());
        return new PeopleDtos.EntryDto(paidBack.getId(), paidBack.getPersonKey(), paidBack.getTxnId(),
                paidBack.getDirection(), paidBack.getAmount(), lentEntry.getId());
    }

    private boolean answeredOtherwise(UUID userId, Transaction t, LoanEntry.Direction expected) {
        return loanEntries.findByUserIdAndTxnId(userId, t.getId()).stream().anyMatch(e -> e.getDirection() != expected);
    }

    /** One answer on one payment, replacing any earlier answer on it; refused where it doesn't fit. */
    private LoanEntry answer(UUID userId, Transaction t, LoanEntry.Direction direction, BigDecimal requestedAmount) {
        // A transfer, refund or reversal is no loan and no repayment (and isBill below would read a
        // paired expense as money in).
        if (!PeopleLedger.isPlain(t)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
        boolean out = PeopleLedger.isBill(t);
        boolean fits = switch (direction) {
            case LENT, REPAID -> out;
            case PAID_BACK, BORROWED -> !out;
            case CASH_SETTLED, LET_GO -> false;
        };
        if (!fits) throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
        // The person the user chose for an unclear payment (Part 5), else the payment's own payee.
        String person = personKeys(userId).keyOf(t);
        if (!PersonKeys.isOnePerson(person)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        // One answer per payment. A bill other people paid shares of is not a loan; a credit's
        // share links give way to the new answer; any earlier answer on this payment is replaced.
        if (out && !shareLinks.findByUserIdAndBillTxnId(userId, t.getId()).isEmpty()) {
            throw new ApiException(ErrorCode.PEOPLE_BILL_ALREADY_SHARED);
        }
        // A split bill (Part 7) already says who owes what of it.
        if (out && splitOf(userId, t.getId()).isPresent()) {
            throw new ApiException(ErrorCode.PEOPLE_BILL_ALREADY_SHARED, "This bill is split. Undo the split first to mark it lent.");
        }
        BigDecimal amount = t.getAmount();
        if (requestedAmount != null) {
            // Only part of the payment: on a credit, the part left over after the bills it is linked
            // to, which keeps its share links.
            BigDecimal shared = out ? BigDecimal.ZERO : ledgers.forUser(userId).usedFromCredit(t.getId());
            // Only the leftover beside a credit's shares can be answered in part: anywhere else the
            // rest of the payment would read as answered too.
            if (shared.signum() == 0) throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
            if (requestedAmount.compareTo(t.getAmount().subtract(shared)) > 0) throw new ApiException(ErrorCode.PEOPLE_MORE_THAN_LEFT);
            amount = requestedAmount;
        } else if (!out && ledgers.forUser(userId).usedFromCredit(t.getId()).signum() > 0) {
            // The whole of money that is someone's share of a bill: answering it used to delete the
            // share, which an undo of the answer could not bring back. Only the leftover can be answered.
            if (ledgers.forUser(userId).splitPaidFromCredit(t.getId()).signum() > 0) {
                throw new ApiException(ErrorCode.PEOPLE_CREDIT_ALREADY_SHARED,
                        "This money paid a part of a split bill. Undo that first, or answer only what's left.");
            }
            throw new ApiException(ErrorCode.PEOPLE_CREDIT_ALREADY_SHARED);
        }
        loanEntries.deleteAll(loanEntries.findByUserIdAndTxnId(userId, t.getId()).stream()
                .filter(e -> e.getDirection() != direction).toList());
        loanEntries.flush();
        // One statement, so a double tap cannot race into the (txn, direction) unique key.
        loanEntries.upsert(userId, person, t.getId(), direction.name(), amount);
        LoanEntry entry = loanEntries.findByUserIdAndTxnId(userId, t.getId()).stream()
                .filter(e -> e.getDirection() == direction).findFirst().orElseThrow();
        return entry;
    }

    /** The furthest a due date may be (Part 13). */
    static final int DUE_MAX_YEARS = 10;

    /** Refuses a due date before the loan's day or more than {@link #DUE_MAX_YEARS} years after today. */
    static void checkDueDate(LocalDate due, LocalDate loanDay, LocalDate today) {
        checkDueDate(due, loanDay, today, false);
    }

    /** {@code bill}: a split bill's part, which is dated by the bill, and the refusal says so. */
    static void checkDueDate(LocalDate due, LocalDate loanDay, LocalDate today, boolean bill) {
        if (due == null) return;
        if (loanDay != null && due.isBefore(loanDay)) {
            throw bill ? new ApiException(ErrorCode.PEOPLE_DUE_BEFORE_LOAN, "A due date can't be before the bill.")
                    : new ApiException(ErrorCode.PEOPLE_DUE_BEFORE_LOAN);
        }
        if (due.isAfter(today.plusYears(DUE_MAX_YEARS))) throw new ApiException(ErrorCode.PEOPLE_DUE_TOO_FAR);
    }

    /** Part 13: sets or (null) clears when a Lent or Borrowed loan is due. */
    @Transactional
    public PeopleDtos.EntryDto setEntryDueDate(UUID userId, UUID entryId, LocalDate due) {
        oneWriteAtATime(userId);
        LoanEntry e = loanEntries.findById(entryId).filter(x -> x.getUserId().equals(userId))
                .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        if (e.getDirection() != LoanEntry.Direction.LENT && e.getDirection() != LoanEntry.Direction.BORROWED) {
            throw new ApiException(ErrorCode.PEOPLE_DUE_NOT_A_LOAN);
        }
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        Transaction t = e.getTxnId() == null ? null : transactions.findById(e.getTxnId()).orElse(null);
        checkDueDate(due, PeopleLedger.entryDay(e, t, zone), LocalDate.now(zone));
        if (!java.util.Objects.equals(due, e.getDueDate())) {
            e.setDueDate(due);
            loanEntries.save(e);
            audit.record(userId, due == null ? "LOAN_DUE_DATE_CLEARED" : "LOAN_DUE_DATE_SET", "Transaction", e.getTxnId(),
                    due == null ? Map.of() : Map.<String, Object>of("dueDate", due.toString()));
        }
        return entryDto(e);
    }

    @Transactional
    public void deleteEntry(UUID userId, UUID entryId) {
        oneWriteAtATime(userId);
        loanEntries.findById(entryId).filter(e -> e.getUserId().equals(userId)).ifPresent(e -> {
            // The let-go this undoes: the lent payment's own, when the loan itself goes, or this entry.
            List<LoanEntry> letGos = List.of();
            if (e.getDirection() == LoanEntry.Direction.LENT && e.getTxnId() != null) {
                letGos = loanEntries.findByUserIdAndTxnId(userId, e.getTxnId()).stream()
                        .filter(x -> x.getDirection() == LoanEntry.Direction.LET_GO).toList();
                loanEntries.deleteAll(letGos);
            } else if (e.getDirection() == LoanEntry.Direction.LET_GO && e.getTxnId() != null) {
                letGos = List.of(e);
            }
            loanEntries.delete(e);
            // The payment goes back to the category it had before the let-go filed it as a gift, unless
            // the user has chosen another since. A let-go from before V292 kept nothing to go back to.
            for (LoanEntry g : letGos) {
                Transaction.CategoryChoice before = g.categoryBeforeLetGo();
                // The rule that filed it may have been deleted since: decision_rule_id references
                // category_rules, so putting a deleted rule's id back failed the whole undo (measured).
                // Without it, as Postgres leaves any row whose rule is deleted (ON DELETE SET NULL).
                if (before != null && before.decisionRuleId() != null && !categoryRules.existsById(before.decisionRuleId())) {
                    before = before.withoutRule();
                }
                transactionService.restoreCategoryChoice(userId, g.getTxnId(), before, g.getLetGoCategoryId());
            }
        });
    }

    /** Some or all of the open balance paid in cash, by whichever side owes it: the oldest debts close
     *  first, as for money back through the bank, and the rest stays open. */
    @Transactional
    public void payCash(UUID userId, PeopleDtos.CashRequest req) {
        oneWriteAtATime(userId);
        com.finora.util.PayeeJoins joins = joins(userId);
        String person = joins.mainOf(req.personKey());
        PeopleLedger.Balance balance = ledgers.forUser(userId, joins).balances().get(person);
        BigDecimal open = balance == null ? BigDecimal.ZERO : balance.owedToUser();
        if (open.compareTo(req.owed()) != 0) throw new ApiException(ErrorCode.PEOPLE_BALANCE_CHANGED);
        if (open.signum() == 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_OWED);
        if (req.amount().compareTo(open.abs()) > 0) throw new ApiException(ErrorCode.PEOPLE_CASH_MORE_THAN_OWED);
        saveCash(userId, person, req.amount(), open.signum() < 0);
    }

    private void saveCash(UUID userId, String person, BigDecimal amount, boolean fromUser) {
        LoanEntry cash = new LoanEntry(userId, person, null, LoanEntry.Direction.CASH_SETTLED, amount);
        cash.setCashFromUser(fromUser);
        loanEntries.save(cash);
    }

    /** CASH: the open balance was paid back outside the bank, by whichever side owed it. LET_GO (only
     *  for what they owe the user): it never will be -- each lent
     *  payment still open is re-filed under Gifts & Donations and counts as spending for what never
     *  came back, newest first (the oldest were repaid first). */
    @Transactional
    public void settle(UUID userId, PeopleDtos.SettleRequest req) {
        oneWriteAtATime(userId);
        com.finora.util.PayeeJoins joins = joins(userId);
        // A joined person is settled as one, on the group's main key (payee joins design, section 8).
        String person = joins.mainOf(req.personKey());
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        PeopleLedger.Balance balance = ledger.balances().get(person);
        if (balance == null || balance.owedToUser().signum() == 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_OWED);
        BigDecimal open = balance.owedToUser();
        if (req.how() == PeopleDtos.SettleHow.CASH) {
            // Either side (spec Part 3): what they owe, or what the user owes them, paid in cash.
            saveCash(userId, person, open.abs(), open.signum() < 0);
            return;
        }
        // "They let it go" for what the user owes is not offered (D2).
        if (open.signum() < 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_OWED);
        List<LoanEntry> entries = entriesOf(userId, person, joins);
        // A let-go on a payment stays with the key that payment's loan is under.
        Map<UUID, String> lentUnder = new HashMap<>();
        for (LoanEntry e : entries) if (e.getDirection() == LoanEntry.Direction.LENT) lentUnder.put(e.getTxnId(), e.getPersonKey());
        Map<UUID, BigDecimal> alreadyGone = new HashMap<>();
        for (LoanEntry e : entries) {
            if (e.getDirection() == LoanEntry.Direction.LET_GO && e.getTxnId() != null) {
                alreadyGone.merge(e.getTxnId(), e.getAmount(), BigDecimal::add);
            }
        }
        Map<UUID, Transaction> rows = byId(entries.stream().filter(e -> e.getDirection() == LoanEntry.Direction.LENT)
                .map(LoanEntry::getTxnId).toList());
        List<Transaction> lent = rows.values().stream()
                .sorted(Comparator.comparing(Transaction::getTxnDate).reversed()).toList();
        // What is still owed on their split parts is no lent payment's: only the rest is let go on those
        // payments, or an older loan already paid back would take a let-go its money back cancels.
        BigDecimal onParts = ledger.partsLeftOf(person).min(open);
        BigDecimal onLoans = open.subtract(onParts);
        for (Transaction debit : lent) {
            if (onLoans.signum() <= 0) break;
            // Already let go (in part, the rest having come back): that payment is closed.
            if (alreadyGone.containsKey(debit.getId())) continue;
            // A lent payment since edited into money in is no loan any more (PeopleLedger.entryAmount).
            if (!PeopleLedger.isBill(debit)) continue;
            BigDecimal stillOut = debit.getAmount();
            BigDecimal gone = stillOut.min(onLoans);
            if (gone.signum() <= 0) continue;
            // What the payment was filed under before it becomes a gift, for an undo to put back.
            Transaction.CategoryChoice before = Transaction.CategoryChoice.of(debit);
            TransactionDto gift = transactionService.updateCategory(userId, debit.getId(), GIFTS_CATEGORY,
                    TransactionDto.CategoryScope.ONLY_THIS);
            // Undone from People, by deleting the entry: the payment page's Undo would leave the loan let go.
            transactionService.forgetCategoryUndo(debit.getId());
            LoanEntry letGo = new LoanEntry(userId, lentUnder.getOrDefault(debit.getId(), person), debit.getId(),
                    LoanEntry.Direction.LET_GO, gone);
            letGo.keepCategoryBeforeLetGo(before, gift.categoryId());
            loanEntries.save(letGo);
            open = open.subtract(gone);
            onLoans = onLoans.subtract(gone);
        }
        if (open.signum() > 0) {
            loanEntries.save(new LoanEntry(userId, person, null, LoanEntry.Direction.LET_GO, open));
        }
    }

    /** Every loan line of a person, under any key joined to them. */
    private List<LoanEntry> entriesOf(UUID userId, String person, com.finora.util.PayeeJoins joins) {
        List<LoanEntry> out = new ArrayList<>();
        for (String k : joins.keysOf(person)) out.addAll(loanEntries.findByUserIdAndPersonKey(userId, k));
        return out;
    }

    // ---- split rules ----

    @Transactional
    public PeopleDtos.SplitRuleDto addSplitRule(UUID userId, PeopleDtos.SplitRuleRequest req) {
        oneWriteAtATime(userId);
        Transaction credit = owned(userId, req.creditId());
        Transaction bill = owned(userId, req.billId());
        refuseUnlessCreditAndBill(credit, bill);
        if (!CounterpartyIdentity.identifiesOnePayee(credit.getCounterpartyKey())) {
            throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        }
        if (bill.getCategoryId() == null) throw new ApiException(ErrorCode.PEOPLE_BILL_HAS_NO_CATEGORY);
        String payee = CounterpartyIdentity.identifiesOnePayee(bill.getCounterpartyKey()) ? bill.getCounterpartyKey() : null;
        String merchant = payee == null && bill.getMerchant() != null && !bill.getMerchant().isBlank() ? bill.getMerchant() : null;
        if (payee == null && merchant == null) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        com.finora.util.PayeeJoins joins = joins(userId);
        SplitRule rule = splitRules.findByUserId(userId).stream()
                .filter(r -> r.isActive() && joins.same(r.getSenderKey(), credit.getCounterpartyKey())
                        && r.getBillCategoryId().equals(bill.getCategoryId())
                        && (java.util.Objects.equals(r.getBillPayeeKey(), payee) || joins.same(r.getBillPayeeKey(), payee))
                        && java.util.Objects.equals(r.getBillMerchant(), merchant))
                .findFirst()
                .orElseGet(() -> splitRules.save(new SplitRule(userId, credit.getCounterpartyKey(), bill.getCategoryId(), payee, merchant)));
        return ruleDto(rule);
    }

    @Transactional
    public void removeSplitRule(UUID userId, UUID ruleId) {
        oneWriteAtATime(userId);
        splitRules.findById(ruleId).filter(r -> r.getUserId().equals(userId) && r.isActive()).ifPresent(r -> {
            r.setRemovedAt(Instant.now());
            splitRules.save(r);
        });
    }

    // ---- people ----

    /** Everyone with an open balance, family included (the app decides what to show). */
    @Transactional(readOnly = true)
    public List<PeopleDtos.PersonDto> people(UUID userId) {
        Map<String, PeopleLedger.Balance> balances = ledgers.forUser(userId).balances();
        if (balances.isEmpty()) return List.of();
        Set<String> family = familyKeys(userId);
        Map<String, PersonRelationship> tags = relationships(userId);
        Map<String, String> labels = labels(userId, balances.keySet());
        return balances.values().stream()
                .sorted(Comparator.comparing(PeopleLedger.Balance::owedToUser).reversed())
                .map(b -> new PeopleDtos.PersonDto(b.personKey(), labels.getOrDefault(b.personKey(), "Unknown"),
                        b.owedToUser(), b.since(), family.contains(b.personKey()), tags.get(b.personKey())))
                .toList();
    }

    @Transactional(readOnly = true)
    public PeopleDtos.PersonRefDto personOf(UUID userId, UUID txnId) {
        Transaction t = owned(userId, txnId);
        PersonKeys keys = personKeys(userId);
        if (!keys.hasPerson(t)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        String key = keys.personOf(t);
        return new PeopleDtos.PersonRefDto(key, labels(userId, Set.of(key)).getOrDefault(key, "Unknown"));
    }

    @Transactional(readOnly = true)
    public PeopleDtos.PersonDetailDto person(UUID userId, String key) {
        com.finora.util.PayeeJoins joins = joins(userId);
        // Any spelling opens the person it was joined to: an old link or an older app keeps working.
        String personKey = joins.mainOf(key);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        PeopleLedger.Balance balance = ledger.balances().get(personKey);
        List<PeopleDtos.TimelineItem> timeline = new ArrayList<>();
        List<LoanEntry> entries = entriesOf(userId, personKey, joins);
        Map<UUID, Transaction> rows = byId(entries.stream().map(LoanEntry::getTxnId).filter(java.util.Objects::nonNull).toList());
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        // Part 13: what is still open, by the entry or part that made it.
        Set<UUID> openIds = new java.util.HashSet<>();
        for (PeopleLedger.OpenItem o : ledger.openItems(personKey)) {
            if (o.entryId() != null) openIds.add(o.entryId());
            if (o.partId() != null) openIds.add(o.partId());
            if (o.otherBillId() != null) openIds.add(o.otherBillId());
        }
        for (LoanEntry e : entries) {
            Transaction t = e.getTxnId() == null ? null : rows.get(e.getTxnId());
            // As the balance reads it: a corrected payment's amount, nothing for one that no longer fits.
            BigDecimal amount = PeopleLedger.entryAmount(e, t, t == null ? BigDecimal.ZERO : ledger.usedFromCredit(t.getId()));
            if (amount == null) continue;
            LocalDate date = PeopleLedger.entryDay(e, t, zone);
            boolean loan = e.getDirection() == LoanEntry.Direction.LENT || e.getDirection() == LoanEntry.Direction.BORROWED;
            boolean open = loan && openIds.contains(e.getId());
            timeline.add(new PeopleDtos.TimelineItem(date, e.getDirection().name(), amount, e.getTxnId(), e.getId(), null,
                    loan ? open : null, open ? e.getDueDate() : null, null));
        }
        Map<UUID, Transaction> credits = byId(ledger.allShares().stream().map(PeopleLedger.Share::creditId).toList());
        PersonKeys keys = personKeys(userId, joins);
        for (PeopleLedger.Share s : ledger.allShares()) {
            Transaction c = credits.get(s.creditId());
            if (c != null && keys.hasPerson(c) && personKey.equals(keys.personOf(c))) {
                timeline.add(new PeopleDtos.TimelineItem(c.getTxnDate(), "SHARE", s.amount(), c.getId(), null));
            }
        }
        timeline.addAll(splitTimeline(userId, personKey, ledger, joins, openIds));
        // Part 16 PR 3: the user's part of each bill this person paid, as money borrowed -- what an older app
        // reads it as. Money that paid it is already here, as the repaid payment or the cash.
        for (PeopleLedger.OtherBillView b : ledgers.otherBillsOf(userId)) {
            if (b.userPart().signum() <= 0 || !personKey.equals(joins.mainOf(b.payerKey()))) continue;
            timeline.add(new PeopleDtos.TimelineItem(b.date(), LoanEntry.Direction.BORROWED.name(), b.userPart(), null, null,
                    null, openIds.contains(b.otherBillId()), null, null, b.otherBillId()));
        }
        timeline.sort(Comparator.comparing(PeopleDtos.TimelineItem::date));
        List<PeopleDtos.SplitRuleDto> rules = splitRules.findByUserId(userId).stream()
                .filter(r -> r.isActive() && joins.same(r.getSenderKey(), personKey)).map(this::ruleDto).toList();
        return new PeopleDtos.PersonDetailDto(personKey, labels(userId, Set.of(personKey)).getOrDefault(personKey, "Unknown"),
                balance == null ? BigDecimal.ZERO : balance.owedToUser(), balance == null ? null : balance.since(),
                familyKeys(userId).contains(personKey), timeline, rules, personNames.namesFor(userId).containsKey(personKey) ? bankLabel(userId, personKey) : null,
                newestPayment(userId, personKey), openItems(userId, ledger, personKey), relationshipOf(userId, personKey));
    }

    /**
     * A person's parts of split bills (Part 7), as the balance reads them: their part as LENT on the bill's
     * day, and what paid it as PAID_BACK -- the words an older app already has. {@code splitBillId} lets a
     * newer one say "their part of a split bill". No {@code entryId}: a part is changed on its bill.
     */
    private List<PeopleDtos.TimelineItem> splitTimeline(UUID userId, String personKey, PeopleLedger ledger,
                                                        com.finora.util.PayeeJoins joins, Set<UUID> openIds) {
        if (billSplits == null) return List.of();
        List<PeopleDtos.TimelineItem> out = new ArrayList<>();
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        for (PeopleLedger.SplitView split : ledgers.splitsOf(userId, zone)) {
            List<PeopleLedger.PartView> mine = split.parts().stream().filter(p -> personKey.equals(joins.mainOf(p.personKey()))).toList();
            if (mine.isEmpty()) continue;
            Map<UUID, Transaction> rows = byId(java.util.stream.Stream.concat(java.util.stream.Stream.of(split.billId()),
                    mine.stream().flatMap(p -> p.payments().stream()).map(PeopleLedger.PayView::creditId).filter(java.util.Objects::nonNull)).toList());
            Transaction bill = rows.get(split.billId());
            for (PeopleLedger.PartView p : mine) {
                PeopleLedger.PartStatus status = ledger.partStatus().get(p.partId());
                if (status == null || bill == null || status.counted().signum() <= 0) continue;
                boolean open = openIds.contains(p.partId());
                out.add(new PeopleDtos.TimelineItem(bill.getTxnDate(), "LENT", status.counted(), bill.getId(), null, bill.getId(),
                        open, open ? p.dueDate() : null, p.partId()));
                BigDecimal room = status.paid();
                for (PeopleLedger.PayView pay : p.payments()) {
                    if (room.signum() <= 0) break;
                    Transaction credit = pay.creditId() == null ? null : rows.get(pay.creditId());
                    LocalDate day = credit != null ? credit.getTxnDate() : pay.cashDay();
                    if (day == null) continue;
                    BigDecimal amount = pay.amount().min(room);
                    room = room.subtract(amount);
                    out.add(new PeopleDtos.TimelineItem(day, "PAID_BACK", amount, pay.creditId(), null, bill.getId()));
                }
            }
        }
        return out;
    }

    /** The longest note a summary line carries: past it, the note is cut and ends in an ellipsis. */
    static final int SUMMARY_NOTE_MAX = 40;

    private List<PeopleDtos.OpenItemDto> openItems(UUID userId, PeopleLedger ledger, String personKey) {
        List<PeopleLedger.OpenItem> open = ledger.openItems(personKey);
        Map<UUID, Transaction> rows = byId(open.stream().map(PeopleLedger.OpenItem::txnId).filter(java.util.Objects::nonNull).toList());
        // A bill a friend paid has no payment to take a note from: its own "what for" names it (Part 16, PR 3).
        Map<UUID, String> friendNotes = new HashMap<>();
        if (open.stream().anyMatch(i -> i.otherBillId() != null)) {
            ledgers.otherBillsOf(userId).forEach(b -> friendNotes.put(b.otherBillId(), b.note()));
        }
        return open.stream().map(i -> {
            Transaction t = i.txnId() == null ? null : rows.get(i.txnId());
            String note = i.otherBillId() != null ? friendNotes.get(i.otherBillId()) : t == null ? null : t.getNotes();
            return new PeopleDtos.OpenItemDto(i.date(), i.left(), i.original(), i.kind(), summaryNote(note), i.dueDate(),
                    i.txnId(), i.otherBillId());
        }).toList();
    }

    /** A note as a summary line says it: its first line, spaces collapsed, at most {@link #SUMMARY_NOTE_MAX}
     *  characters; null when there is nothing to say. */
    static String summaryNote(String notes) {
        if (notes == null) return null;
        String line = notes.strip().split("\\R", 2)[0].replaceAll("\\s+", " ").strip();
        if (line.isEmpty()) return null;
        return line.length() <= SUMMARY_NOTE_MAX ? line : line.substring(0, SUMMARY_NOTE_MAX - 1).stripTrailing() + "…";
    }

    /** A payment's row: whether its person can be tracked, who, and the loan answer already on it. A
     *  let-go sits beside the loan it closes and is not the answer. */
    @Transactional(readOnly = true)
    public PeopleDtos.PaymentPeopleDto paymentPeople(UUID userId, UUID txnId) {
        Transaction t = owned(userId, txnId);
        com.finora.util.PayeeJoins joins = joins(userId);
        PersonKeys keys = personKeys(userId, joins);
        boolean plain = PeopleLedger.isPlain(t);
        boolean trackable = plain && keys.hasPerson(t);
        // Part 5: an unclear payment can be said to be one person's; a clear one never needs it, unless
        // it was chosen while unclear (a later key rule made it clear): that choice can still be undone.
        boolean canChoose = plain && (!CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey()) || keys.chosen(t));
        String key = keys.personOf(t);
        PeopleDtos.PersonRefDto person = trackable
                ? new PeopleDtos.PersonRefDto(key, labels(userId, Set.of(key)).getOrDefault(key, "Unknown"))
                : null;
        // As the balance reads it (PeopleLedger.entryAmount): a corrected payment's amount, and no answer
        // at all once the payment no longer fits it (a lent payment edited into money in).
        LoanEntry entry = loanEntries.findByUserIdAndTxnId(userId, t.getId()).stream()
                .filter(e -> ANSWERS.contains(e.getDirection())).findFirst().orElse(null);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        BigDecimal shared = PeopleLedger.isCredit(t) ? ledger.usedFromCredit(t.getId()) : BigDecimal.ZERO;
        PeopleLedger.Balance balance = trackable ? ledger.balances().get(key) : null;
        BigDecimal amount = entry == null ? null : PeopleLedger.entryAmount(entry, t, shared);
        PeopleDtos.EntryDto answer = amount == null ? null
                : new PeopleDtos.EntryDto(entry.getId(), entry.getPersonKey(), entry.getTxnId(), entry.getDirection(), amount, null,
                        entry.getDueDate());
        // Part 7: a plain bill with no loan answer can be split; a split one says how much of it others owe.
        boolean canSplit = PeopleLedger.isBill(t) && loanEntries.findByUserIdAndTxnId(userId, t.getId()).isEmpty();
        BigDecimal splitTotal = splitOf(userId, t.getId()).map(sp -> splitParts.findBySplitIdOrderByPositionAsc(sp.getId()).stream()
                .map(p -> ledger.partStatus().get(p.getId())).filter(java.util.Objects::nonNull)
                .map(PeopleLedger.PartStatus::counted).reduce(BigDecimal.ZERO, BigDecimal::add)).orElse(null);
        Boolean answerOpen = answer == null || (answer.direction() != LoanEntry.Direction.LENT
                && answer.direction() != LoanEntry.Direction.BORROWED) ? null
                : ledger.openItems(joins.mainOf(entry.getPersonKey())).stream().anyMatch(o -> entry.getId().equals(o.entryId()));
        return new PeopleDtos.PaymentPeopleDto(trackable, person, answer, shared,
                balance == null ? BigDecimal.ZERO : balance.owedToUser(), canChoose, keys.chosen(t), canSplit, splitTotal,
                answerOpen);
    }

    // ---- whose payment is this (Part 5) ----

    /** At most this many people in the "Whose payment is this?" list. */
    static final int MAX_WHOSE_CANDIDATES = 50;

    /**
     * The people an unclear payment can be said to be: everyone the user has as a person (a payee Fynora
     * or the user reads as a person, anyone named, tagged or with money open), one per joined person,
     * plus people typed in by name; newest payment first, typed-in people with none last. {@code q}
     * narrows by name, ignoring case, and anyone named exactly {@code q} comes first.
     */
    @Transactional(readOnly = true)
    public List<PeopleDtos.WhoseCandidate> whoseCandidates(UUID userId, UUID txnId, String q) {
        Transaction payment = owned(userId, txnId);
        if (!PeopleLedger.isPlain(payment) || CounterpartyIdentity.identifiesOnePayee(payment.getCounterpartyKey())) return List.of();
        return candidates(userId, q);
    }

    /** The people a bill can be split with (Part 7): the same list as "Whose payment is this?". */
    @Transactional(readOnly = true)
    public List<PeopleDtos.WhoseCandidate> splitCandidates(UUID userId, String q) {
        return candidates(userId, q);
    }

    /**
     * Everyone the apps treat as a person, by main key, with the date of their latest payment (null for
     * someone typed in with none of their own). One collection for the pickers and the People list, so the
     * two never disagree about who is a person.
     */
    private Map<String, LocalDate> everyonePeople(UUID userId, com.finora.util.PayeeJoins joins, PeopleLedger ledger) {
        PersonKeys keys = personKeys(userId, joins);
        Set<String> people = new HashSet<>();
        for (PersonSetting ps : personSettings.findByUserId(userId)) {
            if (PersonKeys.isOnePerson(ps.getPersonKey())) people.add(joins.mainOf(ps.getPersonKey()));
        }
        people.addAll(ledger.balances().keySet());
        Set<UUID> live = accounts.findByUserId(userId).stream()
                .map(com.finora.entity.Account::getId).collect(java.util.stream.Collectors.toSet());
        Map<String, LocalDate> latest = new HashMap<>();
        for (Transaction t : transactions.findByUserIdAndAccountIdIn(userId, live)) {
            if (!keys.hasPerson(t) || t.getTxnDate() == null) continue;
            String person = keys.personOf(t);
            boolean isPerson = keys.chosen(t) || t.getCounterpartyType() == com.finora.util.CounterpartyType.PERSON
                    || joins.joinedType(t.getCounterpartyKey()).orElse(null) == com.finora.util.CounterpartyType.PERSON;
            if (isPerson) people.add(person);
            latest.merge(person, t.getTxnDate(), (a, b) -> a.isAfter(b) ? a : b);
        }
        people.removeIf(k -> !PersonKeys.isOnePerson(k));
        people.removeAll(employersOnly(userId, joins));
        Map<String, LocalDate> out = new HashMap<>();
        for (String person : people) out.put(person, latest.get(person));
        return out;
    }

    private List<PeopleDtos.WhoseCandidate> candidates(UUID userId, String q) {
        com.finora.util.PayeeJoins joins = joins(userId);
        Map<String, LocalDate> latest = everyonePeople(userId, joins, ledgers.forUser(userId, joins));
        Set<String> people = latest.keySet();
        Map<String, String> labels = labels(userId, people);
        String needle = q == null || q.isBlank() ? null : q.strip().toLowerCase(java.util.Locale.ROOT);
        List<PeopleDtos.WhoseCandidate> out = new ArrayList<>();
        for (String person : people) {
            String label = labels.get(person);
            if (label == null) continue;
            if (needle != null && !label.toLowerCase(java.util.Locale.ROOT).contains(needle)) continue;
            out.add(new PeopleDtos.WhoseCandidate(person, label, latest.get(person), PersonKeys.isTyped(person)));
        }
        // A name typed in full comes first, so the cap never hides the person it names: the apps check a
        // name typed under "Someone new" against this list ("You already have …").
        out.sort(Comparator.comparing((PeopleDtos.WhoseCandidate w) -> !w.label().toLowerCase(java.util.Locale.ROOT).equals(needle))
                .thenComparing(PeopleDtos.WhoseCandidate::latest, Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(PeopleDtos.WhoseCandidate::label).thenComparing(PeopleDtos.WhoseCandidate::personKey));
        return out.size() > MAX_WHOSE_CANDIDATES ? out.subList(0, MAX_WHOSE_CANDIDATES) : out;
    }

    /**
     * The People list: everyone {@link #candidates} could offer, with no name filter and no cap, plus the
     * tag, the family flag and the open balance. Newest payment first; someone with no payment last.
     */
    @Transactional(readOnly = true)
    public List<PeopleDtos.PeopleListItem> everyone(UUID userId) {
        com.finora.util.PayeeJoins joins = joins(userId);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        Map<String, LocalDate> latest = everyonePeople(userId, joins, ledger);
        if (latest.isEmpty()) return List.of();
        Map<String, String> labels = labels(userId, latest.keySet());
        Map<String, PeopleLedger.Balance> balances = ledger.balances();
        Map<String, PersonRelationship> tags = relationships(userId);
        Set<String> family = familyKeys(userId);
        List<PeopleDtos.PeopleListItem> out = new ArrayList<>();
        for (Map.Entry<String, LocalDate> e : latest.entrySet()) {
            String person = e.getKey();
            String label = labels.get(person);
            if (label == null) continue;
            PeopleLedger.Balance b = balances.get(person);
            out.add(new PeopleDtos.PeopleListItem(person, label, e.getValue(), PersonKeys.isTyped(person),
                    tags.get(person), family.contains(person), b == null ? BigDecimal.ZERO : b.owedToUser()));
        }
        out.sort(Comparator.comparing(PeopleDtos.PeopleListItem::latest, Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(PeopleDtos.PeopleListItem::label).thenComparing(PeopleDtos.PeopleListItem::personKey));
        return out;
    }

    /**
     * "Whose payment is this?": the user says an unclear payment was one person's, an existing one or
     * someone new typed in by name. Refused on a clear payment (its payee says who), on a transfer, and
     * while a loan answer saved for the person it was is on it.
     */
    @Transactional
    public PeopleDtos.PaymentPeopleDto choosePerson(UUID userId, UUID txnId, PeopleDtos.ChoosePersonRequest req) {
        oneWriteAtATime(userId);
        Transaction t = owned(userId, txnId);
        java.util.Optional<com.finora.entity.PaymentPerson> existing = paymentPeople.findByUserIdAndTxnId(userId, t.getId());
        // Changing an earlier choice is fine even after a key rule made the payment clear.
        if (existing.isEmpty()) requireChoosable(t);
        else if (!PeopleLedger.isPlain(t)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
        com.finora.util.PayeeJoins joins = joins(userId);
        String personKey;
        if (req.newName() != null) {
            if (req.personKey() != null) throw new ApiException(ErrorCode.VALIDATION_ERROR);
            requireNoAnswer(userId, t, null);
            personKey = newTypedPerson(userId, req.newName());
        } else {
            if (req.personKey() == null || !PersonKeys.isOnePerson(req.personKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
            personKey = joins.mainOf(req.personKey());
            if (!knownPerson(userId, personKey, joins)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
            requireNoAnswer(userId, t, personKey);
        }
        com.finora.entity.PaymentPerson row = existing.orElseGet(() -> new com.finora.entity.PaymentPerson(userId, t.getId(), null));
        row.setPersonKey(personKey);
        paymentPeople.save(row);
        audit.record(userId, "PAYMENT_PERSON_CHOSEN", "Transaction", t.getId(),
                Map.<String, Object>of("typedIn", PersonKeys.isTyped(personKey), "newName", req.newName() != null));
        return paymentPeople(userId, txnId);
    }

    /** Someone new, typed in by name (Part 5): a person with no payment of their own. Returns their key. */
    String newTypedPerson(UUID userId, String newName) {
        String name = PersonNames.trimmed(newName);
        if (name == null || name.length() > 60 || !PersonNames.allowed(name)) throw new ApiException(ErrorCode.PEOPLE_NAME_NOT_ALLOWED);
        String personKey = PersonKeys.TYPED_PREFIX + UUID.randomUUID();
        personSettings.upsertDisplayName(userId, personKey, name);
        return personKey;
    }

    /** "Not their payment": the payment is unclear again. Refused while a loan answer is on it. */
    @Transactional
    public PeopleDtos.PaymentPeopleDto clearPerson(UUID userId, UUID txnId) {
        oneWriteAtATime(userId);
        Transaction t = owned(userId, txnId);
        paymentPeople.findByUserIdAndTxnId(userId, t.getId()).ifPresent(row -> {
            requireNoAnswer(userId, t, null);
            paymentPeople.delete(row);
            audit.record(userId, "PAYMENT_PERSON_CLEARED", "Transaction", t.getId());
        });
        return paymentPeople(userId, txnId);
    }

    private static void requireChoosable(Transaction t) {
        if (!PeopleLedger.isPlain(t)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
        if (CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())) throw new ApiException(ErrorCode.PEOPLE_PAYEE_IS_CLEAR);
    }

    /** A loan answer on the payment was saved under the person it was: changing who would leave it with
     *  them. {@code keeping}: the person being chosen; choosing the same one again changes nothing. */
    private void requireNoAnswer(UUID userId, Transaction t, String keeping) {
        boolean answered = !loanEntries.findByUserIdAndTxnId(userId, t.getId()).isEmpty();
        if (!answered) return;
        if (keeping != null && keeping.equals(personKeys(userId).personOf(t))) return;
        throw new ApiException(ErrorCode.PEOPLE_PERSON_HAS_ANSWER);
    }

    /** One of the user's own people: a typed-in person they made, or a payee on one of their payments. */
    boolean knownPerson(UUID userId, String personKey, com.finora.util.PayeeJoins joins) {
        if (PersonKeys.isTyped(personKey)) {
            return personSettings.findByUserIdAndPersonKey(userId, personKey).map(ps -> ps.getDisplayName() != null).orElse(false);
        }
        return !transactions.findByUserIdAndCounterpartyKeyIn(userId, joins.keysOf(personKey)).isEmpty();
    }

    /** At most this many ids per call: one screenful of a picker's list. */
    static final int MAX_LINKABLE_IDS = 100;

    /** At most this many credits in one batch link: the picker lists at most 50 payments. */
    static final int MAX_SHARES_AT_ONCE = 50;

    /** What decides which credits give spending back; setter-injected so nothing that builds this service
     *  changes. */
    private ReportRows reportRows;
    private com.finora.service.InflowChoiceService inflowChoices;

    @org.springframework.beans.factory.annotation.Autowired
    void setSpendingReaders(ReportRows reportRows, com.finora.service.InflowChoiceService inflowChoices) {
        this.reportRows = reportRows;
        this.inflowChoices = inflowChoices;
    }

    /** What a raw sum of rows must take out to match Reports (see the DTO). */
    @Transactional(readOnly = true)
    public PeopleDtos.SpendingAdjustmentsDto spendingAdjustments(UUID userId) {
        PeopleLedger ledger = ledgers.forUser(userId);
        Set<UUID> notSpending = new HashSet<>(ledger.droppedIds());
        transactions.findByUserIdAndCardBillLinkedTrue(userId).forEach(t -> notSpending.add(t.getId()));

        List<com.finora.entity.Account> live = accounts.findByUserId(userId);
        List<Transaction> credits = live.isEmpty() ? List.of() : transactions.findByUserIdAndTxnTypeAndAccountIdIn(
                userId, Transaction.Type.INCOME, live.stream().map(com.finora.entity.Account::getId).toList());
        Map<UUID, BigDecimal> refunded = new HashMap<>();
        for (Transaction t : credits) {
            if (RefundLinks.isLinked(t)) refunded.merge(t.getRefundOfTransactionId(), t.getAmount(), BigDecimal::add);
        }
        FlowTotals.Context flow = inflowChoices.contextFor(userId, live, categories.findByUserId(userId));
        Set<UUID> moneyBack = reportRows.reportable(userId, credits, ReportRows.Window.NONE).stream()
                .filter(t -> FlowTotals.offsetsSpend(t, flow)).map(Transaction::getId)
                .collect(java.util.stream.Collectors.toSet());
        return new PeopleDtos.SpendingAdjustmentsDto(notSpending, ledger.sharedByBillId(), refunded, moneyBack);
    }

    /**
     * Of these payments, the ones a share link can still take, with what is left of each -- the same
     * limits {@link #link} applies, so a picker never lists one the link would refuse: a bill with a
     * loan answer (PEOPLE_ALREADY_LENT), and a bill or a credit with nothing left
     * (PEOPLE_NOTHING_LEFT). Another user's ids, and transfers, refunds and reversals, are left out.
     */
    @Transactional(readOnly = true)
    public List<PeopleDtos.LinkableDto> linkable(UUID userId, List<UUID> ids) {
        List<UUID> asked = ids.stream().distinct().limit(MAX_LINKABLE_IDS).toList();
        if (asked.isEmpty()) return List.of();
        PeopleLedger ledger = ledgers.forUser(userId);
        Set<UUID> answered = new HashSet<>();
        List<LoanEntry> entries = loanEntries.findByUserId(userId);
        for (LoanEntry e : entries) if (e.getTxnId() != null) answered.add(e.getTxnId());
        List<PeopleDtos.LinkableDto> out = new ArrayList<>();
        for (Transaction t : byId(asked).values()) {
            if (!userId.equals(t.getUserId())) continue;
            BigDecimal left = null;
            if (PeopleLedger.isBill(t) && !answered.contains(t.getId())) {
                left = t.getAmount().subtract(ledger.sharedByBillId().getOrDefault(t.getId(), BigDecimal.ZERO));
            } else if (PeopleLedger.isCredit(t)) {
                BigDecimal answeredLeftover = entries.stream()
                        .filter(e -> t.getId().equals(e.getTxnId()) && isLeftover(e, t))
                        .map(LoanEntry::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
                left = t.getAmount().subtract(ledger.usedFromCredit(t.getId())).subtract(answeredLeftover);
            }
            if (left != null && left.signum() > 0) out.add(new PeopleDtos.LinkableDto(t.getId(), left));
        }
        return out;
    }

    /** The loan answers a payment can carry; cash settles and let-gos are not answers on a payment. */
    private static final Set<LoanEntry.Direction> ANSWERS = java.util.EnumSet.of(
            LoanEntry.Direction.LENT, LoanEntry.Direction.PAID_BACK, LoanEntry.Direction.BORROWED, LoanEntry.Direction.REPAID);

    @Transactional
    public PeopleDtos.PersonSettingsResponse setPersonSettings(UUID userId, PeopleDtos.PersonSettingsRequest req) {
        oneWriteAtATime(userId);
        if (req.relationship() != null) {
            if (!PersonKeys.isOnePerson(req.personKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
            PersonRelationship previous = relationshipOf(userId, req.personKey());
            setRelationship(userId, req.personKey(), req.relationship());
            PersonRelationshipFilingService.Filed filed = relationshipFiling.file(userId, req.personKey(), req.relationship());
            // No person key, name or amount: the tags and a count only.
            Map<String, Object> details = new HashMap<>();
            details.put("relationship", req.relationship().name());
            details.put("previousRelationship", previous == null ? "NONE" : previous.name());
            details.put("filed", filed.count());
            audit.record(userId, "PERSON_RELATIONSHIP_SET", "PersonSetting", null, details);
            return new PeopleDtos.PersonSettingsResponse(filed.count(), filed.undoId());
        } else if (Boolean.TRUE.equals(req.clearRelationship())) {
            setRelationship(userId, req.personKey(), null);
        } else if (req.family() != null) {
            // The Family switch as apps sent it before tags (design §5.3).
            PersonRelationship current = relationshipOf(userId, req.personKey());
            if (req.family()) {
                setRelationship(userId, req.personKey(),
                        current != null && current.family() ? current : PersonRelationship.RELATIVE);
            } else if (current != null && current.family()) {
                setRelationship(userId, req.personKey(), null);
            } else if (current == null) {
                for (String k : joins(userId).keysOf(req.personKey())) personSettings.upsert(userId, k, false);
            }
        } else {
            throw new ApiException(ErrorCode.VALIDATION_ERROR);
        }
        return PeopleDtos.PersonSettingsResponse.NOTHING_FILED;
    }

    /** What saving {@code tag} on this person would re-file. Read-only. */
    @Transactional(readOnly = true)
    public PeopleDtos.RelationshipPreviewDto relationshipPreview(UUID userId, String personKey, PersonRelationship tag) {
        if (!PersonKeys.isOnePerson(personKey)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        return relationshipFiling.preview(userId, personKey, tag);
    }

    /**
     * The snackbar's Undo after saving a tag (spec §5.4): puts back the payments that save filed and
     * the tag the person had before, family kept in step, without filing anything again.
     */
    @Transactional
    public PeopleDtos.RelationshipUndoDto undoRelationship(UUID userId, PeopleDtos.RelationshipUndoRequest req) {
        if (!PersonKeys.isOnePerson(req.personKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        oneWriteAtATime(userId);
        // A stale Undo (the tag changed again since that save) would put back rows the later tag
        // moved and wipe the later tag: it does nothing instead. The tag the save set says so even
        // when the save filed nothing or this Undo was already used (no records left to ask).
        PersonRelationship current = relationshipOf(userId, req.personKey());
        java.util.Optional<String> undone = relationshipFiling.tagOfSave(userId, req.personKey(), req.undoId());
        if (current != req.relationship() || (undone.isPresent() && !undone.get().equals(current.name()))) {
            return new PeopleDtos.RelationshipUndoDto(0);
        }
        int restored = relationshipFiling.undo(userId, req.personKey(), req.undoId());
        setRelationship(userId, req.personKey(), req.previousRelationship());
        Map<String, Object> details = new HashMap<>();
        details.put("relationship", req.previousRelationship() == null ? "NONE" : req.previousRelationship().name());
        details.put("restored", restored);
        audit.record(userId, "PERSON_RELATIONSHIP_UNDONE", "PersonSetting", null, details);
        return new PeopleDtos.RelationshipUndoDto(restored);
    }

    /** A joined person is one person: the tag is set for every spelling of them, as the Family
     *  switch is, so categorising any spelling's payment finds it. */
    private void setRelationship(UUID userId, String personKey, PersonRelationship tag) {
        for (String k : joins(userId).keysOf(personKey)) {
            personSettings.upsertRelationship(userId, k, tag == null ? null : tag.name(), tag != null && tag.family());
        }
    }

    /** The tag on one person, the group's main spelling first; null for none. */
    public PersonRelationship relationshipOf(UUID userId, String personKey) {
        for (String k : joins(userId).keysOf(personKey)) {
            PersonRelationship r = personSettings.findByUserIdAndPersonKey(userId, k)
                    .map(s -> PersonRelationship.ofStored(s.getRelationship())).orElse(null);
            if (r != null) return r;
        }
        return null;
    }

    /**
     * Quick sort's "Who is X to you?" (relationships spec §6): of these payments, the ones paid out
     * to a key that names one person who has no tag yet, each with that person's key. A weak key
     * (masked UPI id, gateway-only name) or a person chosen by hand onto an unclear payment is left
     * out: a tag reaches payments by their own key, so it could not file theirs or would file a
     * stranger's (spec §2 anti-goals). Two queries for the whole batch.
     */
    @Transactional(readOnly = true)
    public Map<UUID, String> untaggedPersonsOf(UUID userId, java.util.Collection<Transaction> payments) {
        if (payments.isEmpty()) return Map.of();
        com.finora.util.PayeeJoins joins = joins(userId);
        PersonKeys keys = personKeys(userId, joins);
        Map<String, PersonRelationship> tags = relationships(userId);
        Map<UUID, String> out = new HashMap<>();
        for (Transaction t : payments) {
            if (t.getTxnType() == Transaction.Type.EXPENSE
                    && com.finora.util.CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())
                    && keys.hasPerson(t)) {
                String key = keys.personOf(t);
                if (joins.keysOf(key).contains(t.getCounterpartyKey()) && tags.get(key) == null) out.put(t.getId(), key);
            }
        }
        return out;
    }

    /** The payments one tag save re-filed, by id; empty for none. Runs in the caller's transaction
     *  (no readOnly: joining a write transaction read-only would switch its flushing off). */
    public List<UUID> paymentsFiledBy(UUID userId, String personKey, UUID undoId) {
        return relationshipFiling.paymentsOfSave(userId, personKey, undoId);
    }

    /** Each tagged person's tag, under every spelling of a joined person (the main spelling's tag
     *  first, as {@link #relationshipOf}). */
    private Map<String, PersonRelationship> relationships(UUID userId) {
        Map<String, PersonRelationship> own = new HashMap<>();
        for (PersonSetting s : personSettings.findByUserId(userId)) {
            PersonRelationship r = PersonRelationship.ofStored(s.getRelationship());
            if (r != null) own.put(s.getPersonKey(), r);
        }
        com.finora.util.PayeeJoins joins = joins(userId);
        if (joins.isEmpty()) return own;
        Map<String, PersonRelationship> out = new HashMap<>(own);
        for (String tagged : own.keySet()) {
            Set<String> group = joins.keysOf(tagged);
            PersonRelationship first = group.stream().map(own::get).filter(java.util.Objects::nonNull).findFirst().orElse(null);
            for (String k : group) out.put(k, first);
        }
        return out;
    }

    /** Part 8: the name to call someone. Blank or null goes back to the bank's. */
    @Transactional
    public PeopleDtos.PersonRefDto renamePerson(UUID userId, PeopleDtos.PersonNameRequest req) {
        if (!PersonKeys.isOnePerson(req.personKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        String name = PersonNames.trimmed(req.displayName());
        // A person typed in by name has no bank name to go back to: the name stays.
        if (name == null && PersonKeys.isTyped(joins(userId).mainOf(req.personKey()))) {
            throw new ApiException(ErrorCode.PEOPLE_NAME_NOT_ALLOWED);
        }
        // Saved unedited: still the bank's name, which must keep following the bank.
        com.finora.util.PayeeJoins joins = joins(userId);
        // A typed-in person's name is all they have, even one that matches a joined spelling's bank name.
        if (name != null && !PersonKeys.isTyped(joins.mainOf(req.personKey()))
                && name.equals(bankLabel(userId, joins.mainOf(req.personKey())))) name = null;
        if (name != null && (name.length() > 60 || !PersonNames.allowed(name))) {
            throw new ApiException(ErrorCode.PEOPLE_NAME_NOT_ALLOWED);
        }
        oneWriteAtATime(userId);
        for (String k : joins.keysOf(req.personKey())) personSettings.upsertDisplayName(userId, k, name);
        String person = joins.mainOf(req.personKey());
        return new PeopleDtos.PersonRefDto(person, labels(userId, Set.of(person)).getOrDefault(person, "Unknown"));
    }

    @Transactional(readOnly = true)
    public PeopleDtos.PreferencesDto preferences(UUID userId) {
        return new PeopleDtos.PreferencesDto(preferences.findById(userId).map(PeoplePreference::getOwnUpiId).orElse(null));
    }

    @Transactional
    public PeopleDtos.PreferencesDto setPreferences(UUID userId, PeopleDtos.PreferencesRequest req) {
        oneWriteAtATime(userId);
        String upi = req.ownUpiId() == null || req.ownUpiId().isBlank() ? null : req.ownUpiId().trim();
        preferences.upsert(userId, upi);
        return new PeopleDtos.PreferencesDto(upi);
    }

    /** Keys of the people the user marked as family, with every spelling joined to one of them: a
     *  joined person is family if either was (payee joins design, section 7). */
    Set<String> familyKeys(UUID userId) {
        Set<String> out = new HashSet<>();
        for (PersonSetting s : personSettings.findByUserId(userId)) if (s.isFamily()) out.add(s.getPersonKey());
        return withJoined(out, joins(userId));
    }

    private static final Comparator<Transaction> NEWEST = PersonNames.NEWEST;

    Set<UUID> liveAccounts(UUID userId) {
        return accounts.findByUserId(userId).stream().map(com.finora.entity.Account::getId)
                .collect(java.util.stream.Collectors.toSet());
    }

    /** Each key's name, from its naming payment -- for a joined person, under any spelling. */
    Map<String, String> labels(UUID userId, Set<String> keys) {
        com.finora.util.PayeeJoins joins = joins(userId);
        Map<String, List<Transaction>> byPerson = new HashMap<>();
        for (Transaction t : transactions.findByUserIdAndCounterpartyKeyIn(userId, withJoined(keys, joins))) {
            byPerson.computeIfAbsent(joins.mainOf(t.getCounterpartyKey()), k -> new ArrayList<>()).add(t);
        }
        Set<UUID> live = byPerson.isEmpty() ? Set.of() : liveAccounts(userId);
        Map<String, String> names = personNames.namesFor(userId);
        Map<String, String> out = new HashMap<>();
        for (String k : keys) {
            PersonNames.namingPayment(byPerson.getOrDefault(joins.mainOf(k), List.of()), live)
                    .ifPresent(t -> out.put(k, PersonNames.label(t, names)));
        }
        // Named but with no payment left (all deleted): the name still answers for them.
        for (String k : keys) if (names.containsKey(k)) out.put(k, names.get(k));
        return out;
    }

    /** Their newest payment on the user's list: a deleted account's payments are not on it. */
    private UUID newestPayment(UUID userId, String key) {
        if (!PersonKeys.isOnePerson(key)) return null;
        Set<UUID> live = liveAccounts(userId);
        // A payment under their own payee key first: the page's joins are read from it, and a payment the
        // user said was theirs (Part 5) has no payee key to read them from.
        return paymentsOf(userId, key).stream()
                .filter(t -> t.getTxnDate() != null && live.contains(t.getAccountId()))
                .max(Comparator.comparing((Transaction t) -> CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey()))
                        .thenComparing(NEWEST))
                .map(Transaction::getId).orElse(null);
    }

    /** Every payment read as {@code key}'s person: under any of their spellings, and the unclear
     *  payments the user said were theirs (Part 5). */
    private List<Transaction> paymentsOf(UUID userId, String key) {
        Set<String> spellings = joins(userId).keysOf(key);
        Map<UUID, Transaction> out = new java.util.LinkedHashMap<>();
        for (Transaction t : transactions.findByUserIdAndCounterpartyKeyIn(userId, spellings)) out.put(t.getId(), t);
        if (paymentPeople != null) {
            List<UUID> chosen = paymentPeople.findByUserIdAndPersonKeyIn(userId, spellings).stream()
                    .map(com.finora.entity.PaymentPerson::getTxnId).toList();
            transactions.findAllById(chosen).forEach(t -> { if (userId.equals(t.getUserId())) out.put(t.getId(), t); });
        }
        return new ArrayList<>(out.values());
    }

    /** The bank's name for one person (their naming payment's), whatever the user calls them; null with no payment. */
    private String bankLabel(UUID userId, String key) {
        return PersonNames.namingPayment(transactions.findByUserIdAndCounterpartyKeyIn(userId, joins(userId).keysOf(key)), liveAccounts(userId))
                .map(PersonNames::bankLabel).orElse(null);
    }

    Transaction owned(UUID userId, UUID txnId) {
        return transactions.findById(txnId).filter(t -> userId.equals(t.getUserId()))
                .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
    }

    private Map<UUID, Transaction> byId(List<UUID> ids) {
        Map<UUID, Transaction> out = new HashMap<>();
        transactions.findAllById(ids).forEach(t -> out.put(t.getId(), t));
        return out;
    }

    private PeopleDtos.SplitRuleDto ruleDto(SplitRule r) {
        String category = categories.findById(r.getBillCategoryId()).map(Category::getName).orElse(null);
        return new PeopleDtos.SplitRuleDto(r.getId(), r.getSenderKey(), r.getBillCategoryId(), category,
                r.getBillPayeeKey(), r.getBillMerchant());
    }

    private static PeopleDtos.EntryDto entryDto(LoanEntry e) {
        return new PeopleDtos.EntryDto(e.getId(), e.getPersonKey(), e.getTxnId(), e.getDirection(), e.getAmount(), null,
                e.getDueDate());
    }
}
