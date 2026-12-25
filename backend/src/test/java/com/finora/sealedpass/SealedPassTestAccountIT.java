package com.finora.sealedpass;

import com.finora.entity.User;
import com.finora.exception.ApiException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The store reviewer's account can use the whole pass while it is switched off for everybody else. */
class SealedPassTestAccountIT extends SealedPassTestBase {

    @Autowired private SealedPassAccess access;
    private User reviewer;

    @BeforeEach
    void offExceptForTheReviewer() {
        flag(false);
        reviewer = sender();
        reviewer.setInternalAccount(true);
        reviewer = userRepository.save(reviewer);
        ReflectionTestUtils.setField(access, "testAccountIds", Set.of(reviewer.getId().toString()));
    }

    @AfterEach
    void nobody() {
        ReflectionTestUtils.setField(access, "testAccountIds", Set.of());
    }

    @Test
    void theReviewerSeesItAndCanMakeALinkAndNobodyElseCan() {
        assertThat(data(call(HttpMethod.GET, "/api/v1/passes/mine", reviewer, null)).get("enabled").asBoolean()).isTrue();
        SealedPass made = pass(reviewer);
        assertThat(service.mine(reviewer.getId()).links()).hasSize(1);
        assertThat(service.preview(made.getCode()).open()).isTrue();

        User customer = sender();
        assertThat(service.mine(customer.getId()).enabled()).isFalse();
        assertThat(service.mine(customer.getId()).canSend()).isFalse();
        assertThat(call(HttpMethod.POST, "/api/v1/passes", customer, "{\"question\":\"SMALL_PAYMENTS\"}").getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void theReviewersLinkWorksForTheNewAccountTheyTryItWith() {
        SealedPass made = pass(reviewer);
        User friend = friend();
        service.seen(made.getCode(), SealedPassDto.PassSeenStep.OPENED);

        assertThat(service.claim(friend.getId(), made.getCode()).question()).isEqualTo(SealedPassQuestion.SMALL_PAYMENTS);
        assertThat(reload(made).getOpenedAt()).isNotNull();
        // Joining through it does not switch the pass on for them.
        assertThat(service.mine(friend.getId()).enabled()).isFalse();
        assertThat(service.mine(friend.getId()).received()).isNotNull();
    }

    @Test
    void aCustomersLinkStaysClosedEvenForTheReviewer() {
        flag(true);
        SealedPass made = pass(sender());
        flag(false);
        User newReviewer = friend();
        newReviewer.setInternalAccount(true);
        userRepository.save(newReviewer);
        ReflectionTestUtils.setField(access, "testAccountIds", Set.of(newReviewer.getId().toString()));

        assertThat(service.preview(made.getCode()).open()).isFalse();
        assertThatThrownBy(() -> service.claim(newReviewer.getId(), made.getCode())).isInstanceOf(ApiException.class);
    }

    @Test
    void takingTheMarkAwayClosesTheirOpenLinks() {
        SealedPass made = pass(reviewer);
        reviewer.setInternalAccount(false);
        userRepository.save(reviewer);
        assertThat(service.preview(made.getCode()).open()).isFalse();
        assertThat(service.mine(reviewer.getId()).links()).isEmpty();
    }
}
