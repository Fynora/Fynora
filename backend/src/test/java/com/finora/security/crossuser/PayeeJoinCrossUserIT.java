package com.finora.security.crossuser;

import com.finora.entity.PayeeJoin;
import com.finora.repository.PayeeJoinRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** FYN-16: {@code PayeeJoinController}, {@code /api/v1/payees/joins/{id}}: undoing a "these two payees are one person" join. */
class PayeeJoinCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private PayeeJoinRepository joins;

    private PayeeJoin ownersJoin;
    private final String ownersPayee = "OWNERPAYEE" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();

    @BeforeEach
    void storeTheOwnersJoin() {
        ownersJoin = joins.saveAndFlush(new PayeeJoin(owner.getId(), ownersPayee, ownersPayee + "MAIN", CounterpartyType.PERSON));
    }

    @Test
    void anotherCustomerCannotPreviewUndoingTheJoin() {
        assertRefused(call(intruder, HttpMethod.POST, "/api/v1/payees/joins/" + ownersJoin.getId() + "/undo-preview"), ownersPayee);

        assertReached(call(owner, HttpMethod.POST, "/api/v1/payees/joins/" + ownersJoin.getId() + "/undo-preview"));
    }

    @Test
    void anotherCustomerCannotUndoTheJoin() {
        assertRefused(call(intruder, HttpMethod.DELETE, "/api/v1/payees/joins/" + ownersJoin.getId()), ownersPayee);

        assertThat(joins.findById(ownersJoin.getId())).isPresent();
        assertReached(call(owner, HttpMethod.DELETE, "/api/v1/payees/joins/" + ownersJoin.getId()));
        assertThat(joins.findById(ownersJoin.getId())).as("control: the owner's own undo removes it").isEmpty();
    }
}
