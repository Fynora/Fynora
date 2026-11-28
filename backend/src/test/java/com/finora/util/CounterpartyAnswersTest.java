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
}
