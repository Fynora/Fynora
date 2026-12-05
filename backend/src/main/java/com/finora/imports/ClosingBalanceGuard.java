package com.finora.imports;

import com.finora.accounts.AccountBalanceConvention;
import com.finora.entity.Account;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Decides whether a claimed closing balance may be written onto an account's balance.
 *
 * <p><b>Reusable validation rule, not a point patch.</b> {@code ImportService.confirm} took
 * {@code request.statementClosingBalance()} — a field off the HTTP request body — and assigned it
 * directly to {@code Account.balance}, with no check that it had anything to do with the
 * transactions being imported alongside it. Every derived financial figure in the product reads
 * that column: net worth, the dashboard's liquid/assets/liabilities tiles, the health score's
 * debt-utilisation and emergency-fund components, and the low-balance notification threshold.
 *
 * <h2>What "corroborated" means here</h2>
 * The same arithmetic {@link StatementTotalsValidator} already applies to a staged statement — but
 * <b>read through the account's own sign convention</b>, which this class originally did not do:
 *
 * <pre>
 *   asset      (savings, wallet, investment):  opening + Σ(credits) − Σ(debits) == closing
 *   liability  (credit card, balance = OWED):  opening + Σ(debits)  − Σ(credits) == closing
 * </pre>
 *
 * <p>The single formula lives in {@link com.finora.accounts.AccountBalanceConvention}, not here.
 * Writing it inline was how this class came to hold the fourth hand-copy of a rule that class
 * exists to own, and to hold it backwards for cards: every correct credit-card statement was
 * reported {@code UNCORROBORATED}, off by exactly {@code 2 × (credits − debits)}, and no card ever
 * had its stated closing balance applied.
 *
 * <p>The totals are summed over the rows that are <em>actually being imported</em>, not over the
 * whole staged file, which is what makes this a real check rather than a restatement. Rows the user
 * left out because the account's ledger already holds them count as present (see
 * {@link AlreadyInLedger}): the ledger does contain them. If the
 * transactions Finora is about to hold do not reach the claimed balance, then writing that balance
 * would leave {@code Account.balance} disagreeing with the sum of the ledger underneath it — and
 * nothing in the product ever recomputes it, so the disagreement is permanent and silent.
 *
 * <h2>Why this is a data-integrity guard and not an authorization one</h2>
 * Worth being precise, because it changes what this can and cannot promise. A caller who wants
 * their balance to read some number can still get it by importing transactions that genuinely sum
 * to it — and that is correct, because those are then real ledger entries in their own account.
 * {@code ImportService.resolveTargetAccount} already enforces that the account belongs to the
 * caller. What this stops is the case where the balance and the transactions disagree, which is
 * always a defect: either the parser misread the statement, the user excluded rows, or a client
 * sent a number it made up.
 *
 * <h2>Refusing is the safe direction</h2>
 * An uncorroborated balance is not applied and the import proceeds with a warning. That leaves the
 * account balance where it was — the same outcome as today's behaviour when a statement states no
 * closing balance at all, so this adds no new failure mode. It does NOT attempt to compute a
 * better balance from the ledger; that is a separate, larger question about which source of truth
 * owns the column, and answering it inside a bug fix would be a change of design rather than a
 * correction.
 */
public final class ClosingBalanceGuard {

    /** Stable machine identifier, matching {@link StatementTotalsValidator#RULE}'s convention —
     *  it must not track the wording of any message. */
    public static final String RULE = "CLOSING_BALANCE_CORROBORATION";

    private ClosingBalanceGuard() {}

    public enum Verdict {
        /** The imported rows reach the claimed closing balance. Safe to write. */
        CORROBORATED,
        /** The rows and the claimed balance disagree, or the claim cannot be tested. Do not write. */
        UNCORROBORATED,
        /** No balance was claimed, so there is nothing to apply and nothing to check. */
        NOT_APPLICABLE
    }

    /**
     * @param details machine-readable evidence for the verdict, in the shape
     *                {@code StatementTotalsValidator} already uses for its findings, so an
     *                operator reading an import warning and one reading a verification finding see
     *                the same field names.
     */
    public record Decision(Verdict verdict, String reason, Map<String, Object> details) {

        /** The single question {@code ImportService} asks. Written as a method rather than an
         *  enum comparison at the call site so that adding a verdict cannot silently change which
         *  branch a caller takes. */
        public boolean mayOverwriteAccountBalance() {
            return verdict == Verdict.CORROBORATED;
        }
    }

