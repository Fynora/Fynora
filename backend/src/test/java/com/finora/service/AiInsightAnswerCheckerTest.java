package com.finora.service;

import com.finora.entity.Category;
import com.finora.service.AiInsightFacts.FactSheet;
import com.finora.service.AiInsightFacts.Unit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** What an AI answer on the Insights page may say. Every name and amount is invented. */
class AiInsightAnswerCheckerTest {

    private static final Map<UUID, Category> CATEGORIES = new HashMap<>();
    private static final UUID FOOD = category("Food"), FUEL = category("Fuel"), GIFTS = category("Gifts");

    private static UUID category(String name) {
        Category c = new Category();
        UUID id = UUID.randomUUID();
        ReflectionTestUtils.setField(c, "id", id);
        c.setName(name);
        c.setSystem(true);
        CATEGORIES.put(id, c);
        return id;
    }

    private static InsightAnswerFacts facts() { return new InsightAnswerFacts(YearMonth.of(2026, 11), CATEGORIES); }

    private static BigDecimal rs(String v) { return new BigDecimal(v); }

    /** Nine payments against four, each 310 against 300: more often, hardly dearer. */
    private static FactSheet higher() {
        InsightAnswerFacts f = facts();
        f.earlier("October");
        String food = f.category(FOOD, "Food");
        f.rupees(food, "change", rs("1590")).payments(food, 9).before(food, "payments_before", Unit.COUNT, rs("4"), "4 payments in October")
                .rupees(food, "each", rs("310")).before(food, "each_before", Unit.RUPEES, rs("300"), "₹300 in October");
        f.rupees(f.payee("Fresh Mart"), "change", rs("1200"));
        return f.sheet();
    }

    /** One large payment; fewer payments than before. */
    private static FactSheet oneLarge() {
        InsightAnswerFacts f = facts();
        f.earlier("your 3-month average");
        String food = f.category(FOOD, "Food");
        return f.rupees(food, "change", rs("5600")).payments(food, 2)
                .before(food, "payments_before", Unit.COUNT, rs("2.3"), "an average of 2.3 payments a month")
                .rupees(food, "each", rs("3150")).before(food, "each_before", Unit.RUPEES, rs("300"), "₹300 before")
                .rupees(food, "largest", rs("6000")).sheet();
    }

    /** Five payments against five, each 620 against 300: larger, about as often. */
    private static FactSheet larger() { return reason("5", "5", "620", "300"); }

    private static FactSheet both() { return reason("9", "5", "620", "300"); }

    private static FactSheet reason(String payments, String paymentsBefore, String each, String eachBefore) {
        InsightAnswerFacts f = facts();
        f.earlier("October");
        String food = f.category(FOOD, "Food");
        f.rupees(food, "change", rs("1590")).payments(food, Integer.parseInt(payments))
                .before(food, "payments_before", Unit.COUNT, rs(paymentsBefore), paymentsBefore + " payments in October")
                .rupees(food, "each", rs(each)).before(food, "each_before", Unit.RUPEES, rs(eachBefore), "₹" + eachBefore + " in October");
        f.rupees(f.payee("Fresh Mart"), "change", rs("1200"));
        return f.sheet();
    }

    private static FactSheet lower() {
        InsightAnswerFacts f = facts();
        f.earlier("October");
        f.rupees(f.category(FUEL, "Fuel"), "change", rs("-4000"));
        f.rupees(f.category(FOOD, "Food"), "change", rs("-3000"));
        return f.sheet();
    }

    private static FactSheet fresh() {
        InsightAnswerFacts f = facts();
        f.earlier("September or October");
        return f.rupees(f.category(GIFTS, "Gifts"), "this_month", rs("800")).sheet();
    }

    private static FactSheet mostGo(boolean several) {
        InsightAnswerFacts f = facts();
        f.rupees("month", "total", rs(several ? "4000" : "3000"));
        f.rupees(f.category(FOOD, "Food"), "this_month", rs("3000"));
        if (several) f.rupees(f.category(FUEL, "Fuel"), "this_month", rs("1000"));
        return f.sheet();
    }

    private static FactSheet mostOften() {
        InsightAnswerFacts f = facts();
        String p = f.payee("Fresh Mart");
        return f.payments(p, 5).rupees(p, "total", rs("1500")).sheet();
    }

