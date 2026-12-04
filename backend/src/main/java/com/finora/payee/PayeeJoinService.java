package com.finora.payee;

import com.finora.entity.Account;
import com.finora.entity.PayeeJoin;
import com.finora.entity.PersonSetting;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.people.PayeeJoinReader;
import com.finora.people.PeopleLedger;
import com.finora.people.PeopleLedgerService;
import com.finora.people.PersonKeys;
import com.finora.people.PersonNames;
import com.finora.repository.AccountRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.PayeeJoinRepository;
import com.finora.repository.PersonSettingRepository;
import com.finora.repository.TransactionRepository;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.CounterpartyType;
import com.finora.util.PayeeJoins;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * "Same person as…" and "Same payee as…" (payee joins design, sections 7 and 8). A join reads two
 * payees as one, for one customer: nothing on a payment is rewritten, and undoing it deletes one row.
 *
 * <p>Joining payee A to payee B joins A's whole person (A and whatever was joined to it) to B's: the
 * row written is A's main key to B's main key, so a chain never loops and every key has one main.
 *
 * <p>Offered while {@code app.payee-joins.offered} is on (the default). Turned off, no new join can be
 * made, and joins already made keep being read everywhere.
 */
@Service
public class PayeeJoinService {

    /** At most this many payees offered to join: a screenful, searched from there. */
    static final int MAX_CANDIDATES = 50;

    @Value("${app.payee-joins.offered:true}")
    private boolean offered;

    private final PayeeJoinRepository joinRepository;
    private final PayeeJoinReader joinReader;
    private final TransactionRepository transactions;
    private final AccountRepository accounts;
    private final PeopleLedgerService ledgers;
    private final PersonNames personNames;
    private final PersonSettingRepository personSettings;
    private final LoanEntryRepository loanEntries;
    private final JdbcTemplate jdbc;

    public PayeeJoinService(PayeeJoinRepository joinRepository, PayeeJoinReader joinReader, TransactionRepository transactions,
                            AccountRepository accounts, PeopleLedgerService ledgers, PersonNames personNames,
                            PersonSettingRepository personSettings, LoanEntryRepository loanEntries, JdbcTemplate jdbc) {
        this.joinRepository = joinRepository;
        this.joinReader = joinReader;
        this.transactions = transactions;
        this.accounts = accounts;
        this.ledgers = ledgers;
        this.personNames = personNames;
        this.personSettings = personSettings;
        this.loanEntries = loanEntries;
        this.jdbc = jdbc;
    }

    /** "Who is this?" answers and reconciliation, for the types a join or an undo changes (section 7).
     *  Setter-injected: the constructor stays as the People wiring has it. */
    private com.finora.repository.UserCounterpartyAnswerRepository answerRepository;
    private com.finora.service.ReconciliationService reconciliation;

    @org.springframework.beans.factory.annotation.Autowired
    void setTyping(com.finora.repository.UserCounterpartyAnswerRepository answerRepository,
                   com.finora.service.ReconciliationService reconciliation) {
        this.answerRepository = answerRepository;
        this.reconciliation = reconciliation;
    }

    /** The same lock as every People write: a join changes what those writes read. */
    private void oneWriteAtATime(UUID userId) {
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", "people:" + userId);
    }

    @Transactional(readOnly = true)
    public PayeeJoinDtos.JoinsView view(UUID userId, UUID txnId) {
        Payees payees = payees(userId);
        Transaction row = payees.owned(txnId);
        String key = row.getCounterpartyKey();
        boolean clear = CounterpartyIdentity.identifiesOnePayee(key);
        List<PayeeJoinDtos.JoinedPayee> joined = new ArrayList<>();
        if (clear) {
            Set<String> group = payees.joins.keysOf(key);
            for (PayeeJoin j : joinRepository.findByUserId(userId)) {
                if (!group.contains(j.getPayeeKey())) continue;
                // Each join names the spelling on its other side: on a payment whose own spelling was
                // joined, its join reads as the spelling it was joined to, never as itself. By the bank's
                // spelling: a name the user gave covers every spelling, so it would name them all alike.
                String other = j.getPayeeKey().equals(key) ? j.getMainKey() : j.getPayeeKey();
                joined.add(new PayeeJoinDtos.JoinedPayee(j.getId(), payees.spelling(other), payees.paymentsOf(other)));
            }
            joined.sort(Comparator.comparing(PayeeJoinDtos.JoinedPayee::label));
        }
        return new PayeeJoinDtos.JoinsView(offered, offered && clear, joined);
    }

