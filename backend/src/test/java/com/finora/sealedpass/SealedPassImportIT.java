package com.finora.sealedpass;

import com.fasterxml.jackson.databind.JsonNode;
import com.finora.entity.ReferralGrant;
import com.finora.entity.User;
import com.finora.imports.FirstStatementPass;
import com.finora.imports.ImportService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** The seam: a real upload and confirm, by someone with a pass and by someone without one. */
class SealedPassImportIT extends SealedPassTestBase {

    /** Over the Free limit of one month. The 16th settles the date order (CsvDateOrder). A new file for
     *  every person: one file earns Plus once. */
    private static String threeMonths() {
        return THREE_MONTHS.replace("Coffee shop", "Coffee shop " + SealedPassCodes.next());
    }

    private static final String THREE_MONTHS = """
            Date,Description,Amount,Balance
            01/08/2026,Opening balance,,9000.00
            16/08/2026,Coffee shop,-150.00,8850.00
            20/09/2026,Book shop,-400.00,8450.00
            25/10/2026,Grocer,-950.00,7500.00
            """;
    private static final String NEXT_THREE_MONTHS = """
            Date,Description,Amount,Balance
            01/05/2026,Opening balance,,9900.00
            16/05/2026,Shoe shop,-300.00,9600.00
            20/06/2026,Hardware shop,-200.00,9400.00
            25/07/2026,Garden shop,-400.00,9000.00
            """;

    @Autowired private ImportService importService;

    private User friendWithAPass() {
        User friend = friend();
        service.claim(friend.getId(), pass(sender()).getCode());
        return friend;
    }

    private int savedStatements(User user) {
        return jdbc.queryForObject("SELECT count(*) FROM statement_imports WHERE user_id = ?", Integer.class, user.getId());
    }

    @Test
    void aFirstStatementOfAnyLengthSavesWithAPassAndStartsPlus() throws Exception {
        User friend = friendWithAPass();
        JsonNode staged = data(stage(friend, threeMonths()));
        assertThat(staged.path("freePlanLimit").isNull() || staged.path("freePlanLimit").isMissingNode()).isTrue();

        var confirmed = confirm(friend, staged);

        assertThat(confirmed.getStatusCode()).as(confirmed.getBody()).isEqualTo(HttpStatus.OK);
        SealedPass used = passes.findByClaimedBy(friend.getId()).orElseThrow();
        assertThat(used.getUsedAt()).isNotNull();
        assertThat(used.getStatementImportId())
                .isEqualTo(UUID.fromString(data(confirmed).get("statementImportId").asText()));
        assertThat(grants.findByUserIdAndStatus(friend.getId(), ReferralGrant.STATUS_ACTIVE)).isPresent();
    }

    @Test
    void withoutAPassTheLimitIsUnchanged() {
        User person = friend();
        JsonNode staged = data(stage(person, threeMonths()));
        assertThat(staged.path("freePlanLimit").isObject()).isTrue();

        assertThat(confirm(person, staged).getStatusCode().is4xxClientError()).isTrue();
        assertThat(savedStatements(person)).isZero();
    }

    @Test
    void onlyTheFirstStatementIsFreeOfTheLimit() throws Exception {
        User friend = friendWithAPass();
        stageAndConfirm(friend, threeMonths());
        jdbc.update("UPDATE referral_grants SET status = 'EXPIRED' WHERE user_id = ?", friend.getId());

        JsonNode staged = data(stage(friend, NEXT_THREE_MONTHS));

        assertThat(staged.path("freePlanLimit").isObject()).isTrue();
        assertThat(confirm(friend, staged).getStatusCode().is4xxClientError()).isTrue();
    }

    @Test
    void aFailedRewardNeverUndoesTheSave() throws Exception {
        User friend = friendWithAPass();
        ImportService target = AopTestUtils.getUltimateTargetObject(importService);
        Object real = ReflectionTestUtils.getField(target, "firstStatementPass");
        ReflectionTestUtils.setField(target, "firstStatementPass", new FirstStatementPass() {
            @Override public boolean liftsLengthLimit(UUID userId) { return true; }
            @Override public void statementSaved(UUID userId) { throw new IllegalStateException("reward failed"); }
        });
        try {
            stageAndConfirm(friend, threeMonths());
        } finally {
            ReflectionTestUtils.setField(target, "firstStatementPass", real);
        }

        assertThat(savedStatements(friend)).isEqualTo(1);
        assertThat(passes.findByClaimedBy(friend.getId()).orElseThrow().getUsedAt()).isNull();
    }
}