    private static FactSheet moneyBack() {
        InsightAnswerFacts f = facts();
        String shop = f.payee("Book {Nook}"), nameless = f.payee("a purchase");
        return f.rupees(shop, "came_back", rs("500")).rupees(shop, "paid", rs("2000")).rupees(nameless, "came_back", rs("400")).sheet();
    }

    private static FactSheet sheet(String name) {
        return switch (name) {
            case "HIGHER" -> higher();
            case "LARGE" -> oneLarge();
            case "LARGER" -> larger();
            case "BOTH" -> both();
            case "LOWER" -> lower();
            case "NEW" -> fresh();
            case "MOST_GO" -> mostGo(true);
            case "MOST_GO_ONE" -> mostGo(false);
            case "MOST_OFTEN" -> mostOften();
            default -> moneyBack();
        };
    }

    private static InsightsQuestion question(String name) {
        return switch (name) {
            case "LARGE", "LARGER", "BOTH" -> InsightsQuestion.HIGHER;
            case "MOST_GO_ONE" -> InsightsQuestion.MOST_GO;
            default -> InsightsQuestion.valueOf(name);
        };
    }

    private static AiInsightTemplate template(String text) {
        return new AiInsightTemplate(Arrays.stream(text.split(" / "))
                .map(s -> new AiInsightTemplate.Sentence("OBSERVATION", s)).toList(), null);
    }

    private static final String UP = "{food} was up {food.change} from {earlier}. / ";
    private static final String PAYEE = " / {payee_1} rose the most, up {payee_1.change}.";
    private static final String OFTEN = "You paid for {food} more often, {food.payments} against {food.payments_before}, and each payment stayed about the same, at {food.each}.";