    /** The other payees this one could be joined to: clear keys on the user's own list, one per person,
     *  newest payment first; {@code q} narrows by name, ignoring case. */
    @Transactional(readOnly = true)
    public List<PayeeJoinDtos.JoinCandidate> candidates(UUID userId, UUID txnId, String q) {
        Payees payees = payees(userId);
        Transaction row = payees.owned(txnId);
        if (!CounterpartyIdentity.identifiesOnePayee(row.getCounterpartyKey())) return List.of();
        String own = payees.joins.mainOf(row.getCounterpartyKey());
        String needle = q == null || q.isBlank() ? null : q.strip().toLowerCase(Locale.ROOT);
        List<PayeeJoinDtos.JoinCandidate> out = new ArrayList<>();
        for (Map.Entry<String, List<Transaction>> person : payees.byPerson.entrySet()) {
            if (person.getKey().equals(own)) continue;
            Transaction newest = person.getValue().get(0);
            String label = payees.label(person.getKey());
            if (needle != null && !label.toLowerCase(Locale.ROOT).contains(needle)) continue;
            out.add(new PayeeJoinDtos.JoinCandidate(newest.getId(), label, person.getValue().size(), newest.getTxnDate(), null));
        }
        // People typed in by name (people spec Part 5): the friend's own UPI id joins to them.
        for (PersonSetting ps : personSettings.findByUserId(userId)) {
            String typed = ps.getPersonKey();
            if (!PersonKeys.isTyped(typed) || ps.getDisplayName() == null || payees.joins.mainOf(typed).equals(own)) continue;
            if (!payees.joins.mainOf(typed).equals(typed)) continue;
            String label = payees.label(typed);
            if (needle != null && !label.toLowerCase(Locale.ROOT).contains(needle)) continue;
            out.add(new PayeeJoinDtos.JoinCandidate(null, label, 0, null, typed));
        }
        out.sort(Comparator.comparing(PayeeJoinDtos.JoinCandidate::latest, Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(PayeeJoinDtos.JoinCandidate::label));
        return out.size() > MAX_CANDIDATES ? out.subList(0, MAX_CANDIDATES) : out;
    }

    @Transactional(readOnly = true)
    public PayeeJoinDtos.JoinPreview preview(UUID userId, UUID txnId, UUID mainTxnId) {
        return preview(userId, txnId, mainTxnId, null);
    }

    @Transactional(readOnly = true)
    public PayeeJoinDtos.JoinPreview preview(UUID userId, UUID txnId, UUID mainTxnId, String mainKey) {
        Payees payees = payees(userId);
        Pair pair = pair(payees, txnId, mainTxnId, mainKey);
        List<Transaction> joinedRows = new ArrayList<>(payees.rowsOf(pair.payee));
        joinedRows.addAll(payees.rowsOf(pair.main));
        Set<CounterpartyType> types = new HashSet<>();
        for (Transaction t : joinedRows) types.add(t.getCounterpartyType());
        List<Transaction> mainRows = payees.rowsOf(pair.main);
        CounterpartyType suggested = mainRows.isEmpty() ? null : mainRows.get(0).getCounterpartyType();
        if (suggested == CounterpartyType.UNKNOWN) suggested = null;
        // A person typed in by name is a person: ask only when the payee's own payments say otherwise.
        if (PersonKeys.isTyped(pair.main)) {
            suggested = CounterpartyType.PERSON;
            types.add(CounterpartyType.PERSON);
        }

        PeopleLedger now = ledgers.forUser(userId, payees.joins);
        List<PayeeJoinDtos.JoinBalance> balancesNow = new ArrayList<>();
        for (String person : List.of(pair.payee, pair.main)) {
            PeopleLedger.Balance b = now.balances().get(person);
            if (b != null) balancesNow.add(new PayeeJoinDtos.JoinBalance(payees.label(person), b.owedToUser()));
        }
        PayeeJoins withJoin = payees.joins.with(pair.payee, pair.main);
        PeopleLedger.Balance joined = ledgers.forUser(userId, withJoin).balances().get(pair.main);
        return new PayeeJoinDtos.JoinPreview(joinedRows.size(), types.size() > 1, suggested,
                notes(userId, payees, pair), balancesNow, joined == null ? BigDecimal.ZERO : joined.owedToUser());
    }

    @Transactional
    public PayeeJoinDtos.JoinDto join(UUID userId, UUID txnId, UUID mainTxnId, CounterpartyType whoType) {
        return join(userId, txnId, mainTxnId, null, whoType);
    }

    @Transactional
    public PayeeJoinDtos.JoinDto join(UUID userId, UUID txnId, UUID mainTxnId, String mainKey, CounterpartyType whoType) {
        if (!offered) throw new ApiException(ErrorCode.PAYEE_JOINS_OFF);
        if (whoType == CounterpartyType.UNKNOWN) throw new ApiException(HttpStatus.BAD_REQUEST, "Choose who this payee is.");
        oneWriteAtATime(userId);
        Payees payees = payees(userId);
        Transaction row = payees.owned(txnId);
        requireClear(row);
        String main = mainKeyOf(payees, mainTxnId, mainKey);
        if (row.getCounterpartyKey().equals(main)) throw new ApiException(ErrorCode.PAYEE_JOIN_SAME_PAYEE);
        // Already one payee (a second tap, or the same join asked the other way round): nothing changes.
        if (payees.joins.same(row.getCounterpartyKey(), main)) {
            return new PayeeJoinDtos.JoinDto(null, true);
        }
        PayeeJoin made = joinRepository.save(new PayeeJoin(userId, payees.joins.mainOf(row.getCounterpartyKey()),
                payees.joins.mainOf(main), whoType));
        joinReader.evict(userId);
        stampJoined(userId, payees, joinReader.forUser(userId), made.getMainKey());
        return new PayeeJoinDtos.JoinDto(made.getId(), false);
    }

    /** The key being joined to: a payment's clear payee, or a person typed in by name that this user
     *  made (people spec Part 5). Exactly one of the two. */
    private String mainKeyOf(Payees payees, UUID mainTxnId, String mainKey) {
        if ((mainTxnId == null) == (mainKey == null)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        if (mainTxnId != null) {
            Transaction mainRow = payees.owned(mainTxnId);
            requireClear(mainRow);
            return mainRow.getCounterpartyKey();
        }
        boolean ownTyped = PersonKeys.isTyped(mainKey) && personSettings.findByUserIdAndPersonKey(payees.userId, mainKey)
                .map(ps -> ps.getDisplayName() != null).orElse(false);
        if (!ownTyped) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        return mainKey;
    }

    @Transactional(readOnly = true)
    public PayeeJoinDtos.JoinUndoPreview undoPreview(UUID userId, UUID joinId) {
        PayeeJoin join = ownedJoin(userId, joinId);
        Payees payees = payees(userId);
        PayeeJoins without = payees.joins.without(join.getPayeeKey());
        PeopleLedger after = ledgers.forUser(userId, without);
        List<PayeeJoinDtos.JoinBalance> balances = new ArrayList<>();
        for (String person : List.of(without.mainOf(join.getPayeeKey()), without.mainOf(join.getMainKey()))) {
            PeopleLedger.Balance b = after.balances().get(person);
            balances.add(new PayeeJoinDtos.JoinBalance(payees.label(person), b == null ? BigDecimal.ZERO : b.owedToUser()));
        }
        String main = payees.joins.mainOf(join.getMainKey());
        PeopleLedger.Balance now = ledgers.forUser(userId, payees.joins).balances().get(main);
        List<String> notes = new ArrayList<>();
        boolean settledWhileJoined = loanEntries.findByUserIdAndPersonKey(userId, main).stream()
                .anyMatch(e -> e.getTxnId() == null && e.getCreatedAt() != null && e.getCreatedAt().isAfter(join.getCreatedAt()));
        if (settledWhileJoined) {
            notes.add("What you settled in cash or let go while they were joined stays with "
                    + payees.label(without.mainOf(join.getMainKey())) + ".");
        }
        return new PayeeJoinDtos.JoinUndoPreview(balances, now == null ? BigDecimal.ZERO : now.owedToUser(), notes);
    }

    @Transactional
    public void undo(UUID userId, UUID joinId) {
        oneWriteAtATime(userId);
        PayeeJoin join = ownedJoin(userId, joinId);
        Set<String> group = joinReader.forUser(userId).keysOf(join.getPayeeKey());
        joinRepository.delete(join);
        joinRepository.flush();
        joinReader.evict(userId);
        retypeAfterUndo(userId, group);
    }

    /** Every spelling of the joined payee typed alike, from the order in CounterpartyAnswers. */
    private void stampJoined(UUID userId, Payees payees, PayeeJoins joins, String main) {
        if (answerRepository == null) return;
        var answers = com.finora.util.CounterpartyAnswers.of(answerRepository.findByUserId(userId), joins);
        var type = answers.forKey(main);
        if (type.isEmpty()) return;
        int changed = transactions.stampCounterpartyAnswerOnKeys(userId, joins.keysOf(main), type.get(),
                payees.live, java.time.Instant.now());
        if (changed > 0 && reconciliation != null) reconciliation.reconcileForUser(userId);
    }

    /** Each spelling back to what it has on its own: its own answer, else the narration's (section 8). */
    private void retypeAfterUndo(UUID userId, Set<String> group) {
        if (answerRepository == null) return;
        PayeeJoins left = joinReader.forUser(userId);
        var answers = com.finora.util.CounterpartyAnswers.of(answerRepository.findByUserId(userId), left);
        List<Transaction> rows = transactions.findByUserIdAndCounterpartyKeyIn(userId, group).stream()
                .filter(Transaction::isCounterpartyTypeSetByCustomer).toList();
        boolean retyped = false;
        for (Transaction t : rows) {
            var was = t.getCounterpartyType();
            t.setCounterpartyTypeSetByCustomer(false);
            t.applyCounterpartyTyping(t.getDescription(), answers);
            retyped |= was != t.getCounterpartyType();
        }
        transactions.saveAll(rows);
        if (retyped && reconciliation != null) reconciliation.reconcileForUser(userId);
    }

    // ---- helpers ----

    private record Pair(String payee, String main) {}

    private Pair pair(Payees payees, UUID txnId, UUID mainTxnId, String mainKey) {
        Transaction row = payees.owned(txnId);
        requireClear(row);
        String payee = payees.joins.mainOf(row.getCounterpartyKey());
        String main = payees.joins.mainOf(mainKeyOf(payees, mainTxnId, mainKey));
        if (payee.equals(main)) throw new ApiException(ErrorCode.PAYEE_JOIN_SAME_PAYEE);
        return new Pair(payee, main);
    }

    private static void requireClear(Transaction t) {
        if (!CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
    }

    private PayeeJoin ownedJoin(UUID userId, UUID joinId) {
        return joinRepository.findById(joinId).filter(j -> userId.equals(j.getUserId()))
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "That join is gone."));
    }

    /** What else the join changes, in the customer's words (section 7). */
    private List<String> notes(UUID userId, Payees payees, Pair pair) {
        List<String> notes = new ArrayList<>();
        Set<String> family = new HashSet<>();
        for (PersonSetting s : personSettings.findByUserId(userId)) if (s.isFamily()) family.add(payees.joins.mainOf(s.getPersonKey()));
        if (family.contains(pair.payee) != family.contains(pair.main)) {
            notes.add("They'll be family, so Fynora won't ask whether you lent them money.");
        }
        Map<String, String> names = personNames.namesFor(userId);
        String payeeName = names.get(pair.payee);
        String mainName = names.get(pair.main);
        String kept = mainName != null ? mainName : payeeName;
        if (kept != null && !Objects.equals(payeeName, mainName)) notes.add("They'll be called " + kept + ".");
        // Remembered categories, per direction: the main payee's, else the other's (section 7).
        if (resolutions != null) {
            // Paid out first, then money in.
            List<Transaction.Type> directions = new ArrayList<>(List.of(Transaction.Type.values()));
            directions.sort(Comparator.comparing(d -> d != Transaction.Type.EXPENSE));
            for (Transaction.Type direction : directions) {
                String payeeCat = resolutions.resolveReadOnly(userId, pair.payee, direction)
                        .map(com.finora.service.UserMerchantCategoryResolutionService.SavedCategory::categoryName).orElse(null);
                String mainCat = resolutions.resolveReadOnly(userId, pair.main, direction)
                        .map(com.finora.service.UserMerchantCategoryResolutionService.SavedCategory::categoryName).orElse(null);
                String keptCat = mainCat != null ? mainCat : payeeCat;
                if (keptCat != null && !Objects.equals(payeeCat, mainCat)) {
                    notes.add("Fynora will remember " + keptCat + (direction == Transaction.Type.EXPENSE
                            ? " for payments to both." : " for money in from both."));
                }
            }
        }
        // A remembered money-in kind: the main payee's, else the other's. Say whose money changes, and
        // how much, since it can change income (section 7).
        if (senderRules != null && inflowKinds != null) {
            Map<String, UUID> kindByKey = new HashMap<>();
            for (var r : senderRules.findByUserId(userId)) kindByKey.put(r.getCounterpartyKey(), r.getInflowKindId());
            UUID payeeKind = kindOf(payees.joins, pair.payee, kindByKey);
            UUID mainKind = kindOf(payees.joins, pair.main, kindByKey);
            UUID keptKind = mainKind != null ? mainKind : payeeKind;
            if (keptKind != null && !Objects.equals(payeeKind, mainKind)) {
                String gaining = Objects.equals(mainKind, keptKind) ? pair.payee : pair.main;
                BigDecimal in = payees.rowsOf(gaining).stream()
                        .filter(t -> t.getTxnType() != Transaction.Type.EXPENSE && t.getAmount() != null) // money in, as InflowKindService reads it
                        .map(t -> t.getAmount().abs()).reduce(BigDecimal.ZERO, BigDecimal::add);
                String kindName = inflowKinds.findById(keptKind).map(com.finora.entity.InflowKind::getName).orElse(null);
                if (kindName != null && in.signum() > 0) {
                    notes.add("Money in from " + payees.label(gaining) + " (" + rupees(in) + ") will count as " + kindName + ".");
                }
            }
        }
        return notes;
    }

    /** A person's remembered money-in kind: the main spelling's, else the first in key order. */
    private static UUID kindOf(PayeeJoins joins, String person, Map<String, UUID> kindByKey) {
        if (kindByKey.containsKey(person)) return kindByKey.get(person);
        for (String k : new java.util.TreeSet<>(joins.keysOf(person))) if (kindByKey.containsKey(k)) return kindByKey.get(k);
        return null;
    }

    /** Whole rupees, Indian grouping: what a customer reads elsewhere in the apps. */
    private static String rupees(BigDecimal amount) {
        return "₹" + java.text.NumberFormat.getIntegerInstance(Locale.forLanguageTag("en-IN"))
                .format(amount.setScale(0, java.math.RoundingMode.HALF_UP));
    }

    private com.finora.service.UserMerchantCategoryResolutionService resolutions;
    private com.finora.repository.SenderInflowRuleRepository senderRules;
    private com.finora.repository.InflowKindRepository inflowKinds;

    @org.springframework.beans.factory.annotation.Autowired
    void setNoteSources(com.finora.service.UserMerchantCategoryResolutionService resolutions,
                        com.finora.repository.SenderInflowRuleRepository senderRules,
                        com.finora.repository.InflowKindRepository inflowKinds) {
        this.resolutions = resolutions;
        this.senderRules = senderRules;
        this.inflowKinds = inflowKinds;
    }

    private Payees payees(UUID userId) {
        Set<UUID> live = new HashSet<>();
        for (Account a : accounts.findByUserId(userId)) live.add(a.getId());
        PayeeJoins joins = joinReader.forUser(userId);
        List<Transaction> rows = live.isEmpty() ? List.of() : transactions.findByUserIdAndAccountIdIn(userId, live);
        return new Payees(userId, live, joins, rows, personNames.namesFor(userId));
    }

    /** The user's payments on their own list, by person (clear keys only), newest first. */
    private final class Payees {
        final UUID userId;
        final Set<UUID> live;
        final PayeeJoins joins;
        final Map<String, String> names;
        final Map<String, List<Transaction>> byPerson = new LinkedHashMap<>();
        final Map<String, Integer> paymentsByKey = new HashMap<>();

        Payees(UUID userId, Set<UUID> live, PayeeJoins joins, List<Transaction> rows, Map<String, String> names) {
            this.userId = userId;
            this.live = live;
            this.joins = joins;
            this.names = names;
            List<Transaction> sorted = new ArrayList<>(rows);
            // Newest first, ties as People breaks them (saved later, then larger id), so a person is
            // named from the same payment here as on their page.
            sorted.sort(Comparator.comparing(Transaction::getTxnDate, Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(Transaction::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(Transaction::getId, Comparator.nullsLast(Comparator.reverseOrder())));
            for (Transaction t : sorted) {
                String key = t.getCounterpartyKey();
                if (!CounterpartyIdentity.identifiesOnePayee(key) || t.getTxnDate() == null) continue;
                byPerson.computeIfAbsent(joins.mainOf(key), k -> new ArrayList<>()).add(t);
                paymentsByKey.merge(key, 1, Integer::sum);
            }
        }

        Transaction owned(UUID txnId) {
            return transactions.findById(txnId)
                    .filter(t -> userId.equals(t.getUserId()) && live.contains(t.getAccountId()))
                    .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        }

        List<Transaction> rowsOf(String person) {
            return byPerson.getOrDefault(joins.mainOf(person), List.of());
        }

        int paymentsOf(String key) {
            return paymentsByKey.getOrDefault(key, 0);
        }

        /** How the bank prints this one spelling: its own newest payment's, whatever the user calls them.
         *  A spelling left only in a deleted account is read from there; with no payment at all, its label. */
        String spelling(String key) {
            List<Transaction> rows = byPerson.getOrDefault(joins.mainOf(key), List.of());
            return rows.stream().filter(t -> key.equals(t.getCounterpartyKey())).findFirst()
                    .or(() -> transactions.findByUserIdAndCounterpartyKeyIn(userId, Set.of(key)).stream()
                            .filter(t -> t.getTxnDate() != null).max(Comparator.comparing(Transaction::getTxnDate)))
                    .map(PersonNames::bankLabel).orElseGet(() -> label(key));
        }

        /** The name the user gave this person, else the bank's from their newest payment. */
        String label(String key) {
            String given = names.get(key);
            if (given != null) return given;
            List<Transaction> rows = byPerson.get(joins.mainOf(key));
            if (rows == null || rows.isEmpty()) return "Unknown";
            List<Transaction> own = rows.stream().filter(t -> key.equals(t.getCounterpartyKey())).toList();
            return PersonNames.label(own.isEmpty() ? rows.get(0) : own.get(0), names);
        }
    }
}
