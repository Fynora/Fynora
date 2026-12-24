package com.finora.util;

import java.util.regex.Pattern;

/**
 * Which charge a bank or card is billing for itself, for the Insights page's "Your bank took" row. Null when the
 * line does not plainly say so.
 *
 * <p>A list of its own: {@link BankActivityCategory#namesBanksOwnCharge} also matches card instalments and has no
 * words for a low balance, a returned cheque or a card's yearly fee. Narrow on purpose -- a missed charge is not
 * shown, a wrong one tells someone their bank took money it did not. So every kind needs a fee word, and lines about
 * a loan, an instalment or interest, or paid to a UPI id, are never a charge here.
 */
public final class BankChargeWords {

    public enum Kind {
        LOW_BALANCE("a low balance fee"),
        CHEQUE_RETURN("a cheque return fee"),
        FAILED_AUTO_DEBIT("a failed auto-debit fee"),
        SMS_ALERTS("an SMS alert fee"),
        CARD_ANNUAL("a card annual fee"),
        ATM("an ATM fee"),
        FOREIGN_CURRENCY("a foreign currency fee"),
        LATE_PAYMENT("a late payment fee"),
        OTHER("a bank charge"),
        /** The tax on one of the others; says nothing on its own. */
        GST("GST");

        private final String words;

        Kind(String words) { this.words = words; }

        /** As it stands inside a sentence: "a low balance fee". */
        public String words() { return words; }
    }

    private static final String FEE = "(?:chg|chgs|chrg|chrgs|charge|charges|fee|fees|penalty)\\b";
    /** Up to three words between what the fee is for and the fee word: "minimum balance non maintenance charges". */
    private static final String THEN_FEE = "(?: [a-z0-9]+){0,3} " + FEE;

    private static final Pattern UPI_ID = Pattern.compile("@\\s*[A-Za-z]");
    private static final Pattern NOT_A_CHARGE = Pattern.compile(
            "\\b(?:upi|emi|loan|interest|principal|instal?lments?|finance)\\b");

    private static final Pattern LOW_BALANCE = Pattern.compile("\\b(?:min(?:imum)? (?:avg |average )?bal(?:ance)?|amb|mab|qab"
            + "|non maint(?:enance)?|low bal(?:ance)?)" + THEN_FEE);
    private static final Pattern CHEQUE_RETURN = Pattern.compile("\\b(?:chq|chqs|cheque|cheques|check)"
            + " (?:ret|rtn|return|returned|bounce|bounced|dishonou?r|dishonou?red)" + THEN_FEE);
    private static final Pattern FAILED_AUTO_DEBIT = Pattern.compile("\\b(?:ach|ecs|nach|e mandate|emandate|auto debit|autodebit)"
            + " (?:(?:dr|debit) )?(?:ret|rtn|return|returned|bounce|bounced|fail|failed|failure)" + THEN_FEE);
    private static final Pattern SMS_ALERTS = Pattern.compile("\\bsms(?: alerts?)?" + THEN_FEE);
    private static final Pattern CARD_ANNUAL = Pattern.compile(
            "(?:\\b(?:debit|credit|atm) card|^card) (?:annual|yearly|amc|renewal)(?: amc| maintenance| membership)? " + FEE);
    private static final Pattern ATM = Pattern.compile("^atm (?:(?:txn|transaction|usage|wdl|withdrawal|decline) )?" + FEE);
    private static final Pattern FOREIGN_CURRENCY = Pattern.compile("\\b(?:(?:fcy|dcc|forex|foreign currency|fx) )?markup " + FEE
            + "|\\b(?:fcy|foreign currency) (?:(?:txn|transaction|conversion) )?" + FEE);
    /** From the start of the line only: further in, these words can be a payee's. */
    private static final Pattern OTHER = Pattern.compile("^(?:neft|rtgs|imps|cash handling|cash deposit|cash withdrawal|consolidated"
            + "|service|account maintenance|folio|ledger folio|cheque book|chq book|demand draft|stop payment)"
            + " (?:(?:txn|transaction|issue|outward|inward) )?" + FEE);
    /** A card's own statement leaves out what the fee is for; on a bank account the same words can be a school's or a club's. */
    private static final Pattern OWN_CARD_ANNUAL = Pattern.compile("^(?:annual|yearly|membership|joining|renewal)(?: membership)? " + FEE);
    private static final Pattern OWN_CARD_LATE = Pattern.compile("^late (?:payment )?" + FEE);
    private static final Pattern OWN_CARD_OTHER = Pattern.compile("^over ?limit " + FEE);
    private static final Pattern GST = Pattern.compile("\\b(?:gst|igst|cgst|sgst|utgst)\\b");

    private BankChargeWords() {}

    /** @param onCard whether the line is on a credit card's own statement */
    public static Kind of(String description, boolean onCard) {
        if (description == null || UPI_ID.matcher(description).find()) return null;
        String line = CategoryRules.normalize(description);
        if (NOT_A_CHARGE.matcher(line).find()) return null;
        if (LOW_BALANCE.matcher(line).find()) return Kind.LOW_BALANCE;
        if (CHEQUE_RETURN.matcher(line).find()) return Kind.CHEQUE_RETURN;
        if (FAILED_AUTO_DEBIT.matcher(line).find()) return Kind.FAILED_AUTO_DEBIT;
        if (SMS_ALERTS.matcher(line).find()) return Kind.SMS_ALERTS;
        if (CARD_ANNUAL.matcher(line).find()) return Kind.CARD_ANNUAL;
        if (ATM.matcher(line).find()) return Kind.ATM;
        if (FOREIGN_CURRENCY.matcher(line).find()) return Kind.FOREIGN_CURRENCY;
        if (OTHER.matcher(line).find()) return Kind.OTHER;
        if (onCard) {
            if (OWN_CARD_ANNUAL.matcher(line).find()) return Kind.CARD_ANNUAL;
            if (OWN_CARD_LATE.matcher(line).find()) return Kind.LATE_PAYMENT;
            if (OWN_CARD_OTHER.matcher(line).find()) return Kind.OTHER;
        }
        return GST.matcher(line).find() ? Kind.GST : null;
    }
}