    /** The prompt's own examples, so it never teaches a form the check rejects. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "HIGHER | {food} was up {food.change} from {earlier}. / You paid for {food} more often, {food.payments} against {food.payments_before}, and each payment stayed about the same, at {food.each}. / {payee_1} rose the most, up {payee_1.change}."
                    + " | Food was up ₹1,590 from October. You paid for Food more often, 9 payments against 4 payments in October, and each payment stayed about the same, at ₹310. Fresh Mart rose the most, up ₹1,200.",
            "LARGER | {food} was up {food.change} from {earlier}. / Each {food} payment was larger, about {food.each} against {food.each_before}, and you paid about as often, with {food.payments}. / {payee_1} rose the most, up {payee_1.change}."
                    + " | Food was up ₹1,590 from October. Each Food payment was larger, about ₹620 against ₹300 in October, and you paid about as often, with 5 payments. Fresh Mart rose the most, up ₹1,200.",
            "BOTH | {food} was up {food.change} from {earlier}. / You paid for {food} more often, {food.payments} against {food.payments_before}, and each payment was larger too, about {food.each} against {food.each_before}. / {payee_1} rose the most, up {payee_1.change}."
                    + " | Food was up ₹1,590 from October. You paid for Food more often, 9 payments against 5 payments in October, and each payment was larger too, about ₹620 against ₹300 in October. Fresh Mart rose the most, up ₹1,200.",
            "LARGE | {food} was up {food.change} from {earlier}. / A single {food} payment of {food.largest} made the difference."
                    + " | Food was up ₹5,600 from your 3-month average. A single Food payment of ₹6,000 made the difference.",
            "LOWER | {fuel} was down {fuel.change} and {food} was down {food.change}, both from {earlier}. | Fuel was down ₹4,000 and Food was down ₹3,000, both from October.",
            "NEW | {gifts} was new, at {gifts.this_month}. / There were no payments there in {earlier}. | Gifts was new, at ₹800. There were no payments there in September or October.",
            "MOST_GO | {food} took the most, {food.this_month} of {month.total}. / After that came {fuel}, at {fuel.this_month}. | Food took the most, ₹3,000 of ₹4,000. After that came Fuel, at ₹1,000.",
            "MOST_GO_ONE | {food} took the most, {food.this_month} of {month.total}. | Food took the most, ₹3,000 of ₹3,000.",
            "MOST_GO_ONE | All of it went to {food}, {food.this_month}. | All of it went to Food, ₹3,000.",
            "MOST_OFTEN | You paid {payee_1} most often: {payee_1.payments}, {payee_1.total} together. | You paid Fresh Mart most often: 5 payments, ₹1,500 together.",
            "MONEY_BACK | From {payee_1}, {payee_1.came_back} of {payee_1.paid} came back. / From {payee_2}, {payee_2.came_back} came back."
                    + " | From Book {Nook}, ₹500 of ₹2,000 came back. From a purchase, ₹400 came back."})
    void aWholeAndTrueAnswerPasses(String sheet, String text, String read) {
        assertThat(AiInsightAnswerChecker.check(template(text), sheet(sheet), question(sheet))).isEqualTo(AiInsightReason.OK);
        assertThat(AiInsightRenderer.render(template(text), sheet(sheet))).isEqualTo(read);
        if (!text.startsWith("All")) {
            for (String s : text.split(" / ")) {
                if (sheet.equals("MOST_GO") && s.startsWith("After")) continue; // the prompt's has a third category
                assertThat(AiInsightGenerator.answerPrompt(question(sheet), sheet(sheet))).contains(s);
            }
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            // Leaves something out.
            "HIGHER | {food} was up {food.change} from {earlier}. | INCOMPLETE",
            "HIGHER | {food} was up {food.change} from {earlier}. / {payee_1} rose the most, up {payee_1.change}. | INCOMPLETE",
            "HIGHER | {food} was up {food.change}. / {food} had {food.payments}. / {payee_1} was up {payee_1.change}. | INCOMPLETE",
            "LARGE | {food} was up {food.change} from {earlier}. / {food} had {food.payments}. | INCOMPLETE",
            // The figures without what they show, or with one of them missing: replies the real model gave.
            "HIGHER | {food} was up {food.change} from {earlier}. / {food} had {food.payments}, against {food.payments_before}. / Each {food} payment was about {food.each}, against {food.each_before}. / {payee_1} rose the most, up {payee_1.change}. | INCOMPLETE",
            "HIGHER | {food} was up {food.change} from {earlier}. / You paid for {food} more often, {food.payments} against {food.payments_before}. / {payee_1} rose the most, up {payee_1.change}. | INCOMPLETE",
            "LARGER | {food} was up {food.change} from {earlier}. / Each {food} payment was larger, about {food.each} against {food.each_before}. / {payee_1} rose the most, up {payee_1.change}. | INCOMPLETE",
            "BOTH | {food} was up {food.change} from {earlier}. / You paid for {food} more often, {food.payments} against {food.payments_before}. / Each {food} payment was about {food.each}. / {payee_1} rose the most, up {payee_1.change}. | INCOMPLETE",
            "LARGE | {food} was up {food.change} from {earlier}. / The largest {food} payment was {food.largest}. | INCOMPLETE",
            // The other reasons' words.
            "HIGHER | A single {food} payment of {food.each} made the difference. | UNSUPPORTED_CLAIM",
            "HIGHER | {payee_1} made the difference, up {payee_1.change}. | UNSUPPORTED_CLAIM",
            "HIGHER | You paid for {food} about as often, with {food.payments}. | UNSUPPORTED_CLAIM",
            "HIGHER | {food} had the same number of payments, {food.payments}. | UNSUPPORTED_CLAIM",
            "LARGER | Each {food} payment stayed about the same, at {food.each}. | UNSUPPORTED_CLAIM",
            "LARGER | You paid for {food} more often, {food.payments} against {food.payments_before}. | DIRECTION_MISMATCH",
            "LARGE | Each {food} payment stayed about the same, at {food.each}. | UNSUPPORTED_CLAIM",
            "LARGE | {food} had a single payment of {food.largest}. | UNSUPPORTED_CLAIM",
            "LARGE | {payee_1} was a single payment. | UNKNOWN_FACT",
            "LOWER | {fuel} was about the same, down {fuel.change}. | UNSUPPORTED_CLAIM",
            "LOWER | {fuel} was down {fuel.change} from {earlier}. | INCOMPLETE",
            "MOST_GO | {food} took the most, {food.this_month}. | INCOMPLETE",
            "MONEY_BACK | From {payee_1}, {payee_1.came_back} came back. / From {payee_2}, {payee_2.came_back} came back. | INCOMPLETE",
            // Wrong way, or a direction no figure gives.
            "LOWER | {fuel} was up {fuel.change} and {food} was up {food.change} from {earlier}. | DIRECTION_MISMATCH",
            "NEW | {gifts} rose to {gifts.this_month}. / There were no payments there in {earlier}. | DIRECTION_MISMATCH",
            "LARGE | {food} had {food.payments}, up from {food.payments_before}. | DIRECTION_MISMATCH",
            // A figure used for what it is not.
            "HIGHER | {food} came to {food.change} from {earlier}. | UNSUPPORTED_CLAIM",
            "HIGHER | {food} came to {food.each}. | UNSUPPORTED_CLAIM",
            "LARGE | {food} was {food.largest}. | UNSUPPORTED_CLAIM",
            "LARGE | The largest {food} payment was about {food.each}. | UNSUPPORTED_CLAIM",
            "MOST_GO | {food} took {month.total}. | FACT_BINDING",
            "MOST_GO | A total of {month.total} went to {food}. | FACT_BINDING",
            "MONEY_BACK | You paid {payee_1} {payee_1.came_back} of {payee_1.paid}. | UNSUPPORTED_CLAIM",
            "MOST_OFTEN | {payee_1} sent back {payee_1.total}. | UNSUPPORTED_CLAIM",
            "HIGHER | {food} was up {food.change} in {earlier}. | PERIOD_MISMATCH",
            "NEW | {gifts} was new, at {gifts.this_month}, from {earlier}. | PERIOD_MISMATCH",
            "HIGHER | This month {food} had {food.payments_before}. | FACT_BINDING_OR_OK",
            // Claims about size, frequency and rank.
            "LARGE | {food} was paid more often. | UNSUPPORTED_CLAIM",
            "HIGHER | {food} payments were cheaper. | UNSUPPORTED_CLAIM",
            "HIGHER | {food} rose the most, up {food.change} from {earlier}. | UNSUPPORTED_CLAIM",
            "HIGHER | You paid {payee_1} most often, up {payee_1.change}. | UNSUPPORTED_CLAIM",
            "MOST_GO | {fuel} took the most, {fuel.this_month}. | UNSUPPORTED_CLAIM",
            "MOST_GO | Most of it went to {food}, {food.this_month}. | UNSUPPORTED_CLAIM",
            "MOST_GO | All of it went to {food}, {food.this_month}. | UNSUPPORTED_CLAIM",
            "MOST_OFTEN | You paid only {payee_1}. | UNSUPPORTED_CLAIM",
            "MONEY_BACK | From {payee_1}, {payee_1.came_back} of {payee_1.paid} came back in full. | UNSUPPORTED_CLAIM",
            "LOWER | {fuel} was not down {fuel.change}. | UNSUPPORTED_CLAIM",
            "HIGHER | There were no payments to {payee_1}. | UNSUPPORTED_CLAIM",
            // Words.
            "HIGHER | {food} was up {food.change} from the usual month. | PERIOD_MISMATCH",
            "HIGHER | {food} had {food.payments}, against {food.payments_before} payments. | REPEATED_WORDS_OR_OK",
            "LARGE | Each {food} payment was {food.each}, against {food.each_before} before. | REPEATED_WORDS",
            "MONEY_BACK | {payee_2} gave back {payee_2.came_back}. | SCHEMA_MISMATCH",
            "HIGHER | {food} was up, thanks to [payee-1]. | LITERAL_NUMBER",
            // The shared checks still run.
            "LOWER | You should spend less on {fuel}. | ADVICE",
            "LOWER | {fuel} will be down {fuel.change}. | PREDICTION",
            "LOWER | {fuel} was down 4000. | LITERAL_NUMBER",
            "MOST_GO | {food} took {fuel.this_month}. | FACT_BINDING"})
    void anAnswerItsFiguresDoNotSupportIsRejected(String sheet, String text, String reason) {
        AiInsightReason got = AiInsightAnswerChecker.check(template(text), sheet(sheet), question(sheet));
        if (reason.endsWith("_OR_OK")) assertThat(got).isNotEqualTo(AiInsightReason.OK);
        else assertThat(got).hasToString(reason);
    }

    @Test
    void aTrueClaimAboutFrequencyOrSizePasses() {
        assertThat(AiInsightAnswerChecker.check(template(UP + "You paid for {food} more often, with {food.payments}, against {food.payments_before}, at about {food.each} each." + PAYEE), higher(),
                InsightsQuestion.HIGHER)).isEqualTo(AiInsightReason.OK);
        assertThat(AiInsightAnswerChecker.check(template(UP + OFTEN + PAYEE), higher(), InsightsQuestion.HIGHER)).isEqualTo(AiInsightReason.OK);
    }

    @Test
    void aNameThatStartsSmallOrIsBlankCannotOpenASentence() {
        for (String name : new String[]{"tea & snacks", " "}) {
            InsightAnswerFacts f = facts();
            f.earlier("October");
            FactSheet sheet = f.rupees(f.payee(name), "this_month", rs("800")).sheet();
            assertThat(AiInsightAnswerChecker.check(template("{payee_1} was new, at {payee_1.this_month}."), sheet, InsightsQuestion.NEW))
                    .isEqualTo(AiInsightReason.SCHEMA_MISMATCH);
        }
    }

    /** Each would read well and be untrue, or say more than the figures do. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            OFTEN | You paid {payee_1} the most, {payee_1.total} over {payee_1.payments}.
            OFTEN | {payee_1} was the biggest: {payee_1.payments}, {payee_1.total} together.
            GO | Most went to {food}, {food.this_month} of {month.total}. After that came {fuel}, at {fuel.this_month}, and {gifts}, at {gifts.this_month}.
            GO | {food} took the most, {food.this_month} of {month.total}. After that came {gifts}, at {gifts.this_month}, and {fuel}, at {fuel.this_month}.
            GO | {food} took the most, {food.this_month} of {month.total}. {fuel} came to {fuel.this_month}. {gifts} was the smallest, at {gifts.this_month}.
            BACK | From {payee_1}, {payee_1.paid} came back. From {payee_1}, {payee_1.came_back} came back.
            HIGHER | {food} was up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. The increase was driven by {payee_1}, up {payee_1.change}.
            HIGHER | {food} was up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. This was because {payee_1} was up {payee_1.change}.
            HIGHER | {food} was up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} was new, up {payee_1.change}.
            HIGHER | {food} was up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} took the most, up {payee_1.change}.
            HIGHER | {food} was up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} rose again, up {payee_1.change}.
            HIGHER | {food} was up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} was the reason, up {payee_1.change}.
            HIGHER | {food} rose slightly, up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} rose the most, up {payee_1.change}.
            HIGHER | {food} was up {food.change}, close to {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} rose the most, up {payee_1.change}.
            HIGHER | You overspent on {food}, up {food.change} from {earlier}. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} rose the most, up {payee_1.change}.
            HIGHER | You ate out more on {food}, up {food.change} from {earlier}, a bad habit. You paid for {food} more often, {food.payments} against {food.payments_before}, at about {food.each} each. {payee_1} rose the most, up {payee_1.change}.
            LARGE | {food} was up {food.change} from {earlier}. The largest {food} payment was {food.largest}, and each was bigger, about {food.each}.
            """)
    void aClaimTheFiguresDoNotMakeIsRefused(String kind, String text) {
        InsightAnswerFacts often = facts();
        String shop = often.payee("Fresh Mart");
        InsightAnswerFacts back = facts();
        String partly = back.payee("Fresh Mart");
        InsightAnswerFacts go = facts();
        go.rupees(AiInsightFacts.MONTH.id(), "total", rs("9000"));
        go.rupees(go.category(FOOD, "Food"), "this_month", rs("4000"));
        go.rupees(go.category(FUEL, "Fuel"), "this_month", rs("3000"));
        go.rupees(go.category(GIFTS, "Gifts"), "this_month", rs("1000"));
        FactSheet sheet = switch (kind) {
            case "OFTEN" -> often.payments(shop, 9).rupees(shop, "total", rs("1800")).sheet();
            case "BACK" -> back.rupees(partly, "came_back", rs("250")).rupees(partly, "paid", rs("500")).sheet();
            case "GO" -> go.sheet();
            case "LARGE" -> oneLarge();
            default -> higher();
        };
        InsightsQuestion question = switch (kind) {
            case "OFTEN" -> InsightsQuestion.MOST_OFTEN;
            case "BACK" -> InsightsQuestion.MONEY_BACK;
            case "GO" -> InsightsQuestion.MOST_GO;
            default -> InsightsQuestion.HIGHER;
        };
        assertThat(AiInsightAnswerChecker.check(template(text.replace(". ", ". / ")), sheet, question)).as(text).isNotEqualTo(AiInsightReason.OK);
    }

    /** The same shape as the refused ones above, so they are refused for what they claim. */
    @Test
    void theSameAnswerWithoutTheClaimIsAllowed() {
        assertThat(AiInsightAnswerChecker.check(template(UP + OFTEN + PAYEE), higher(), InsightsQuestion.HIGHER)).isEqualTo(AiInsightReason.OK);
        assertThat(AiInsightAnswerChecker.check(template("You paid {payee_1} most often: {payee_1.payments}, {payee_1.total} together."),
                mostOften(), InsightsQuestion.MOST_OFTEN)).isEqualTo(AiInsightReason.OK);
        assertThat(AiInsightAnswerChecker.check(template("{food} came to {food.this_month} of {month.total}, the largest. / Next was {fuel}, at {fuel.this_month}."),
                mostGo(true), InsightsQuestion.MOST_GO)).isEqualTo(AiInsightReason.OK);
    }

