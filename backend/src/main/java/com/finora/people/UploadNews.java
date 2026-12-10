package com.finora.people;

import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.PayeeJoins;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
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

    /** One upload: its key (the import job, or the import when it has no job), when it landed, the
     *  statement imports it made, and the dates its statements cover. */
    public record Upload(String key, Instant uploadedAt, Set<UUID> importIds, LocalDate from, LocalDate to) {}

    /** {@code names}: the user's own names for people ({@link PersonNames#label}); {@code partLabels}:
     *  each open part's person's name; {@code questionTxnIds}: the payments Insights asks about now. */
    public record Input(Upload upload, PeopleLedger ledger, List<Transaction> rows, List<SplitRule> rules,
                        Map<UUID, String> categoryNames, Map<String, String> names, Map<String, String> partLabels,
                        Set<String> family, List<UUID> questionTxnIds) {}

    /** Shares a rule linked to one bill, from this upload's money. */
    public record LinkedLine(UUID billId, String billLabel, LocalDate billDate, int shares, BigDecimal amount) {}

    /** {@code kind}: SHARE (an every-month share) or PART (a split part). {@code due}: the day it usually
     *  comes, or the bill's day for a part. */
    public record MissingLine(String kind, String personKey, String label, String forLabel, LocalDate due, BigDecimal amount) {}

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

    /** Each month the statement covers on the rule's usual day, from the month its shares began, with no
     *  money in from that person that month. */
    private static List<MissingLine> missingShares(Input in, Map<UUID, Transaction> byId) {
        Upload up = in.upload();
        // A person's payments under any spelling joined to theirs count as theirs.
        PayeeJoins joins = in.ledger().joins();
        List<MissingLine> out = new ArrayList<>();
        for (SplitRule r : in.rules()) {
            if (!r.isActive() || !CounterpartyIdentity.identifiesOnePayee(r.getSenderKey()) || family(in, r.getSenderKey())) continue;
            List<Transaction> shareCredits = new ArrayList<>();
            Map<UUID, BigDecimal> amountByCredit = new HashMap<>();
            Transaction ruleBill = null;
            for (PeopleLedger.Share s : in.ledger().allShares()) {
                Transaction c = byId.get(s.creditId());
                if (c == null || !joins.same(r.getSenderKey(), c.getCounterpartyKey())) continue;
                if (!amountByCredit.containsKey(c.getId())) shareCredits.add(c);
                amountByCredit.merge(c.getId(), s.amount(), BigDecimal::add);
                if (s.fromRule() && (ruleBill == null || byId.get(s.billId()) != null
                        && byId.get(s.billId()).getTxnDate().isAfter(ruleBill.getTxnDate()))) ruleBill = byId.get(s.billId());
            }
            if (shareCredits.isEmpty()) continue;
            shareCredits.sort(Comparator.comparing(Transaction::getTxnDate));
            // The usual day: the newest share on or before the statement's end (else the newest of all).
            Transaction usual = shareCredits.get(0);
            for (Transaction c : shareCredits) if (!c.getTxnDate().isAfter(up.to())) usual = c;
            YearMonth first = YearMonth.from(shareCredits.get(0).getTxnDate());
            String label = PersonNames.label(usual, in.names());
            String forLabel = ruleBill != null ? billLabel(in, ruleBill) : in.categoryNames().get(r.getBillCategoryId());
            for (YearMonth m = YearMonth.from(up.from()); !m.isAfter(YearMonth.from(up.to())); m = m.plusMonths(1)) {
                if (m.isBefore(first)) continue;
                LocalDate due = m.atDay(Math.min(usual.getTxnDate().getDayOfMonth(), m.lengthOfMonth()));
                if (due.isBefore(up.from()) || due.isAfter(up.to())) continue;
                YearMonth month = m;
                // Any money in from them that month, however it was filed: the card never says someone's
                // share has not come when their money did.
                boolean came = in.rows().stream().anyMatch(t -> PeopleLedger.isCredit(t)
                        && t.getCounterpartyKey() != null && YearMonth.from(t.getTxnDate()).equals(month)
                        && joins.same(r.getSenderKey(), t.getCounterpartyKey()));
                if (!came) out.add(new MissingLine("SHARE", r.getSenderKey(), label, forLabel, due, amountByCredit.get(usual.getId())));
            }
        }
        return out;
    }

    private static List<MissingLine> missingParts(Input in, Map<UUID, Transaction> byId) {
        Upload up = in.upload();
        List<MissingLine> out = new ArrayList<>();
        for (PeopleLedger.OpenPart p : in.ledger().openParts()) {
            if (p.billDate().isBefore(up.from()) || p.billDate().isAfter(up.to()) || family(in, p.personKey())) continue;
            Transaction bill = byId.get(p.billId());
            if (bill == null) continue;
            out.add(new MissingLine("PART", p.personKey(), in.partLabels().getOrDefault(p.personKey(), "Someone"),
                    billLabel(in, bill), p.billDate(), p.left()));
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
