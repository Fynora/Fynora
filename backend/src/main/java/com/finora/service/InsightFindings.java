package com.finora.service;

import com.finora.dto.InsightsPageDto.InsightsPaymentRow;
import com.finora.dto.LookAtRowDto;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.util.BankActivityCategory;
import com.finora.util.BankChargeWords;
import com.finora.util.CounterpartyType;
import com.finora.util.MerchantNames;
import com.finora.util.MoneyBackWords;
import com.finora.util.MoneyMath;
import com.finora.util.Rupees;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * The three findings the Insights page adds to "Worth a look" (docs/superpowers/specs/2026-12-24-insights-redesign-design.md
 * section 8): two equal payments, what the bank took in charges, a price that went up. Each says what the statements
 * show and never what it means: not "charged twice", no yearly figure.
 */
final class InsightFindings {

    static final BigDecimal EQUAL_PAYMENTS_MIN = new BigDecimal("500");
    static final BigDecimal RISE_MIN_RUPEES = BigDecimal.TEN;
    static final BigDecimal RISE_MIN_SHARE = new BigDecimal("0.05");
    /** GST on a bank's fee is 18%; half a rupee covers a bank that rounds it. */
    static final BigDecimal GST_RATE = new BigDecimal("0.18");
    static final BigDecimal GST_ROUNDING = new BigDecimal("0.5");
    static final int GST_WITHIN_DAYS = 3;
    static final int MAX_CHARGES_NAMED = 3;

    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH);
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM", Locale.ENGLISH);

    /**
     * @param spendRows     every row that counts as spending, all months (the insights pipeline's rows)
     * @param allRows       every row, for refunds and charges given back
     * @param merchantNames stored merchant names by id
     * @param givenNames    the names the customer gave people, by payee key
     */
    record Input(YearMonth month, List<Transaction> spendRows, List<Transaction> allRows, RefundNetting netting,
                 Map<UUID, Account> accounts, Map<UUID, String> merchantNames, Map<String, String> givenNames) {}

    private InsightFindings() {}

    // ---- two equal payments

    private record Twin(UUID accountId, UUID merchantId, LocalDate date, BigDecimal amount) {
        boolean isSamePairAs(Twin other) {
            return !date.equals(other.date) && merchantId.equals(other.merchantId)
                    && MoneyMath.equalsValue(amount, other.amount);
        }
    }

    static List<LookAtRowDto> equalPayments(Input in) {
        Map<Twin, List<Transaction>> groups = in.spendRows().stream()
                .filter(t -> isPurchase(t) && t.getAmount().compareTo(EQUAL_PAYMENTS_MIN) >= 0)
                .collect(Collectors.groupingBy(t -> new Twin(t.getAccountId(), t.getMerchantId(), t.getTxnDate(),
                        t.getAmount().stripTrailingZeros()), LinkedHashMap::new, Collectors.toList()));
        List<Twin> repeated = groups.entrySet().stream().filter(e -> e.getValue().size() >= 2).map(Map.Entry::getKey).toList();
        List<LookAtRowDto> out = new ArrayList<>();
        groups.entrySet().stream()
                .filter(e -> YearMonth.from(e.getKey().date()).equals(in.month()))
                // Three or more on a day, or the same pair on another day, is a habit, not a slip: two fund
                // instalments of one amount leave together every month.
                .filter(e -> repeated.stream().noneMatch(e.getKey()::isSamePairAs))
                .filter(e -> e.getValue().size() == 2 && e.getValue().stream().allMatch(t -> isIdentifiedShop(in, t)
                        && t.getNotDuplicateConfirmedAt() == null && !isRefunded(in, t)))
                .filter(e -> printedTwice(e.getValue().get(0), e.getValue().get(1)))
                .sorted(newestFirst(e -> e.getKey().date(), e -> e.getKey().amount()))
                .forEach(e -> {
                    Twin twin = e.getKey();
                    Transaction a = e.getValue().get(0), b = e.getValue().get(1);
                    String payee = payeeName(in, twin.merchantId(), e.getValue());
                    boolean bothReferences = reference(a) != null && reference(b) != null;
                    out.add(LookAtRowDto.finding("equal-payments", "EQUAL_PAYMENTS",
                            key(twin.accountId() + "|", payee, "|" + twin.date() + "|" + twin.amount().toPlainString()),
                            payee, twin.amount(), "Two payments of " + Rupees.format(twin.amount()) + " to " + payee + ".",
                            "Both went out on " + twin.date().format(DAY_MONTH)
                                    + (bothReferences ? ", with different reference numbers." : "."),
                            accountName(in, twin.accountId()), List.of(payment(a, payee), payment(b, payee))));
                });
        return out;
    }

    /** Two rows the bank itself printed: two reference numbers, or two lines of one statement. */
    private static boolean printedTwice(Transaction a, Transaction b) {
        String first = reference(a), second = reference(b);
        if (first != null && second != null) return !first.equalsIgnoreCase(second);
        return a.getStatementImportId() != null && a.getStatementImportId().equals(b.getStatementImportId());
    }

    private static String reference(Transaction t) {
        return t.getReferenceNumber() == null || t.getReferenceNumber().isBlank() ? null : t.getReferenceNumber().trim();
    }

    private static boolean isRefunded(Input in, Transaction t) {
        return t.getId() != null && in.allRows().stream().anyMatch(r -> t.getId().equals(r.getRefundOfTransactionId()));
    }

    // ---- bank charges

    /** One charge and the GST on it, less what the bank gave back. */
    private static final class Charge {
        final Transaction row;
        final BankChargeWords.Kind kind;
        BigDecimal fee;
        BigDecimal gst = BigDecimal.ZERO;
        /** The fee, its GST and what came back: they add up to {@link #total()}. */
        final List<InsightsPaymentRow> payments = new ArrayList<>();

        Charge(Transaction row, BankChargeWords.Kind kind, BigDecimal fee) {
            this.row = row;
            this.kind = kind;
            this.fee = fee;
            // "a low balance fee" is "Low balance fee" on a line of its own.
            String name = kind.words().replaceFirst("^an? ", "");
            payments.add(new InsightsPaymentRow(row.getId(), row.getTxnDate(),
                    Character.toUpperCase(name.charAt(0)) + name.substring(1), fee));
        }

        void addGst(Transaction tax, BigDecimal amount) {
            gst = gst.add(amount);
            payments.add(new InsightsPaymentRow(tax.getId(), tax.getTxnDate(), "GST", amount));
        }

        void giveBack(Transaction credit, BigDecimal fromFee, BigDecimal fromGst) {
            fee = fee.subtract(fromFee);
            gst = gst.subtract(fromGst);
            BigDecimal back = fromFee.add(fromGst);
            if (back.signum() > 0) {
                payments.add(new InsightsPaymentRow(credit.getId(), credit.getTxnDate(), "Given back", back.negate()));
            }
        }

        BigDecimal total() { return fee.add(gst); }

        boolean takesGst(Transaction tax) {
            return row.getAccountId().equals(tax.getAccountId())
                    && Math.abs(ChronoUnit.DAYS.between(row.getTxnDate(), tax.getTxnDate())) <= GST_WITHIN_DAYS
                    && gst.add(tax.getAmount()).compareTo(row.getAmount().multiply(GST_RATE).add(GST_ROUNDING)) <= 0;
        }

        String inWords() {
            BigDecimal named = fee.signum() > 0 ? fee : gst;
            String tax = fee.signum() > 0 && gst.signum() > 0 ? ", plus " + Rupees.format(gst) + " GST," : "";
            return (fee.signum() > 0 ? kind.words() : "GST") + " of " + Rupees.format(named) + tax
                    + " on " + row.getTxnDate().format(DAY_MONTH);
        }
    }

    static List<LookAtRowDto> bankCharges(Input in) {
        List<Charge> charges = new ArrayList<>();
        List<Transaction> taxes = new ArrayList<>();
        for (Transaction t : in.spendRows()) {
            if (t.getTxnType() != Transaction.Type.EXPENSE || t.isMadeByLedger() || t.getAccountId() == null
                    || t.getCounterpartyType() == CounterpartyType.BUSINESS || isPerson(in, t)) continue;
            BankChargeWords.Kind kind = kindOf(in, t);
            if (kind == BankChargeWords.Kind.GST) taxes.add(t);
            else if (kind != null) charges.add(new Charge(t, kind, in.netting().spendAmount(t)));
        }
        charges.sort(Comparator.comparing((Charge c) -> c.row.getTxnDate()));
        for (Transaction tax : taxes) {
            charges.stream().filter(c -> c.takesGst(tax))
                    .min(Comparator.comparingLong(c -> Math.abs(ChronoUnit.DAYS.between(c.row.getTxnDate(), tax.getTxnDate()))))
                    .ifPresent(c -> c.addGst(tax, in.netting().spendAmount(tax)));
        }
        in.allRows().stream()
                .filter(t -> t.getTxnType() == Transaction.Type.INCOME && t.getRefundOfTransactionId() == null
                        && t.getIsDuplicateOf() == null && t.getReconciliationStatus() != Transaction.ReconciliationStatus.SUPERSEDED
                        && MoneyBackWords.readsAsMoneyBack(t.getDescription()))
                .sorted(Comparator.comparing(Transaction::getTxnDate))
                .forEach(t -> giveBack(charges, t, kindOf(in, t)));

        Map<UUID, List<Charge>> byAccount = charges.stream()
                .filter(c -> isIn(in.month(), c.row) && c.total().signum() > 0)
                .collect(Collectors.groupingBy(c -> c.row.getAccountId(), LinkedHashMap::new, Collectors.toList()));
        List<LookAtRowDto> out = new ArrayList<>();
        byAccount.forEach((accountId, list) -> {
            BigDecimal total = list.stream().map(Charge::total).reduce(BigDecimal.ZERO, BigDecimal::add);
            out.add(LookAtRowDto.finding("bank-charge", "BANK_CHARGE",
                    accountId + "|" + in.month() + "|" + total.stripTrailingZeros().toPlainString(), null, total,
                    "Your " + (isCard(in, accountId) ? "card" : "bank") + " took " + Rupees.format(total) + " in charges.",
                    sentence(list), accountName(in, accountId),
                    list.stream().flatMap(c -> c.payments.stream()).toList()));
        });
        out.sort(Comparator.comparing(LookAtRowDto::total).reversed());
        return out;
    }

    /** Takes a credit off the charge it matches exactly, else off the latest ones before it. */
    private static void giveBack(List<Charge> charges, Transaction credit, BankChargeWords.Kind kind) {
        if (kind == null) return;
        boolean tax = kind == BankChargeWords.Kind.GST;
        List<Charge> before = new ArrayList<>(charges.stream()
                .filter(c -> c.row.getAccountId().equals(credit.getAccountId()) && (tax || c.kind == kind)
                        && !c.row.getTxnDate().isAfter(credit.getTxnDate())).toList());
        java.util.Collections.reverse(before);
        BigDecimal left = credit.getAmount();
        Predicate<Charge> exact = c -> (tax ? c.gst : c.fee).compareTo(credit.getAmount()) == 0
                || (!tax && c.total().compareTo(credit.getAmount()) == 0);
        before.sort(Comparator.comparing((Charge c) -> !exact.test(c)));
        for (Charge c : before) {
            BigDecimal fromFee = tax ? BigDecimal.ZERO : left.min(c.fee);
            BigDecimal fromGst = left.subtract(fromFee).min(c.gst);
            c.giveBack(credit, fromFee, fromGst);
            left = left.subtract(fromFee).subtract(fromGst);
        }
    }

    private static String sentence(List<Charge> charges) {
        List<String> parts = new ArrayList<>(charges.stream().limit(MAX_CHARGES_NAMED).map(Charge::inWords).toList());
        int more = charges.size() - parts.size();
        if (more > 0) parts.add(more + " more");
        String all = parts.size() == 1 ? parts.get(0)
                : String.join(", ", parts.subList(0, parts.size() - 1)) + " and " + parts.get(parts.size() - 1);
        return Character.toUpperCase(all.charAt(0)) + all.substring(1) + ".";
    }

    private static BankChargeWords.Kind kindOf(Input in, Transaction t) {
        return BankChargeWords.of(t.getDescription(), isCard(in, t.getAccountId()));
    }

    // ---- price change

    static List<LookAtRowDto> priceChanges(Input in) {
        LocalDate monthEnd = in.month().atEndOfMonth();
        Map<UUID, List<Transaction>> byPayee = in.spendRows().stream()
                .filter(t -> isPurchase(t) && !t.getTxnDate().isAfter(monthEnd))
                .sorted(Comparator.comparing(Transaction::getTxnDate))
                .collect(Collectors.groupingBy(Transaction::getMerchantId, LinkedHashMap::new, Collectors.toList()));
        List<LookAtRowDto> out = new ArrayList<>();
        byPayee.forEach((merchantId, payments) -> {
            if (payments.size() < 3) return;
            List<Transaction> last = payments.subList(payments.size() - 3, payments.size());
            Transaction latest = last.get(2);
            BigDecimal before = last.get(1).getAmount(), now = latest.getAmount(), rise = now.subtract(before);
            if (!isIn(in.month(), latest) || last.get(0).getAmount().compareTo(before) != 0
                    || rise.compareTo(RISE_MIN_RUPEES) < 0 || rise.compareTo(before.multiply(RISE_MIN_SHARE)) < 0
                    || last.stream().anyMatch(t -> !isIdentifiedShop(in, t) || t.isInternational() || isRefunded(in, t))
                    || !RecurringService.isMonthly(payments.stream().map(Transaction::getTxnDate).toList())) return;
            String payee = payeeName(in, merchantId, last);
            String first = last.get(0).getTxnDate().format(MONTH), second = last.get(1).getTxnDate().format(MONTH);
            out.add(LookAtRowDto.finding("price-change", "PRICE_CHANGE",
                    key("", payee, "|" + latest.getTxnDate() + "|" + now.stripTrailingZeros().toPlainString()), payee, now,
                    payee + " went from " + Rupees.format(before) + " to " + Rupees.format(now) + ".",
                    "It was " + Rupees.format(before) + " in " + (first.equals(second) ? first : first + " and " + second)
                            + ", and " + Rupees.format(now) + " in " + latest.getTxnDate().format(MONTH) + ".",
                    accountName(in, latest.getAccountId()),
                    last.reversed().stream().map(t -> payment(t, payee)).toList()));
        });
        out.sort(Comparator.comparing(LookAtRowDto::total).reversed());
        return out;
    }

    // ---- shared

    private static InsightsPaymentRow payment(Transaction t, String payee) {
        return new InsightsPaymentRow(t.getId(), t.getTxnDate(), payee, t.getAmount());
    }

    private static boolean isIn(YearMonth month, Transaction t) {
        return YearMonth.from(t.getTxnDate()).equals(month);
    }

    /** Money out to a named payee; the bank's own lines and the People ledger's rows are not purchases. */
    private static boolean isPurchase(Transaction t) {
        return t.getTxnType() == Transaction.Type.EXPENSE && !t.isMadeByLedger() && t.getMerchantId() != null
                && t.getAccountId() != null && !BankActivityCategory.namesBanksOwnCharge(t.getDescription());
    }

    private static boolean isPerson(Input in, Transaction t) {
        return t.getCounterpartyType() == CounterpartyType.PERSON
                || (t.getCounterpartyKey() != null && in.givenNames().containsKey(t.getCounterpartyKey()));
    }

    /** A payee known not to be a person: one we are not sure about may be. */
    private static boolean isIdentifiedShop(Input in, Transaction t) {
        return t.getCounterpartyType() != null && t.getCounterpartyType() != CounterpartyType.UNKNOWN && !isPerson(in, t)
                && in.merchantNames().containsKey(t.getMerchantId())
                && !MerchantNames.isRailPayment(payeeName(in, t.getMerchantId(), List.of(t)));
    }

    private static String payeeName(Input in, UUID merchantId, List<Transaction> payments) {
        return AdvancedReportService.merchantName(in.merchantNames().get(merchantId), payments, in.givenNames());
    }

    private static boolean isCard(Input in, UUID accountId) {
        Account a = in.accounts().get(accountId);
        return a != null && a.getAccountType() == Account.Type.CREDIT_CARD;
    }

    private static String accountName(Input in, UUID accountId) {
        Account a = in.accounts().get(accountId);
        return a == null ? null : a.getName();
    }

    /** The payee is cut, never the date or amount after it, so a long name cannot outgrow item_key (V388). */
    private static String key(String before, String payee, String after) {
        String name = payee.trim().toLowerCase(Locale.ROOT);
        return before + name.substring(0, Math.min(name.length(), 200)) + after;
    }

    private static <T> Comparator<T> newestFirst(java.util.function.Function<T, LocalDate> date,
                                                 java.util.function.Function<T, BigDecimal> amount) {
        return Comparator.comparing(date).thenComparing(amount).reversed();
    }
}
