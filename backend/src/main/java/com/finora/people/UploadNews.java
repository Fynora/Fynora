package com.finora.people;

import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.PayeeJoins;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * What the user's latest upload brought about money with people (Part 15, Sid 2026-12-10): shares the
 * rules linked by themselves, how many people payments from it wait for an answer, and every-month shares
 * or split parts that should have come inside the statement's dates and did not. Pure: it reads, never
 * writes, and changes no figure.
 */
public final class UploadNews {

    private UploadNews() {}

    /** One upload: its key (the newest import's id), when it landed, the statement imports it made, the
     *  accounts they belong to, and the dates its statements cover. */
    public record Upload(String key, Instant uploadedAt, Set<UUID> importIds, Set<UUID> accounts, LocalDate from, LocalDate to) {}

    /** {@code names}: the user's own names for people ({@link PersonNames#label}); {@code partLabels}:
     *  each open part's person's name; {@code questionTxnIds}: the payments Insights asks about now;
     *  {@code repeatedBills}: bills a repeated split made or looked at; {@code partDue}: parts' own due
     *  dates; {@code receivingAccounts}: the savings and wallet accounts money from people lands in. */
    public record Input(Upload upload, PeopleLedger ledger, List<Transaction> rows, List<SplitRule> rules,
                        Map<UUID, String> categoryNames, Map<String, String> names, Map<String, String> partLabels,
                        Set<String> family, List<UUID> questionTxnIds, Set<UUID> repeatedBills,
                        Map<UUID, LocalDate> partDue, Set<UUID> receivingAccounts) {}

    /** Shares a rule linked to one bill, from this upload's money. */
    public record LinkedLine(UUID billId, String billLabel, LocalDate billDate, int shares, BigDecimal amount) {}

    /** {@code kind}: SHARE (an every-month share) or PART (a split part). {@code due}: the day it usually
     *  comes, or the bill's day for a part. */
    public record MissingLine(String kind, String personKey, String label, String forLabel, LocalDate due,
                              LocalDate billDate, BigDecimal amount) {}

    public record UploadNewsDto(String uploadKey, Instant uploadedAt, LocalDate from, LocalDate to,
                                List<LinkedLine> linked, int toAnswer, List<MissingLine> missing) {}

    /** Null when the upload has nothing to say about people. */
    public static UploadNewsDto build(Input in) {
        Upload up = in.upload();
        Map<UUID, Transaction> byId = new HashMap<>();
        in.rows().forEach(t -> byId.put(t.getId(), t));
        List<LinkedLine> linked = linked(in, byId);
        int toAnswer = (int) in.questionTxnIds().stream().map(byId::get)
                .filter(t -> t != null && fromUpload(t, up)).count();
        List<MissingLine> missing = new ArrayList<>();
        if (up.from() != null && up.to() != null && !up.to().isBefore(up.from())) {
            missing.addAll(missingShares(in, byId));
            missing.addAll(missingParts(in, byId));
            missing.sort(Comparator.comparing(MissingLine::due).thenComparing(MissingLine::label));
        }
        if (linked.isEmpty() && toAnswer == 0 && missing.isEmpty()) return null;
        return new UploadNewsDto(up.key(), up.uploadedAt(), up.from(), up.to(), linked, toAnswer, missing);
    }

    private static boolean fromUpload(Transaction t, Upload up) {
        return t.getStatementImportId() != null && up.importIds().contains(t.getStatementImportId());
    }