    /**
     * Assesses a claimed closing balance against the rows actually being imported.
     *
     * @param accountType     the account being imported into. Deliberately the first parameter:
     *                        whether a debit raises or lowers the closing balance is a property of
     *                        the account, and a caller that does not have to supply it is a caller
     *                        that can silently get a card backwards. {@code null} only when the
     *                        account was deleted between resolution and this call, in which case
     *                        the asset convention applies and the verdict is moot — there is no
     *                        row left to write a balance onto
     * @param openingBalance  as stated on the statement; null when it stated none
     * @param closingBalance  the claim under test; null means nothing is being claimed
     * @param totalCredits    summed over imported rows only, absolute values
     * @param totalDebits     summed over imported rows only, absolute values
     * @param rowsImported    how many rows are actually being written
     * @param rowsSkipped     how many the user excluded during review
     */
    public static Decision assess(Account.Type accountType,
                                   BigDecimal openingBalance, BigDecimal closingBalance,
                                   BigDecimal totalCredits, BigDecimal totalDebits,
                                   int rowsImported, int rowsSkipped) {
        return assess(accountType, openingBalance, closingBalance, totalCredits, totalDebits,
                rowsImported, rowsSkipped, AlreadyInLedger.NONE);
    }

    /**
     * Excluded rows the account's ledger already holds, and what they move: the statement's
     * closing balance describes them, and so does the ledger, so they are not a gap.
     *
     * <p>A statement that overlaps an earlier import re-lists rows Finora already has, and the
     * review screen offers to leave them out rather than add them twice. Treating those as missing
     * refused every such statement's closing balance and, through the same check, let an earlier
     * statement's closing balance replace a correct opening balance. Which rows qualify is decided
     * against the target account's own ledger by {@code DuplicateDetector.excludedRowsAlreadyOnAccount},
     * never by the client.
     *
     * @param credits absolute values, rows that are money in
     * @param debits  absolute values, rows that are money out
     * @param heldOnlyByReplaceable excluded rows held only by a statement for exactly the same
     *                period, which the user may supersede with this one -- that would mark those
     *                rows superseded, so they are in Fynora now but cannot vouch for this
     *                statement's closing balance. Not in {@code rows}/{@code credits}/{@code debits}.
     */
    public record AlreadyInLedger(int rows, BigDecimal credits, BigDecimal debits, int heldOnlyByReplaceable) {

        public static final AlreadyInLedger NONE = new AlreadyInLedger(0, BigDecimal.ZERO, BigDecimal.ZERO, 0);

        /** Rows that count as present, and none held only by a replaceable statement. */
        public AlreadyInLedger(int rows, BigDecimal credits, BigDecimal debits) {
            this(rows, credits, debits, 0);
        }

        /** Summed with the import loop's own convention: {@code INCOME} is a credit, anything else
         *  a debit. */
        public static AlreadyInLedger of(java.util.List<com.finora.dto.ImportDto.ConfirmedRow> rows) {
            return of(rows, java.util.List.of());
        }

        public static AlreadyInLedger of(java.util.List<com.finora.dto.ImportDto.ConfirmedRow> held,
                                         java.util.List<com.finora.dto.ImportDto.ConfirmedRow> heldOnlyByReplaceable) {
            BigDecimal credits = BigDecimal.ZERO;
            BigDecimal debits = BigDecimal.ZERO;
            for (com.finora.dto.ImportDto.ConfirmedRow row : held) {
                if ("INCOME".equals(row.type())) credits = credits.add(row.amount());
                else debits = debits.add(row.amount());
            }
            return new AlreadyInLedger(held.size(), credits, debits, heldOnlyByReplaceable.size());
        }

        /** Every excluded row Fynora already holds, counted or not -- what the user is told. */
        public int rowsInFynora() {
            return rows + heldOnlyByReplaceable;
        }
    }

