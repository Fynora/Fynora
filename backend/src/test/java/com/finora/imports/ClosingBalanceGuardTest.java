package com.finora.imports;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.finora.entity.Account;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Bug 02. The guard that stops a request-body number being assigned to {@code Account.balance}
 * without the imported transactions agreeing with it.
 *
 * <p>The cases that matter are the two failure directions, not the happy path: refusing a
 * corroborated balance would break every ordinary import, and accepting an uncorroborated one is
 * the bug itself.
 */
class ClosingBalanceGuardTest {

    /** Money HELD. Named rather than inlined so the liability cases below read as the contrast
     *  they are, and so a reader can see at a glance which convention each case is asserting. */
    private static final Account.Type SAVINGS = Account.Type.SAVINGS;

    /** Money OWED — the convention this guard used to get backwards for every card statement. */
    private static final Account.Type CREDIT_CARD = Account.Type.CREDIT_CARD;

    private static BigDecimal money(String v) {
        return new BigDecimal(v);
    }

    @Test
    @DisplayName("a closing balance the imported rows actually reach is applied")
    void corroboratedBalanceIsApplied() {
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000.00"), money("1500.00"), money("800.00"), money("300.00"), 5, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
        assertThat(decision.mayOverwriteAccountBalance()).isTrue();
    }

    @Test
    @DisplayName("BUG 02: a closing balance the rows do not reach is refused, not written")
    void uncorroboratedBalanceIsRefused() {
        // The reported reproduction: a client posts a balance unrelated to its own transactions.
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000.00"), money("99999999"), money("800.00"), money("300.00"), 5, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.mayOverwriteAccountBalance()).isFalse();
        assertThat(decision.details()).containsEntry("expectedClosingBalance", money("1500.00"));
        assertThat(decision.reason()).contains("off by");
    }

    @Test
    @DisplayName("scale differences are not disagreements -- 1500 and 1500.00 corroborate")
    void scaleDifferenceStillCorroborates() {
        // BigDecimal.equals would reject this; compareTo is what makes it pass. Getting this
        // wrong would refuse every statement whose parsed scale differs from its opening balance.
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000"), money("1500.00"), money("500.0"), money("0"), 3, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
    }

    @Test
    @DisplayName("excluding rows during review makes the stated balance uncheckable, so it is refused")
    void skippedRowsBlockTheWrite() {
        // Arithmetic that would otherwise pass -- the point is that a skipped row means Finora's
        // ledger will not reach the statement's balance even when the statement itself is correct.
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000.00"), money("1500.00"), money("800.00"), money("300.00"), 4, 1);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.reason()).contains("excluded during review");
    }