    /** The rules call 5 payments against 4.8 "not more often". */
    @Test
    void moreOftenNeedsMoreThanAHairMore() {
        InsightAnswerFacts f = facts();
        f.earlier("your 3-month average");
        String food = f.category(FOOD, "Food");
        FactSheet sheet = f.rupees(food, "change", rs("1590")).payments(food, 5)
                .before(food, "payments_before", Unit.COUNT, rs("4.8"), "an average of 4.8 payments a month")
                .rupees(food, "each", rs("620")).before(food, "each_before", Unit.RUPEES, rs("300"), "₹300 before").sheet();
        assertThat(AiInsightAnswerChecker.check(template(UP + "You paid for {food} more often, with {food.payments}."), sheet, InsightsQuestion.HIGHER))
                .isEqualTo(AiInsightReason.UNSUPPORTED_CLAIM);
        assertThat(AiInsightAnswerChecker.check(template(UP + "{food} payments were larger, each about {food.each} against {food.each_before}. / You paid for {food} about as often, with {food.payments}."), sheet, InsightsQuestion.HIGHER))
                .isEqualTo(AiInsightReason.OK);
    }

    /** Counts and averages near a limit: the words follow the rules answer's own reason, never a second opinion. */
    @ParameterizedTest
    @CsvSource({"13,10,109,100,MORE_OFTEN", "5,5,110,100,LARGER", "5,8,300,100,LARGER", "13,10,110,100,BOTH", "11,5,50,100,MORE_OFTEN"})
    void theReasonIsTheRulesAnswersReason(String now, String before, String each, String eachBefore, String reason) {
        FactSheet sheet = reason(now, before, each, eachBefore);
        assertThat(InsightAnswerFacts.rise(sheet)).hasToString(reason);
        // Whatever the figures, the prompt's own example for them passes.
        String prompt = AiInsightGenerator.answerPrompt(InsightsQuestion.HIGHER, sheet);
        String example = prompt.substring(prompt.indexOf("For example: ") + 13);
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"([^\"]+)\"").matcher(example);
        java.util.List<String> sentences = new java.util.ArrayList<>();
        while (m.find()) sentences.add(m.group(1));
        assertThat(AiInsightAnswerChecker.check(template(String.join(" / ", sentences)), sheet, InsightsQuestion.HIGHER))
                .as(sentences.toString()).isEqualTo(AiInsightReason.OK);
    }

    @Test
    void noClearReason_needsNoneSaid() {
        InsightAnswerFacts f = facts();
        f.earlier("October");
        FactSheet sheet = f.rupees(f.category(FOOD, "Food"), "change", rs("1590")).sheet();
        assertThat(InsightAnswerFacts.rise(sheet)).isEqualTo(InsightAnswerFacts.Rise.NOT_CLEAR);
        assertThat(AiInsightAnswerChecker.check(template("{food} was up {food.change} from {earlier}."), sheet, InsightsQuestion.HIGHER))
                .isEqualTo(AiInsightReason.OK);
    }

    @Test
    void aSentenceWithoutItsFullStopGetsOne() {
        assertThat(AiInsightRenderer.render(template("{fuel} was down {fuel.change} / {food} was down {food.change}!"), lower()))
                .isEqualTo("Fuel was down ₹4,000. Food was down ₹3,000!");
    }

    @Test
    void theSharedPolicyIsUnchanged_soNoStoredTextIsWrittenAgain() {
        assertThat(AiInsightChecker.POLICY_VERSION).isEqualTo("policy-v2");
        assertThat(AiInsightGenerator.STORY_PROMPT_VERSION).isEqualTo("ai-story-v2");
        assertThat(AiInsightGenerator.WHY_PROMPT_VERSION).isEqualTo("ai-why-v2");
        assertThat(AiInsightAnswerChecker.POLICY_VERSION).hasSizeLessThanOrEqualTo(32);
    }
}
