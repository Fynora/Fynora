package com.finora.sealedpass;

import com.fasterxml.jackson.databind.JsonNode;
import com.finora.entity.Category;
import com.finora.entity.ReferralGrant;
import com.finora.entity.User;
import com.finora.repository.CategoryRepository;
import com.finora.sealedpass.SealedPassDto.PassAnswerDto;
import com.finora.service.DashboardService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class SealedPassAnswerIT extends SealedPassTestBase {

    @Autowired private SealedPassAnswerService answers;
    @Autowired private DashboardService dashboard;
    @Autowired private CategoryRepository categories;

    private User friendAsked(SealedPassQuestion question) {
        User friend = friend();
        service.claim(friend.getId(), service.create(sender().getId(), question).code());
        return friend;
    }

    /** A new file for every person: one file earns Plus once. */
    private static String statement() {
        return """
                Date,Description,Debit,Credit,Balance
                05/11/2026,Cafe one,150.00,,19850.00
                16/11/2026,Cafe two,250.50,,19599.50
                18/11/2026,Cafe three,100.00,,19499.50
                20/11/2026,Rent NAME,9000.00,,10499.50
                25/11/2026,Salary,,30000.00,40499.50
                """.replace("NAME", SealedPassCodes.next());
    }

    private void file(User user, String descriptionLike, String categoryName) {
        Category category = categories.findByUserId(user.getId()).stream()
                .filter(c -> c.getName().equals(categoryName)).findFirst().orElseGet(() -> {
                    Category made = new Category();
                    made.setUserId(user.getId());
                    made.setName(categoryName);
                    return categories.save(made);
                });
        assertThat(jdbc.update("UPDATE transactions SET category_id = ? WHERE user_id = ? AND description ILIKE ?",
                category.getId(), user.getId(), descriptionLike)).isPositive();
    }

    @Test
    void theTotalIsTheDashboardsOwnFigure() throws Exception {
        User friend = friendAsked(SealedPassQuestion.EATING_OUT);
        UUID statement = stageAndConfirm(friend, statement());
        file(friend, "Cafe%", "Dining");
        file(friend, "Rent%", "Rent");

        PassAnswerDto got = answers.answer(friend.getId());

        assertThat(got.state()).isEqualTo("READY");
        assertThat(got.answer().totalSpent()).isEqualByComparingTo("9500.50")
                .isEqualByComparingTo(dashboard.summarize(friend.getId()).monthlyExpense());
        assertThat(got.answer().certain()).isTrue();
        assertThat(got.answer().amount()).isEqualByComparingTo("500.50");
        assertThat(got.answer().payments()).isEqualTo(4);
        assertThat(got.statementImportIds()).containsExactly(statement);
        assertThat(got.plusGiven()).isTrue();
        assertThat(got.plusWaiting()).isFalse();
        assertThat(got.plusUntil()).isEqualTo(LocalDate.now(reportingDay.zone()).plusDays(30));
        assertThat(got.from()).isEqualTo(LocalDate.of(2026, 11, 5));
        assertThat(got.to()).isEqualTo(LocalDate.of(2026, 11, 25));

        // A payment put right changes the answer.
        file(friend, "Cafe two", "Groceries");
        assertThat(answers.answer(friend.getId()).answer().certain()).isFalse();
    }

    @Test
    void thePrintedPeriodIsShownWhenThereIsOne() throws Exception {
        User friend = friendAsked(SealedPassQuestion.EATING_OUT);
        UUID statement = stageAndConfirm(friend, statement());
        jdbc.update("UPDATE statement_imports SET statement_period_start = '2026-11-01', statement_period_end = '2026-11-30' "
                + "WHERE id = ?", statement);

        PassAnswerDto got = answers.answer(friend.getId());
        assertThat(got.from()).isEqualTo(LocalDate.of(2026, 11, 1));
        assertThat(got.to()).isEqualTo(LocalDate.of(2026, 11, 30));
    }

    /** One PDF with a savings account and a card is two saved statements with one file hash. */
    @Test
    void everyAccountInTheFileCounts() throws Exception {
        User friend = friendAsked(SealedPassQuestion.SMALL_PAYMENTS);
        UUID first = stageAndConfirm(friend, statement());
        UUID second = stageAndConfirm(friend, statement().replace("Cafe", "Shop").replace("/11/", "/10/"));
        jdbc.update("UPDATE statement_imports SET content_hash = (SELECT content_hash FROM statement_imports WHERE id = ?) "
                + "WHERE id = ?", first, second);

        PassAnswerDto got = answers.answer(friend.getId());

        assertThat(got.statementImportIds()).containsExactlyInAnyOrder(first, second);
        assertThat(got.answer().totalSpent()).isEqualByComparingTo("19001.00");
        assertThat(got.answer().payments()).isEqualTo(8);
        assertThat(got.from()).isEqualTo(LocalDate.of(2026, 10, 5));
    }

    @Test
    void anotherStatementDoesNotChangeTheAnswer() throws Exception {
        User friend = friendAsked(SealedPassQuestion.SMALL_PAYMENTS);
        stageAndConfirm(friend, statement());
        stageAndConfirm(friend, statement().replace("Cafe", "Shop").replace("/11/", "/10/"));

        assertThat(answers.answer(friend.getId()).answer().totalSpent()).isEqualByComparingTo("9500.50");
    }

    @Test
    void aDeletedStatementOrAccountTakesTheAnswerWithItButNotThePlus() throws Exception {
        for (String table : new String[] {"statement_imports", "accounts"}) {
            User friend = friendAsked(SealedPassQuestion.EATING_OUT);
            stageAndConfirm(friend, statement());
            jdbc.update("UPDATE " + table + " SET deleted_at = now() WHERE user_id = ?", friend.getId());

            PassAnswerDto got = answers.answer(friend.getId());

            assertThat(got.state()).as(table).isEqualTo("REMOVED");
            assertThat(got.answer()).isNull();
            assertThat(got.plusUntil()).isNotNull();
        }
    }

    @Test
    void beforeAndWithoutAPass() {
        User friend = friendAsked(SealedPassQuestion.EATING_OUT);
        assertThat(answers.answer(friend.getId()).state()).isEqualTo("SEALED");
        assertThat(answers.answer(friend.getId()).question()).isEqualTo(SealedPassQuestion.EATING_OUT);
        assertThat(answers.answer(friend().getId()).state()).isEqualTo("NO_PASS");
    }

    /** The screen can be faster than the reward: opening the answer gives it. */
    @Test
    void askingBeforeTheRewardHasRunGivesIt() {
        User friend = friendAsked(SealedPassQuestion.EATING_OUT);
        statementImport(friend, 3, false, SealedPassCodes.next());

        PassAnswerDto got = answers.answer(friend.getId());

        assertThat(got.state()).isEqualTo("READY");
        assertThat(got.answer().totalSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(got.from()).isNull();
        assertThat(grants.findByUserIdAndStatus(friend.getId(), ReferralGrant.STATUS_ACTIVE)).isPresent();
    }

    @Test
    void aFileThatAlreadyEarnedPlusStillAnswers() throws Exception {
        String file = statement();
        stageAndConfirm(friendAsked(SealedPassQuestion.EATING_OUT), file);
        User second = friendAsked(SealedPassQuestion.EATING_OUT);
        stageAndConfirm(second, file);

        PassAnswerDto got = answers.answer(second.getId());

        assertThat(got.state()).isEqualTo("READY");
        assertThat(got.answer().totalSpent()).isEqualByComparingTo("9500.50");
        assertThat(got.plusGiven()).isFalse();
        assertThat(got.plusUntil()).isNull();
    }

    @Test
    void overHttpEachPersonSeesOnlyTheirOwn() throws Exception {
        User friend = friendAsked(SealedPassQuestion.EATING_OUT);
        stageAndConfirm(friend, statement());
        User stranger = friend();
        stageAndConfirm(stranger, statement());

        JsonNode own = data(call(HttpMethod.GET, "/api/v1/passes/answer", friend, null));
        assertThat(own.get("state").asText()).isEqualTo("READY");
        assertThat(own.get("answer").get("totalSpent").decimalValue()).isEqualByComparingTo("9500.50");
        assertThat(data(call(HttpMethod.GET, "/api/v1/passes/answer", stranger, null)).get("state").asText())
                .isEqualTo("NO_PASS");
    }
}
