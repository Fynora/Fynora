package com.finora.service;

import com.finora.entity.Transaction;
import com.finora.service.RefundEvidence.Kind;
import com.finora.service.RefundEvidence.Purchase;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static com.finora.util.CounterpartyType.BUSINESS;
import static com.finora.util.CounterpartyType.PERSON;
import static com.finora.util.CounterpartyType.UNKNOWN;
import static org.assertj.core.api.Assertions.assertThat;

/** What proves that a credit gives money back for a purchase. All names and amounts are made up. */
class RefundEvidenceTest {

    private static final LocalDate PAID_BACK_ON = LocalDate.of(2026, 7, 20);

    private static Transaction row(Transaction.Type type, String amount, LocalDate date, String description,
                                   String merchant, CounterpartyType counterparty, String key) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setTxnType(type);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(date);
        t.setDescription(description);
        t.setMerchant(merchant);
        t.setCounterpartyType(counterparty);
        t.setCounterpartyKey(key);
        return t;
    }

    private static Transaction credit(String amount, String description, String merchant, CounterpartyType from, String key) {
        return row(Transaction.Type.INCOME, amount, PAID_BACK_ON, description, merchant, from, key);
    }

    private static Purchase paid(String amount, int daysBefore, String merchant, CounterpartyType to) {
        Transaction t = row(Transaction.Type.EXPENSE, amount, PAID_BACK_ON.minusDays(daysBefore),
                "PAID " + merchant, merchant, to, null);
        return new Purchase(t, t.getAmount(), null);
    }

    private static Map<UUID, Kind> judge(Transaction credit, Purchase... purchases) {
        return RefundEvidence.qualifying(credit, false, List.of(purchases));
    }

    private static UUID id(Purchase p) {
        return p.row().getId();
    }

    @Test
    void sameReference_linksAnyAmount() {
        Purchase p = paid("900.00", 40, "Sample Stores", UNKNOWN);
        Purchase named = new Purchase(p.row(), p.left(), "111111111111");

        assertThat(judge(credit("250.00", "UPI CREDIT", "Someone Else", UNKNOWN, null), named))
                .isEqualTo(Map.of(id(named), Kind.SAME_REFERENCE));
    }

    @Test
    void refundWordAlone_linksNothing() {
        assertThat(judge(credit("300.00", "REFUND FOOD APP", "Food App", BUSINESS, "vpa:foodapp"),
                paid("300.00", 1, "Asha Verma", PERSON),
                paid("20000.00", 5, "Rent", UNKNOWN),
                paid("5000.00", 2, "Cash Withdrawal", UNKNOWN))).isEmpty();
    }

    @Test
    void sameShopWithWord_partRefund_linksWhenOnePurchaseFits() {
        Purchase shop = paid("800.00", 7, "Grocery App", BUSINESS);

        assertThat(judge(credit("200.00", "REFUND GROCERY APP", "GROCERY APP", BUSINESS, "vpa:groceryapp"),
                shop, paid("900.00", 1, "Other Shop", BUSINESS)))
                .isEqualTo(Map.of(id(shop), Kind.SAME_SHOP));
    }

    @Test
    void sameShopWithWord_partRefund_linksNothingWhenTwoFit() {
        assertThat(judge(credit("200.00", "REFUND GROCERY APP", "Grocery App", BUSINESS, "vpa:groceryapp"),
                paid("800.00", 1, "Grocery App", BUSINESS), paid("1200.00", 5, "Grocery App", BUSINESS))).isEmpty();
    }

    @Test
    void sameShopWithWord_exactAmount_linksEvenWhenALargerPurchaseFits() {
        Purchase exact = paid("499.00", 9, "Clothes Shop", BUSINESS);

        assertThat(judge(credit("499.00", "REFUND CLOTHES SHOP", "Clothes Shop", BUSINESS, "vpa:clothesshop"),
                paid("1600.00", 1, "Clothes Shop", BUSINESS), exact))
                .isEqualTo(Map.of(id(exact), Kind.SAME_SHOP));
    }

    @Test
    void sameShopWithoutWord_exactAmount_links() {
        Purchase p = paid("421.00", 4, "Train App", BUSINESS);

        assertThat(judge(credit("421.00", "UPI TRAIN APP", "Train App", BUSINESS, "vpa:trainapp"), p))
                .isEqualTo(Map.of(id(p), Kind.SAME_SHOP));
    }

    @Test
    void sameShopWithoutWord_partAmount_linksNothing() {
        assertThat(judge(credit("280.00", "UPI TRAIN APP", "Train App", BUSINESS, "vpa:trainapp"),
                paid("421.00", 4, "Train App", BUSINESS))).isEmpty();
    }

    @Test
    void sameShopWithoutWord_fromAPerson_linksNothing() {
        Purchase p = paid("421.00", 4, "Asha Verma", PERSON);

        assertThat(judge(credit("421.00", "UPI ASHA VERMA", "Asha Verma", PERSON, "vpa:asha"), p)).isEmpty();
        assertThat(judge(credit("421.00", "UPI ASHA VERMA", "Asha Verma", UNKNOWN, "vpa:asha"), p)).isEmpty();
        assertThat(judge(credit("421.00", "UPI ASHA VERMA", "Asha Verma", null, "vpa:asha"), p)).isEmpty();
    }

    @Test
    void sameShopWithoutWord_interest_linksNothing() {
        assertThat(judge(credit("50.00", "INTEREST CREDIT", "interest", CounterpartyType.FINANCIAL_INSTITUTION, null),
                paid("50.00", 4, "Interest", CounterpartyType.FINANCIAL_INSTITUTION))).isEmpty();
    }

    @Test
    void reversalWord_exactAmount_linksAtThreeDays_notAtFour() {
        Transaction reversal = credit("1200.00", "PAYMENT REVERSAL NEFT", null, UNKNOWN, null);
        Purchase threeDays = paid("1200.00", 3, "Sample Trader", UNKNOWN);

        assertThat(judge(reversal, threeDays)).isEqualTo(Map.of(id(threeDays), Kind.REVERSAL_IN_DAYS));
        assertThat(judge(reversal, paid("1200.00", 4, "Sample Trader", UNKNOWN))).isEmpty();
        assertThat(judge(reversal, paid("1200.01", 1, "Sample Trader", UNKNOWN))).isEmpty();
    }

    @Test
    void reversalWord_exactAmount_linksNothingWhenTwoFit() {
        Transaction reversal = credit("1200.00", "PAYMENT REVERSAL NEFT", null, UNKNOWN, null);
        Purchase near = paid("1200.00", 1, "Sample Trader", UNKNOWN);

        assertThat(judge(reversal, near, paid("1200.00", 3, "Other Trader", UNKNOWN))).isEmpty();
        // One just outside the three days does not make the near one doubtful.
        assertThat(judge(reversal, near, paid("1200.00", 4, "Other Trader", UNKNOWN))).containsOnlyKeys(id(near));
    }

    @Test
    void shopNamedInText_linksAtFiveLetters_notAtFour() {
        Purchase trip = paid("1346.00", 9, "Exampletrip", BUSINESS);
        Purchase five = paid("1346.00", 9, "Tripz", BUSINESS);

        assertThat(judge(credit("1205.00", "GATEWAY EXAMPLETRIPREFUND", "Razorpay", BUSINESS, "vpa:pg.razorpay"),
                paid("5000.00", 1, "Cash Withdrawal", UNKNOWN), trip))
                .isEqualTo(Map.of(id(trip), Kind.SHOP_IN_TEXT));
        assertThat(judge(credit("1205.00", "GATEWAY TRIPZREFUND", null, BUSINESS, null), five))
                .isEqualTo(Map.of(id(five), Kind.SHOP_IN_TEXT));
        assertThat(judge(credit("1205.00", "GATEWAY TRIPREFUND", null, BUSINESS, null),
                paid("1346.00", 9, "Trip", BUSINESS))).isEmpty();
    }

    @Test
    void shopNamedInText_readsAReversalToo_andOnlyAPurchaseFromABusiness() {
        Transaction reversal = credit("1205.00", "GATEWAY EXAMPLETRIPREVERSAL", null, BUSINESS, null);
        Purchase trip = paid("1346.00", 9, "Exampletrip Online", BUSINESS);

        assertThat(judge(reversal, trip)).isEqualTo(Map.of(id(trip), Kind.SHOP_IN_TEXT));
        assertThat(judge(reversal, paid("1346.00", 9, "Exampletrip Kumar", PERSON))).isEmpty();
    }

    @Test
    void shopNamedInText_twoShopsWithTheSameFirstWord_linksNothing() {
        Transaction refund = credit("1346.00", "GATEWAY EXAMPLETRIPREFUND", null, BUSINESS, null);

        assertThat(judge(refund, paid("1346.00", 9, "Exampletrip Hotels", BUSINESS),
                paid("1500.00", 3, "Exampletrip Cabs", BUSINESS))).isEmpty();
    }

    /** Only its first word is the same: a different payee. */
    @Test
    void shopNamedInText_byItsFirstWordOnly_linksNothing() {
        for (String[] k : new String[][] {{"NEFT SMARTCITYREFUND", "Smart Bazaar"}, {"NEFT NATIONALTESTINGREFUND", "National Pharmacy"},
                {"UPI INDIANRAILWAYREFUND", "Indian Oil"}, {"NEFT EXAMPLETRIPPERSREFUND", "Exampletrip"},
                {"NEFT SMARTBAZAARCITYREFUND", "Smart Bazaar"}}) {
            assertThat(judge(credit("250.00", k[0], null, BUSINESS, null), paid("900.00", 9, k[1], BUSINESS))).as(k[0]).isEmpty();
        }
    }

    @Test
    void shopNamedInText_inFull_cutShort_orWithACommonWord_links() {
        for (String[] k : new String[][] {{"UPI CLOTHESSHOPREFUND", "Clothes Shop"}, {"UPI CLOTHESSHREFUND", "Clothes Shop"},
                {"UPI CLOTHESREFUND", "Clothes Shop"}, {"UPI CLOTHESSHOPREFUND", "Clothes Shop Mumbai"}, {"UPI EXAMPLETRIPHOTELSINDIAREFUND", "Exampletrip Hotels Mumbai"},
                {"UPI EXAMPLETRIPINDIAREFUND", "Exampletrip"}, {"UPI EXAMPLETRIPONLINEORDERREFUND", "Exampletrip"},
                {"UPI CLOTHESSHOPPVTLTDREFUND", "Clothes Shop"}, {"UPI CLOTHESSHOPREVERSAL", "Clothes-Shop"},
                {"UPI CLOTHESSHOPREFUNDORDER", "Clothes Shop"}}) {
            Purchase p = paid("900.00", 9, k[1], BUSINESS);
            assertThat(judge(credit("250.00", k[0], null, BUSINESS, null), p)).as(k[0] + " / " + k[1])
                    .isEqualTo(Map.of(id(p), Kind.SHOP_IN_TEXT));
        }
    }

    @Test
    void shopNamedInText_twoShopsWithTheSameFirstWord_linksTheOneNamedInFull() {
        Purchase hotels = paid("1346.00", 9, "Exampletrip Hotels", BUSINESS);

        assertThat(judge(credit("1300.00", "GATEWAY EXAMPLETRIPHOTELSREFUND", null, BUSINESS, null), hotels,
                paid("1500.00", 3, "Exampletrip Cabs", BUSINESS))).isEqualTo(Map.of(id(hotels), Kind.SHOP_IN_TEXT));
    }

    @Test
    void shopWordWithoutTheRefundWordInTheSameRun_linksNothing() {
        assertThat(judge(credit("1205.00", "GATEWAY EXAMPLETRIP REFUND", null, BUSINESS, null),
                paid("1346.00", 9, "Exampletrip", BUSINESS))).isEmpty();
    }

    @Test
    void shopWhoseOwnNameHoldsTheWord_isNotNamedAsRefunding() {
        assertThat(judge(credit("1205.00", "PAID BY REFUNDERLY", null, BUSINESS, null),
                paid("1346.00", 9, "Refunderly", BUSINESS))).isEmpty();
    }

    @Test
    void purchaseAndRefundThroughTheSameGateway_linksNothing() {
        Purchase viaGateway = paid("1205.00", 2, "Razorpay", BUSINESS);

        assertThat(judge(credit("1205.00", "REFUND RAZORPAY", "Razorpay", BUSINESS, "vpa:pg.razorpay"), viaGateway)).isEmpty();
        assertThat(judge(credit("1205.00", "REFUND RAZORPAY", "Razorpay", BUSINESS, ""), viaGateway)).isEmpty();
        assertThat(judge(credit("1205.00", "RAZORPAYREFUND", null, BUSINESS, null), viaGateway)).isEmpty();
    }

    @Test
    void maskedSenderId_linksNothingByShop() {
        assertThat(judge(credit("800.00", "REFUND GROCERY APP", "Grocery App", BUSINESS, "masked:4321"),
                paid("800.00", 2, "Grocery App", BUSINESS))).isEmpty();
    }

    @Test
    void noSenderId_stillLinksByShop() {
        Purchase p = paid("800.00", 2, "Grocery App", BUSINESS);

        for (String key : new String[] {null, "", " "}) {
            assertThat(judge(credit("800.00", "REFUND GROCERY APP", "Grocery App", BUSINESS, key), p))
                    .isEqualTo(Map.of(id(p), Kind.SAME_SHOP));
        }
    }

    @Test
    void emiConversion_onACard_linksTheExactAmount() {
        Transaction conversion = credit("12000.00", "EMI CONVERSION OF PURCHASE", null, null, null);
        Purchase whole = paid("12000.00", 20, "Sample Supermarket", BUSINESS);

        assertThat(RefundEvidence.qualifying(conversion, true, List.of(whole, paid("13000.00", 20, "Sample Supermarket", BUSINESS))))
                .isEqualTo(Map.of(id(whole), Kind.EMI_CONVERSION));
    }

    @Test
    void emiConversion_onABankAccount_linksNothing() {
        assertThat(judge(credit("12000.00", "EMI CONVERSION OF PURCHASE", null, null, null),
                paid("12000.00", 20, "Sample Supermarket", BUSINESS))).isEmpty();
    }

    @Test
    void missingTextOrNames_linkNothing_withoutAnError() {
        assertThat(judge(credit("10.00", null, null, null, null), paid("10.00", 1, null, null),
                paid("10.00", 1, " ", BUSINESS), paid("10.00", 1, "4471", BUSINESS))).isEmpty();
        assertThat(judge(credit("10.00", "REFUND", "", BUSINESS, null))).isEmpty();
    }

    @Test
    void amountsAreComparedByValue_notByHowTheyAreWritten() {
        Purchase p = paid("421.0", 4, "Train App", BUSINESS);

        assertThat(judge(credit("421.00", "UPI TRAIN APP", "Train App", BUSINESS, null), p)).containsOnlyKeys(id(p));
    }

    @Test
    void atSameShop_withoutTheWord_findsThePurchaseToAskAbout() {
        Purchase byLabel = paid("421.00", 4, "Train App", BUSINESS);
        Purchase byText = paid("1346.00", 9, "Exampletrip", BUSINESS);
        Transaction labelled = credit("280.00", "UPI TRAIN APP", "Train App", BUSINESS, "vpa:trainapp");
        Transaction named = credit("280.00", "CARD CREDIT EXAMPLETRIP", null, UNKNOWN, null);

        assertThat(RefundEvidence.atSameShop(labelled, List.of(byLabel, byText), false)).containsExactly(byLabel);
        assertThat(RefundEvidence.atSameShop(named, List.of(byLabel, byText), false)).containsExactly(byText);
        assertThat(RefundEvidence.atSameShop(named, List.of(byLabel, byText), true)).isEmpty();
    }
}
