package com.finora.imports.naming;

import com.finora.entity.Account;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The name Fynora gives a saved statement, worked out each time it is read. See
 * docs/superpowers/specs/2026-12-21-statement-names-and-summary-pdf-design.md.
 *
 * <p>Two lines for the app ({@link #title}, {@link #subtitle}) and two download file names
 * ({@link #originalFileName}, {@link #summaryFileName}). Everything here depends only on the
 * statement and its own account, never on the person's other statements, so adding or deleting
 * one statement never renames another.
 *
 * <p>Pure: no Spring, no database. The caller resolves the bank's short label
 * ({@link com.finora.util.BankRegistry#statementLabel}) and passes plain values.
 */
public record StatementName(String title, String subtitle, String originalFileName, String summaryFileName) {

    /** Upload month is read in India time, so an upload at 11:45 pm IST on 31 Dec says Dec. */
    static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

    /** Longest period that is still treated as a real statement period; anything longer is taken
     *  as a broken period and named by its upload month instead of a misleading range. */
    static final int MAX_PLAUSIBLE_DAYS = 400;

    /** One month or one card cycle, both end days counted. */
    static final int MONTH_MIN_DAYS = 28;
    static final int MONTH_MAX_DAYS = 35;

    static final int MAX_FILE_NAME_LENGTH = 80;

    /** Fixed English month abbreviations. Not DateTimeFormatter's "MMM": its English text for
     *  September has changed between JDK releases ("Sep" / "Sept"), and a name must not change when
     *  the JDK does. */
    private static final String[] MONTHS =
            {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};

    private static final String DASH = "\u2013";

    static final String REPLACED = "Replaced";

    /**
     * @param bankLabel     the bank's short label for statements, or null when the bank is unknown
     * @param accountType   the account's type; never null for a saved statement's account
     * @param productType   {@code Account.productType} (CURRENT, OVERDRAFT, ...), or null
     * @param maskedNumber  {@code Account.accountNumberMasked}, or null
     * @param periodStart   statement period start, or null
     * @param periodEnd     statement period end, or null
     * @param importedAt    when the statement was saved; used only when the period is missing or broken
     * @param sourceFormat  {@code StatementImport.sourceFormat}: "PDF" or "CSV"
     */
    public static StatementName of(String bankLabel, Account.Type accountType, String productType,
                                   String maskedNumber, LocalDate periodStart, LocalDate periodEnd,
                                   Instant importedAt, String sourceFormat) {
        return of(bankLabel, accountType, productType, maskedNumber, periodStart, periodEnd, importedAt,
                sourceFormat, false);
    }

    /**
     * @param replaced the statement was replaced by a later upload of the same period
     *                 ({@code StatementImport.supersededBy}). It stays in the history beside its
     *                 replacement, so without this the two would carry the same name: the subtitle
     *                 ends "· Replaced" and both file names say "Replaced".
     */
    public static StatementName of(String bankLabel, Account.Type accountType, String productType,
                                   String maskedNumber, LocalDate periodStart, LocalDate periodEnd,
                                   Instant importedAt, String sourceFormat, boolean replaced) {
        String label = bankLabel == null || bankLabel.isBlank() ? null : bankLabel.strip();
        String last4 = lastFour(maskedNumber);
        Kind kind = kindOf(accountType, productType);

        List<String> titleParts = new ArrayList<>();
        if (label != null) titleParts.add(label);
        titleParts.add(kind.label);
        if (last4 != null) titleParts.add("\u2022\u2022" + last4);
        String title = String.join(" ", titleParts);

        Period p = Period.of(periodStart, periodEnd, importedAt);

        List<String> fileParts = new ArrayList<>();
        fileParts.add("Fynora");
        if (label != null) fileParts.add(slug(label));
        fileParts.add(kind.letter);
        if (last4 != null) fileParts.add(last4);
        fileParts.add(p.fileText);
        if (replaced) fileParts.add(REPLACED);
        String base = fit(fileParts);

        String extension = "CSV".equalsIgnoreCase(sourceFormat) ? ".csv" : ".pdf";
        String subtitle = replaced ? p.subtitle + " \u00B7 " + REPLACED : p.subtitle;
        return new StatementName(title, subtitle, base + extension, base + "_Summary.pdf");
    }

    /** The last four characters of the masked number, only when all four are digits. */
    static String lastFour(String masked) {
        if (masked == null) return null;
        String s = masked.strip();
        if (s.length() < 4) return null;
        String tail = s.substring(s.length() - 4);
        for (int i = 0; i < 4; i++) {
            if (tail.charAt(i) < '0' || tail.charAt(i) > '9') return null;
        }
        return tail;
    }

    enum Kind {
        SAVINGS("Savings", "S"),
        CURRENT("Current", "C"),
        OVERDRAFT("Overdraft", "OD"),
        CREDIT_CARD("Credit Card", "CC"),
        WALLET("Wallet", "W"),
        INVESTMENT("Investment", "INV");

        final String label;
        final String letter;

        Kind(String label, String letter) {
            this.label = label;
            this.letter = letter;
        }
    }

    /** A current or overdraft account is stored as {@code Account.Type.SAVINGS} with its real kind
     *  in {@code productType} (see FinancialProductType), so that column decides when it says so. */
    static Kind kindOf(Account.Type type, String productType) {
        if (type == null) return Kind.SAVINGS;
        return switch (type) {
            case SAVINGS -> {
                if ("CURRENT".equals(productType)) yield Kind.CURRENT;
                if ("OVERDRAFT".equals(productType)) yield Kind.OVERDRAFT;
                yield Kind.SAVINGS;
            }
            case CREDIT_CARD -> Kind.CREDIT_CARD;
            case WALLET -> Kind.WALLET;
            case INVESTMENT -> Kind.INVESTMENT;
        };
    }

    /** Letters and digits kept; every other run of characters becomes one "-". "Bank" if nothing is left. */
    static String slug(String label) {
        String s = label.replaceAll("[^A-Za-z0-9]+", "-").replaceAll("^-+|-+$", "");
        return s.isEmpty() ? "Bank" : s;
    }

    /** Joins the parts with "_", shortening only the bank part if the whole would pass the limit
     *  (the limit counts the longest extension, "_Summary.pdf"). */
    private static String fit(List<String> parts) {
        int budget = MAX_FILE_NAME_LENGTH - "_Summary.pdf".length();
        String joined = String.join("_", parts);
        if (joined.length() <= budget || parts.size() < 2) return joined;
        int over = joined.length() - budget;
        String bank = parts.get(1);
        String shorter = bank.substring(0, Math.max(1, bank.length() - over)).replaceAll("-+$", "");
        List<String> copy = new ArrayList<>(parts);
        copy.set(1, shorter);
        return String.join("_", copy);
    }

    private record Period(String subtitle, String fileText) {

        static Period of(LocalDate start, LocalDate end, Instant importedAt) {
            if (start == null || end == null || end.isBefore(start)) return uploaded(importedAt);
            long days = ChronoUnit.DAYS.between(start, end) + 1;
            if (days > MAX_PLAUSIBLE_DAYS) return uploaded(importedAt);

            if (days == 1) {
                return new Period(day(end) + " " + end.getYear(), dayFile(end) + end.getYear());
            }
            if (days >= MONTH_MIN_DAYS && days <= MONTH_MAX_DAYS) {
                return new Period(month(end) + " " + end.getYear() + " statement", month(end) + end.getYear());
            }
            if (days < MONTH_MIN_DAYS) {
                if (start.getYear() != end.getYear()) {
                    return new Period(day(start) + " " + start.getYear() + " " + DASH + " " + day(end) + " " + end.getYear(),
                            dayFile(start) + start.getYear() + "-" + dayFile(end) + end.getYear());
                }
                if (start.getMonth() != end.getMonth()) {
                    return new Period(day(start) + " " + DASH + " " + day(end) + " " + end.getYear(),
                            dayFile(start) + "-" + dayFile(end) + end.getYear());
                }
                return new Period(start.getDayOfMonth() + DASH + end.getDayOfMonth() + " " + month(end) + " " + end.getYear(),
                        start.getDayOfMonth() + "-" + end.getDayOfMonth() + month(end) + end.getYear());
            }
            // Longer than one cycle: the months it covers.
            if (start.getYear() != end.getYear()) {
                return new Period(month(start) + " " + start.getYear() + " " + DASH + " " + month(end) + " " + end.getYear(),
                        month(start) + start.getYear() + "-" + month(end) + end.getYear());
            }
            return new Period(month(start) + " " + DASH + " " + month(end) + " " + end.getYear(),
                    month(start) + "-" + month(end) + end.getYear());
        }

        private static Period uploaded(Instant importedAt) {
            LocalDate d = (importedAt == null ? Instant.now() : importedAt).atZone(INDIA).toLocalDate();
            return new Period("Uploaded " + month(d) + " " + d.getYear(), "Uploaded-" + month(d) + d.getYear());
        }

        private static String month(LocalDate d) {
            return MONTHS[d.getMonthValue() - 1];
        }

        private static String day(LocalDate d) {
            return d.getDayOfMonth() + " " + month(d);
        }

        private static String dayFile(LocalDate d) {
            return d.getDayOfMonth() + month(d);
        }
    }

    @Override
    public String toString() {
        return String.format(Locale.ROOT, "%s | %s | %s", title, subtitle, originalFileName);
    }
}