    private static List<LinkedLine> linked(Input in, Map<UUID, Transaction> byId) {
        Map<UUID, List<PeopleLedger.Share>> byBill = new LinkedHashMap<>();
        for (PeopleLedger.Share s : in.ledger().allShares()) {
            Transaction credit = byId.get(s.creditId());
            if (!s.fromRule() || credit == null || !fromUpload(credit, in.upload())) continue;
            byBill.computeIfAbsent(s.billId(), k -> new ArrayList<>()).add(s);
        }
        List<LinkedLine> out = new ArrayList<>();
        byBill.forEach((billId, shares) -> {
            Transaction bill = byId.get(billId);
            if (bill == null) return;
            BigDecimal amount = shares.stream().map(PeopleLedger.Share::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
            out.add(new LinkedLine(billId, billLabel(in, bill), bill.getTxnDate(), shares.size(), amount));
        });
        out.sort(Comparator.comparing(LinkedLine::billDate));
        return out;
    }

    /** Each bill of an every-month rule inside the statement whose share, on its usual days after the bill,
     *  was due by the statement's end and did not come. Only rules that have shared a bill before, only
     *  when the upload covers an account their shares land in, and never when money from them came near
     *  the bill however it was filed. */
    private static List<MissingLine> missingShares(Input in, Map<UUID, Transaction> byId) {
        Upload up = in.upload();
        // A person's payments under any spelling joined to theirs count as theirs.
        PayeeJoins joins = in.ledger().joins();
        List<MissingLine> out = new ArrayList<>();
        for (SplitRule r : in.rules()) {
            if (!r.isActive() || !CounterpartyIdentity.identifiesOnePayee(r.getSenderKey()) || family(in, r.getSenderKey())) continue;
            // Every share from them (by rule or by hand), by bill; and the rule's own, which set its pattern.
            Map<UUID, Set<UUID>> creditsByBill = new HashMap<>();
            List<PeopleLedger.Share> ruleShares = new ArrayList<>();
            for (PeopleLedger.Share s : in.ledger().allShares()) {
                Transaction c = byId.get(s.creditId());
                if (c == null || byId.get(s.billId()) == null || !joins.same(r.getSenderKey(), c.getCounterpartyKey())) continue;
                creditsByBill.computeIfAbsent(s.billId(), k -> new HashSet<>()).add(c.getId());
                if (s.fromRule() && PeopleLedger.billOfRule(r, byId.get(s.billId()), joins)) ruleShares.add(s);
            }
            if (ruleShares.isEmpty()) continue;
            if (ruleShares.stream().noneMatch(s -> up.accounts().contains(byId.get(s.creditId()).getAccountId()))) continue;
            LocalDate firstBill = ruleShares.stream().map(s -> byId.get(s.billId()).getTxnDate()).min(Comparator.naturalOrder()).orElseThrow();
            // Usual days after the bill (the lower middle of all of them), and the newest share's amount.
            List<Long> gaps = ruleShares.stream().map(s -> byId.get(s.creditId()).getTxnDate().toEpochDay()
                    - byId.get(s.billId()).getTxnDate().toEpochDay()).sorted().toList();
            long gap = Math.max(0, gaps.get((gaps.size() - 1) / 2));
            Transaction usual = null;
            for (PeopleLedger.Share s : ruleShares) {
                Transaction c = byId.get(s.creditId());
                if (c.getTxnDate().isAfter(up.to())) continue;
                if (usual == null || c.getTxnDate().isAfter(usual.getTxnDate())) usual = c;
            }
            if (usual == null) usual = byId.get(ruleShares.get(0).creditId());
            UUID usualId = usual.getId();
            BigDecimal amount = ruleShares.stream().filter(s -> s.creditId().equals(usualId))
                    .map(PeopleLedger.Share::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
            String label = PersonNames.label(usual, in.names());
            for (Transaction bill : in.rows()) {
                if (!PeopleLedger.billOfRule(r, bill, joins) || in.ledger().droppedIds().contains(bill.getId())) continue;
                LocalDate day = bill.getTxnDate();
                if (day.isBefore(up.from()) || day.isAfter(up.to()) || day.isBefore(firstBill)) continue;
                if (creditsByBill.containsKey(bill.getId())) continue;
                LocalDate due = day.plusDays(gap);
                if (due.isAfter(up.to())) continue;
                // Money in from them near the bill that is not another bill's share, however it was filed:
                // the card never says someone's share has not come when their money did.
                boolean came = in.rows().stream().anyMatch(t -> PeopleLedger.isCredit(t) && t.getCounterpartyKey() != null
                        && joins.same(r.getSenderKey(), t.getCounterpartyKey())
                        && !t.getTxnDate().isBefore(day.minusDays(PeopleLedger.RULE_WINDOW_DAYS))
                        && !t.getTxnDate().isAfter(up.to())
                        && creditsByBill.values().stream().noneMatch(ids -> ids.contains(t.getId())));
                if (!came) out.add(new MissingLine("SHARE", r.getSenderKey(), label, billLabel(in, bill), due, day, amount));
            }
        }
        return out;
    }

    /** Unpaid parts of repeated splits whose due day (the part's own, else the bill's) falls inside the
     *  statement, when the upload covers an account money from people lands in and nothing from that
     *  person came after the bill. */
    private static List<MissingLine> missingParts(Input in, Map<UUID, Transaction> byId) {
        Upload up = in.upload();
        if (up.accounts().stream().noneMatch(in.receivingAccounts()::contains)) return List.of();
        PayeeJoins joins = in.ledger().joins();
        List<MissingLine> out = new ArrayList<>();
        for (PeopleLedger.OpenPart p : in.ledger().openParts()) {
            if (!in.repeatedBills().contains(p.billId()) || family(in, p.personKey())) continue;
            LocalDate due = in.partDue().getOrDefault(p.partId(), p.billDate());
            if (due.isBefore(up.from()) || due.isAfter(up.to())) continue;
            Transaction bill = byId.get(p.billId());
            if (bill == null) continue;
            // Money from them since the bill: Insights asks whether it paid this part, so it has not "not come".
            boolean came = in.rows().stream().anyMatch(t -> PeopleLedger.isCredit(t) && t.getCounterpartyKey() != null
                    && joins.same(p.personKey(), t.getCounterpartyKey())
                    && !t.getTxnDate().isBefore(p.billDate()) && !t.getTxnDate().isAfter(up.to()));
            if (came) continue;
            out.add(new MissingLine("PART", p.personKey(), in.partLabels().getOrDefault(p.personKey(), "Someone"),
                    billLabel(in, bill), due, p.billDate(), p.left()));
        }
        return out;
    }

    private static boolean family(Input in, String key) {
        return in.family().contains(key) || in.family().contains(in.ledger().joins().mainOf(key));
    }

    /** As Coming up names a bill: its category, else its merchant, else its bank line. */
    static String billLabel(Input in, Transaction bill) {
        String label = in.categoryNames().get(bill.getCategoryId());
        if (label == null) label = bill.getMerchant() != null ? bill.getMerchant() : PersonNames.bankLabel(bill);
        return label;
    }
}
