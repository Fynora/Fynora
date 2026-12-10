package com.finora.security.crossuser;

import com.finora.goals.Goal;
import com.finora.goals.GoalRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** FYN-16: {@code GoalController}, {@code /api/v1/goals/{id}}. */
class GoalCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private GoalRepository goals;

    private Goal ownersGoal;
    private final String ownersName = "Owner goal " + UUID.randomUUID();

    @BeforeEach
    void storeTheOwnersGoal() {
        Goal goal = new Goal();
        goal.setUserId(owner.getId());
        goal.setName(ownersName);
        goal.setTargetAmount(new BigDecimal("100000"));
        goal.setTargetDate(LocalDate.now().plusYears(1));
        ownersGoal = goals.save(goal);
    }

    @Test
    void anotherCustomerCannotAddAContribution() {
        BigDecimal before = goals.findById(ownersGoal.getId()).orElseThrow().getCurrentAmount();

        assertRefused(call(intruder, HttpMethod.POST, "/api/v1/goals/" + ownersGoal.getId() + "/contributions",
                Map.of("amount", "500.00")), ownersName);

        assertThat(goals.findById(ownersGoal.getId()).orElseThrow().getCurrentAmount()).isEqualByComparingTo(before);
        assertReached(call(owner, HttpMethod.POST, "/api/v1/goals/" + ownersGoal.getId() + "/contributions",
                Map.of("amount", "500.00")));
    }

    @Test
    void anotherCustomerCannotDeleteTheGoal() {
        assertRefused(call(intruder, HttpMethod.DELETE, "/api/v1/goals/" + ownersGoal.getId()), ownersName);

        assertThat(goals.findById(ownersGoal.getId())).isPresent();
        assertReached(call(owner, HttpMethod.DELETE, "/api/v1/goals/" + ownersGoal.getId()));
    }
}
