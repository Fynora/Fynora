package com.finora.entity;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A card bill linked to the card statement it pays is out of spending, so it stops waiting for a
 * category, and unlinking gives back exactly the flag the link took -- what
 * TransactionTransferReviewTest checks for a linked own-account transfer. Found 2026-11-27: a
 * linked card bill kept "needs review", so Quick sort and "Sort with AI" kept asking about it.
 */
class TransactionCardBillLinkTest {

    private static Transaction waiting() {
        Transaction t = new Transaction();
        t.setNeedsCategoryReview(true);
        return t;
    }

    @Test
    void linkingAWaitingBillClearsItsReview() {
        Transaction t = waiting();
        t.setCardBillLinked(true);
        assertThat(t.isCardBillLinked()).isTrue();
        assertThat(t.isNeedsCategoryReview()).isFalse();
        assertThat(t.isReviewClearedByCardBillLink()).isTrue();
    }

    @Test
    void unlinkingPutsTheReviewBack() {
        Transaction t = waiting();
        t.setCardBillLinked(true);
        t.setCardBillLinked(false);
        assertThat(t.isCardBillLinked()).isFalse();
        assertThat(t.isNeedsCategoryReview()).isTrue();
        assertThat(t.isReviewClearedByCardBillLink()).isFalse();
    }

    @Test
    void unlinkKeepsACategoryChosenByHand() {
        Transaction t = waiting();
        t.setCardBillLinked(true);
        t.setCategoryManuallySet(true);
        t.setCardBillLinked(false);
        assertThat(t.isNeedsCategoryReview()).isFalse();
    }

    @Test
    void aBillThatWasNotWaitingChangesNothingOnUnlink() {
        Transaction t = new Transaction();
        t.setCardBillLinked(true);
        t.setCardBillLinked(false);
        assertThat(t.isNeedsCategoryReview()).isFalse();
        assertThat(t.isReviewClearedByCardBillLink()).isFalse();
    }

    @Test
    void flaggingALinkedBillWaitsUntilItIsUnlinked() {
        Transaction t = new Transaction();
        t.setCardBillLinked(true);
        t.setNeedsCategoryReview(true);
        assertThat(t.isNeedsCategoryReview()).as("held while linked").isFalse();
        t.setCardBillLinked(false);
        assertThat(t.isNeedsCategoryReview()).isTrue();
    }

    @Test
    void clearingTheFlagOnALinkedBillForgetsTheHeldOne() {
        Transaction t = waiting();
        t.setCardBillLinked(true);
        t.setNeedsCategoryReview(false);
        t.setCardBillLinked(false);
        assertThat(t.isNeedsCategoryReview()).isFalse();
    }

    @Test
    void repeatedCallsChangeNothing() {
        Transaction t = waiting();
        t.setCardBillLinked(true);
        t.setCardBillLinked(true);
        assertThat(t.isReviewClearedByCardBillLink()).isTrue();
        t.setCardBillLinked(false);
        t.setCardBillLinked(false);
        assertThat(t.isNeedsCategoryReview()).isTrue();
    }

    @Test
    void aLinkedTransferKeepsItsOwnHandling() {
        Transaction t = waiting();
        t.setTransfer(true);
        t.setCardBillLinked(true);
        assertThat(t.isReviewClearedByCardBillLink()).as("the transfer link already cleared it").isFalse();
        t.setCardBillLinked(false);
        assertThat(t.isNeedsCategoryReview()).as("still a linked transfer").isFalse();
        t.setTransfer(false);
        assertThat(t.isNeedsCategoryReview()).isTrue();
    }
}