    /**
     * As {@link #assess(Account.Type, BigDecimal, BigDecimal, BigDecimal, BigDecimal, int, int)},
     * with the excluded rows the ledger already holds counted as present.
     *
     * @param alreadyInLedger a subset of the {@code rowsSkipped} rows. Only the rest, the rows
     *                        genuinely missing from the ledger, are a gap; the arithmetic is run
     *                        over the imported rows and these together.
     */
    public static Decision assess(Account.Type accountType,
                                   BigDecimal openingBalance, BigDecimal closingBalance,
                                   BigDecimal totalCredits, BigDecimal totalDebits,
                                   int rowsImported, int rowsSkipped, AlreadyInLedger alreadyInLedger) {
        AlreadyInLedger present = alreadyInLedger == null ? AlreadyInLedger.NONE : alreadyInLedger;
        if (present.rows() < 0 || present.heldOnlyByReplaceable() < 0 || present.rowsInFynora() > rowsSkipped) {
            throw new IllegalArgumentException("alreadyInLedger must count between 0 and rowsSkipped ("
                    + rowsSkipped + ") rows, was " + present.rows() + " + " + present.heldOnlyByReplaceable());
        }
        int rowsMissing = rowsSkipped - present.rowsInFynora();
        Map<String, Object> details = new LinkedHashMap<>();

        if (closingBalance == null) {
            return new Decision(Verdict.NOT_APPLICABLE,
                    "The statement stated no closing balance.", details);
        }
        details.put("closingBalance", closingBalance);

        if (rowsImported <= 0) {
            return new Decision(Verdict.NOT_APPLICABLE,
                    "No transactions were imported, so there is nothing to corroborate against.",
                    details);
        }

        // An excluded row missing from the ledger is a real gap in the arithmetic, not a rounding
        // nuisance: the statement's closing balance accounts for it and Finora's ledger will not.
        // Applying the balance anyway is precisely how the column comes to disagree with the
        // transactions beneath it. A row the ledger already holds is no such gap.
        if (rowsMissing > 0) {
            details.put("rowsSkipped", rowsSkipped);
            if (present.rows() > 0) details.put("rowsAlreadyInLedger", present.rows());
            return new Decision(Verdict.UNCORROBORATED,
                    rowsMissing + " row(s) were excluded during review, so the statement's closing "
                            + "balance is not the balance these transactions reach.", details);
        }
        if (present.heldOnlyByReplaceable() > 0) {
            details.put("rowsSkipped", rowsSkipped);
            details.put("rowsHeldOnlyByReplaceable", present.heldOnlyByReplaceable());
            return new Decision(Verdict.UNCORROBORATED,
                    present.heldOnlyByReplaceable() + " row(s) left out are held only by your other statement "
                            + "for this same period, so the statement's closing balance was not applied "
                            + "while that statement might be replaced.", details);
        }

        if (openingBalance == null) {
            return new Decision(Verdict.UNCORROBORATED,
                    "The statement stated no opening balance, so its closing balance cannot be "
                            + "checked against the imported transactions.", details);
        }

        BigDecimal credits = (totalCredits == null ? BigDecimal.ZERO : totalCredits).add(present.credits());
        BigDecimal debits = (totalDebits == null ? BigDecimal.ZERO : totalDebits).add(present.debits());
        BigDecimal expectedClosing = AccountBalanceConvention.expectedClosingBalance(
                accountType, openingBalance, credits, debits);
        BigDecimal difference = closingBalance.subtract(expectedClosing);

        details.put("openingBalance", openingBalance);
        details.put("totalCredits", credits);
        details.put("totalDebits", debits);
        details.put("expectedClosingBalance", expectedClosing);
        details.put("difference", difference);
        // totalCredits/totalDebits above include these rows; recorded so the evidence says so.
        if (present.rows() > 0) {
            details.put("rowsAlreadyInLedger", present.rows());
            details.put("alreadyInLedgerCredits", present.credits());
            details.put("alreadyInLedgerDebits", present.debits());
        }
        // Which convention produced expectedClosingBalance. An operator reading a warning needs to
        // know whether the guard understood the account as money held or money owed -- getting that
        // wrong is what this finding was, and a report that does not say cannot be checked.
        details.put("balanceConvention",
                AccountBalanceConvention.isLiability(accountType) ? "OWED" : "HELD");

        // compareTo, never equals: BigDecimal.equals is scale-sensitive, so "1500.00" and "1500"
        // are unequal under it. This is the trap MoneyMath exists to name, and getting it wrong
        // here would reject every correct statement whose parsed scale differs from its opening
        // balance's.
        if (difference.signum() == 0) {
            return new Decision(Verdict.CORROBORATED, present.rows() > 0
                    ? "The imported transactions, with the " + present.rows() + " row(s) already in "
                            + "Fynora, reach the statement's closing balance."
                    : "The imported transactions reach the statement's closing balance.", details);
        }

        return new Decision(Verdict.UNCORROBORATED,
                (present.rows() > 0
                        ? "The imported transactions, with the " + present.rows() + " row(s) already in "
                                + "Fynora, do not reach the statement's closing balance "
                        : "The imported transactions do not reach the statement's closing balance ")
                        + "(off by " + difference.abs().toPlainString() + ").", details);
    }
}
