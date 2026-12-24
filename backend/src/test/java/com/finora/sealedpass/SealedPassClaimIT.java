package com.finora.sealedpass;

import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.sealedpass.SealedPassDto.ReceivedPassDto;
import com.finora.service.ReferralService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SealedPassClaimIT extends SealedPassTestBase {

    private static final String CLOSED = "This pass has already been used, or its last day has passed.";

    @Autowired private ReferralService referrals;

    private void assertRefused(User user, String code, String message) {
        assertThatThrownBy(() -> service.claim(user.getId(), code)).isInstanceOf(ApiException.class).hasMessage(message)
                .extracting(e -> ((ApiException) e).getStatus()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    void aFriendClaimsAPassHoweverTheyTypeIt() {
        SealedPass pass = pass(sender());
        User friend = friend();

        ReceivedPassDto got = service.claim(friend.getId(),
                " " + pass.getCode().substring(0, 5).toLowerCase() + "-" + pass.getCode().substring(5) + " ");

        assertThat(got.question()).isEqualTo(SealedPassQuestion.SMALL_PAYMENTS);
        assertThat(got.senderFirstName()).isEqualTo("Asha");
        assertThat(got.friendDays()).isEqualTo(30);
        assertThat(got.used()).isFalse();
        assertThat(reload(pass).getClaimedBy()).isEqualTo(friend.getId());
        assertThat(service.mine(friend.getId()).received()).isEqualTo(got);
    }

    @Test
    void twoPeopleAtOnceOnlyOneGetsIt() throws Exception {
        SealedPass pass = pass(sender());
        User a = friend();
        User b = friend();

        List<Object> results = atOnce(List.of(() -> service.claim(a.getId(), pass.getCode()),
                () -> service.claim(b.getId(), pass.getCode())));

        assertThat(results).filteredOn(r -> r instanceof ReceivedPassDto).hasSize(1);
        assertThat(results).filteredOn(r -> r instanceof ApiException e && CLOSED.equals(e.getMessage())).hasSize(1);
    }

    @Test
    void claimingMyOwnClaimAgainIsFineEvenSwitchedOff() {
        SealedPass pass = pass(sender());
        User friend = friend();
        ReceivedPassDto first = service.claim(friend.getId(), pass.getCode());
        flag(false);

        assertThat(service.claim(friend.getId(), pass.getCode())).isEqualTo(first);
    }

    @Test
    void whoCannotClaim() {
        User sender = sender();
        String code = pass(sender).getCode();
        assertRefused(sender, code, "You can't open your own pass.");
        assertRefused(user("Rohan Test", false), code, "Verify your phone number first.");

        User saved = friend();
        statementImport(saved, 3, false);
        assertRefused(saved, code, "Passes are for your first statement, and you've already saved one.");
        User savedAndDeleted = friend();
        statementImport(savedAndDeleted, 3, true);
        assertRefused(savedAndDeleted, code, "Passes are for your first statement, and you've already saved one.");

        User paidBefore = friend();
        subscription(paidBefore, "PLUS", Subscription.STATUS_EXPIRED);
        assertRefused(paidBefore, code, "Passes are for people new to Plus.");

        User referred = friend();
        referrals.applyCode(referred.getId(), referrals.myCode(sender().getId()));
        assertRefused(referred, code, "You've already used a friend's code.");

        User hasOne = friend();
        service.claim(hasOne.getId(), pass(sender()).getCode());
        assertRefused(hasOne, code, "You've already opened a pass.");

        assertThat(passes.findByCode(code).orElseThrow().getClaimedAt()).as("nobody above took it").isNull();
        service.claim(friend().getId(), code);
    }

    /** A fresh account has a Free subscription and an upload that saved nothing: neither is a reason. */
    @Test
    void theFreePlanAndAFailedImportDoNotStopAClaim() {
        User friend = friend();
        subscription(friend, "FREE", Subscription.STATUS_ACTIVE);
        statementImport(friend, 0, false);

        assertThat(service.claim(friend.getId(), pass(sender()).getCode()).used()).isFalse();
    }

    @Test
    void thirtyDaysToClaim() {
        Instant made = Instant.parse("2026-11-01T06:00:00Z");
        pinTo(made);
        User sender = sender();
        SealedPass inTime = pass(sender);
        SealedPass tooLate = pass(sender);

        pinTo(made.plus(30, ChronoUnit.DAYS).minus(1, ChronoUnit.HOURS));
        service.claim(friend().getId(), inTime.getCode());
        pinTo(made.plus(30, ChronoUnit.DAYS));
        assertRefused(friend(), tooLate.getCode(), CLOSED);
    }

    @Test
    void wrongAndSwitchedOffCodesAreRefusedAlike() {
        assertRefused(friend(), "not a code", CLOSED);
        assertRefused(friend(), SealedPassCodes.next(), CLOSED);
        String code = pass(sender()).getCode();
        flag(false);
        assertRefused(friend(), code, CLOSED);
    }

    /** Someone may type a pass into the "friend's code" box; it is one box to them. */
    @Test
    void theFriendsCodeBoxTakesAPass() {
        SealedPass pass = pass(sender());
        User friend = friend();
        String typed = pass.getCode().substring(0, 5) + " " + pass.getCode().substring(5);

        assertThat(call(HttpMethod.POST, "/api/v1/referrals/apply-code", friend, "{\"code\":\"" + typed + "\"}")
                .getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(reload(pass).getClaimedBy()).isEqualTo(friend.getId());
    }

    @Test
    void aPassAndAReferralCodeExcludeEachOther() {
        User friend = friend();
        String referralCode = referrals.myCode(sender().getId());
        assertThat(referrals.canApplyCode(friend.getId())).isTrue();
        service.claim(friend.getId(), pass(sender()).getCode());

        assertThat(referrals.canApplyCode(friend.getId())).isFalse();
        assertThatThrownBy(() -> referrals.applyCode(friend.getId(), referralCode))
                .hasMessage("You've already opened a pass from a friend.");
    }

    @Test
    void claimAndReferralCodeAtTheSameMomentKeepOnlyOne() throws Exception {
        User friend = friend();
        String referralCode = referrals.myCode(sender().getId());
        SealedPass pass = pass(sender());

        atOnce(List.of(() -> service.claim(friend.getId(), pass.getCode()), () -> {
            referrals.applyCode(friend.getId(), referralCode);
            return "applied";
        }));

        int referralRows = jdbc.queryForObject("SELECT count(*) FROM referrals WHERE referred_user_id = ?",
                Integer.class, friend.getId());
        assertThat(referralRows + (reload(pass).getClaimedAt() == null ? 0 : 1)).isEqualTo(1);
    }

    @Test
    void claimingIsLimitedButNotForAWholeMobileNetwork() {
        User friend = friend();
        for (int i = 0; i < 60; i++) {
            assertThat(call(HttpMethod.POST, "/api/v1/passes/claim", friend, "{\"code\":\"K7MPXRT4WD\"}").getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
        }

        assertThat(call(HttpMethod.POST, "/api/v1/passes/claim", friend, "{\"code\":\"K7MPXRT4WD\"}").getStatusCode())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }
}
