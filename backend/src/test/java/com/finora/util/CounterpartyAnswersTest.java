package com.finora.util;

import com.finora.entity.UserCounterpartyAnswer;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class CounterpartyAnswersTest {

    @Test
    void forKeyIsEmptyForNullOrBlank() {
        CounterpartyAnswers answers = new CounterpartyAnswers(java.util.Map.of("name:sample", CounterpartyType.PERSON));

        assertThat(answers.forKey(null)).isEmpty();
        assertThat(answers.forKey("")).isEmpty();
        assertThat(answers.forKey("   ")).isEmpty();
        assertThat(CounterpartyAnswers.NONE.forKey("name:sample")).isEmpty();
    }

    @Test
    void ofMapsEachRowByKey() {
        UserCounterpartyAnswer a = new UserCounterpartyAnswer();
        a.setUserId(UUID.randomUUID());
        a.setCounterpartyKey("name:sample shop");
        a.setCounterpartyType(CounterpartyType.BUSINESS);
        UserCounterpartyAnswer b = new UserCounterpartyAnswer();
        b.setUserId(a.getUserId());
        b.setCounterpartyKey("vpa:sampleuser");
        b.setCounterpartyType(CounterpartyType.PERSON);

        CounterpartyAnswers answers = CounterpartyAnswers.of(List.of(a, b));

        assertThat(answers.forKey("name:sample shop")).contains(CounterpartyType.BUSINESS);
        assertThat(answers.forKey("vpa:sampleuser")).contains(CounterpartyType.PERSON);
        assertThat(answers.forKey("vpa:someoneelse")).isEmpty();
    }

    // ---- Payee joins (design 2026-12-01, section 7): the order a joined payee's answer is read in ----

    private static com.finora.entity.PayeeJoin join(String payee, String main, CounterpartyType who) {
        return new com.finora.entity.PayeeJoin(UUID.randomUUID(), payee, main, who);
    }

    private static CounterpartyAnswers answers(java.util.Map<String, CounterpartyType> saved, com.finora.entity.PayeeJoin... joins) {
        return new CounterpartyAnswers(saved, PayeeJoins.of(List.of(joins)));
    }

    @Test
    void firstTheAnswerGivenWhileJoining() {
        CounterpartyAnswers a = answers(java.util.Map.of("vpa:main", CounterpartyType.PERSON, "name:other", CounterpartyType.GOVERNMENT),
                join("name:other", "vpa:main", CounterpartyType.BUSINESS));

        assertThat(a.forKey("name:other")).contains(CounterpartyType.BUSINESS);
        // It covers the main key too, over the main key's own answer: one person, one answer.
        assertThat(a.forKey("vpa:main")).contains(CounterpartyType.BUSINESS);
    }

    @Test
    void thenTheMainKeysSavedAnswer() {
        CounterpartyAnswers a = answers(java.util.Map.of("vpa:main", CounterpartyType.PERSON, "name:other", CounterpartyType.GOVERNMENT),
                join("name:other", "vpa:main", null));

        assertThat(a.forKey("name:other")).contains(CounterpartyType.PERSON);
    }

    @Test
    void thenTheRowsOwnKeysAnswer() {
        CounterpartyAnswers a = answers(java.util.Map.of("name:other", CounterpartyType.GOVERNMENT),
                join("name:other", "vpa:main", null), join("name:third", "vpa:main", null));

        assertThat(a.forKey("name:other")).contains(CounterpartyType.GOVERNMENT);
    }

    @Test
    void thenAnotherKeyInTheGroup() {
        CounterpartyAnswers a = answers(java.util.Map.of("name:third", CounterpartyType.BUSINESS),
                join("name:other", "vpa:main", null), join("name:third", "vpa:main", null));

        assertThat(a.forKey("name:other")).contains(CounterpartyType.BUSINESS);
        assertThat(a.forKey("vpa:main")).contains(CounterpartyType.BUSINESS);
    }

    @Test
    void elseNothing_andAKeyOutsideAnyGroupIsAsBefore() {
        CounterpartyAnswers a = answers(java.util.Map.of("vpa:alone", CounterpartyType.PERSON),
                join("name:other", "vpa:main", null));

        assertThat(a.forKey("name:other")).isEmpty();
        assertThat(a.forKey("vpa:alone")).contains(CounterpartyType.PERSON);
        assertThat(new CounterpartyAnswers(java.util.Map.of("vpa:alone", CounterpartyType.PERSON)).forKey("vpa:alone"))
                .contains(CounterpartyType.PERSON);
    }
}
