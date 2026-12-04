package com.finora.people;

import com.finora.entity.PayeeJoin;
import com.finora.entity.Transaction;
import com.finora.util.PayeeJoins;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** People spec Part 5: the one helper People reads a payment's person through. */
class PersonKeysTest {

    private static Transaction row(String key) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setCounterpartyKey(key);
        return t;
    }

    @Test
    void aClearPaymentIsItsOwnPayeesJoinedPerson() {
        PayeeJoins joins = PayeeJoins.of(List.of(new PayeeJoin(UUID.randomUUID(), "vpa:a", "vpa:b", null)));
        Transaction t = row("vpa:a");

        assertThat(PersonKeys.of(joins, Map.of()).personOf(t)).isEqualTo("vpa:b");
        assertThat(PersonKeys.of(joins, Map.of()).chosen(t)).isFalse();
    }

    @Test
    void anUnclearPaymentReadsAsThePersonChosenForIt() {
        Transaction t = row("masked:xx12");
        PersonKeys keys = PersonKeys.of(PayeeJoins.NONE, Map.of(t.getId(), "manual:1"));

        assertThat(keys.personOf(t)).isEqualTo("manual:1");
        assertThat(keys.chosen(t)).isTrue();
        assertThat(keys.hasPerson(t)).isTrue();
    }

    @Test
    void anUnclearPaymentNobodyChoseHasNoPerson() {
        Transaction t = row("masked:xx12");
        PersonKeys keys = PersonKeys.of(PayeeJoins.NONE, Map.of());

        assertThat(keys.hasPerson(t)).isFalse();
        assertThat(keys.hasPerson(row(null))).isFalse();
    }

    @Test
    void aChosenPersonFollowsTheirJoin() {
        Transaction t = row("masked:xx12");
        PayeeJoins joins = PayeeJoins.of(List.of(new PayeeJoin(UUID.randomUUID(), "vpa:rahul", "manual:1", null)));

        assertThat(PersonKeys.of(joins, Map.of(t.getId(), "vpa:rahul")).personOf(t)).isEqualTo("manual:1");
    }

    @Test
    void aTypedInPersonIsOnePerson() {
        assertThat(PersonKeys.isOnePerson("manual:7f0c")).isTrue();
        assertThat(PersonKeys.isOnePerson("vpa:rahul@okaxis")).isTrue();
        assertThat(PersonKeys.isOnePerson("manual:")).isFalse();
        assertThat(PersonKeys.isOnePerson("masked:xx12")).isFalse();
        assertThat(PersonKeys.isOnePerson(null)).isFalse();
        assertThat(PersonKeys.isTyped("manual:7f0c")).isTrue();
        assertThat(PersonKeys.isTyped("vpa:a")).isFalse();
    }
}