    @Test
    @DisplayName("no stated opening balance means the claim cannot be tested, so it is refused")
    void missingOpeningBalanceIsRefused() {
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                null, money("1500.00"), money("800.00"), money("300.00"), 5, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.mayOverwriteAccountBalance()).isFalse();
    }

    @Test
    @DisplayName("no stated closing balance is nothing to apply -- unchanged from before the guard")
    void absentClosingBalanceIsNotApplicable() {
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000.00"), null, money("800.00"), money("300.00"), 5, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.NOT_APPLICABLE);
        assertThat(decision.mayOverwriteAccountBalance()).isFalse();
    }

    @Test
    @DisplayName("an import that wrote no rows corroborates nothing")
    void noImportedRowsIsNotApplicable() {
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000.00"), money("1500.00"), BigDecimal.ZERO, BigDecimal.ZERO, 0, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.NOT_APPLICABLE);
    }

    @Test
    @DisplayName("a credit-only statement corroborates without a debit total")
    void nullTotalsAreTreatedAsZero() {
        var decision = ClosingBalanceGuard.assess(SAVINGS,
                money("1000.00"), money("1800.00"), money("800.00"), null, 2, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
    }

    // ---------------------------------------------------------------- liability accounts (BH-004)

    @Test
    @DisplayName("BH-004: a credit-card statement whose rows reach its stated closing balance is corroborated")
    void creditCardStatementIsReadWithTheLiabilityConvention() {
        // A real card statement: 5,000 outstanding at the start, a 2,000 purchase (EXPENSE, a
        // debit), a 3,000 bill payment (INCOME, a credit). The issuer prints 4,000 outstanding.
        //
        // Under the asset formula this guard used to apply unconditionally, expectedClosing came
        // out at 6,000 and the user was told their statement was "off by 2000.00" -- on a
        // statement that adds up perfectly. Every card import hit this, and the consequence was
        // not just the wrong message: an UNCORROBORATED verdict means the stated closing balance
        // is never written, so no credit card in the product ever had an authoritative balance.
        var decision = ClosingBalanceGuard.assess(CREDIT_CARD,
                money("5000.00"), money("4000.00"), money("3000.00"), money("2000.00"), 2, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
        assertThat(decision.mayOverwriteAccountBalance()).isTrue();
        assertThat(decision.details()).containsEntry("expectedClosingBalance", money("4000.00"));
        assertThat(decision.details())
                .as("the report has to say which convention it read the account under")
                .containsEntry("balanceConvention", "OWED");
    }

    @Test
    @DisplayName("BH-004: the two conventions genuinely disagree, so the guard cannot pick either by default")
    void theSameFiguresGiveOppositeVerdictsPerAccountType() {
        // The same numbers, read as an asset. This is what the guard used to compute for the card
        // above -- so it is not that one convention is stricter, it is that applying the wrong one
        // inverts the answer. A guard that defaulted would be wrong for half the product.
        var asAsset = ClosingBalanceGuard.assess(SAVINGS,
                money("5000.00"), money("4000.00"), money("3000.00"), money("2000.00"), 2, 0);

        assertThat(asAsset.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(asAsset.details()).containsEntry("expectedClosingBalance", money("6000.00"));
        assertThat(asAsset.details()).containsEntry("balanceConvention", "HELD");
    }

    @Test
    @DisplayName("a card whose rows do not reach its stated balance is still refused")
    void creditCardStatementThatDoesNotAddUpIsStillRefused() {
        // The fix must not turn the guard off for cards -- Bug 02's whole point is that an
        // uncorroborated balance is not written, and that has to keep holding on liabilities.
        var decision = ClosingBalanceGuard.assess(CREDIT_CARD,
                money("5000.00"), money("99999.00"), money("3000.00"), money("2000.00"), 2, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.mayOverwriteAccountBalance()).isFalse();
    }

    @Test
    @DisplayName("a card carrying a credit balance corroborates without special handling")
    void aCreditBalanceOnACardNeedsNoSpecialCase() {
        // An overpayment or a refund landing after the bill was settled leaves the issuer owing
        // the customer: outstanding 500, a 700 refund credit, closing -200. AccountBalanceConvention
        // deliberately does not clamp that (a card the issuer owes you does increase net worth),
        // and the corroboration arithmetic must not either.
        var decision = ClosingBalanceGuard.assess(CREDIT_CARD,
                money("500.00"), money("-200.00"), money("700.00"), money("0.00"), 1, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
    }

    @Test
    @DisplayName("a vanished account falls back to the asset convention and changes nothing")
    void aNullAccountTypeIsTheOldBehaviourAndIsHarmless() {
        // null only when the account was deleted between resolution and this call. There is no row
        // left to write a balance onto, so the verdict is moot -- but it must not throw.
        var decision = ClosingBalanceGuard.assess(null,
                money("1000.00"), money("1500.00"), money("800.00"), money("300.00"), 5, 0);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
        assertThat(decision.details()).containsEntry("balanceConvention", "HELD");
    }
    // ---- Rows left out because the account's ledger already holds them ----

    private static ClosingBalanceGuard.AlreadyInLedger inLedger(int rows, String credits, String debits) {
        return new ClosingBalanceGuard.AlreadyInLedger(rows, money(credits), money(debits));
    }

    @Test
    @DisplayName("rows left out only because the ledger already holds them corroborate when the arithmetic matches")
    void duplicatesOnlySkipped_corroborates() {
        // Opening 10000; three rows already held (5000 in, 2400 out) and one imported (150 out):
        // 10000 + 5000 - 2400 - 150 = 12450.
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("12450.00"),
                money("0.00"), money("150.00"), 1, 3, inLedger(3, "5000.00", "2400.00"));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
        assertThat(decision.reason()).contains("3 row(s) already in Fynora");
        assertThat(decision.details())
                .containsEntry("totalCredits", money("5000.00"))
                .containsEntry("totalDebits", money("2550.00"))
                .containsEntry("rowsAlreadyInLedger", 3);
    }

    @Test
    @DisplayName("without the held rows counted, the same statement is uncorroborated -- the old behaviour")
    void sameStatementWithoutLedgerRows_isUncorroborated() {
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("12450.00"),
                money("0.00"), money("150.00"), 1, 3);

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.reason()).startsWith("3 row(s) were excluded during review");
    }

    @Test
    @DisplayName("a mix of held rows and a row genuinely left out stays uncorroborated, naming only the missing one")
    void duplicatesAndGenuinelyExcluded_staysUncorroborated() {
        // Even with closing set to what all five rows reach, the one missing row is a gap.
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("11950.00"),
                money("0.00"), money("150.00"), 1, 4, inLedger(3, "5000.00", "2400.00"));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.reason()).startsWith("1 row(s) were excluded during review");
        assertThat(decision.details()).containsEntry("rowsSkipped", 4).containsEntry("rowsAlreadyInLedger", 3);
    }

    @Test
    @DisplayName("held rows that do not reach the closing balance are still uncorroborated")
    void duplicatesOnlySkipped_arithmeticOff_isUncorroborated() {
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("12500.00"),
                money("0.00"), money("150.00"), 1, 3, inLedger(3, "5000.00", "2400.00"));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.reason()).contains("already in Fynora").contains("off by 50.00");
    }

    @Test
    @DisplayName("held rows on a card follow the card's convention")
    void duplicatesOnlySkipped_onACard_corroborates() {
        // Owed 1000; held rows: 600 purchases, 200 refund; imported: 100 purchase.
        // 1000 + 600 + 100 - 200 = 1500.
        var decision = ClosingBalanceGuard.assess(CREDIT_CARD, money("1000.00"), money("1500.00"),
                money("0.00"), money("100.00"), 1, 2, inLedger(2, "200.00", "600.00"));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.CORROBORATED);
    }

    @Test
    @DisplayName("nothing imported stays not applicable even when every left-out row is held")
    void nothingImported_staysNotApplicable() {
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("12600.00"),
                money("0.00"), money("0.00"), 0, 3, inLedger(3, "5000.00", "2400.00"));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.NOT_APPLICABLE);
    }

    @Test
    @DisplayName("more held rows than rows left out is a caller bug, refused")
    void moreHeldThanSkipped_isRefused() {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ClosingBalanceGuard.assess(SAVINGS,
                        money("10000.00"), money("12450.00"), money("0.00"), money("150.00"), 1, 2,
                        inLedger(3, "5000.00", "2400.00")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("AlreadyInLedger.of sums money in and money out the way the import loop does")
    void alreadyInLedgerOf_sumsByDirection() {
        var rows = java.util.List.of(
                new com.finora.dto.ImportDto.ConfirmedRow(java.time.LocalDate.of(2026, 12, 1), "SALARY CREDIT",
                        money("5000.00"), "INCOME", "Other", false, "rule", null, true, null, null, false),
                new com.finora.dto.ImportDto.ConfirmedRow(java.time.LocalDate.of(2026, 12, 2), "GROCERY STORE",
                        money("400.00"), "EXPENSE", "Other", false, "rule", null, true, null, null, false));

        var held = ClosingBalanceGuard.AlreadyInLedger.of(rows);

        assertThat(held.rows()).isEqualTo(2);
        assertThat(held.credits()).isEqualByComparingTo("5000.00");
        assertThat(held.debits()).isEqualByComparingTo("400.00");
    }
    @Test
    @DisplayName("rows held only by a same-period statement that may be replaced keep the balance unapplied, saying why")
    void heldOnlyByReplaceable_isUncorroboratedWithItsOwnReason() {
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("12450.00"),
                money("0.00"), money("150.00"), 1, 3,
                new ClosingBalanceGuard.AlreadyInLedger(0, money("0"), money("0"), 3));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.reason()).startsWith("3 row(s) left out are held only by your other statement");
        assertThat(decision.details()).containsEntry("rowsHeldOnlyByReplaceable", 3);
    }

    @Test
    @DisplayName("a missing row is reported ahead of rows held only by a replaceable statement")
    void missingRowWinsOverReplaceableReason() {
        var decision = ClosingBalanceGuard.assess(SAVINGS, money("10000.00"), money("12450.00"),
                money("0.00"), money("150.00"), 1, 4,
                new ClosingBalanceGuard.AlreadyInLedger(2, money("5000.00"), money("400.00"), 1));

        assertThat(decision.verdict()).isEqualTo(ClosingBalanceGuard.Verdict.UNCORROBORATED);
        assertThat(decision.reason()).startsWith("1 row(s) were excluded during review");
    }

    @Test
    @DisplayName("held plus replaceable rows beyond rows skipped is a caller bug, refused")
    void heldPlusReplaceableBeyondSkipped_isRefused() {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ClosingBalanceGuard.assess(SAVINGS,
                        money("10000.00"), money("12450.00"), money("0.00"), money("150.00"), 1, 3,
                        new ClosingBalanceGuard.AlreadyInLedger(2, money("5000.00"), money("400.00"), 2)))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
