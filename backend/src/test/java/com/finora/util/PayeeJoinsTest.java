package com.finora.util;

import com.finora.entity.PayeeJoin;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Payee joins design, section 6: the one helper every per-customer reader maps keys through. */
class PayeeJoinsTest {

    private static PayeeJoin join(String payee, String main) {
        return join(payee, main, null);
    }

    private static PayeeJoin join(String payee, String main, CounterpartyType who) {
        return new PayeeJoin(UUID.randomUUID(), payee, main, who);
    }

    @Test
    void noJoinsChangeNothing() {
        assertThat(PayeeJoins.NONE.mainOf("vpa:a")).isEqualTo("vpa:a");
        assertThat(PayeeJoins.NONE.keysOf("vpa:a")).containsExactly("vpa:a");
        assertThat(PayeeJoins.NONE.same("vpa:a", "vpa:a")).isTrue();
        assertThat(PayeeJoins.NONE.same("vpa:a", "vpa:b")).isFalse();
        assertThat(PayeeJoins.NONE.isEmpty()).isTrue();
    }

    @Test
    void aChainEndsAtTheLastMain() {
        PayeeJoins joins = PayeeJoins.of(List.of(join("vpa:a", "vpa:b"), join("vpa:b", "vpa:c")));

        assertThat(joins.mainOf("vpa:a")).isEqualTo("vpa:c");
        assertThat(joins.mainOf("vpa:b")).isEqualTo("vpa:c");
        assertThat(joins.mainOf("vpa:c")).isEqualTo("vpa:c");
        assertThat(joins.keysOf("vpa:b")).containsExactlyInAnyOrder("vpa:a", "vpa:b", "vpa:c");
        assertThat(joins.keysOf("vpa:z")).containsExactly("vpa:z");
        assertThat(joins.same("vpa:a", "vpa:c")).isTrue();
    }

    @Test
    void undoingTheLastLinkLeavesTheFirst() {
        PayeeJoins joins = PayeeJoins.of(List.of(join("vpa:a", "vpa:b")));

        assertThat(joins.mainOf("vpa:a")).isEqualTo("vpa:b");
        assertThat(joins.keysOf("vpa:c")).containsExactly("vpa:c");
    }

    @Test
    void aStoredLoopTerminatesAndGroupsItsKeys() {
        PayeeJoins joins = PayeeJoins.of(List.of(join("vpa:a", "vpa:b"), join("vpa:b", "vpa:a")));

        assertThat(joins.mainOf("vpa:a")).isIn("vpa:a", "vpa:b");
        assertThat(joins.mainOf("vpa:a")).isEqualTo(joins.mainOf("vpa:b"));
        assertThat(joins.keysOf("vpa:a")).containsExactlyInAnyOrder("vpa:a", "vpa:b");
    }

    @Test
    void nullAndBlankComeBackUnchanged() {
        PayeeJoins joins = PayeeJoins.of(List.of(join("vpa:a", "vpa:b")));

        assertThat(joins.mainOf(null)).isNull();
        assertThat(joins.mainOf("")).isEmpty();
        assertThat(joins.keysOf(null)).isEmpty();
        assertThat(joins.keysOf(" ")).isEmpty();
        assertThat(joins.same(null, null)).isFalse();
    }

    @Test
    void theJoinedTypeIsTheOneNearestTheMain() {
        PayeeJoins joins = PayeeJoins.of(List.of(
                join("vpa:a", "vpa:b", CounterpartyType.PERSON),
                join("vpa:b", "vpa:c", CounterpartyType.BUSINESS)));

        assertThat(joins.joinedType("vpa:a")).contains(CounterpartyType.BUSINESS);
        // It covers the main key too: one person, one answer.
        assertThat(joins.joinedType("vpa:c")).contains(CounterpartyType.BUSINESS);
        assertThat(PayeeJoins.NONE.joinedType("vpa:c")).isEmpty();
        assertThat(PayeeJoins.of(List.of(join("vpa:a", "vpa:b", CounterpartyType.PERSON), join("vpa:b", "vpa:c")))
                .joinedType("vpa:a")).contains(CounterpartyType.PERSON);
    }
}
