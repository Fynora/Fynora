package com.finora.sealedpass;

import com.finora.entity.ReferralGrant;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.sealedpass.SealedPassDto.CreatedPassDto;
import com.finora.sealedpass.SealedPassDto.MyPassesDto;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Collections;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SealedPassCreateIT extends SealedPassTestBase {

    private static final Instant DEC_24 = Instant.parse("2026-12-24T06:30:00Z");

    private CreatedPassDto create(User sender) {
        return service.create(sender.getId(), SealedPassQuestion.SMALL_PAYMENTS);
    }

    @Test
    void aNewPassSaysWhatItGivesAndHowLongTheLinkWorks() {
        pinTo(DEC_24);
        User sender = sender();

        CreatedPassDto made = create(sender);

        assertThat(made.question()).isEqualTo(SealedPassQuestion.SMALL_PAYMENTS);
        assertThat(made.friendDays()).isEqualTo(30);
        assertThat(made.senderDays()).isEqualTo(30);
        assertThat(made.lastDay()).isEqualTo(LocalDate.of(2027, 1, 23));
        assertThat(made.passesLeft()).isEqualTo(2);
        assertThat(passes.findByCode(made.code()).orElseThrow().getExpiresAt()).isEqualTo(DEC_24.plus(30, ChronoUnit.DAYS));
    }

    @Test
    void theFourthPassInAMonthIsRefused() {
        pinTo(DEC_24);
        User sender = sender();
        for (int i = 0; i < 3; i++) create(sender);

        assertThatThrownBy(() -> create(sender)).isInstanceOf(ApiException.class)
                .hasMessage("You've sent your 3 passes this month. New ones on 1 January.")
                .extracting(e -> ((ApiException) e).getStatus()).isEqualTo(HttpStatus.CONFLICT);
        MyPassesDto mine = service.mine(sender.getId());
        assertThat(mine.canSend()).isFalse();
        assertThat(mine.blockedReason()).isEqualTo("NONE_LEFT");
        assertThat(mine.passesLeft()).isZero();
        assertThat(mine.sentThisMonth()).isEqualTo(3);
        assertThat(mine.nextPassesOn()).isEqualTo(LocalDate.of(2027, 1, 1));
    }

    @Test
    void passesComeBackOnTheFirstInIndia() {
        User sender = sender();
        pinTo(Instant.parse("2026-12-31T18:29:00Z")); // 23:59 on 31 December in India
        for (int i = 0; i < 3; i++) create(sender);
        assertThatThrownBy(() -> create(sender)).isInstanceOf(ApiException.class);

        pinTo(Instant.parse("2026-12-31T18:31:00Z")); // 00:01 on 1 January in India
        assertThat(create(sender).passesLeft()).isEqualTo(2);
    }

    @Test
    void fiveAtOnceMakeOnlyThree() throws Exception {
        User sender = sender();

        atOnce(Collections.nCopies(5, () -> create(sender)));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM sealed_passes WHERE sender_user_id = ?", Integer.class,
                sender.getId())).isEqualTo(3);
    }

    @Test
    void aSenderNeedsAVerifiedPhoneAndASavedStatement() {
        User noPhone = user("Asha Test", false);
        statementImport(noPhone, 3, false);
        User noStatement = user("Asha Test", true);
        User nothingSaved = user("Asha Test", true);
        statementImport(nothingSaved, 0, false);

        assertThatThrownBy(() -> create(noPhone)).hasMessage("Verify your phone number first.");
        assertThat(service.mine(noPhone.getId()).blockedReason()).isEqualTo("PHONE");
        assertThatThrownBy(() -> create(noStatement)).hasMessage("Save a bank statement first, then send a pass.");
        assertThat(service.mine(noStatement.getId()).blockedReason()).isEqualTo("STATEMENT");
        assertThatThrownBy(() -> create(nothingSaved)).hasMessage("Save a bank statement first, then send a pass.");
    }

    @Test
    void aSenderWhoPaysGivesSixtyAndGetsNone() {
        for (String status : new String[] {Subscription.STATUS_ACTIVE, Subscription.STATUS_PAST_DUE}) {
            User sender = sender();
            subscription(sender, "PLUS", status);

            CreatedPassDto made = create(sender);

            assertThat(made.friendDays()).as(status).isEqualTo(60);
            assertThat(made.senderDays()).as(status).isZero();
            assertThat(service.mine(sender.getId()).friendDays()).isEqualTo(60);
        }
    }

    @Test
    void aTrialTheFreePlanAndFreePlusAreNotPaying() {
        User trial = sender();
        subscription(trial, "PLUS", Subscription.STATUS_TRIAL);
        User free = sender();
        subscription(free, "FREE", Subscription.STATUS_ACTIVE);
        User gifted = sender();
        ReferralGrant gift = new ReferralGrant();
        gift.setUserId(gifted.getId());
        gift.setTier(ReferralGrant.TIER_PLUS);
        gift.setStatus(ReferralGrant.STATUS_ACTIVE);
        gift.setExpiresAt(Instant.now().plus(10, ChronoUnit.DAYS));
        grants.save(gift);

        for (User sender : new User[] {trial, free, gifted}) {
            CreatedPassDto made = create(sender);
            assertThat(made.friendDays()).isEqualTo(30);
            assertThat(made.senderDays()).isEqualTo(30);
        }
    }

    @Test
    void atTheYearlyLimitAPassCanStillBeSent() {
        pinTo(DEC_24);
        User sender = sender();
        rewarded(sender, DEC_24.minus(364, ChronoUnit.DAYS));
        rewarded(sender, DEC_24.minus(200, ChronoUnit.DAYS));
        rewarded(sender, DEC_24.minus(366, ChronoUnit.DAYS)); // more than a year ago: no longer counts
        assertThat(service.mine(sender.getId()).rewardsThisYear()).isEqualTo(2);
        assertThat(create(sender).senderDays()).isEqualTo(30);

        rewarded(sender, DEC_24.minus(100, ChronoUnit.DAYS));

        CreatedPassDto made = create(sender);
        assertThat(made.friendDays()).isEqualTo(30);
        assertThat(made.senderDays()).isZero();
        MyPassesDto mine = service.mine(sender.getId());
        assertThat(mine.rewardsThisYear()).isEqualTo(3);
        assertThat(mine.rewardLimit()).isEqualTo(3);
        assertThat(mine.senderDays()).isZero();
    }

    private void rewarded(User sender, Instant when) {
        jdbc.update("INSERT INTO sealed_passes (sender_user_id, code, question, friend_days, sender_days, created_at, "
                        + "expires_at, claimed_at, used_at, sender_rewarded_at) VALUES (?, ?, 'EATING_OUT', 30, 30, ?, ?, ?, ?, ?)",
                sender.getId(), SealedPassCodes.next(), java.sql.Timestamp.from(when), java.sql.Timestamp.from(when),
                java.sql.Timestamp.from(when), java.sql.Timestamp.from(when), java.sql.Timestamp.from(when));
    }

    @Test
    void switchedOffNothingCanBeMade() {
        User sender = sender();
        flag(false);

        assertThatThrownBy(() -> create(sender)).isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(service.mine(sender.getId()).enabled()).isFalse();
        assertThat(service.mine(sender.getId()).canSend()).isFalse();
    }

    @Test
    void overHttp() {
        User sender = sender();

        var made = call(HttpMethod.POST, "/api/v1/passes", sender, "{\"question\":\"EATING_OUT\"}");
        assertThat(made.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(data(made).get("code").asText()).hasSize(10);
        assertThat(data(call(HttpMethod.GET, "/api/v1/passes/mine", sender, null)).get("sentThisMonth").asInt()).isEqualTo(1);
        assertThat(call(HttpMethod.POST, "/api/v1/passes", sender, "{\"question\":\"WHAT_IS_YOUR_BALANCE\"}").getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.POST, "/api/v1/passes", sender, "{}").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.POST, "/api/v1/passes", null, "{\"question\":\"EATING_OUT\"}").getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    /** Making a link uses one of the month's three, so one that never got sent must still be reachable. */
    @Test
    void aLinkThatWasNotSentCanBeFoundAgain() {
        User sender = sender();
        CreatedPassDto first = service.create(sender.getId(), SealedPassQuestion.EATING_OUT);
        CreatedPassDto second = service.create(sender.getId(), SealedPassQuestion.SMALL_PAYMENTS);
        service.create(sender().getId(), SealedPassQuestion.EATING_OUT);

        var links = data(call(HttpMethod.GET, "/api/v1/passes/mine", sender, null)).get("links");
        assertThat(links).hasSize(2);
        assertThat(links.get(0).get("code").asText()).isEqualTo(second.code());
        assertThat(links.get(1).get("code").asText()).isEqualTo(first.code());
        assertThat(links.get(1).get("question").asText()).isEqualTo("EATING_OUT");
        assertThat(links.get(1).get("lastDay").asText()).isEqualTo(first.lastDay().toString());

        // Claimed links stay, so this list never tells the sender who has joined.
        service.claim(friend().getId(), first.code());
        assertThat(data(call(HttpMethod.GET, "/api/v1/passes/mine", sender, null)).get("links")).hasSize(2);

        pinTo(Instant.now().plus(31, ChronoUnit.DAYS));
        assertThat(data(call(HttpMethod.GET, "/api/v1/passes/mine", sender, null)).get("links")).isEmpty();
    }

    @Test
    void aGmailReceiptDoesNotMakeSomeoneASender() {
        User person = user("Meera Nair", true);
        gmailReceipt(person);

        assertThatThrownBy(() -> service.create(person.getId(), SealedPassQuestion.EATING_OUT))
                .hasMessageContaining("Save a bank statement first");
    }
}
